import { describe, expect, it } from 'vitest'
import { systemClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import { workerCaller } from '../envelopes'
import { ingestContactMessage } from '../operations'
import { normalizePeopleQuery, searchPeopleOp } from './people-search'
import { listConversations } from './conversations'

/** DEC-271(c): a busca única devolve a pessoa com conversa, etapa e visitas. */
describe('busca única por pessoa', () => {
  const tenantId = 'clinic-demo-people-search'
  const caller = workerCaller(tenantId, 'user_synth_owner_a')

  function boot() {
    const boot = bootClinicDb()
    const ingest = (n: number, name: string, body = 'Oi') =>
      ingestContactMessage(
        boot.db,
        caller,
        { providerEventKey: `wa:evt:ps-${n}`, channel: 'whatsapp', address: `55119876500${10 + n}`, displayName: name, body },
        systemClock,
      )
    return { ...boot, ingest }
  }

  it('não consulta com menos de duas letras', () => {
    const { db, close, ingest } = boot()
    try {
      ingest(1, 'Luiza Prado')
      expect(searchPeopleOp(db, caller, { q: 'L' }, systemClock).people).toEqual([])
      expect(searchPeopleOp(db, caller, { q: '  ' }, systemClock).people).toEqual([])
    } finally {
      close()
    }
  })

  it('acha pelo nome e traz a conversa aberta à espera e a etapa', () => {
    const { db, close, ingest } = boot()
    try {
      const r = ingest(1, 'Luiza Prado')
      ingest(2, 'Marta Lima')
      const { people } = searchPeopleOp(db, caller, { q: 'luiza' }, systemClock)
      expect(people.map((p) => p.displayName)).toEqual(['Luiza Prado'])
      const p = people[0]!
      expect(p.conversation?.id).toBe(r.conversation!.id)
      expect(p.conversation?.status).not.toBe('closed')
      expect(p.conversation?.lastMessageDirection).toBe('inbound')
      expect(typeof p.conversation?.waitAlertAt).toBe('number')
      expect(p.stage).toEqual({ stage: 'novo_contato', open: true })
      expect(p.nextVisit).toBeNull()
    } finally {
      close()
    }
  })

  it('acha pelo telefone escrito com máscara', () => {
    const { db, close, ingest } = boot()
    try {
      ingest(3, 'Paula Reis')
      const { people } = searchPeopleOp(db, caller, { q: '(11) 98765-0013' }, systemClock)
      expect(people.map((p) => p.displayName)).toEqual(['Paula Reis'])
    } finally {
      close()
    }
  })

  it('lê «Horário proposto» como Em atendimento e marca o ciclo fechado', () => {
    const { db, close, ingest } = boot()
    try {
      const a = ingest(4, 'Ana Souza').contact!.id
      const b = ingest(5, 'Ana Lopes').contact!.id
      db.run(
        `UPDATE opportunities SET stage = 'horario_proposto' WHERE tenant_id = ? AND contact_id = ?`,
        tenantId,
        a,
      )
      db.run(
        `UPDATE opportunities SET stage = 'perdido', status = 'closed' WHERE tenant_id = ? AND contact_id = ?`,
        tenantId,
        b,
      )
      const byId = new Map(
        searchPeopleOp(db, caller, { q: 'Ana' }, systemClock).people.map((p) => [p.id, p.stage]),
      )
      expect(byId.get(a)).toEqual({ stage: 'em_atendimento', open: true })
      expect(byId.get(b)).toEqual({ stage: 'perdido', open: false })
    } finally {
      close()
    }
  })

  it('não vê contatos de outra clínica', () => {
    const { db, close, ingest } = boot()
    try {
      ingest(6, 'Luiza Prado')
      expect(() =>
        searchPeopleOp(db, workerCaller('outra-clinica', 'user_synth_owner_a'), { q: 'luiza' }, systemClock),
      ).toThrow()
    } finally {
      close()
    }
  })

  it('normaliza só o que parece telefone', () => {
    expect(normalizePeopleQuery('+55 (11) 9-8765')).toBe('551198765')
    expect(normalizePeopleQuery(' Luiza 2 ')).toBe('Luiza 2')
  })
})

/** DEC-271(b): a lista de Conversas leva a etapa do ciclo mais recente da cliente. */
describe('etapa nas linhas de Conversas', () => {
  const tenantId = 'clinic-demo-list-stage'
  const caller = workerCaller(tenantId, 'user_synth_owner_a')

  it('traz a etapa aberta, lê «Horário proposto» como Em atendimento e marca o ciclo fechado', () => {
    const { db, close } = bootClinicDb()
    try {
      const ingest = (n: number, name: string) =>
        ingestContactMessage(
          db,
          caller,
          { providerEventKey: `wa:evt:ls-${n}`, channel: 'whatsapp', address: `55119876511${10 + n}`, displayName: name, body: 'Oi' },
          systemClock,
        )
      const a = ingest(1, 'Ana Souza')
      const b = ingest(2, 'Bia Lopes')
      const c = ingest(3, 'Carla Dias')
      db.run(
        `UPDATE opportunities SET stage = 'horario_proposto' WHERE tenant_id = ? AND contact_id = ?`,
        tenantId,
        b.contact!.id,
      )
      db.run(
        `UPDATE opportunities SET stage = 'perdido', status = 'closed' WHERE tenant_id = ? AND contact_id = ?`,
        tenantId,
        c.contact!.id,
      )
      const { items } = listConversations(db, tenantId, { filter: 'all', limit: 10 })
      const byId = new Map(items.map((i) => [i.id, i.stage]))
      expect(byId.get(a.conversation!.id)).toEqual({ stage: 'novo_contato', open: true })
      expect(byId.get(b.conversation!.id)).toEqual({ stage: 'em_atendimento', open: true })
      expect(byId.get(c.conversation!.id)).toEqual({ stage: 'perdido', open: false })
    } finally {
      close()
    }
  })
})
