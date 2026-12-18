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
    // Matriz de ~47 mil casos: junta as violações e afirma uma vez (um `expect` por caso levava
    // 4,5 s e passava dos 5 s do teste com a suíte inteira a correr).
    const bad: string[] = []
    for (const body of [42 * 11, 44 * 11, 72 * 13]) {
      for (const size of [40, 56]) {
        for (const day of year('2026-12-01', 60)) {
          const at = `${day} body=${body} size=${size}`
          for (let nowTop = 0; nowTop <= body; nowTop += 7) {
            const top = weekMotifTop(day, body, size, nowTop)
            if (top == null) continue
            if (top < 0) bad.push(`${at} now=${nowTop}: top ${top} < 0`)
            if (top + size > body) bad.push(`${at} now=${nowTop}: sai do corpo (${top}+${size})`)
            if (!(top >= nowTop + 12 || top + size <= nowTop - 12)) bad.push(`${at} now=${nowTop}: toca «agora» (${top})`)
          }
          for (let nowTop = 0; nowTop <= body; nowTop += 11) {
            const top = weekMotifTop(day, body, size, nowTop, true)
            if (top != null && top < nowTop + 12) bad.push(`${at} hoje now=${nowTop}: antes de «agora» (${top})`)
          }
          if (weekMotifTop(day, body, size, null) == null) bad.push(`${at}: sem lugar livre`)
        }
      }
    }
    expect(bad.slice(0, 10)).toEqual([])
  })
})
