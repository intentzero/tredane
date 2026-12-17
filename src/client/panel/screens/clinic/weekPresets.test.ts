import { describe, expect, it } from 'vitest'
import { weekHours } from './hubSummary'
import { lunchFits, presetProblem, presetWeek, PRESET_DEFAULT, type PresetInput } from './weekPresets'

const h = (n: number) => n * 60
const p = (over: Partial<PresetInput>): PresetInput => ({ ...PRESET_DEFAULT, ...over })

describe('semanas prontas do horário da clínica', () => {
  it('segunda a sexta, 08–18: cinco dias de 10 h e fim de semana fechado', () => {
    const w = presetWeek(p({}))
    expect(weekHours(w)).toBe(50)
    expect(w[6]).toEqual([])
    expect(w[7]).toEqual([])
    expect(w[1]).toEqual([{ startMinute: h(8), endMinute: h(18) }])
  })

  it('almoço parte o dia em duas faixas, de 12 h a 13 h', () => {
    const w = presetWeek(p({ lunch: true }))
    expect(w[3]).toEqual([
      { startMinute: h(8), endMinute: h(12) },
      { startMinute: h(13), endMinute: h(18) },
    ])
    expect(weekHours(w)).toBe(45)
  })

  it('segunda a sábado com sábado de manhã: o sábado fecha ao meio-dia e sem almoço', () => {
    const w = presetWeek(p({ days: 'weekdays_sat', lunch: true }))
    expect(w[6]).toEqual([{ startMinute: h(8), endMinute: h(12) }])
    expect(w[7]).toEqual([])
  })

  it('segunda a sábado com o sábado inteiro: igual aos outros dias', () => {
    const w = presetWeek(p({ days: 'weekdays_sat', saturdayMorning: false, lunch: true }))
    expect(w[6]).toEqual(w[1])
  })

  it('quem abre à tarde não ganha sábado de manhã vazio nem almoço', () => {
    expect(lunchFits(h(14), h(20))).toBe(false)
    const w = presetWeek(p({ days: 'weekdays_sat', open: h(14), close: h(20), lunch: true }))
    expect(w[1]).toEqual([{ startMinute: h(14), endMinute: h(20) }])
    expect(w[6]).toEqual([])
  })

  it('para qualquer abertura e fecho válidos, nenhuma faixa é vazia ou fora de ordem', () => {
    for (let open = 0; open < 24 * 60; open += 60) {
      for (let close = open + 15; close <= 24 * 60; close += 105) {
        for (const days of ['weekdays', 'weekdays_sat'] as const) {
          for (const lunch of [false, true]) {
            for (const saturdayMorning of [false, true]) {
              const input = { days, open, close, lunch, saturdayMorning }
              expect(presetProblem(input)).toBeNull()
              for (const list of Object.values(presetWeek(input))) {
                for (const [i, win] of list.entries()) {
                  expect(win.endMinute).toBeGreaterThan(win.startMinute)
                  if (i > 0) expect(win.startMinute).toBeGreaterThanOrEqual(list[i - 1]!.endMinute)
                }
              }
            }
          }
        }
      }
    }
  })

  it('recusa fechar antes de abrir', () => {
    expect(presetProblem(p({ open: h(18), close: h(8) }))).toMatch(/depois da de abrir/)
  })
})
