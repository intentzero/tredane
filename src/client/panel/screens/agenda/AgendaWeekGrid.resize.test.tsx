// @vitest-environment jsdom
/**
 * DEC-261 / DEC-329 — a grade não muda de dia quando muda de largura.
 *
 * Visto em produção a 15/12/2026 (Chrome, 1440 px): com 24/12 à esquerda, alargar a grade fazia-a
 * mostrar 29 e voltar à largura mostrava 21, com o título ainda em «24–30». As colunas têm
 * largura relativa à grade (`--wgrid-col`), mas a posição da rolagem fica em px. É a explicação
 * mais provável do salto de 24 para 12 visto em staging logo depois de redimensionar a janela.
 *
 * A classe: tudo o que muda a largura da grade (janela, rodar o tablet, o painel do Agendar ao
 * lado, menu lateral). O primeiro dia à vista fica o mesmo.
 */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgendaWeekGrid } from './AgendaWeekGrid'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 11, 15, 16, 0, 0)
const TODAY = '2026-12-15'
const GUTTER = 56

function days(from: string, n: number): string[] {
  const [y, m, d] = from.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10))
}

const STRIP = days('2026-12-08', 28)
let col = 132
const saved: Array<[object, string, PropertyDescriptor | undefined]> = []
const left = new WeakMap<Element, number>()
const scrollTo = vi.fn()
let resize: (() => void) | null = null

function patch(proto: object, key: string, desc: PropertyDescriptor) {
  saved.push([proto, key, Object.getOwnPropertyDescriptor(proto, key)])
  Object.defineProperty(proto, key, { configurable: true, ...desc })
}

const offsetOf = (day: string) => GUTTER + STRIP.indexOf(day) * col
const isScroller = (el: Element) => el.classList.contains('agenda-wgrid-scroll')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  // Sem a pista de entrada: só a largura mexe na rolagem.
  localStorage.setItem('tredane.agenda.weekScrolled', '1')
  scrollTo.mockReset()
  col = 132
  resize = null
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resize = cb
      }
      observe() {}
      disconnect() {}
    },
  )
  patch(Element.prototype, 'clientWidth', { get(this: Element) { return isScroller(this) ? GUTTER + 5 * col : 0 } })
  patch(Element.prototype, 'scrollWidth', { get(this: Element) { return isScroller(this) ? GUTTER + STRIP.length * col : 0 } })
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
  patch(HTMLElement.prototype, 'offsetLeft', {
    get(this: HTMLElement) { return this.dataset.wday ? offsetOf(this.dataset.wday) : 0 },
  })
  patch(HTMLElement.prototype, 'offsetWidth', { get(this: HTMLElement) { return this.dataset.wday ? col : 0 } })
})

afterEach(() => {
  cleanup()
  for (const [proto, key, desc] of saved.splice(0).reverse()) {
    if (desc) Object.defineProperty(proto, key, desc)
    else delete (proto as Record<string, unknown>)[key]
  }
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function grid(anchor: string, onAnchorChange = () => {}) {
  return (
    <AgendaWeekGrid
      weekDays={STRIP}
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
    />
  )
}

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

describe('a grade não muda de dia quando muda de largura', () => {
  it.each([
    ['alarga', 195],
    ['estreita', 100],
  ])('a grade %s: o dia escolhido continua à esquerda e o título não muda', (_label, width) => {
    const onAnchorChange = vi.fn()
    const { rerender } = render(grid(TODAY, onAnchorChange))
    rerender(grid('2026-12-24', onAnchorChange))
    advance(2000)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: offsetOf('2026-12-24') - GUTTER }))

    col = width
    act(() => resize?.())
    advance(2000)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: offsetOf('2026-12-24') - GUTTER }))
    expect(onAnchorChange).not.toHaveBeenCalled()
  })

  it('a meio da rolagem animada até um dia, a mudança de largura não a desvia', () => {
    const { rerender } = render(grid(TODAY))
    rerender(grid('2026-12-24'))
    advance(200)
    col = 195
    act(() => resize?.())
    expect(scrollTo).toHaveBeenLastCalledWith({ left: offsetOf('2026-12-24') - GUTTER, behavior: 'smooth' })
  })
})
