import { describe, expect, it } from 'vitest'
import { EMPTY_DAY_GESTOS, emptyDayMotif, weekMotifTop } from './emptyDayMotif'

function year(from = '2026-01-01', n = 366): string[] {
  const [y, m, d] = from.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10))
}

describe('DEC-333 — boneco dos dias vazios', () => {
  it('o mesmo dia dá sempre a mesma pose e o mesmo lugar', () => {
    for (const day of year()) expect(emptyDayMotif(day)).toEqual(emptyDayMotif(day))
  })

  it('num ano aparecem todas as poses calmas, lugares no espaço livre e as duas direções', () => {
    const motifs = year().map(emptyDayMotif)
    expect(new Set(motifs.map((m) => m.gesto))).toEqual(new Set(EMPTY_DAY_GESTOS))
    expect(new Set(motifs.map((m) => m.mirrored))).toEqual(new Set([true, false]))
    for (const m of motifs) {
      expect(m.x).toBeGreaterThanOrEqual(0)
      expect(m.x).toBeLessThanOrEqual(1)
      expect(m.y).toBeGreaterThanOrEqual(0)
      expect(m.y).toBeLessThanOrEqual(1)
      expect(m.line.length).toBeGreaterThan(0)
    }
  })

  it('dias seguidos variam: em cada semana do ano, poses e alturas diferentes', () => {
    const days = year()
    for (let i = 0; i + 7 <= days.length; i += 7) {
      const week = days.slice(i, i + 7).map(emptyDayMotif)
      expect(new Set(week.map((m) => m.gesto)).size).toBeGreaterThanOrEqual(2)
      const ys = week.map((m) => m.y)
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.3)
    }
  })

  it('«festejar» nunca entra nos dias vazios (é da fila vazia do Início)', () => {
    expect(EMPTY_DAY_GESTOS).not.toContain('festejar')
  })

  it('na Semana o boneco fica no corpo da grade, nunca toca a linha de «agora» e, em hoje, só no que ainda vem', () => {
    for (const body of [42 * 11, 44 * 11, 72 * 13]) {
      for (const size of [40, 56]) {
        for (const day of year('2026-12-01', 60)) {
          for (let nowTop = 0; nowTop <= body; nowTop += 7) {
            const top = weekMotifTop(day, body, size, nowTop)
            if (top == null) continue
            expect(top).toBeGreaterThanOrEqual(0)
            expect(top + size).toBeLessThanOrEqual(body)
            expect(top >= nowTop + 12 || top + size <= nowTop - 12).toBe(true)
          }
          for (let nowTop = 0; nowTop <= body; nowTop += 11) {
            const top = weekMotifTop(day, body, size, nowTop, true)
            if (top != null) expect(top).toBeGreaterThanOrEqual(nowTop + 12)
          }
          const free = weekMotifTop(day, body, size, null)
          expect(free).not.toBeNull()
        }
      }
    }
  })
})
