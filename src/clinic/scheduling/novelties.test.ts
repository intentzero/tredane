import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { WEB_CANCEL_ACTOR } from '../../clientweb/manage'
import { AI_AUTOBOOK_ACTOR } from '../constants'
import { workerCaller } from '../envelopes'
import { WEB_BOOKING_ACTOR_ID } from '../proposals/execute-confirm'
import { bootClinicDb } from '../test-db'
import type { ClinicDb } from '../store'
import {
  CLIENT_ORIGIN_ACTORS,
  CLIENT_WEB_ACTOR,
  forgetMemberAgendaSeen,
  isClientOriginActor,
  listAgendaNoveltiesOp,
  markAgendaSeenOp,
  NOVELTY_PAST_GRACE_MS,
  NOVELTY_WINDOW_MS,
  PIX_WEBHOOK_ACTOR,
} from './novelties'

/**
 * DEC-248(2) / #1107. Prova da classe «a agenda muda sem a equipe e nada
 * garante que o membro viu»: um modelo de referência sobre sequências
 * aleatórias de eventos e leituras, comparado com a operação real.
 */

const TENANT = 'clinic-demo-a'
const MEMBERS = ['user_synth_owner_a', 'user_synth_attendant_a'] as const
const STAFF = 'user_synth_owner_a'
const HOUR = 3_600_000

/** PRNG determinístico (mulberry32): a falha reproduz-se com a semente. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function insertAppointment(db: ClinicDb, id: string, startsAt: number, now: number) {
  db.run(
    `INSERT INTO appointments (
       id, tenant_id, service_id, professional_id, room_resource_id,
       starts_at, ends_at, status, contact_label, created_at, version
     ) VALUES (?, ?, 'facial', 'prof-1', NULL, ?, ?, 'confirmed', ?, ?, 1)`,
    id,
    TENANT,
    startsAt,
    startsAt + HOUR,
    `Cliente ${id}`,
    now,
  )
}

let evSeq = 0
function insertEvent(
  db: ClinicDb,
  appointmentId: string,
  operation: 'confirmed' | 'rescheduled' | 'cancelled',
  actorId: string,
  occurredAt: number,
  previousStartsAt?: number,
) {
  evSeq += 1
  db.run(
    `INSERT INTO appointment_events (
       id, tenant_id, appointment_id, operation, actor_id, reason, previous_json, new_json, occurred_at
     ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?)`,
    `ev_${evSeq}`,
    TENANT,
    appointmentId,
    operation,
    actorId,
    previousStartsAt === undefined ? null : JSON.stringify({ startsAt: previousStartsAt }),
    occurredAt,
  )
}

describe('atores da cliente (um só lugar)', () => {
  it('os canais da cliente usam os atores que a novidade reconhece', () => {
    expect(WEB_BOOKING_ACTOR_ID).toBe(CLIENT_WEB_ACTOR)
    expect(WEB_CANCEL_ACTOR).toBe(CLIENT_WEB_ACTOR)
    expect(CLIENT_ORIGIN_ACTORS).toEqual(
      expect.arrayContaining([CLIENT_WEB_ACTOR, PIX_WEBHOOK_ACTOR, AI_AUTOBOOK_ACTOR]),
    )
    expect(isClientOriginActor(STAFF)).toBe(false)
    expect(isClientOriginActor('system:cancel-notice')).toBe(false)
  })
})

describe('novidades da agenda — exemplos', () => {
  it('membro novo começa sem novidades; marcação da cliente depois aparece; abrir limpa só para ele', () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    try {
      const a = workerCaller(TENANT, MEMBERS[0])
      const b = workerCaller(TENANT, MEMBERS[1])
      insertAppointment(db, 'old', clock.nowMs() + 48 * HOUR, clock.nowMs())
      insertEvent(db, 'old', 'confirmed', CLIENT_WEB_ACTOR, clock.nowMs() - HOUR)
      // Primeira leitura: o que já existia antes não é novidade.
      expect(listAgendaNoveltiesOp(db, a, clock).count).toBe(0)
      expect(listAgendaNoveltiesOp(db, b, clock).count).toBe(0)

      clock.advance(1000)
      insertAppointment(db, 'apt1', clock.nowMs() + 24 * HOUR, clock.nowMs())
      insertEvent(db, 'apt1', 'confirmed', CLIENT_WEB_ACTOR, clock.nowMs())
      clock.advance(1000)
      insertAppointment(db, 'apt2', clock.nowMs() + 30 * HOUR, clock.nowMs())
      insertEvent(db, 'apt2', 'confirmed', STAFF, clock.nowMs())
      clock.advance(1000)
      insertEvent(db, 'apt1', 'rescheduled', CLIENT_WEB_ACTOR, clock.nowMs(), clock.nowMs() + 20 * HOUR)

      const forA = listAgendaNoveltiesOp(db, a, clock)
      expect(forA.items.map((i) => [i.appointmentId, i.kind])).toEqual([['apt1', 'rescheduled']])
      expect(forA.items[0]!.previousStartsAt).not.toBeNull()

      clock.advance(1000)
      markAgendaSeenOp(db, a, { appointmentId: 'apt1' }, clock)
      expect(listAgendaNoveltiesOp(db, a, clock).count).toBe(0)
      expect(listAgendaNoveltiesOp(db, b, clock).count).toBe(1)

      // Nova mudança da cliente no mesmo horário volta a ser Novo para A.
      clock.advance(1000)
      insertEvent(db, 'apt1', 'cancelled', CLIENT_WEB_ACTOR, clock.nowMs())
      expect(listAgendaNoveltiesOp(db, a, clock).items[0]!.kind).toBe('cancelled')

      clock.advance(1000)
      markAgendaSeenOp(db, b, { all: true }, clock)
      expect(listAgendaNoveltiesOp(db, b, clock).count).toBe(0)
      expect(listAgendaNoveltiesOp(db, a, clock).count).toBe(1)
    } finally {
      close()
    }
  })

  it('caller sem membro (sistema, cliente) é recusado', () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    try {
      expect(() => listAgendaNoveltiesOp(db, workerCaller(TENANT, CLIENT_WEB_ACTOR), clock)).toThrow()
      expect(() => listAgendaNoveltiesOp(db, workerCaller(TENANT, 'system:x'), clock)).toThrow()
      expect(() => listAgendaNoveltiesOp(db, workerCaller(TENANT), clock)).toThrow()
    } finally {
      close()
    }
  })
})

describe('novidades da agenda — propriedade (modelo de referência)', () => {
  type Model = {
    mark: Map<string, number>
    item: Map<string, Map<string, number>>
    /** último evento da cliente por compromisso */
    lastClient: Map<string, { at: number; op: string }>
    startsAt: Map<string, number>
  }

  function expected(m: Model, user: string, now: number): string[] {
    const mark = m.mark.get(user)
    if (mark === undefined) return []
    const out: { id: string; at: number }[] = []
    for (const [id, ev] of m.lastClient) {
      if (ev.at <= mark) continue
      if (ev.at < now - NOVELTY_WINDOW_MS) continue
      if ((m.startsAt.get(id) ?? 0) < now - NOVELTY_PAST_GRACE_MS) continue
      const seen = m.item.get(user)?.get(id)
      if (seen !== undefined && seen >= ev.at) continue
      out.push({ id, at: ev.at })
    }
    return out.sort((x, y) => y.at - x.at).map((x) => x.id)
  }

  function touchMark(m: Model, user: string, now: number) {
    if (!m.mark.has(user)) m.mark.set(user, now)
  }

  for (let seed = 1; seed <= 25; seed += 1) {
    it(`semente ${seed}: cada evento da cliente é Novo para cada membro até ele o ver`, () => {
      const r = rng(seed)
      const clock = createControllableClock(1_700_000_000_000)
      const { db, close } = bootClinicDb({ clock })
      evSeq = seed * 10_000
      const m: Model = { mark: new Map(), item: new Map(), lastClient: new Map(), startsAt: new Map() }
      const apts: string[] = []
      let nonEmpty = 0
      try {
        for (let step = 0; step < 120; step += 1) {
          clock.advance(1 + Math.floor(r() * 3 * HOUR))
          const now = clock.nowMs()
          const user = MEMBERS[Math.floor(r() * MEMBERS.length)]!
          const caller = workerCaller(TENANT, user)
          const roll = r()
          if (roll < 0.15 || apts.length === 0) {
            const id = `a${seed}_${step}`
            // Alguns no passado, para exercitar a janela.
            const startsAt = now + Math.floor((r() * 10 - 2) * 24 * HOUR)
            insertAppointment(db, id, startsAt, now)
            apts.push(id)
            m.startsAt.set(id, startsAt)
            const client = r() < 0.6
            const actor = client
              ? CLIENT_ORIGIN_ACTORS[Math.floor(r() * CLIENT_ORIGIN_ACTORS.length)]!
              : STAFF
            insertEvent(db, id, 'confirmed', actor, now)
            if (client) m.lastClient.set(id, { at: now, op: 'confirmed' })
          } else if (roll < 0.4) {
            const id = apts[Math.floor(r() * apts.length)]!
            const op = r() < 0.5 ? 'rescheduled' : 'cancelled'
            const client = r() < 0.6
            insertEvent(db, id, op, client ? CLIENT_WEB_ACTOR : STAFF, now)
            if (client) m.lastClient.set(id, { at: now, op })
          } else if (roll < 0.55) {
            markAgendaSeenOp(db, caller, { all: true }, clock)
            m.mark.set(user, now)
            m.item.set(user, new Map([...(m.item.get(user) ?? new Map())].filter(([, at]) => at > now)))
          } else if (roll < 0.7) {
            const id = apts[Math.floor(r() * apts.length)]!
            markAgendaSeenOp(db, caller, { appointmentId: id }, clock)
            touchMark(m, user, now)
            const items = m.item.get(user) ?? new Map<string, number>()
            items.set(id, now)
            m.item.set(user, items)
          } else if (roll < 0.73) {
            forgetMemberAgendaSeen(db, TENANT, user)
            m.mark.delete(user)
            m.item.delete(user)
          }

          for (const u of MEMBERS) {
            const got = listAgendaNoveltiesOp(db, workerCaller(TENANT, u), clock)
            touchMark(m, u, now)
            expect(got.items.map((i) => i.appointmentId), `passo ${step}, ${u}`).toEqual(
              expected(m, u, now),
            )
            expect(got.count).toBe(got.items.length)
            if (got.count > 0) nonEmpty += 1
            for (const it of got.items) {
              const last = m.lastClient.get(it.appointmentId)!
              expect(it.occurredAt).toBe(last.at)
            }
          }
        }
        // A propriedade só prova algo se as sequências produzirem novidades.
        expect(nonEmpty).toBeGreaterThan(0)
      } finally {
        close()
      }
    })
  }

  it('revogar apaga as marcas do membro', () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    try {
      const a = workerCaller(TENANT, MEMBERS[0])
      listAgendaNoveltiesOp(db, a, clock)
      markAgendaSeenOp(db, a, { appointmentId: 'x' }, clock)
      forgetMemberAgendaSeen(db, TENANT, MEMBERS[0])
      const left = db.get<{ n: number }>(
        `SELECT (SELECT COUNT(*) FROM agenda_seen_marks WHERE clerk_user_id = ?)
              + (SELECT COUNT(*) FROM agenda_seen_items WHERE clerk_user_id = ?) AS n`,
        MEMBERS[0],
        MEMBERS[0],
      )
      expect(left?.n).toBe(0)
    } finally {
      close()
    }
  })
})
