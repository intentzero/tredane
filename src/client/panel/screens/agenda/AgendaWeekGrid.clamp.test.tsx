// @vitest-environment jsdom
/**
 * DEC-260/261 — a Semana abre em hoje e lá fica enquanto os blocos chegam.
 *
 * Reproduz o que se viu em staging (10/12/2026, 1728 px): a faixa começa só com hoje
 * (10–16); chega a semana anterior à esquerda antes da seguinte, e manter o 10 à vista
 * pedia mais rolagem do que a faixa tinha. O navegador corta a rolagem no fim, o primeiro
 * dia à vista passa a ser o 9 e a grade levava esse 9 ao pai como se fosse escolha da pessoa.
 * Aqui a rolagem é cortada como no navegador (entre 0 e scrollWidth − clientWidth).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgendaWeekGrid } from './AgendaWeekGrid'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 11, 10, 14, 0, 0)
const TODAY = '2026-12-10'
const COL = 140
const GUTTER = 56
/** A região mostra 8,4 colunas. */
const VIEW = GUTTER + 8.4 * COL

function days(from: string, n: number): string[] {
  const [y, m, d] = from.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10))
}

let strip: string[] = []
const saved: Array<[object, string, PropertyDescriptor | undefined]> = []
const scrollPos = new WeakMap<Element, number>()

function patch(proto: object, key: string, desc: PropertyDescriptor) {
  saved.push([proto, key, Object.getOwnPropertyDescriptor(proto, key)])
  Object.defineProperty(proto, key, { configurable: true, ...desc })
}

beforeEach(() => {
  localStorage.setItem('tredane.agenda.weekScrolled', '1')
  const isScroller = (el: Element) => el.classList.contains('agenda-wgrid-scroll')
  const max = () => Math.max(0, GUTTER + strip.length * COL - VIEW)
  patch(Element.prototype, 'clientWidth', { get(this: Element) { return isScroller(this) ? VIEW : 0 } })
  patch(Element.prototype, 'scrollWidth', { get(this: Element) { return isScroller(this) ? GUTTER + strip.length * COL : 0 } })
  // Como no navegador: a rolagem nunca passa do fim da faixa.
  patch(Element.prototype, 'scrollLeft', {
    get(this: Element) { return scrollPos.get(this) ?? 0 },
    set(this: Element, v: number) { scrollPos.set(this, Math.min(Math.max(0, v), max())) },
  })
  patch(Element.prototype, 'scrollTo', {
    value(this: Element, opts: ScrollToOptions) {
      ;(this as HTMLElement).scrollLeft = opts.left ?? 0
    },
  })
  patch(HTMLElement.prototype, 'offsetLeft', {
    get(this: HTMLElement) {
      const day = this.dataset.wday
      return day ? GUTTER + strip.indexOf(day) * COL : 0
    },
  })
  patch(HTMLElement.prototype, 'offsetWidth', { get(this: HTMLElement) { return this.dataset.wday ? COL : 0 } })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 0
  })
})

afterEach(() => {
  cleanup()
  for (const [proto, key, desc] of saved.splice(0).reverse()) {
    if (desc) Object.defineProperty(proto, key, desc)
    else delete (proto as Record<string, unknown>)[key]
  }
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function grid(weekDays: string[], onAnchorChange: (d: string) => void) {
  strip = weekDays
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
      anchor={TODAY}
      onAnchorChange={onAnchorChange}
      onStep={() => {}}
    />
  )
}

/** O navegador avisa a rolagem mais tarde (depois do prazo da própria grade), sem a pessoa tocar. */
function browserScrollEvent(scroller: HTMLElement) {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000)
  fireEvent.scroll(scroller)
  vi.restoreAllMocks()
}

describe('DEC-260/261 — a posição cortada no fim da faixa não muda o primeiro dia', () => {
  it('a semana anterior chega antes da seguinte: hoje continua o primeiro dia', () => {
    const onAnchorChange = vi.fn()
    const { rerender } = render(grid(days(TODAY, 7), onAnchorChange))
    const scroller = screen.getByRole('region', { name: /role para os lados/ })
    expect(scroller.scrollLeft).toBe(0)

    // Chega 3–9 à esquerda: manter o 10 pedia 7 colunas, a faixa só deixa 5,6.
    rerender(grid(days('2026-12-03', 14), onAnchorChange))
    browserScrollEvent(scroller)
    expect(onAnchorChange).not.toHaveBeenCalled()

    // Chega 17–23: agora cabe, e a grade põe o 10 à esquerda.
    rerender(grid(days('2026-12-03', 21), onAnchorChange))
    expect(scroller.scrollLeft).toBe(7 * COL)
    browserScrollEvent(scroller)
    expect(onAnchorChange).not.toHaveBeenCalled()
  })

  it('a pessoa que rola enquanto espera continua a mandar', () => {
    const onAnchorChange = vi.fn()
    const { rerender } = render(grid(days(TODAY, 7), onAnchorChange))
    const scroller = screen.getByRole('region', { name: /role para os lados/ })
    rerender(grid(days('2026-12-03', 14), onAnchorChange))
    // A pessoa rola para o início (roda do rato): é escolha dela.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000)
    fireEvent.wheel(scroller, { deltaX: -900 })
    scroller.scrollLeft = 0
    fireEvent.scroll(scroller)
    expect(onAnchorChange).toHaveBeenLastCalledWith('2026-12-03')
  })
})
