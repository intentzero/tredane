// @vitest-environment jsdom
import { act, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CELEBRATE_MS,
  CountUp,
  HomeIntroContext,
  LEAVE_MS,
  WAVE_MS,
  countFrame,
  easeOut,
  homeIntroKey,
  useArrivalWave,
  useDailyIntro,
  useChangeCount,
  useJustCleared,
  useLeaving,
} from './homeMotion'

function allowMotion(on: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (q: string) =>
      ({
        matches: on && q.includes('no-preference'),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  )
  window.matchMedia = globalThis.matchMedia
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  // @ts-expect-error jsdom não tem matchMedia: repõe a ausência.
  delete window.matchMedia
})

describe('contagem (DEC-318)', () => {
  it('a curva começa em 0, acaba em 1 e não passa dos limites', () => {
    expect(easeOut(0)).toBe(0)
    expect(easeOut(1)).toBe(1)
    expect(easeOut(2)).toBe(1)
    expect(easeOut(-1)).toBe(0)
    expect(easeOut(0.5)).toBeGreaterThan(0.5)
  })

  it('cada passo é inteiro e vai do valor de partida ao de chegada, a subir ou a descer', () => {
    for (const [from, to] of [
      [0, 18],
      [3, 2],
      [0, 845_000],
      [7, 0],
    ] as const) {
      const steps = Array.from({ length: 21 }, (_, i) => countFrame(from, to, i / 20))
      expect(steps[0]).toBe(from)
      expect(steps.at(-1)).toBe(to)
      expect(steps.every(Number.isInteger)).toBe(true)
      const sorted = [...steps].sort((a, b) => (to >= from ? a - b : b - a))
      expect(steps).toEqual(sorted)
    }
  })

  it('sem movimento (reduzir movimento ou sem matchMedia) mostra logo o valor final', () => {
    const { container, rerender } = render(<CountUp value={18} />)
    expect(container.textContent).toBe('18')
    rerender(<CountUp value={2} format={(n) => `R$ ${n}`} />)
    expect(container.textContent).toBe('R$ 2')
    allowMotion(false)
    const other = render(<CountUp value={5} />)
    expect(other.container.textContent).toBe('5')
  })

  it('com movimento, começa em 0 e chega ao valor', async () => {
    allowMotion(true)
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    const { container } = render(<CountUp value={12} />)
    expect(container.textContent).toBe('0')
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(container.textContent).toBe('12')
  })
})

describe('entrada só na primeira abertura do dia (DEC-326 (1))', () => {
  afterEach(() => window.localStorage.clear())

  it('a primeira abertura do dia conta; a seguinte, no mesmo dia, não; no dia seguinte volta a contar', () => {
    const first = renderHook(() => useDailyIntro('t1', 'u1', '2026-12-14'))
    expect(first.result.current).toBe(true)
    expect(window.localStorage.getItem(homeIntroKey('t1', 'u1'))).toBe('2026-12-14')
    first.unmount()
    expect(renderHook(() => useDailyIntro('t1', 'u1', '2026-12-14')).result.current).toBe(false)
    expect(renderHook(() => useDailyIntro('t1', 'u1', '2026-12-15')).result.current).toBe(true)
  })

  it('cada clínica e cada pessoa têm a sua primeira abertura', () => {
    renderHook(() => useDailyIntro('t1', 'u1', '2026-12-14'))
    expect(renderHook(() => useDailyIntro('t2', 'u1', '2026-12-14')).result.current).toBe(true)
    expect(renderHook(() => useDailyIntro('t1', 'u2', '2026-12-14')).result.current).toBe(true)
  })

  it('fora da primeira abertura o número aparece já feito, e uma mudança ainda conta', async () => {
    allowMotion(true)
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    const { container, rerender } = render(
      <HomeIntroContext.Provider value={false}>
        <CountUp value={12} />
      </HomeIntroContext.Provider>,
    )
    expect(container.textContent).toBe('12')
    rerender(
      <HomeIntroContext.Provider value={false}>
        <CountUp value={2} />
      </HomeIntroContext.Provider>,
    )
    expect(container.textContent).toBe('12')
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(container.textContent).toBe('2')
  })
})

describe('festejo quando a fila esvazia (DEC-318)', () => {
  it('festeja só na passagem de alguém a ninguém, e por um ciclo', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(({ n }: { n: number | null }) => useJustCleared(n), {
      initialProps: { n: null as number | null },
    })
    rerender({ n: 0 })
    expect(result.current).toBe(false) // abrir já sem pendências não festeja
    rerender({ n: 2 })
    expect(result.current).toBe(false)
    rerender({ n: 0 })
    expect(result.current).toBe(true)
    act(() => {
      vi.advanceTimersByTime(CELEBRATE_MS)
    })
    expect(result.current).toBe(false)
  })

  it('uma nova pendência a meio do festejo para-o', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(({ n }: { n: number | null }) => useJustCleared(n), {
      initialProps: { n: 1 as number | null },
    })
    rerender({ n: 0 })
    expect(result.current).toBe(true)
    rerender({ n: 1 })
    expect(result.current).toBe(false)
  })
})

describe('linhas que saem da fila (DEC-318)', () => {
  it('devolve quem saiu por pouco tempo e depois ninguém', () => {
    allowMotion(true)
    vi.useFakeTimers()
    const a = { key: 'a' }
    const b = { key: 'b' }
    const { result, rerender } = renderHook(({ rows }) => useLeaving(rows), {
      initialProps: { rows: [a, b] },
    })
    expect(result.current).toEqual([])
    rerender({ rows: [b] })
    expect(result.current).toEqual([a])
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS)
    })
    expect(result.current).toEqual([])
  })

  it('quem volta à fila deixa de sair, e sem movimento ninguém sai', () => {
    allowMotion(true)
    vi.useFakeTimers()
    const a = { key: 'a' }
    const { result, rerender } = renderHook(({ rows }) => useLeaving(rows), {
      initialProps: { rows: [a] },
    })
    rerender({ rows: [] as { key: string }[] })
    expect(result.current).toEqual([a])
    rerender({ rows: [a] })
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS)
    })
    expect(result.current).toEqual([])

    allowMotion(false)
    const still = renderHook(({ rows }) => useLeaving(rows), { initialProps: { rows: [a] } })
    still.rerender({ rows: [] as { key: string }[] })
    expect(still.result.current).toEqual([])
  })
})

describe('aceno à chegada (DEC-318, desktop)', () => {
  it('acena um ciclo ao montar e volta ao gesto do dia', () => {
    allowMotion(true)
    vi.useFakeTimers()
    const { result } = renderHook(() => useArrivalWave())
    expect(result.current).toBe(true)
    act(() => vi.advanceTimersByTime(WAVE_MS - 1))
    expect(result.current).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(false)
  })

  it('com «reduzir movimento» não acena', () => {
    allowMotion(false)
    const { result } = renderHook(() => useArrivalWave())
    expect(result.current).toBe(false)
  })
})

describe('entrada só do que muda (DEC-318, desktop)', () => {
  it('começa em 0 ao abrir e conta só as mudanças', () => {
    const { result, rerender } = renderHook(({ v }: { v: string | null }) => useChangeCount(v), {
      initialProps: { v: 'Dois clientes precisam de você.' as string | null },
    })
    expect(result.current).toBe(0)
    rerender({ v: 'Dois clientes precisam de você.' })
    expect(result.current).toBe(0)
    rerender({ v: 'Um cliente precisa de você.' })
    expect(result.current).toBe(1)
    rerender({ v: 'Um cliente precisa de você.' })
    expect(result.current).toBe(1)
    // Voltar a carregar não conta nem apaga.
    rerender({ v: null })
    expect(result.current).toBe(1)
  })

  it('o primeiro valor que chega depois de carregar não conta', () => {
    const { result, rerender } = renderHook(({ v }: { v: string | null }) => useChangeCount(v), {
      initialProps: { v: null as string | null },
    })
    expect(result.current).toBe(0)
    rerender({ v: 'Dois clientes precisam de você e não há mais horários hoje.' })
    expect(result.current).toBe(0)
    rerender({ v: 'Um cliente precisa de você e não há mais horários hoje.' })
    expect(result.current).toBe(1)
  })
})
