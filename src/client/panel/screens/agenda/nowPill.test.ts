import { describe, expect, it } from 'vitest'
import { DAY_TEAM_RULER, WEEK_GRID_RULER, hoursUnderNowPill, type RulerGeometry } from './nowPill'

const HOURS = Array.from({ length: 13 }, (_, i) => 8 + i) // 08:00 a 20:00

/** Retângulos do rótulo e da pílula, em píxeis absolutos, para conferir a regra por força bruta. */
function overlaps(h: number, nowMin: number, geo: RulerGeometry): boolean {
  const gap = geo.gap ?? 4
  const labelFrom = h * 60 * geo.pxPerMin + geo.label.from
  const labelTo = h * 60 * geo.pxPerMin + geo.label.to
  const pillFrom = nowMin * geo.pxPerMin - geo.pillHalf - gap
  const pillTo = nowMin * geo.pxPerMin + geo.pillHalf + gap
  return labelFrom < pillTo && labelTo > pillFrom
}

describe('pílula de «agora» na régua das horas', () => {
  it('nenhum rótulo visível toca a pílula, em qualquer minuto e largura de hora', () => {
    const rulers = [
      ...[60, 72, 96, 120, 160].map((w) => ({ ...DAY_TEAM_RULER, pxPerMin: w / 60 })),
      ...[44, 56, 72].map((hh) => ({ ...WEEK_GRID_RULER, pxPerMin: hh / 60 })),
    ]
    for (const geo of rulers) {
      for (let nowMin = 8 * 60; nowMin <= 20 * 60; nowMin++) {
        const hidden = hoursUnderNowPill(HOURS, nowMin, geo)
        for (const h of HOURS) expect(hidden.has(h)).toBe(overlaps(h, nowMin, geo))
      }
    }
  })

  it('esconde só a hora tapada e deixa as outras', () => {
    const geo = { ...DAY_TEAM_RULER, pxPerMin: 96 / 60 }
    expect([...hoursUnderNowPill(HOURS, 8 * 60 + 5, geo)]).toEqual([8])
    expect([...hoursUnderNowPill(HOURS, 8 * 60 + 30, { ...geo, pxPerMin: 160 / 60 })]).toEqual([])
    expect([...hoursUnderNowPill(HOURS, 8 * 60 + 58, geo)]).toEqual([9])
  })

  it('sem «agora» à vista, escreve todas as horas', () => {
    expect(hoursUnderNowPill(HOURS, null, { ...WEEK_GRID_RULER, pxPerMin: 1 }).size).toBe(0)
  })
})
