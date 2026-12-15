import { describe, expect, it } from 'vitest'
import type { HomeIndicators, HomeTrendWindow } from '../../api'
import {
  formatIndicatorValue,
  indicatorDelta,
  revenueIsCharged,
  shareOfRecorded,
  shortCivil,
  sparkGeometry,
} from './indicatorsModel'

function win(over: Partial<HomeTrendWindow> = {}): HomeTrendWindow {
  return {
    startsOn: '2026-12-05',
    arrived: 0,
    noShows: 0,
    unrecorded: 0,
    revenueCents: 0,
    arrivedWithoutPrice: 0,
    signalsPaidCents: 0,
    ...over,
  }
}

function ind(windows: Array<Partial<HomeTrendWindow>>, baselineReady = true): HomeIndicators {
  return { windows: windows.map(win), baselineReady, assistantDaily: [] }
}

describe('indicadores do Início: comparação e desenho (DEC-286)', () => {
  it('compara a janela atual com a média das quatro anteriores', () => {
    const arrived = [9, 9, 9, 30, 36, 40, 44, 43].map((n) => ({ arrived: n }))
    // média de 30, 36, 40, 44 = 37,5; 43 fica 6 acima (arredondado)
    expect(indicatorDelta(ind(arrived), 'arrived')).toEqual({ direction: 'up', tone: 'good', label: '6 a mais' })
    expect(indicatorDelta(ind(arrived.map((w, i) => (i === 7 ? { arrived: 30 } : w))), 'arrived')).toEqual({
      direction: 'down',
      tone: 'warn',
      label: '8 a menos',
    })
  })

  it('falta a descer é bom e a subir pede atenção', () => {
    const base = [0, 0, 0, 5, 5, 5, 5]
    expect(indicatorDelta(ind([...base, 3].map((n) => ({ noShows: n }))), 'noShows')).toEqual({
      direction: 'down',
      tone: 'good',
      label: '2 a menos',
    })
    expect(indicatorDelta(ind([...base, 9].map((n) => ({ noShows: n }))), 'noShows')).toEqual({
      direction: 'up',
      tone: 'warn',
      label: '4 a mais',
    })
    expect(indicatorDelta(ind([...base, 5].map((n) => ({ noShows: n }))), 'noShows')).toEqual({
      direction: 'flat',
      tone: 'neutral',
      label: 'na média',
    })
  })

  it('o faturamento compara em percentagem e não divide por zero', () => {
    const cents = [0, 0, 0, 50000, 50000, 50000, 50000, 58000].map((n) => ({ revenueCents: n }))
    expect(indicatorDelta(ind(cents), 'revenue')).toEqual({ direction: 'up', tone: 'good', label: '16% acima' })
    const zero = [0, 0, 0, 0, 0, 0, 0, 58000].map((n) => ({ revenueCents: n }))
    expect(indicatorDelta(ind(zero), 'revenue').direction).toBe('none')
  })

  it('sem histórico não inventa comparação', () => {
    const arrived = [0, 0, 0, 0, 0, 0, 2, 6].map((n) => ({ arrived: n }))
    expect(indicatorDelta(ind(arrived, false), 'arrived')).toEqual({
      direction: 'none',
      tone: 'neutral',
      label: 'sem comparação',
    })
  })

  it('a parte é sobre as presenças registradas, nunca sobre os horários sem registro', () => {
    expect(shareOfRecorded(win({ arrived: 9, noShows: 1, unrecorded: 5 }), 'arrived')).toBe(90)
    expect(shareOfRecorded(win({ arrived: 9, noShows: 1, unrecorded: 5 }), 'noShows')).toBe(10)
    expect(shareOfRecorded(win({ unrecorded: 5 }), 'arrived')).toBeNull()
  })

  it('formata o valor e a data curta', () => {
    expect(formatIndicatorValue('revenue', 648000)).toBe('R$ 6.480')
    expect(formatIndicatorValue('noShows', 4)).toBe('4')
    expect(shortCivil('2026-12-05')).toBe('5 dez')
  })

  it('a linha fica dentro do retângulo e uma série constante fica a meia altura', () => {
    const g = sparkGeometry([1, 5, 3], 176, 40)
    expect(g.points).toHaveLength(3)
    for (const p of g.points) {
      expect(p.x).toBeGreaterThanOrEqual(5)
      expect(p.x).toBeLessThanOrEqual(171)
      expect(p.y).toBeGreaterThanOrEqual(5)
      expect(p.y).toBeLessThanOrEqual(35)
    }
    expect(g.points[1]!.y).toBe(5) // o maior valor fica no topo
    expect(g.kind).toBe('trend')
    expect(g.area).not.toBe('')
  })

  it('sem variação não há faixa: valor igual a meia altura, tudo a zero rente à base', () => {
    const flat = sparkGeometry([4, 4, 4], 176, 40)
    expect(flat.kind).toBe('flat')
    expect(flat.area).toBe('')
    expect(flat.points.every((p) => p.y === 20)).toBe(true)

    const empty = sparkGeometry([0, 0, 0, 0, 0, 0, 0, 0], 176, 40)
    expect(empty.kind).toBe('empty')
    expect(empty.area).toBe('')
    expect(empty.points.every((p) => p.y === 35)).toBe(true)

    expect(sparkGeometry([], 176, 40)).toEqual({ kind: 'empty', line: '', area: '', points: [] })
  })
})

describe('linha da Ocupação (DEC-326 (6)(iv))', () => {
  it('começa na primeira janela com valor e repete a anterior num buraco', async () => {
    const { occupancyTrend } = await import('./InicioScreen')
    expect(occupancyTrend(null)).toEqual([])
    expect(occupancyTrend([{ occupancyPct: null }, { occupancyPct: undefined }])).toEqual([])
    expect(
      occupancyTrend([{ occupancyPct: null }, { occupancyPct: 40 }, { occupancyPct: null }, { occupancyPct: 55 }]),
    ).toEqual([40, 40, 55])
  })
})

describe('«Faturamento» sem «estimado» (DEC-327 (4))', () => {
  it('só quando todas as comparências da janela atual têm valor cobrado', () => {
    expect(revenueIsCharged(ind([{ arrived: 3, arrivedCharged: 3 }]))).toBe(true)
    expect(revenueIsCharged(ind([{ arrived: 3, arrivedCharged: 2 }]))).toBe(false)
    // Sem comparências não há faturamento a afirmar, nem para a equipe (contagem a null).
    expect(revenueIsCharged(ind([{ arrived: 0, arrivedCharged: 0 }]))).toBe(false)
    expect(revenueIsCharged(ind([{ arrived: 2, arrivedCharged: null }]))).toBe(false)
    // Conta a janela atual (a última), não as anteriores.
    expect(revenueIsCharged(ind([{ arrived: 2, arrivedCharged: 2 }, { arrived: 2, arrivedCharged: 1 }]))).toBe(false)
  })
})
