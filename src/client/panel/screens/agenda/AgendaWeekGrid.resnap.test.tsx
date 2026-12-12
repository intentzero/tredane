// @vitest-environment jsdom
/**
 * DEC-261 — a grade não salta uma semana quando o navegador também segura a coluna.
 *
 * Visto em staging a 12/12/2026 (1440 px): a Semana abria em 12–18 e, ao chegarem 5–11 e
 * 19–25, a grade ia para 19 com o título ainda em 12–18. Com `scroll-snap-type: x mandatory`
 * o Chrome volta a encaixar a coluna encaixada quando entram dias à esquerda (0 → 836), e a
 * grade somava a mesma diferença por cima da posição já ajustada (836 → 1672).
 *
 * A classe: qualquer ajuste do navegador entre a mudança dos dias e a compensação da grade
 * (re-encaixe do snap, scroll anchoring). Cada cenário corre com um navegador que não mexe na
 * rolagem e com um que segura a coluna encaixada; o resultado tem de ser o mesmo.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgendaWeekGrid } from './AgendaWeekGrid'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 11, 12, 16, 0, 0) // sáb 12/12/2026 13:00 em São Paulo
const TODAY = '2026-12-12'
const COL = 120
const GUTTER = 56
/** Como em staging (892 px de faixa para 882 px à vista): os sete dias de hoje passam um pouco da região. */
const VIEW = GUTTER + 6.9 * COL

type Browser = 'parado' | 'reencaixa'

function days(from: string, n: number): string[] {
  const [y, m, d] = from.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10))
}

let strip: string[] = []
let browser: Browser = 'parado'
const saved: Array<[object, string, PropertyDescriptor | undefined]> = []
/** Posição de cada região e a faixa que ela tinha quando a posição foi lida ou escrita. */
const pos = new WeakMap<Element, { left: number; strip: string[] }>()

function patch(proto: object, key: string, desc: PropertyDescriptor) {
  saved.push([proto, key, Object.getOwnPropertyDescriptor(proto, key)])
  Object.defineProperty(proto, key, { configurable: true, ...desc })
}

const offsetOf = (day: string, list = strip) => GUTTER + list.indexOf(day) * COL
const max = () => Math.max(0, GUTTER + strip.length * COL - VIEW)
const clamp = (v: number) => Math.min(Math.max(0, v), max())

/**
 * Lê a rolagem como o navegador a teria depois do layout. Com «reencaixa», se a faixa mudou, a
 * coluna que estava encaixada à esquerda continua à esquerda (o que o Chrome faz com snap).
 */
function readLeft(el: Element): number {
  const cur = pos.get(el) ?? { left: 0, strip }
  if (cur.strip !== strip) {
    let left = cur.left
    if (browser === 'reencaixa') {
      const snapped = cur.strip[Math.round(cur.left / COL)]
      if (snapped && strip.includes(snapped)) left = clamp(offsetOf(snapped) - GUTTER)
    }
    pos.set(el, { left: clamp(left), strip })
    return clamp(left)
  }
  return cur.left
}

beforeEach(() => {
  localStorage.setItem('tredane.agenda.weekScrolled', '1')
  const isScroller = (el: Element) => el.classList.contains('agenda-wgrid-scroll')
  patch(Element.prototype, 'clientWidth', { get(this: Element) { return isScroller(this) ? VIEW : 0 } })
  patch(Element.prototype, 'scrollWidth', { get(this: Element) { return isScroller(this) ? GUTTER + strip.length * COL : 0 } })
  patch(Element.prototype, 'scrollLeft', {
    get(this: Element) { return isScroller(this) ? readLeft(this) : 0 },
    set(this: Element, v: number) { if (isScroller(this)) pos.set(this, { left: clamp(v), strip }) },
  })
  patch(Element.prototype, 'scrollTo', {
    value(this: Element, opts: ScrollToOptions) {
      ;(this as HTMLElement).scrollLeft = opts.left ?? 0
    },
  })
  patch(HTMLElement.prototype, 'offsetLeft', {
    get(this: HTMLElement) {
      const day = this.dataset.wday
      return day ? offsetOf(day) : 0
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

function grid(weekDays: string[], onAnchorChange: (d: string) => void, anchor = TODAY) {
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
      anchor={anchor}
      onAnchorChange={onAnchorChange}
      onStep={() => {}}
    />
  )
}

/** Relógio da grade: cada bloco chega depois de acabarem as rolagens da própria grade. */
let clock = 0
function later() {
  clock += 5_000
  vi.spyOn(Date, 'now').mockReturnValue(clock)
}

/** O evento de rolagem que o próprio navegador manda depois de ajustar, sem a pessoa tocar. */
function browserScrollEvent(scroller: HTMLElement) {
  later()
  fireEvent.scroll(scroller)
}

const firstVisible = (scroller: HTMLElement) => strip[Math.round(scroller.scrollLeft / COL)]

/** Ordens em que os blocos chegam à volta de hoje (12–18). */
const arrivals: Array<[string, string[][]]> = [
  ['as duas semanas de uma vez (o caso de staging)', [days('2026-12-05', 21)]],
  ['a anterior e depois a seguinte', [days('2026-12-05', 14), days('2026-12-05', 21)]],
  ['a seguinte e depois a anterior', [days(TODAY, 14), days('2026-12-05', 21)]],
]

describe.each<Browser>(['parado', 'reencaixa'])('DEC-261 — navegador %s: a grade fica no dia pedido', (mode) => {
  beforeEach(() => {
    browser = mode
    clock = Date.now()
  })

  it.each(arrivals)('chegam %s: hoje continua o primeiro dia', (_label, steps) => {
    const onAnchorChange = vi.fn()
    const { rerender } = render(grid(days(TODAY, 7), onAnchorChange))
    const scroller = screen.getByRole('region', { name: /role para os lados/ })
    expect(firstVisible(scroller)).toBe(TODAY)

    for (const list of steps) {
      later()
      rerender(grid(list, onAnchorChange))
      browserScrollEvent(scroller)
    }
    expect(firstVisible(scroller)).toBe(TODAY)
    expect(scroller.scrollLeft).toBe(offsetOf(TODAY) - GUTTER)
    expect(onAnchorChange).not.toHaveBeenCalled()
  })

  it('depois de a pessoa rolar para quarta, a semana que chega à esquerda não a tira de lá', () => {
    const onAnchorChange = vi.fn()
    const { rerender } = render(grid(days('2026-12-05', 21), onAnchorChange))
    const scroller = screen.getByRole('region', { name: /role para os lados/ })
    // A pessoa rola até quarta 16 (roda do rato).
    later()
    fireEvent.wheel(scroller, { deltaX: 400 })
    scroller.scrollLeft = offsetOf('2026-12-16') - GUTTER
    fireEvent.scroll(scroller)
    expect(onAnchorChange).toHaveBeenLastCalledWith('2026-12-16')
    rerender(grid(days('2026-12-05', 21), onAnchorChange, '2026-12-16'))
    onAnchorChange.mockClear()

    // Chega 28/11–4/12 à esquerda.
    later()
    rerender(grid(days('2026-11-28', 28), onAnchorChange, '2026-12-16'))
    browserScrollEvent(scroller)
    expect(firstVisible(scroller)).toBe('2026-12-16')
    expect(onAnchorChange).not.toHaveBeenCalled()
  })
})
