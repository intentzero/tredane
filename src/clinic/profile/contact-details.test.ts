/**
 * DEC-349 — aniversário, ofertas, nome de tratamento, foto e pedido de apagar.
 * Cobre a classe: matriz de datas (todos os meses, com e sem ano), quem pode mudar o quê,
 * e que a auditoria nunca leva o valor.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { deleteContactOp } from '../retention/contact-delete'
import { bootClinicDb } from '../test-db'
import {
  PREFERRED_NAME_MAX,
  daysInBirthdayMonth,
  markDataDeletionRequested,
  normalizePreferredName,
  parseBirthday,
  readContactDetails,
  setContactBirthdayOp,
  setContactPhotoOp,
  updateClientDetails,
} from './contact-details'
import { requestClientWebDataDeletion, DATA_DELETION_ALERT } from '../../clientweb/details'
import { ingestContactMessage } from '../operations'
import { getConversationWithContact, listConversations } from '../inbox/conversations'

const T = 'clinic-demo-detalhes'
const NOW = Date.UTC(2026, 11, 16, 15)
const YEAR = 2026

function boot() {
  const clock = createControllableClock(NOW)
  const { db } = bootClinicDb({ clock })
  const caller = workerCaller(T, 'user_owner')
  const contact = upsertContact(db, { tenantId: T, channel: 'whatsapp', address: '5511999990001', displayName: 'Ana Souza' }, clock)
  return { db, clock, caller, contact }
}

function audits(db: ReturnType<typeof boot>['db']) {
  return db.all<{ action: string; actor: string; detail_json: string | null }>(
    'SELECT action, actor, detail_json FROM operational_audit WHERE tenant_id = ? ORDER BY occurred_at, rowid',
    T,
  )
}

describe('DEC-349 — data de aniversário', () => {
  it('aceita todo dia válido de todo mês, com e sem ano, e recusa o dia a seguir', () => {
    for (let month = 1; month <= 12; month++) {
      for (const year of [null, 2000, 1999]) {
        const max = daysInBirthdayMonth(month, year)
        expect(parseBirthday({ day: max, month, year }, YEAR)).toEqual({ day: max, month, year })
        expect(() => parseBirthday({ day: max + 1, month, year }, YEAR)).toThrow()
        expect(() => parseBirthday({ day: 0, month, year }, YEAR)).toThrow()
      }
    }
  })

  it('29 de fevereiro vale sem ano e em ano bissexto, não em ano comum', () => {
    expect(parseBirthday({ day: 29, month: 2 }, YEAR)).toEqual({ day: 29, month: 2, year: null })
    expect(parseBirthday({ day: 29, month: 2, year: 2000 }, YEAR).year).toBe(2000)
    expect(() => parseBirthday({ day: 29, month: 2, year: 1900 }, YEAR)).toThrow()
    expect(() => parseBirthday({ day: 29, month: 2, year: 2023 }, YEAR)).toThrow()
  })

  it('ano só entre 1900 e o ano corrente; mês e dia têm de ser inteiros', () => {
    expect(() => parseBirthday({ day: 1, month: 1, year: 1890 }, YEAR)).toThrow()
    expect(() => parseBirthday({ day: 1, month: 1, year: YEAR + 1 }, YEAR)).toThrow()
    expect(() => parseBirthday({ day: 1, month: 13 }, YEAR)).toThrow()
    expect(() => parseBirthday({ day: '14', month: 3 }, YEAR)).toThrow()
    expect(() => parseBirthday({ day: 14.5, month: 3 }, YEAR)).toThrow()
  })

  it('a equipe escreve e apaga a data; a auditoria não leva o valor', () => {
    const { db, clock, caller, contact } = boot()
    const set = setContactBirthdayOp(
      db,
      caller,
      { contactId: contact.id, birthday: { day: 14, month: 3 }, actorClerkUserId: 'user_owner' },
      clock,
    )
    expect(set.details.birthday).toEqual({ day: 14, month: 3, year: null, source: 'team', setAt: NOW })
    // Dar a data nunca liga as ofertas.
    expect(set.details.offers).toBeNull()
    const cleared = setContactBirthdayOp(db, caller, { contactId: contact.id, birthday: null, actorClerkUserId: 'user_owner' }, clock)
    expect(cleared.details.birthday).toBeNull()
    expect(audits(db).map((a) => a.action)).toEqual(['contact.birthday_set', 'contact.birthday_cleared'])
    for (const a of audits(db)) expect(a.detail_json ?? '{}').not.toMatch(/14|03|mar/)
    expect(() =>
      setContactBirthdayOp(db, caller, { contactId: 'ctc_nao_existe', birthday: { day: 1, month: 1 }, actorClerkUserId: 'u' }, clock),
    ).toThrow()
  })
})

describe('DEC-349 — o que a cliente muda em «Seus dados»', () => {
  it('as ofertas só mudam pelo campo das ofertas, com a data do «sim»', () => {
    const { db, clock, contact } = boot()
    const withDate = updateClientDetails(db, T, contact.id, { birthday: { day: 14, month: 3 } }, clock)
    expect(withDate.birthday?.source).toBe('client')
    expect(withDate.offers).toBeNull()
    clock.advance(1000)
    const yes = updateClientDetails(db, T, contact.id, { offers: true }, clock)
    expect(yes.offers).toEqual({ accepted: true, at: NOW + 1000 })
    const no = updateClientDetails(db, T, contact.id, { offers: false }, clock)
    expect(no.offers?.accepted).toBe(false)
    expect(() => updateClientDetails(db, T, contact.id, { offers: 'sim' }, clock)).toThrow()
    // A data continua: desligar as ofertas não apaga o aniversário.
    expect(no.birthday).toMatchObject({ day: 14, month: 3 })
    expect(audits(db).map((a) => a.actor)).toEqual([`contact:${contact.id}`, `contact:${contact.id}`, `contact:${contact.id}`])
  })

  it('nome de tratamento: limpo, à parte do nome do cadastro, vazio apaga', () => {
    const { db, clock, contact } = boot()
    expect(normalizePreferredName('  Mari  ')).toBe('Mari')
    expect(normalizePreferredName('Maria\u0000\nClara')).toBe('Maria Clara')
    expect(normalizePreferredName('   ')).toBeNull()
    expect(() => normalizePreferredName('x'.repeat(PREFERRED_NAME_MAX + 1))).toThrow()
    expect(() => normalizePreferredName(42)).toThrow()
    const d = updateClientDetails(db, T, contact.id, { preferredName: 'Mari' }, clock)
    expect(d.preferredName).toBe('Mari')
    const row = db.get<{ display_name: string }>('SELECT display_name FROM contacts WHERE id = ?', contact.id)
    expect(row?.display_name).toBe('Ana Souza')
    expect(updateClientDetails(db, T, contact.id, { preferredName: '' }, clock).preferredName).toBeNull()
  })

  it('pedir para apagar abre um alerta à equipe uma vez e não apaga nada', () => {
    const { db, clock, contact } = boot()
    db.run(
      `INSERT INTO conversations (id, tenant_id, contact_id, status, created_at, updated_at)
       VALUES ('conv_1', ?, ?, 'open', ?, ?)`,
      T,
      contact.id,
      NOW,
      NOW,
    )
    const first = requestClientWebDataDeletion(db, { tenantId: T, contactId: contact.id, conversationId: 'conv_1' }, clock)
    expect(first.status).toBe('requested')
    const alert = db.get<{ kind: string; status: string }>(
      `SELECT kind, status FROM pending_communications WHERE tenant_id = ? AND contact_id = ?`,
      T,
      contact.id,
    )
    expect(alert).toMatchObject({ kind: 'alter_awaiting_team', status: 'alerted' })
    expect(DATA_DELETION_ALERT.length).toBeLessThanOrEqual(200)
    const again = requestClientWebDataDeletion(db, { tenantId: T, contactId: contact.id, conversationId: 'conv_1' }, clock)
    expect(again.status).toBe('already')
    expect(readContactDetails(db, T, contact.id)?.dataDeletionRequestedAt).toBe(NOW)
    expect(markDataDeletionRequested(db, T, contact.id, clock)).toBe(false)
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM contacts WHERE id = ?', contact.id)?.n).toBe(1)
  })
})

describe('DEC-349 — foto', () => {
  it('troca devolve o id anterior; remover limpa origem, quem e quando', () => {
    const { db, clock, caller, contact } = boot()
    const team = setContactPhotoOp(
      db,
      caller,
      { contactId: contact.id, photoId: 'p'.repeat(24), source: 'team', actorClerkUserId: 'user_owner', actorDisplayName: 'Bruna' },
      clock,
    )
    expect(team.previousPhotoId).toBeNull()
    expect(team.details.photo).toEqual({ id: 'p'.repeat(24), source: 'team', setByDisplayName: 'Bruna', setAt: NOW })
    const client = setContactPhotoOp(
      db,
      caller,
      { contactId: contact.id, photoId: 'q'.repeat(24), source: 'client', actorClerkUserId: null, actorDisplayName: 'ignorado' },
      clock,
    )
    expect(client.previousPhotoId).toBe('p'.repeat(24))
    // Foto da própria cliente não diz nome de ninguém da equipe.
    expect(client.details.photo?.setByDisplayName).toBeNull()
    const removed = setContactPhotoOp(
      db,
      caller,
      { contactId: contact.id, photoId: null, source: 'team', actorClerkUserId: 'user_owner', actorDisplayName: null },
      clock,
    )
    expect(removed.previousPhotoId).toBe('q'.repeat(24))
    expect(removed.details.photo).toBeNull()
    expect(audits(db).map((a) => a.action)).toEqual(['contact.photo_set', 'contact.photo_set', 'contact.photo_removed'])
  })

  it('a exclusão do contato devolve a foto para o Worker apagar do R2', () => {
    const { db, clock, caller, contact } = boot()
    setContactPhotoOp(
      db,
      caller,
      { contactId: contact.id, photoId: 'p'.repeat(24), source: 'team', actorClerkUserId: 'user_owner', actorDisplayName: 'Bruna' },
      clock,
    )
    const result = deleteContactOp(db, caller, contact.id, clock)
    expect(result.value.deletedPhotoId).toBe('p'.repeat(24))
  })

  it('DEC-349 (ii): o nome de tratamento vai ao detalhe da conversa, não à lista', () => {
    const clock = createControllableClock(NOW)
    const { db } = bootClinicDb({ clock })
    const caller = workerCaller(T, 'user_owner')
    const res = ingestContactMessage(
      db,
      caller,
      { providerEventKey: 'wa:evt:pref-1', channel: 'whatsapp', address: '5511999990077', displayName: 'Mariana Souza', body: 'Oi' },
      clock,
    )
    updateClientDetails(db, T, res.contact!.id, { preferredName: 'Mari' }, clock)
    const conv = listConversations(db, T, {}).items[0]!
    expect(getConversationWithContact(db, T, conv.id)!.contact.preferredName).toBe('Mari')
    expect('preferredName' in conv.contact).toBe(false)
  })
})

