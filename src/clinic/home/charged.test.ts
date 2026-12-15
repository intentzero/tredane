/**
 * DEC-326 (6)(vi): o valor cobrado registrado entra no faturamento estimado no lugar do preço do
 * cadastro e conta-se à parte; quem não é a responsável não recebe nem a contagem.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { workerCaller } from '../envelopes'
import { newId } from '../ids'
import { setAppointmentChargedOp } from '../scheduling/attendance'
import { clinicDayBounds } from '../scheduling/timezone'
import { bootClinicDb } from '../test-db'
import { withoutHomeMoney, homeSummaryOp } from './summary'

const TZ = 'America/Sao_Paulo'
const H = 60 * 60_000

describe('valor cobrado no faturamento (DEC-326 (6)(vi))', () => {
  it('usa o valor cobrado quando há, o preço do cadastro quando não', () => {
    const today = clinicDayBounds(TZ, '2026-12-11').dayStartsAt
    const clock = createControllableClock(today + 18 * H)
    const { db, close } = bootClinicDb({ clock })
    try {
      const tenantId = 'clinic-demo-charged'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = clock.nowMs()
      homeSummaryOp(db, caller, clock)
      db.run(
        `INSERT INTO services (id, tenant_id, name, duration_minutes, price_cents, created_at, updated_at)
         VALUES ('svc', ?, 'Limpeza', 60, 15000, ?, ?)`,
        tenantId,
        now,
        now,
      )
      const appt = (h: number) => {
        const id = newId('apt')
        db.run(
          `INSERT INTO appointments (id, tenant_id, service_id, professional_id,
             starts_at, ends_at, status, created_at, attendance)
           VALUES (?, ?, 'svc', 'pro', ?, ?, 'confirmed', ?, 'arrived')`,
          id, tenantId, today + h * H, today + (h + 1) * H, now,
        )
        return id
      }
      const a = appt(9)
      appt(11)
      setAppointmentChargedOp(db, caller, { appointmentId: a, chargedCents: 12000 }, clock)

      const s = homeSummaryOp(db, caller, clock)
      const w = s.indicators.windows.at(-1)!
      expect(w.revenueCents).toBe(12000 + 15000)
      expect(w.arrivedCharged).toBe(1)
      expect(withoutHomeMoney(s).indicators.windows.at(-1)!.arrivedCharged).toBeNull()

      setAppointmentChargedOp(db, caller, { appointmentId: a, chargedCents: null }, clock)
      expect(homeSummaryOp(db, caller, clock).indicators.windows.at(-1)!.revenueCents).toBe(30000)
    } finally {
      close()
    }
  })
})
