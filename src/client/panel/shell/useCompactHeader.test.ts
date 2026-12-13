import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { COMPACT_AFTER, EXPAND_BEFORE, useCompactHeader } from './useCompactHeader'

/** Contentor que rola dentro do `<main>`; jsdom não mede, por isso as medidas são fixadas. */
function scroller(main: HTMLElement, { vertical = true } = {}) {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  Object.defineProperty(el, 'scrollHeight', { value: vertical ? 2000 : 400, configurable: true })
  main.appendChild(el)
  return (top: number) => {
    el.scrollTop = top
    act(() => {
      el.dispatchEvent(new Event('scroll'))
    })
  }
}

describe('useCompactHeader (DEC-308)', () => {
  it('recolhe ao rolar um contentor de dentro e volta só perto do topo', () => {
    const main = document.createElement('main')
    const scrollTo = scroller(main)
    const { result } = renderHook(() => useCompactHeader(main, true, 'conversas'))

    scrollTo(COMPACT_AFTER)
    expect(result.current).toBe(false)
    scrollTo(COMPACT_AFTER + 1)
    expect(result.current).toBe(true)
    // A folga: entre os dois limites o estado não muda.
    scrollTo(EXPAND_BEFORE + 1)
    expect(result.current).toBe(true)
    scrollTo(EXPAND_BEFORE)
    expect(result.current).toBe(false)
  })

  it('ignora uma faixa que só rola para os lados', () => {
    const main = document.createElement('main')
    const scrollTo = scroller(main, { vertical: false })
    const { result } = renderHook(() => useCompactHeader(main, true, 'agenda'))
    scrollTo(COMPACT_AFTER + 100)
    expect(result.current).toBe(false)
  })

  it('volta ao título grande ao trocar de área e não recolhe fora do celular', () => {
    const main = document.createElement('main')
    const scrollTo = scroller(main)
    const { result, rerender } = renderHook(
      ({ area, enabled }) => useCompactHeader(main, enabled, area),
      { initialProps: { area: 'conversas', enabled: true } },
    )
    scrollTo(COMPACT_AFTER + 1)
    expect(result.current).toBe(true)
    rerender({ area: 'agenda', enabled: true })
    expect(result.current).toBe(false)

    rerender({ area: 'agenda', enabled: false })
    scrollTo(COMPACT_AFTER + 50)
    expect(result.current).toBe(false)
  })
})
