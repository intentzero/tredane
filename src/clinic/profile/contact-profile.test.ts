/**
 * DEC-281 — perfil do contato. A regra é uma só para todos os contatos, por isso os testes
 * cobrem a classe: matriz de evidências de sexo, limites das etiquetas e a leitura do banco.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { APPOINTMENT_CHANGE_REASONS } from '../constants'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { WEB_BOOKING_ACTOR_ID } from '../proposals/execute-confirm'
import type { ClinicDb, SqlValue } from '../store'
import { bootClinicDb } from '../test-db'
import {
  CHANGE_REASON_IS_CONTACTS_OWN,
  PROFILE_LABEL_RULES,
  contactProfileForRole,
  inferSexFromVisits,
  profileLabels,
  readContactProfile,
  suggestedSexForContact,
  summarizeContactProfile,
  type ContactSex,
  type ProfileVisit,
} from './contact-profile'
import { setContactSexOp } from './contact-sex'

const T = 'clinic-demo-perfil'
const NOW = Date.UTC(2026, 11, 12, 15)
const DAY = 86_400_000

/** Insere uma linha preenchendo as colunas obrigatórias que o teste não nomeia. */
function insertRow(db: ClinicDb, table: string, values: Record<string, SqlValue>) {
  const required = db
    .all<{ name: string; notnull: number; dflt_value: string | null; type: string }>(
      `PRAGMA table_info(${table})`,
    )
    .filter((c) => c.notnull === 1 && c.dflt_value == null)
  const names = [...new Set([...required.map((c) => c.name), ...Object.keys(values)])]
  db.run(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    ...names.map((name) => {
      if (name in values) return values[name] ?? null
      const col = required.find((c) => c.name === name)
      return col && /INT/i.test(col.type) ? 1 : 'x'
    }),
  )
}

function visit(over: Partial<ProfileVisit> = {}): ProfileVisit {
  return {
    serviceId: 'svc_a',
    serviceName: 'Limpeza de pele',
    startsAt: NOW - DAY,
    status: 'confirmed',
    attendance: 'arrived',
    cancelledBy: null,
    changeReason: null,
    priceCents: 10_000,
    forThirdParty: false,
    line: null,
    ...over,
  }
}

describe('inferSexFromVisits — só responde quando as marcações da própria pessoa concordam', () => {
  const lines: Array<ContactSex | null> = ['feminino', 'masculino', null]
  // Todas as combinações de até três marcações com cada evidência possível.
  const combos: Array<Array<ContactSex | null>> = []
  for (const a of lines) {
    combos.push([a])
    for (const b of lines) {
      combos.push([a, b])
      for (const c of lines) combos.push([a, b, c])
    }
  }
  it.each(combos.map((c) => [c.map((l) => l ?? '-').join(','), c] as const))('%s', (_n, combo) => {
    const seen = new Set(combo.filter((l) => l != null))
    const expected = seen.size === 1 ? [...seen][0] : null
    expect(inferSexFromVisits(combo.map((line) => visit({ line })))).toBe(expected)
  })

  it('marcação para outra pessoa e marcação cancelada não contam', () => {
    expect(
      inferSexFromVisits([
        visit({ line: 'feminino' }),
        visit({ line: 'masculino', forThirdParty: true }),
        visit({ line: 'masculino', status: 'cancelled' }),
      ]),
    ).toBe('feminino')
    expect(inferSexFromVisits([visit({ line: 'masculino', forThirdParty: true })])).toBeNull()
  })
})

describe('profileLabels — limites', () => {
  const base = { booked: 0, attended: 0, noShows: 0, cancelledByContact: 0, rescheduledByContact: 0 }
  const ids = (p: typeof base) => profileLabels(p).map((l) => l.id)
  const r = PROFILE_LABEL_RULES

  it('sem horários não há etiqueta', () => {
    expect(ids(base)).toEqual([])
  })

  it('frequente: no limite sim, um abaixo não', () => {
    expect(ids({ ...base, booked: 5, attended: r.frequente.minAttended })).toEqual(['frequente'])
    expect(ids({ ...base, booked: 4, attended: r.frequente.minAttended - 1 })).toEqual([])
  })

  it('falta: precisa da contagem e da parte dos horários decididos', () => {
    expect(ids({ ...base, booked: 4, attended: 2, noShows: 2 })).toEqual(['falta'])
    expect(ids({ ...base, booked: 2, attended: 1, noShows: 1 })).toEqual([])
    // 2 faltas em 10 decididos = 20 %, abaixo dos 30 %.
    expect(ids({ ...base, booked: 10, attended: 8, noShows: 2 })).toEqual(['frequente'])
  })

  it('desmarca e remarca medem-se contra o total marcado', () => {
    expect(ids({ ...base, booked: 6, cancelledByContact: 3 })).toEqual(['desmarca'])
    expect(ids({ ...base, booked: 10, cancelledByContact: 3 })).toEqual([])
    expect(ids({ ...base, booked: 6, rescheduledByContact: 3 })).toEqual(['remarca'])
    expect(ids({ ...base, booked: 10, rescheduledByContact: 3 })).toEqual([])
  })

  it('cada etiqueta diz os números que a deram', () => {
    const [label] = profileLabels({ ...base, booked: 4, attended: 2, noShows: 2 })
    expect(label?.reason).toBe('Faltou a 2 de 4 horários')
  })
})

describe('summarizeContactProfile', () => {
  it('só «chegou» soma gasto e procedimento; o resto fica nas suas contagens', () => {
    const p = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [
        { actorId: WEB_BOOKING_ACTOR_ID, reason: 'contato_remarcou' },
        { actorId: 'user_1', reason: 'clinica_cancelou' },
      ],
      visits: [
        visit({ startsAt: NOW - 3 * DAY }),
        visit({ startsAt: NOW - 2 * DAY, priceCents: 5_000 }),
        visit({ serviceId: 'svc_b', serviceName: 'Massagem', priceCents: null }),
        visit({ attendance: 'no_show', priceCents: 99_000 }),
        visit({ attendance: null, priceCents: 99_000 }),
        visit({ attendance: null, startsAt: NOW + DAY, priceCents: 99_000 }),
        visit({ status: 'cancelled', attendance: null, cancelledBy: WEB_BOOKING_ACTOR_ID }),
        visit({ status: 'cancelled', attendance: null, cancelledBy: 'user_1' }),
      ],
    })
    expect(p).toMatchObject({
      booked: 8,
      attended: 3,
      noShows: 1,
      unrecorded: 1,
      cancelled: 2,
      cancelledByClient: 1,
      cancelledByContact: 1,
      rescheduled: 2,
      rescheduledByClient: 1,
      rescheduledByContact: 1,
      spentCents: 15_000,
      attendedWithoutPrice: 1,
      lastAttendedAt: NOW - DAY,
    })
    expect(p.procedures.map((x) => [x.name, x.count])).toEqual([
      ['Limpeza de pele', 2],
      ['Massagem', 1],
    ])
  })

  it('a escolha da equipe vale mais do que as marcações', () => {
    const visits = [visit({ line: 'feminino' })]
    const inferred = summarizeContactProfile({ nowMs: NOW, teamSex: null, reschedules: [], visits })
    expect(inferred.sex).toMatchObject({ value: 'feminino', source: 'bookings' })
    const team = summarizeContactProfile({
      nowMs: NOW,
      teamSex: { value: 'masculino', setByDisplayName: 'Ana', setAt: NOW },
      reschedules: [],
      visits,
    })
    expect(team.sex).toEqual({ value: 'masculino', source: 'team', setByDisplayName: 'Ana', setAt: NOW })
  })
})

describe('DEC-281 (vi): «Sem voltar há 60 dias»', () => {
  const r = PROFILE_LABEL_RULES.semVoltar
  const has = (visits: ProfileVisit[]) =>
    summarizeContactProfile({ nowMs: NOW, teamSex: null, reschedules: [], visits }).labels.some(
      (l) => l.id === 'semVoltar',
    )

  it('no limite sim, um dia antes não', () => {
    expect(has([visit({ startsAt: NOW - r.minDays * DAY })])).toBe(true)
    expect(has([visit({ startsAt: NOW - (r.minDays - 1) * DAY })])).toBe(false)
  })

  it('diz há quantos dias foi a última visita, e conta a mais recente', () => {
    const p = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [],
      visits: [visit({ startsAt: NOW - 200 * DAY }), visit({ startsAt: NOW - 61 * DAY })],
    })
    expect(p.labels).toContainEqual({ id: 'semVoltar', text: 'Sem voltar há 60 dias', reason: 'Última visita há 61 dias' })
  })

  it('não aparece com um horário marcado à frente', () => {
    const old = visit({ startsAt: NOW - 90 * DAY })
    expect(has([old, visit({ attendance: null, startsAt: NOW + DAY })])).toBe(false)
    const p = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [],
      visits: [old, visit({ attendance: null, startsAt: NOW + 3 * DAY }), visit({ attendance: null, startsAt: NOW + DAY })],
    })
    expect(p.nextAppointmentAt).toBe(NOW + DAY)
  })

  it('quem nunca compareceu não tem a etiqueta; falta, cancelado e horário passado sem registo não contam como visita', () => {
    expect(has([])).toBe(false)
    expect(
      has([
        visit({ attendance: 'no_show', startsAt: NOW - 90 * DAY }),
        visit({ status: 'cancelled', attendance: null, startsAt: NOW - 90 * DAY }),
        visit({ attendance: null, startsAt: NOW - 90 * DAY }),
      ]),
    ).toBe(false)
  })

  it('horário futuro cancelado não segura a etiqueta', () => {
    expect(
      has([
        visit({ startsAt: NOW - 90 * DAY }),
        visit({ status: 'cancelled', attendance: null, startsAt: NOW + DAY, changeReason: 'contato_desistiu' }),
      ]),
    ).toBe(true)
  })

  it('profileLabels sem o instante não a calcula', () => {
    expect(
      profileLabels({
        booked: 1,
        attended: 1,
        noShows: 0,
        cancelledByContact: 0,
        rescheduledByContact: 0,
        lastAttendedAt: 0,
        nextAppointmentAt: null,
      }).map((l) => l.id),
    ).toEqual([])
  })
})

describe('DEC-281 (ii): cancelar e remarcar contam pelo motivo', () => {
  const team = 'user_equipe'
  const cancelledVisit = (actor: string, reason: string) =>
    visit({ status: 'cancelled', attendance: null, cancelledBy: actor, changeReason: reason })

  it('todo motivo da lista está classificado, e só os do contato contam', () => {
    expect(Object.keys(CHANGE_REASON_IS_CONTACTS_OWN).sort()).toEqual([...APPOINTMENT_CHANGE_REASONS].sort())
    const own = APPOINTMENT_CHANGE_REASONS.filter((r) => CHANGE_REASON_IS_CONTACTS_OWN[r])
    expect(own.sort()).toEqual(['contato_desistiu', 'contato_remarcou'])
  })

  // Matriz: cada motivo × quem fez × cancelar ou remarcar.
  for (const reason of APPOINTMENT_CHANGE_REASONS) {
    for (const actor of [team, WEB_BOOKING_ACTOR_ID]) {
      const who = actor === team ? 'equipe' : 'página'
      const expected = actor === WEB_BOOKING_ACTOR_ID || CHANGE_REASON_IS_CONTACTS_OWN[reason]
      it(`cancelado pela ${who} com «${reason}»`, () => {
        const p = summarizeContactProfile({
          nowMs: NOW,
          teamSex: null,
          reschedules: [],
          visits: [cancelledVisit(actor, reason)],
        })
        if (reason === 'nao_compareceu') {
          // Cancelado com «não compareceu» é falta, não cancelamento (outcome.ts).
          expect(p).toMatchObject({ noShows: 1, cancelled: 0, cancelledByContact: 0 })
        } else {
          expect(p).toMatchObject({ noShows: 0, cancelled: 1, cancelledByContact: expected ? 1 : 0 })
        }
      })
      it(`remarcado pela ${who} com «${reason}»`, () => {
        const p = summarizeContactProfile({
          nowMs: NOW,
          teamSex: null,
          reschedules: [{ actorId: actor, reason }],
          visits: [visit()],
        })
        expect(p).toMatchObject({ rescheduled: 1, rescheduledByContact: expected ? 1 : 0 })
      })
    }
  }

  it('motivo ausente ou desconhecido não conta para a pessoa', () => {
    const p = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [
        { actorId: team, reason: null },
        { actorId: team, reason: 'toString' },
      ],
      visits: [visit({ status: 'cancelled', attendance: null, cancelledBy: team, changeReason: null })],
    })
    expect(p).toMatchObject({ cancelled: 1, cancelledByContact: 0, rescheduled: 2, rescheduledByContact: 0 })
  })

  it('a clínica que cancela três vezes não etiqueta a pessoa; a pessoa que desiste três vezes, sim', () => {
    const base = [visit(), visit(), visit()]
    const byClinic = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [],
      visits: [...base, ...[1, 2, 3].map(() => cancelledVisit(team, 'clinica_cancelou'))],
    })
    expect(byClinic.cancelled).toBe(3)
    expect(byClinic.labels.map((l) => l.id)).not.toContain('desmarca')
    const byContact = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [],
      visits: [...base, ...[1, 2, 3].map(() => cancelledVisit(team, 'contato_desistiu'))],
    })
    expect(byContact.labels).toContainEqual({
      id: 'desmarca',
      text: 'Desmarca com frequência',
      reason: 'Cancelou 3 de 6 horários',
    })
  })

  it('remarcações da clínica não dão «Remarca com frequência»', () => {
    const visits = [visit(), visit()]
    const byClinic = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [1, 2, 3].map(() => ({ actorId: team, reason: 'clinica_cancelou' })),
      visits,
    })
    expect(byClinic.labels.map((l) => l.id)).not.toContain('remarca')
    const byContact = summarizeContactProfile({
      nowMs: NOW,
      teamSex: null,
      reschedules: [1, 2, 3].map(() => ({ actorId: team, reason: 'contato_remarcou' })),
      visits,
    })
    expect(byContact.labels.map((l) => l.id)).toContain('remarca')
  })
})

describe('readContactProfile — leitura do banco', () => {
  function boot() {
    const clock = createControllableClock(NOW)
    const { db } = bootClinicDb({ clock })
    const caller = workerCaller(T, 'user_owner')
    const contact = upsertContact(db, { tenantId: T, channel: 'whatsapp', address: '5511999990001', displayName: 'Bia' }, clock)
    const other = upsertContact(db, { tenantId: T, channel: 'whatsapp', address: '5511999990002', displayName: 'Caio' }, clock)
    insertRow(db, 'services', { id: 'svc_f', tenant_id: T, name: 'Depilação feminina', price_cents: 8000, audiencia: 'feminino' })
    insertRow(db, 'services', { id: 'svc_q', tenant_id: T, name: 'Laser', price_cents: null, audiencia: 'qualquer' })
    let n = 0
    const apt = (o: {
      contactId: string
      serviceId: string
      startsAt: number
      status?: string
      attendance?: string | null
      cancelledBy?: string | null
      changeReason?: string | null
    }) => {
      const id = `apt_${++n}`
      db.run(
        `INSERT INTO appointments (id, tenant_id, service_id, professional_id, starts_at, ends_at,
           status, created_at, contact_id, attendance, cancelled_by, change_reason)
         VALUES (?, ?, ?, 'pro_1', ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        T,
        o.serviceId,
        o.startsAt,
        o.startsAt + 1_800_000,
        o.status ?? 'confirmed',
        NOW,
        o.contactId,
        o.attendance ?? null,
        o.cancelledBy ?? null,
        o.changeReason ?? null,
      )
      return id
    }
    return { db, clock, caller, contact, other, apt }
  }

  it('DEC-327 (5)(a): o gasto prefere o valor cobrado e só sai para a responsável', () => {
    const { db, clock, contact, apt } = boot()
    const charged = apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 3 * DAY, attendance: 'arrived' })
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 2 * DAY, attendance: 'arrived' })
    // Sem preço no cadastro, mas com valor cobrado: entra na soma e não conta como «sem preço».
    const laser = apt({ contactId: contact.id, serviceId: 'svc_q', startsAt: NOW - DAY, attendance: 'arrived' })
    db.run(`UPDATE appointments SET charged_cents = 12000 WHERE id = ?`, charged)
    db.run(`UPDATE appointments SET charged_cents = 25000 WHERE id = ?`, laser)

    const profile = readContactProfile(db, T, contact.id, clock)!
    expect(profile.spentCents).toBe(12000 + 8000 + 25000)
    expect(profile.attendedWithoutPrice).toBe(0)

    expect(contactProfileForRole(profile, 'owner').spentCents).toBe(45000)
    for (const role of ['attendant', 'professional']) {
      const team = contactProfileForRole(profile, role)
      expect(team.spentCents).toBeNull()
      expect(team.attendedWithoutPrice).toBeNull()
      expect(team.attended).toBe(3)
    }
  })

  it('conta só as marcações deste contato, com preço das variantes e remarcações', () => {
    const { db, clock, contact, other, apt } = boot()
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 5 * DAY, attendance: 'arrived' })
    const laser = apt({ contactId: contact.id, serviceId: 'svc_q', startsAt: NOW - 4 * DAY, attendance: 'arrived' })
    for (const [i, price] of [3000, 4500].entries()) {
      db.run(
        `INSERT INTO visit_zone_snapshots
           (id, tenant_id, owner_kind, owner_id, zone_id, name, duration_minutes, price_cents, audience, sort_order)
         VALUES (?, ?, 'appointment', ?, NULL, ?, 15, ?, 'feminino', ?)`,
        `vzs_${i}`,
        T,
        laser,
        `Zona ${i}`,
        price,
        i,
      )
    }
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 3 * DAY, attendance: 'no_show' })
    const moved = apt({
      contactId: contact.id,
      serviceId: 'svc_f',
      startsAt: NOW - 2 * DAY,
      status: 'cancelled',
      cancelledBy: WEB_BOOKING_ACTOR_ID,
    })
    db.run(
      `INSERT INTO appointment_events (id, tenant_id, appointment_id, operation, actor_id, occurred_at)
       VALUES ('evt_1', ?, ?, 'rescheduled', ?, ?)`,
      T,
      moved,
      WEB_BOOKING_ACTOR_ID,
      NOW - 6 * DAY,
    )
    // Outro contato: não pode aparecer no perfil da Bia.
    apt({ contactId: other.id, serviceId: 'svc_f', startsAt: NOW - DAY, attendance: 'arrived' })

    const p = readContactProfile(db, T, contact.id, clock)!
    expect(p).toMatchObject({
      booked: 4,
      attended: 2,
      noShows: 1,
      cancelled: 1,
      cancelledByClient: 1,
      cancelledByContact: 1,
      rescheduled: 1,
      rescheduledByClient: 1,
      rescheduledByContact: 1,
      spentCents: 8000 + 7500,
      attendedWithoutPrice: 0,
    })
    expect(p.procedures.map((x) => x.name).sort()).toEqual(['Depilação feminina', 'Laser'])
    expect(p.sex).toMatchObject({ value: 'feminino', source: 'bookings' })
    expect(suggestedSexForContact(db, T, contact.id)).toBe('feminino')
    expect(readContactProfile(db, 'ten_outro', contact.id, clock)).toBeNull()
  })

  it('DEC-281 (ii): lê o motivo do cancelamento e o de cada remarcação; «não compareceu» é falta', () => {
    const { db, clock, contact, apt } = boot()
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 6 * DAY, attendance: 'arrived' })
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 5 * DAY, status: 'cancelled', cancelledBy: 'user_1', changeReason: 'clinica_cancelou' })
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 4 * DAY, status: 'cancelled', cancelledBy: 'user_1', changeReason: 'contato_desistiu' })
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 3 * DAY, status: 'cancelled', cancelledBy: 'user_1', changeReason: 'nao_compareceu' })
    const moved = apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - 2 * DAY, attendance: 'arrived' })
    for (const [i, reason] of ['clinica_cancelou', 'contato_remarcou'].entries()) {
      db.run(
        `INSERT INTO appointment_events (id, tenant_id, appointment_id, operation, actor_id, reason, occurred_at)
         VALUES (?, ?, ?, 'rescheduled', 'user_1', ?, ?)`,
        `evt_r${i}`,
        T,
        moved,
        reason,
        NOW - 10 * DAY + i,
      )
    }
    const p = readContactProfile(db, T, contact.id, clock)!
    expect(p).toMatchObject({
      booked: 5,
      attended: 2,
      noShows: 1,
      cancelled: 2,
      cancelledByContact: 1,
      rescheduled: 2,
      rescheduledByContact: 1,
    })
  })

  it('marcação de proposta para terceiro não sugere sexo', () => {
    const { db, contact, apt } = boot()
    const id = apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW + DAY })
    expect(suggestedSexForContact(db, T, contact.id)).toBe('feminino')
    db.exec('PRAGMA foreign_keys = OFF')
    insertRow(db, 'appointment_proposals', { tenant_id: T, appointment_id: id, beneficiary_kind: 'terceiro', state: 'confirmada' })
    expect(suggestedSexForContact(db, T, contact.id)).toBeNull()
  })

  it('a equipe escolhe e limpa o sexo; a escolha vence a sugestão', () => {
    const { db, clock, caller, contact, apt } = boot()
    apt({ contactId: contact.id, serviceId: 'svc_f', startsAt: NOW - DAY, attendance: 'arrived' })
    const input = { contactId: contact.id, actorClerkUserId: 'user_owner', actorDisplayName: 'Ana' }
    const set = setContactSexOp(db, caller, { ...input, sex: 'masculino' }, clock)
    expect(set.profile.sex).toMatchObject({ value: 'masculino', source: 'team', setByDisplayName: 'Ana' })
    expect(suggestedSexForContact(db, T, contact.id)).toBe('masculino')
    const cleared = setContactSexOp(db, caller, { ...input, sex: null }, clock)
    expect(cleared.profile.sex).toMatchObject({ value: 'feminino', source: 'bookings' })
    expect(() =>
      setContactSexOp(db, caller, { ...input, contactId: 'ctc_nao_existe', sex: 'feminino' }, clock),
    ).toThrow()
  })
})
