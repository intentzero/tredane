/**
 * Histórico da ocupação (DEC-326 (6)(iv)): grava os dias que fecharam e devolve a ocupação
 * de cada janela de sete dias só com o que foi gravado.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../config'
import { workerCaller } from '../index'
import { confirmAppointmentOp, zonedCivilToUtc } from '../scheduling'
import { bootClinicDb } from '../test-db'
import { homeSummaryOp } from './summary'
import { occupancyByWindow, recordClosedDays } from './occupancy'

const TZ = 'America/Sao_Paulo'
const TENANT = 'clinic-demo-a'
// Novembro de 2026: 9 é segunda.
const at = (day: number, h: number) => zonedCivilToUtc(TZ, 2026, 11, day, h, 0)

function seed(now: number) {
  const clock = createControllableClock(now)
  const boot = bootClinicDb({ clock })
  const caller = workerCaller(TENANT, 'user_synth_owner_a')
  const pro = upsertResourceOp(boot.db, caller, { kind: 'professional', name: 'Gi' }, clock)
  // Segunda a sexta, 9h às 17h (8 h = 480 min).
  const windows = [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, startMinute: 9 * 60, endMinute: 17 * 60 }))
  setWeeklyWindowsOp(boot.db, caller, { resourceId: pro.id, windows }, clock)
  const svc = upsertServiceOp(
    boot.db,
    caller,
    { name: 'Limpeza', durationMinutes: 120, bufferMinutes: 0, professionalIds: [pro.id], roomRequirement: { mode: 'none' } },
    clock,
  )
  const book = (startsAt: number, id: string) =>
    confirmAppointmentOp(
      boot.db,
      caller,
      { clientRequestId: id, serviceId: svc.id, professionalId: pro.id, startsAt, actorClerkUserId: 'user_synth_owner_a' },
      clock,
    )
  return { ...boot, clock, caller, book }
}

const rows = (db: ReturnType<typeof seed>['db']) =>
  db.all<{ day: string; open_minutes: number; busy_minutes: number }>(
    `SELECT day, open_minutes, busy_minutes FROM daily_occupancy WHERE tenant_id = ? ORDER BY day`,
    TENANT,
  )

describe('histórico da ocupação (DEC-326 (6)(iv))', () => {
  it('na primeira vez grava só ontem; não recupera o passado', () => {
    const s = seed(at(8, 8))
    try {
      s.book(at(10, 9), 'a1')
      s.clock.set(at(11, 8))
      expect(recordClosedDays(s.db, TENANT, TZ, '2026-11-11', s.clock)).toEqual(['2026-11-10'])
      expect(rows(s.db)).toEqual([{ day: '2026-11-10', open_minutes: 480, busy_minutes: 120 }])
    } finally {
      s.close()
    }
  })

  it('depois grava os dias que faltam desde o último, uma vez cada', () => {
    const s = seed(at(8, 8))
    try {
      s.clock.set(at(10, 8))
      recordClosedDays(s.db, TENANT, TZ, '2026-11-10', s.clock)
      s.book(at(12, 13), 'a2')
      s.clock.set(at(14, 8))
      expect(recordClosedDays(s.db, TENANT, TZ, '2026-11-14', s.clock)).toEqual([
        '2026-11-10',
        '2026-11-11',
        '2026-11-12',
        '2026-11-13',
      ])
      expect(recordClosedDays(s.db, TENANT, TZ, '2026-11-14', s.clock)).toEqual([])
      expect(rows(s.db).map((r) => [r.day, r.busy_minutes])).toEqual([
        ['2026-11-09', 0],
        ['2026-11-10', 0],
        ['2026-11-11', 0],
        ['2026-11-12', 120],
        ['2026-11-13', 0],
      ])
    } finally {
      s.close()
    }
  })

  it('a ocupação de cada janela soma só os dias gravados; janela sem dias fica sem valor', () => {
    const s = seed(at(8, 8))
    try {
      s.db.run(
        `INSERT INTO daily_occupancy (tenant_id, day, open_minutes, busy_minutes, recorded_at)
         VALUES (?, '2026-11-09', 480, 240, 1), (?, '2026-11-10', 480, 0, 1), (?, '2026-11-16', 480, 480, 1)`,
        TENANT,
        TENANT,
        TENANT,
      )
      expect(occupancyByWindow(s.db, TENANT, ['2026-11-02', '2026-11-09', '2026-11-16'], '2026-11-22')).toEqual([
        null,
        25,
        100,
      ])
    } finally {
      s.close()
    }
  })

  it('ler o Início grava os dias fechados e devolve a ocupação nas janelas', () => {
    const s = seed(at(9, 8))
    try {
      s.book(at(9, 9), 'a3')
      s.book(at(9, 13), 'a4')
      s.clock.set(at(10, 8))
      const home = homeSummaryOp(s.db, s.caller, s.clock)
      expect(rows(s.db)).toEqual([{ day: '2026-11-09', open_minutes: 480, busy_minutes: 240 }])
      expect(home.indicators.windows.at(-1)?.occupancyPct).toBe(50)
      expect(home.indicators.windows[0]?.occupancyPct).toBeNull()
    } finally {
      s.close()
    }
  })
})
