import { describe, expect, it } from 'vitest'
import type { ClinicConfigSnapshot } from '../../api'
import { civilMinuteToEpoch } from '../holds/holdFormat'
import type { WeekDraft } from './clinicHours'
import {
  hourRange,
  nextOpening,
  openLine,
  priceRangeLabel,
  weekHours,
  weekRows,
} from './hubSummary'

const TZ = 'America/Sao_Paulo'
const am = (h: number) => h * 60
const weekday = [
  { startMinute: am(9), endMinute: am(12) },
  { startMinute: am(13), endMinute: am(18) },
]
const WEEK: WeekDraft = {
  1: weekday,
  2: weekday,
  3: weekday,
  4: weekday,
  5: weekday,
  6: [{ startMinute: am(9), endMinute: am(12) }],
  7: [],
}

describe('hubSummary — Quando atende (DEC-275(b))', () => {
  it('agrupa dias seguidos com o mesmo horário', () => {
    expect(weekRows(WEEK).map((r) => r.label)).toEqual(['Seg–Sex', 'Sáb', 'Dom'])
    expect(weekRows(WEEK)[2]!.windows).toEqual([])
  })

  it('conta as horas e fecha a régua em múltiplos de 3 h', () => {
    expect(weekHours(WEEK)).toBe(43)
    const r = hourRange(WEEK)
    expect(r.start).toBe(am(9) - 0)
    expect((r.end - r.start) % 180).toBe(0)
    expect(r.end - r.start).toBeGreaterThanOrEqual(8 * 60)
  })

  it('próxima abertura: sexta à noite abre segunda às 9h; salta o sábado fechado por folga', () => {
    // sexta, 11/12/2026, 20:00 em São Paulo
    const fridayNight = civilMinuteToEpoch('2026-12-11', am(20), TZ)
    const sat = nextOpening(WEEK, fridayNight, TZ)
    expect(sat).toMatchObject({ day: 6, minute: am(9) })
    const block = {
      startsAt: civilMinuteToEpoch('2026-12-12', 0, TZ),
      endsAt: civilMinuteToEpoch('2026-12-13', 0, TZ),
    }
    expect(nextOpening(WEEK, fridayNight, TZ, [block])).toMatchObject({
      day: 1,
      minute: am(9),
    })
    expect(
      nextOpening({ 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] }, fridayNight, TZ),
    ).toBeNull()
  })

  it('linha de estado: aberta, fechada com a próxima abertura, ou sem horário', () => {
    const snapOf = (
      windows: Array<{
        dayOfWeek: number
        startMinute: number
        endMinute: number
      }>,
    ) =>
      ({
        settings: { timezone: TZ },
        readiness: { timezone: TZ },
        weeklyWindows: windows.map((w) => ({ ...w, resourceId: '__clinic__' })),
        blocks: [],
      }) as unknown as ClinicConfigSnapshot
    const all = Object.entries(WEEK).flatMap(([d, list]) =>
      list.map((w) => ({ dayOfWeek: Number(d), ...w })),
    )
    expect(openLine(snapOf(all), civilMinuteToEpoch('2026-12-11', am(10), TZ))).toBe(
      'Aberta agora · fecha às 12:00',
    )
    expect(openLine(snapOf(all), civilMinuteToEpoch('2026-12-11', am(20), TZ))).toBe(
      'Fechada agora · abre sáb., 09:00',
    )
    expect(openLine(snapOf(all), civilMinuteToEpoch('2026-12-11', am(12) + 30, TZ))).toBe(
      'Fechada agora · abre hoje, 13:00',
    )
    expect(openLine(snapOf([]), 0)).toBe('Sem horário da clínica')
  })
})

describe('hubSummary — preços', () => {
  it('conta as opções ativas e ignora serviços inativos', () => {
    const snap = {
      services: [
        { active: true, priceCents: 15000 },
        {
          active: true,
          priceCents: null,
          zones: [
            { active: true, priceCents: 4000 },
            { active: false, priceCents: 100 },
          ],
        },
        { active: false, priceCents: 999999 },
      ],
    } as unknown as ClinicConfigSnapshot
    expect(priceRangeLabel(snap)).toMatch(/^De R\$\s?40,00 a R\$\s?150,00$/)
    expect(priceRangeLabel({ services: [] } as unknown as ClinicConfigSnapshot)).toBeNull()
  })
})
