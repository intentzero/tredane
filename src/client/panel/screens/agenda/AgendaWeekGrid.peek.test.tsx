// @vitest-environment jsdom
/**
 * DEC-329 — a pista de entrada (a grade espreita o dia seguinte e volta) não compete com quem
 * leva a grade a outro dia.
 *
 * Visto em staging a 15/12/2026 (Chrome, 1440 px): tocar em 24 na régua logo ao abrir a Semana
 * levava a grade para a direita, de volta a hoje e só depois a 24, porque o `scrollBy` da
 * espreitadela cortava a rolagem animada. A classe: qualquer navegação (régua, Hoje, mês pequeno)
 * ou gesto da pessoa antes ou durante a espreitadela. Depois disso a espreitadela não sai nem volta.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgendaWeekGrid } from './AgendaWeekGrid'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 11, 15, 16, 0, 0)
const TODAY = '2026-12-15'
const COL = 120
const GUTTER = 56
const VIEW = GUTTER + 7 * COL

function days(from: string, n: number): string[] {
  const [y, m, d] = from.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10))
}

const STRIP = days(TODAY, 21)
const saved: Array<[object, string, PropertyDescriptor | undefined]> = []
const left = new WeakMap<Element, number>()
const scrollBy = vi.fn()
const scrollTo = vi.fn()

function patch(proto: object, key: string, desc: PropertyDescriptor) {
  saved.push([proto, key, Object.getOwnPropertyDescriptor(proto, key)])
  Object.defineProperty(proto, key, { configurable: true, ...desc })
}

const offsetOf = (day: string) => GUTTER + STRIP.indexOf(day) * COL
const isScroller = (el: Element) => el.classList.contains('agenda-wgrid-scroll')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  localStorage.clear()
  sessionStorage.clear()
  scrollBy.mockReset()
  scrollTo.mockReset()
  patch(Element.prototype, 'clientWidth', { get(this: Element) { return isScroller(this) ? VIEW : 0 } })
  patch(Element.prototype, 'scrollWidth', { get(this: Element) { return isScroller(this) ? GUTTER + STRIP.length * COL : 0 } })
  patch(Element.prototype, 'scrollLeft', {
    get(this: Element) { return left.get(this) ?? 0 },
    set(this: Element, v: number) { left.set(this, v) },
  })
  patch(Element.prototype, 'scrollTo', {
    value(this: Element, opts: ScrollToOptions) {
      scrollTo(opts)
      left.set(this, opts.left ?? 0)
    },
  })
  patch(Element.prototype, 'scrollBy', {
    value(this: Element, opts: ScrollToOptions) {
      scrollBy(opts)
      left.set(this, (left.get(this) ?? 0) + (opts.left ?? 0))
    },
  })
  patch(HTMLElement.prototype, 'offsetLeft', {
    get(this: HTMLElement) { return this.dataset.wday ? offsetOf(this.dataset.wday) : 0 },
  })
  patch(HTMLElement.prototype, 'offsetWidth', { get(this: HTMLElement) { return this.dataset.wday ? COL : 0 } })
})

afterEach(() => {
  cleanup()
  for (const [proto, key, desc] of saved.splice(0).reverse()) {
    if (desc) Object.defineProperty(proto, key, desc)
    else delete (proto as Record<string, unknown>)[key]
  }
  localStorage.clear()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function grid(anchor: string, weekDays: string[] = STRIP) {
  return (
    <AgendaWeekGrid
      weekDays={weekDays}
      today={TODAY}
      timezone={TZ}
      now={NOW}
      byDay={new Map()}
      availability={undefined}
      professionals={[]}
      selected={[]}
      range={{ startHour: 8, endHour: 19 }}
      onOpen={() => {}}
      onOpenDay={() => {}}
      anchor={anchor}
      onAnchorChange={() => {}}
    />
  )
}

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

describe('DEC-329 — a espreitadela de entrada não corta a navegação', () => {
  it('sem ninguém mexer, a grade espreita e volta a hoje', () => {
    render(grid(TODAY))
    advance(2000)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: offsetOf(TODAY) - GUTTER }))
  })

  it.each([
    ['antes da espreitadela', 300],
    ['a meio da espreitadela', 1100],
  ])('um dia escolhido na régua %s fica escolhido', (_label, at) => {
    const { rerender } = render(grid(TODAY))
    advance(at)
    const before = scrollBy.mock.calls.length
    rerender(grid('2026-12-24'))
    advance(3000)
    // Depois da escolha, nada da espreitadela: nem sai, nem volta a outro dia.
    expect(scrollBy.mock.calls.length).toBe(before)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: offsetOf('2026-12-24') - GUTTER }))
  })

  it('a pessoa a rolar antes da espreitadela tira-a', () => {
    render(grid(TODAY))
    advance(300)
    fireEvent.wheel(screen.getByRole('region', { name: /role para os lados/ }), { deltaX: 200 })
    advance(3000)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  // O dia escolhido ainda não está na faixa (o bloco dele a carregar): a grade não o pode mostrar
  // já, e pode até montar de novo antes de ele chegar. Visto em staging depois do #1376.
  it('um dia escolhido que ainda não carregou também tira a espreitadela', () => {
    const near = STRIP.slice(0, 7)
    const { rerender } = render(grid(TODAY, near))
    advance(300)
    rerender(grid('2026-12-24', near))
    advance(3000)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('e não volta quando a grade monta de novo nesta visita', () => {
    const near = STRIP.slice(0, 7)
    const { rerender, unmount } = render(grid(TODAY, near))
    advance(300)
    rerender(grid('2026-12-24', near))
    unmount()
    render(grid('2026-12-24'))
    advance(3000)
    expect(scrollBy).not.toHaveBeenCalled()
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: offsetOf('2026-12-24') - GUTTER }))
  })
})
