import { describe, expect, it } from 'vitest'
import type { WeeklyWindowRow } from './types'
import { civilWeekday, windowsCover, workingHoursFromWeekly } from './working-hours'

const row = (resourceId: string, dayOfWeek: number, startMinute: number, endMinute: number): WeeklyWindowRow => ({
  id: `${resourceId}:${dayOfWeek}:${startMinute}`,
  tenantId: 't',
  resourceId,
  dayOfWeek,
  startMinute,
  endMinute,
})

describe('expediente por data (DEC-369)', () => {
  const hours = workingHoursFromWeekly([
    row('ana', 3, 13 * 60, 18 * 60),
    row('ana', 3, 9 * 60, 12 * 60),
    row('ana', 6, 9 * 60, 13 * 60),
    row('livia', 2, 10 * 60, 19 * 60),
  ])

  it('a data lê o padrão do seu dia da semana, por ordem de início', () => {
    // 2026-12-16 é quarta-feira.
    expect(civilWeekday('2026-12-16')).toBe(3)
    expect(hours.dayWindows('ana', '2026-12-16')).toEqual([
      { startMinute: 540, endMinute: 720 },
      { startMinute: 780, endMinute: 1080 },
    ])
    expect(hours.dayWindows('ana', '2026-12-20')).toEqual([])
    expect(civilWeekday('2026-12-20')).toBe(7)
  })

  it('cada recurso tem o seu expediente', () => {
    expect(hours.dayWindows('livia', '2026-12-15')).toEqual([{ startMinute: 600, endMinute: 1140 }])
    expect(hours.dayWindows('ana', '2026-12-15')).toEqual([])
    expect(hours.dayWindows('ninguem', '2026-12-15')).toEqual([])
    expect(hours.resourceIds().sort()).toEqual(['ana', 'livia'])
    expect(hours.hasHours('ninguem')).toBe(false)
  })

  it('cobrir exige a duração inteira dentro de uma janela', () => {
    const day = hours.dayWindows('ana', '2026-12-16')
    expect(windowsCover(day, 11 * 60, 60)).toBe(true)
    expect(windowsCover(day, 11 * 60 + 15, 60)).toBe(false)
    expect(windowsCover(day, 23 * 60 + 30, 60)).toBe(false)
  })
})
