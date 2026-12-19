/**
 * DEC-369 — horário diferente numa data. Prova que a data vale em todos os leitores (oferta de
 * horários, resposta do horário) e que gravar nunca desmarca.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { buildOpeningHoursReply } from '../ai/opening-hours-reply'
import { workerCaller } from '../index'
import { queryAvailabilityOp, zonedCivilToUtc } from '../scheduling'
import { bootClinicDb } from '../test-db'
import { insertSyntheticAppointment } from './appointments'
import { listDateHours } from './date-hours'
import { setDateHoursOp, setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from './index'
import { CLINIC_SCOPE_ID } from './types'
import { loadWorkingHours } from './working-hours'

const TZ = 'America/Sao_Paulo'
const TENANT = 'clinic-demo-a'
/** Seg 16/11/2026, 11:00 em São Paulo. */
const NOW = Date.UTC(2026, 10, 16, 14, 0)
const SUNDAY = '2026-11-22'
const TUESDAY = '2026-11-17'
const at = (date: string, h: number, m = 0) => {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number]
  return zonedCivilToUtc(TZ, y, mo, d, h, m)
}
const weekdays = (startH: number, endH: number, days = [1, 2, 3, 4, 5]) =>
  days.map((d) => ({ dayOfWeek: d, startMinute: startH * 60, endMinute: endH * 60 }))

function seed() {
  const clock = createControllableClock(NOW)
  const boot = bootClinicDb({ clock })
  const caller = workerCaller(TENANT, 'user_synth_owner_a')
  setWeeklyWindowsOp(boot.db, caller, { resourceId: CLINIC_SCOPE_ID, windows: weekdays(9, 18) }, clock)
  const pro = (name: string, extra: Record<string, unknown> = {}) =>
    upsertResourceOp(boot.db, caller, { kind: 'professional', name, ...extra }, clock)
  const service = (ids: string[]) =>
    upsertServiceOp(
      boot.db,
      caller,
      { name: 'Limpeza', durationMinutes: 60, bufferMinutes: 0, professionalIds: ids, roomRequirement: { mode: 'none' } },
      clock,
    )
  const slotsAt = (serviceId: string, date: string) =>
    queryAvailabilityOp(boot.db, caller, { serviceId, date }, clock).slots
  return { ...boot, clock, caller, pro, service, slotsAt }
}

describe('horário diferente numa data (DEC-369)', () => {
  it('a clínica abre num domingo: quem segue a clínica atende nesse dia e só nesse', () => {
    const s = seed()
    try {
      const ana = s.pro('Ana')
      expect(ana.hoursMode).toBe('clinic')
      const svc = s.service([ana.id])
      expect(s.slotsAt(svc.id, SUNDAY)).toEqual([])

      const out = setDateHoursOp(
        s.db,
        s.caller,
        { resourceId: CLINIC_SCOPE_ID, civilDate: SUNDAY, windows: [{ startMinute: 540, endMinute: 780 }] },
        s.clock,
      )
      expect(out.saved).toBe(true)
      expect(out.nobodyAttends).toBe(false)

      const sunday = s.slotsAt(svc.id, SUNDAY)
      expect(sunday.map((x) => x.startsAt)).toContain(at(SUNDAY, 9))
      expect(sunday.map((x) => x.startsAt)).toContain(at(SUNDAY, 12))
      expect(sunday.map((x) => x.startsAt)).not.toContain(at(SUNDAY, 13))
      // O domingo seguinte continua fechado.
      expect(s.slotsAt(svc.id, '2026-11-29')).toEqual([])
      expect(loadWorkingHours(s.db, TENANT).dayWindows(ana.id, SUNDAY)).toEqual([
        { startMinute: 540, endMinute: 780 },
      ])
    } finally {
      s.close()
    }
  })

  it('a resposta do horário diz a semana e as datas especiais dos próximos 7 dias', () => {
    const s = seed()
    try {
      s.pro('Ana')
      setDateHoursOp(
        s.db,
        s.caller,
        { resourceId: CLINIC_SCOPE_ID, civilDate: SUNDAY, windows: [{ startMinute: 540, endMinute: 780 }] },
        s.clock,
      )
      // Fora dos 7 dias: não aparece.
      setDateHoursOp(
        s.db,
        s.caller,
        { resourceId: CLINIC_SCOPE_ID, civilDate: '2026-12-06', windows: [{ startMinute: 600, endMinute: 720 }] },
        s.clock,
      )
      const general = buildOpeningHoursReply(s.db, TENANT, s.clock, 'qual o horário de funcionamento?', 'cnv_dh')
      expect(general).toMatch(/segunda: 9h às 18h/)
      expect(general).toMatch(/Horário especial:\s*domingo, 22\/11: 9h às 13h/)
      expect(general).not.toMatch(/06\/12/)

      const asked = buildOpeningHoursReply(s.db, TENANT, s.clock, 'vocês atendem no domingo?', 'cnv_dh')
      expect(asked).toMatch(/das 9h às 13h|9h às 13h/)
    } finally {
      s.close()
    }
  })

  it('cortar as horas de um dia avisa as marcações que ficam fora e não as desmarca', () => {
    const s = seed()
    try {
      const ana = s.pro('Ana')
      const svc = s.service([ana.id])
      const late = insertSyntheticAppointment(
        s.db,
        TENANT,
        { serviceId: svc.id, professionalId: ana.id, startsAt: at(TUESDAY, 15), endsAt: at(TUESDAY, 16) },
        s.clock,
      )
      insertSyntheticAppointment(
        s.db,
        TENANT,
        { serviceId: svc.id, professionalId: ana.id, startsAt: at(TUESDAY, 10), endsAt: at(TUESDAY, 11) },
        s.clock,
      )
      const input = {
        resourceId: CLINIC_SCOPE_ID,
        civilDate: TUESDAY,
        windows: [{ startMinute: 540, endMinute: 720 }],
      }

      const preview = setDateHoursOp(s.db, s.caller, { ...input, dryRun: true }, s.clock)
      expect(preview.saved).toBe(false)
      expect(preview.appointmentsOutside.map((a) => a.id)).toEqual([late.id])
      expect(listDateHours(s.db, TENANT, TUESDAY)).toEqual([])

      const saved = setDateHoursOp(s.db, s.caller, input, s.clock)
      expect(saved.appointmentsOutside.map((a) => a.id)).toEqual([late.id])
      const still = s.db.get<{ status: string }>(
        `SELECT status FROM appointments WHERE tenant_id = ? AND id = ?`,
        TENANT,
        late.id,
      )
      expect(still?.status).toBe('confirmed')
      expect(s.slotsAt(svc.id, TUESDAY).some((x) => x.startsAt >= at(TUESDAY, 12))).toBe(false)

      // Sem janelas a data volta ao horário semanal.
      const cleared = setDateHoursOp(s.db, s.caller, { ...input, windows: [] }, s.clock)
      expect(cleared.windows).toEqual([])
      expect(s.slotsAt(svc.id, TUESDAY).some((x) => x.startsAt === at(TUESDAY, 14))).toBe(true)
    } finally {
      s.close()
    }
  })

  it('a profissional com horário próprio tem as suas datas; quem segue a clínica não', () => {
    const s = seed()
    try {
      const livia = s.pro('Lívia', { hoursMode: 'own' })
      setWeeklyWindowsOp(s.db, s.caller, { resourceId: livia.id, windows: weekdays(10, 19, [2, 3, 4, 5, 6]) }, s.clock)
      const ana = s.pro('Ana')
      const svc = s.service([livia.id, ana.id])

      setDateHoursOp(
        s.db,
        s.caller,
        { resourceId: livia.id, civilDate: SUNDAY, windows: [{ startMinute: 600, endMinute: 840 }] },
        s.clock,
      )
      const sunday = s.slotsAt(svc.id, SUNDAY)
      expect(sunday.length).toBeGreaterThan(0)
      expect(sunday.every((x) => x.professionalId === livia.id)).toBe(true)

      expect(() =>
        setDateHoursOp(
          s.db,
          s.caller,
          { resourceId: ana.id, civilDate: SUNDAY, windows: [{ startMinute: 600, endMinute: 840 }] },
          s.clock,
        ),
      ).toThrow(/segue o horário da clínica/)
    } finally {
      s.close()
    }
  })

  it('avisa quando a clínica abre e ninguém da equipe atende nesse dia', () => {
    const s = seed()
    try {
      const livia = s.pro('Lívia', { hoursMode: 'own' })
      setWeeklyWindowsOp(s.db, s.caller, { resourceId: livia.id, windows: weekdays(10, 19) }, s.clock)
      const sunday = { resourceId: CLINIC_SCOPE_ID, civilDate: SUNDAY, windows: [{ startMinute: 540, endMinute: 780 }] }
      expect(setDateHoursOp(s.db, s.caller, { ...sunday, dryRun: true }, s.clock).nobodyAttends).toBe(true)

      s.pro('Ana')
      expect(setDateHoursOp(s.db, s.caller, { ...sunday, dryRun: true }, s.clock).nobodyAttends).toBe(false)
    } finally {
      s.close()
    }
  })

  it('recusa um dia passado e faixas sobrepostas', () => {
    const s = seed()
    try {
      expect(() =>
        setDateHoursOp(
          s.db,
          s.caller,
          { resourceId: CLINIC_SCOPE_ID, civilDate: '2026-11-15', windows: [{ startMinute: 540, endMinute: 600 }] },
          s.clock,
        ),
      ).toThrow(/já passou/)
      expect(() =>
        setDateHoursOp(
          s.db,
          s.caller,
          {
            resourceId: CLINIC_SCOPE_ID,
            civilDate: SUNDAY,
            windows: [
              { startMinute: 540, endMinute: 720 },
              { startMinute: 690, endMinute: 780 },
            ],
          },
          s.clock,
        ),
      ).toThrow(/sobrepostas/)
    } finally {
      s.close()
    }
  })
})
