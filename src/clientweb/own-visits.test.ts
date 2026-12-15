import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import { workerCaller } from '../clinic'
import { bootClinicDb } from '../clinic/test-db'
import { setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../clinic/config'
import { confirmAppointmentOp, zonedCivilToUtc } from '../clinic/scheduling'
import { pickClientWebSlots, type PickRequest } from './pick'
import { nextToOwnVisit, overlapsOwnVisit, OWN_NEXT_TO_MAX_GAP_MINUTES, type OwnVisit } from './own-visits'

const TENANT = 'clinic-demo-a'
const TZ = 'America/Sao_Paulo'
/** Segunda 08/01/2024, hora de Brasília. */
const at = (h: number, m = 0) => zonedCivilToUtc(TZ, 2024, 1, 8, h, m)
const MIN = 60_000

describe('visitas da própria cliente (DEC-334 (B)): regras puras', () => {
  const dep: OwnVisit = { startsAt: at(10), endsAt: at(10, 45), serviceName: 'Depilação' }

  it('qualquer sobreposição, de qualquer duração, recusa a hora; encostar não é sobrepor', () => {
    for (let start = at(8); start <= at(12); start += 15 * MIN) {
      for (const minutes of [15, 30, 60, 90]) {
        const end = start + minutes * MIN
        expect(overlapsOwnVisit(start, minutes, [dep])).toBe(start < dep.endsAt && end > dep.startsAt)
      }
    }
    expect(overlapsOwnVisit(at(10, 45), 60, [dep])).toBe(false)
    expect(overlapsOwnVisit(at(9), 60, [dep])).toBe(false)
  })

  it('«seguido» é antes ou depois até ao intervalo máximo; empate prefere «depois»', () => {
    expect(nextToOwnVisit(at(10, 45), 60, [dep])).toMatchObject({ side: 'after', gapMinutes: 0, serviceName: 'Depilação' })
    expect(nextToOwnVisit(at(9), 60, [dep])).toMatchObject({ side: 'before', gapMinutes: 0 })
    expect(nextToOwnVisit(at(11, 15), 60, [dep])).toMatchObject({ side: 'after', gapMinutes: OWN_NEXT_TO_MAX_GAP_MINUTES })
    expect(nextToOwnVisit(at(11, 30), 60, [dep])).toBeNull()
    expect(nextToOwnVisit(at(8, 30), 60, [dep])).toMatchObject({ side: 'before', gapMinutes: 30 })
    expect(nextToOwnVisit(at(8, 15), 60, [dep])).toBeNull()
    // Entre duas visitas a 30 min de distância: igual de cada lado, fica «depois».
    const mass: OwnVisit = { startsAt: at(12), endsAt: at(13), serviceName: 'Massagem' }
    expect(nextToOwnVisit(at(11), 30, [dep, mass])).toMatchObject({ side: 'after', serviceName: 'Depilação' })
  })
})

/** Depilação 45 min só com a Gi e Massagem 60 min só com a Paula; expediente 09–18. */
function seed() {
  const clock = createControllableClock(at(8))
  const { db, close } = bootClinicDb({ clock })
  const caller = workerCaller(TENANT, 'user_synth_owner_a')
  const room = upsertResourceOp(db, caller, { kind: 'room', name: 'Sala 1', capacity: 2 }, clock)
  const week = [1, 2].map((d) => ({ dayOfWeek: d, startMinute: 9 * 60, endMinute: 18 * 60 }))
  setWeeklyWindowsOp(db, caller, { resourceId: room.id, windows: week }, clock)
  const gi = upsertResourceOp(db, caller, { kind: 'professional', name: 'Gi', homeRoomId: room.id }, clock)
  const paula = upsertResourceOp(db, caller, { kind: 'professional', name: 'Paula', homeRoomId: room.id }, clock)
  for (const p of [gi, paula]) setWeeklyWindowsOp(db, caller, { resourceId: p.id, windows: week }, clock)
  const dep = upsertServiceOp(
    db,
    caller,
    { name: 'Depilação', durationMinutes: 45, bufferMinutes: 0, professionalIds: [gi.id], roomRequirement: { mode: 'none' } },
    clock,
  )
  const mass = upsertServiceOp(
    db,
    caller,
    { name: 'Massagem', durationMinutes: 60, bufferMinutes: 0, professionalIds: [paula.id], roomRequirement: { mode: 'none' } },
    clock,
  )
  db.run(`UPDATE clinic_settings SET booking_lead_minutes = 0 WHERE id = 1`)
  for (const [id, wa] of [
    ['ct_bruna', '5511900000001'],
    ['ct_outra', '5511900000002'],
  ] as const) {
    db.run(
      `INSERT INTO contacts (id, tenant_id, wa_id, display_name, created_at) VALUES (?, ?, ?, 'Contato fictício', ?)`,
      id,
      TENANT,
      wa,
      clock.nowMs(),
    )
  }
  let n = 0
  const book = (serviceId: string, proId: string, startsAt: number, contactId: string) => {
    const r = confirmAppointmentOp(
      db,
      caller,
      {
        clientRequestId: `req-${(n += 1)}`,
        serviceId,
        professionalId: proId,
        startsAt,
        durationMinutesOverride: null,
        actorClerkUserId: 'user_synth_owner_a',
        applyBookingLead: false,
      },
      clock,
    )
    db.run(`UPDATE appointments SET contact_id = ? WHERE tenant_id = ? AND starts_at = ? AND service_id = ?`, contactId, TENANT, startsAt, serviceId)
    return r
  }
  return { db, close, clock, gi, paula, dep, mass, book }
}

type Seed = ReturnType<typeof seed>
const pickMassagem = (s: Seed, req: PickRequest, contactId: string | null = 'ct_bruna') =>
  pickClientWebSlots(s.db, TENANT, s.clock, { serviceId: s.mass.id, variantIds: [], contactId, ...req })

describe('pickClientWebSlots com as visitas da cliente (DEC-334 (B))', () => {
  it('depois de marcar a depilação às 10:00, a massagem oferece primeiro 10:45 e 09:00, com o rótulo', () => {
    const s = seed()
    try {
      s.book(s.dep.id, s.gi.id, at(10), 'ct_bruna')
      const r = pickMassagem(s, { when: { date: '2024-01-08' } })
      if (!r.ok) throw new Error(r.error)
      expect(r.slots.find((x) => x.time === '10:45')?.nextTo).toEqual({ side: 'after', gapMinutes: 0, serviceName: 'Depilação' })
      expect(r.slots.find((x) => x.time === '09:00')?.nextTo).toEqual({ side: 'before', gapMinutes: 0, serviceName: 'Depilação' })
    } finally {
      s.close()
    }
  })

  it('nenhuma hora sugerida, da fila, de «Outra hora?» ou «próximo livre» se sobrepõe à visita dela', () => {
    const s = seed()
    try {
      s.book(s.dep.id, s.gi.id, at(10), 'ct_bruna')
      const clash = (time: string) => {
        const [h, m] = time.split(':').map(Number) as [number, number]
        return overlapsOwnVisit(at(h, m), 60, [{ startsAt: at(10), endsAt: at(10, 45), serviceName: 'Depilação' }])
      }
      for (const when of [{ date: '2024-01-08' }, { date: '2024-01-08', dayPart: 'manha' as const }]) {
        for (const askTime of ['09:30', '10:00', '10:15', '10:30']) {
          const r = pickMassagem(s, { when, askTime })
          if (!r.ok) throw new Error(r.error)
          for (const x of [...r.slots, ...r.rail, ...(r.ask ? [r.ask.slot] : [])]) expect(clash(x.time), x.time).toBe(false)
        }
      }
      // Sem a cliente (laboratório, testes antigos), nada muda: a Paula está livre às 10:00.
      const anon = pickMassagem(s, { when: { date: '2024-01-08' }, askTime: '10:00' }, null)
      expect(anon.ok && anon.ask).toEqual({ slot: expect.objectContaining({ time: '10:00' }), exact: true })
    } finally {
      s.close()
    }
  })

  it('a marcação de outra cliente não dá rótulo nem tira horas', () => {
    const s = seed()
    try {
      s.book(s.dep.id, s.gi.id, at(10), 'ct_outra')
      const r = pickMassagem(s, { when: { date: '2024-01-08' }, askTime: '10:00' })
      if (!r.ok) throw new Error(r.error)
      expect(r.slots.every((x) => x.nextTo === undefined)).toBe(true)
      expect(r.ask).toEqual({ slot: expect.objectContaining({ time: '10:00' }), exact: true })
    } finally {
      s.close()
    }
  })

  it('o horário com o Pix do sinal por pagar conta como visita dela; expirado deixa de contar', () => {
    const s = seed()
    try {
      const expiresAt = s.clock.nowMs() + 30 * MIN
      s.db.run(
        `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference, amount_cents, status, expires_at,
           service_id, created_at, updated_at, contact_id, professional_id, starts_at, ends_at)
         VALUES ('pix_1', ?, 'acc', 'woovi', 'ref', 3000, 'awaiting_payment', ?, ?, ?, ?, 'ct_bruna', ?, ?, ?)`,
        TENANT,
        expiresAt,
        s.dep.id,
        s.clock.nowMs(),
        s.clock.nowMs(),
        s.gi.id,
        at(14),
        at(14, 45),
      )
      const r = pickMassagem(s, { when: { date: '2024-01-08', dayPart: 'tarde' } })
      expect(r.ok && r.slots.find((x) => x.time === '14:45')?.nextTo).toMatchObject({ side: 'after', serviceName: 'Depilação' })
      s.clock.set(expiresAt + 1)
      const later = pickMassagem(s, { when: { date: '2024-01-08', dayPart: 'tarde' } })
      expect(later.ok && later.slots.every((x) => x.nextTo === undefined)).toBe(true)
    } finally {
      s.close()
    }
  })

  it('o pedido de marcação aberto à equipe conta como visita dela; desistido deixa de contar', () => {
    const s = seed()
    try {
      s.db.run(
        `INSERT INTO client_web_requests (id, tenant_id, contact_id, conversation_id, kind, state, service_id, service_name,
           starts_at, ends_at, created_at, updated_at)
         VALUES ('req_1', ?, 'ct_bruna', 'cnv_1', 'book', 'open', ?, 'Depilação', ?, ?, ?, ?)`,
        TENANT,
        s.dep.id,
        at(10),
        at(10, 45),
        s.clock.nowMs(),
        s.clock.nowMs(),
      )
      const r = pickMassagem(s, { when: { date: '2024-01-08' }, askTime: '10:00' })
      if (!r.ok) throw new Error(r.error)
      expect(r.slots.find((x) => x.time === '10:45')?.nextTo).toMatchObject({ side: 'after', serviceName: 'Depilação' })
      expect(r.ask?.slot.time).not.toBe('10:00')
      s.db.run(`UPDATE client_web_requests SET state = 'withdrawn' WHERE id = 'req_1'`)
      const later = pickMassagem(s, { when: { date: '2024-01-08' }, askTime: '10:00' })
      expect(later.ok && later.ask).toEqual({ slot: expect.objectContaining({ time: '10:00' }), exact: true })
    } finally {
      s.close()
    }
  })

  it('a hora pedida continua a sair, mesmo com horas coladas à visita dela', () => {
    const s = seed()
    try {
      s.book(s.dep.id, s.gi.id, at(10), 'ct_bruna')
      const r = pickMassagem(s, { when: { date: '2024-01-08' }, requestedTime: '16:00' })
      if (!r.ok) throw new Error(r.error)
      expect(r.slots.map((x) => x.time)).toContain('16:00')
      expect(r.slots.map((x) => x.time)).toContain('10:45')
      expect(r.slots).toHaveLength(3)
    } finally {
      s.close()
    }
  })
})
