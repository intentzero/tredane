import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { workerCaller } from '../envelopes'
import { newId } from '../ids'
import { ingestContactMessage } from '../operations'
import { zonedCivilToUtc } from '../scheduling/timezone'
import { bootClinicDb } from '../test-db'
import { usageMonthWindows } from '../../ops/usage-months'
import { monthlyVolume } from './monthly-volume'

const TZ = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12) => zonedCivilToUtc(TZ, y, m, d, h, 0, 0)

describe('volume da clínica por mês (DEC-269)', () => {
  it('conta conversas com mensagem da cliente e marcações confirmadas no mês em que nasceram', () => {
    const clock = createControllableClock(at(2026, 11, 30, 23))
    const { db, close } = bootClinicDb({ clock })
    try {
      const tenantId = 'clinic-demo-volume'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      let evt = 0
      const ingest = (waId: string) =>
        ingestContactMessage(db, caller, { providerEventKey: `wa:evt:vol-${++evt}`, channel: 'whatsapp', address: waId, displayName: 'Cliente Fictícia', body: 'Oi' }, clock)
      // Novembro: duas clientes, uma delas com duas mensagens.
      ingest('5511999990201')
      ingest('5511999990201')
      ingest('5511999990202')
      const appt = (createdAt: number, status: 'confirmed' | 'cancelled') =>
        db.run(
          `INSERT INTO appointments (id, tenant_id, service_id, professional_id, starts_at, ends_at, status, created_at)
           VALUES (?, ?, 'svc', 'pro', ?, ?, ?, ?)`,
          newId('apt'),
          tenantId,
          createdAt + 86_400_000,
          createdAt + 90_000_000,
          status,
          createdAt,
        )
      appt(at(2026, 11, 10), 'confirmed')
      appt(at(2026, 11, 11), 'cancelled')
      // Dezembro: a primeira cliente volta; uma marcação nova.
      clock.set(at(2026, 12, 2))
      ingest('5511999990201')
      appt(at(2026, 12, 2), 'confirmed')

      expect(monthlyVolume(db, tenantId, usageMonthWindows(clock.nowMs()))).toEqual([
        { month: '2026-11', messages: 3, conversations: 2, bookings: 1 },
        { month: '2026-12', messages: 1, conversations: 1, bookings: 1 },
      ])
      // Outra clínica no mesmo SQLite não entra na conta.
      expect(monthlyVolume(db, 'clinic-demo-outra', usageMonthWindows(clock.nowMs()))[0]).toEqual({
        month: '2026-11',
        messages: 0,
        conversations: 0,
        bookings: 0,
      })
    } finally {
      close()
    }
  })
})
