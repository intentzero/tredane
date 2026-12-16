// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountAtCommit } from '../../../test/commitRace'
import { DaySwipe, WHEEL_STEP, innerCanScroll } from './DaySwipe'

function setup(enabled = true) {
  const onStep = vi.fn()
  const view = render(
    <DaySwipe enabled={enabled} date="2026-12-14" labelOf={(d) => d} onStep={onStep}>
      <div data-testid="inner">dia</div>
    </DaySwipe>,
  )
  const root = view.container.querySelector('.agenda-dayswipe') as HTMLElement | null
  return { onStep, root, view }
}

function touch(el: Element, type: string, x: number, y = 100) {
  const t = { clientX: x, clientY: y, identifier: 0, target: el }
  fireEvent[type as 'touchStart'](el, { touches: type === 'touchEnd' ? [] : [t], changedTouches: [t] })
}

describe('DEC-314 — no Dia, rolar para os lados muda de dia', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('a roda para o lado, passado o limite, leva ao dia seguinte uma só vez', () => {
    const { onStep, root } = setup()
    act(() => {
      fireEvent.wheel(root!, { deltaX: WHEEL_STEP / 2, deltaY: 0 })
      fireEvent.wheel(root!, { deltaX: WHEEL_STEP / 2 + 1, deltaY: 0 })
      // Inércia do trackpad: não muda outro dia.
      fireEvent.wheel(root!, { deltaX: WHEEL_STEP * 2, deltaY: 0 })
      vi.advanceTimersByTime(400)
    })
    expect(onStep).toHaveBeenCalledTimes(1)
    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('para a esquerda volta um dia; a roda vertical não muda o dia', () => {
    const { onStep, root } = setup()
    act(() => {
      fireEvent.wheel(root!, { deltaX: 0, deltaY: 400 })
      vi.advanceTimersByTime(400)
      fireEvent.wheel(root!, { deltaX: -WHEEL_STEP - 1, deltaY: 5 })
      vi.advanceTimersByTime(400)
    })
    expect(onStep).toHaveBeenCalledTimes(1)
    expect(onStep).toHaveBeenCalledWith(-1)
  })

  it('Shift + roda vertical conta como lateral', () => {
    const { onStep, root } = setup()
    act(() => {
      fireEvent.wheel(root!, { deltaX: 0, deltaY: WHEEL_STEP + 1, shiftKey: true })
      vi.advanceTimersByTime(400)
    })
    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('o dedo para a esquerda leva ao dia seguinte; um toque curto não', () => {
    const { onStep, root } = setup()
    const inner = root!.querySelector('[data-testid="inner"]')!
    act(() => {
      touch(inner, 'touchStart', 300)
      touch(inner, 'touchMove', 295)
      touch(inner, 'touchEnd', 295)
      vi.advanceTimersByTime(400)
    })
    expect(onStep).not.toHaveBeenCalled()
    act(() => {
      touch(inner, 'touchStart', 300)
      touch(inner, 'touchMove', 200)
      touch(inner, 'touchEnd', 120)
      vi.advanceTimersByTime(400)
    })
    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('desligado (Semana), não há invólucro', () => {
    const { root } = setup(false)
    expect(root).toBeNull()
  })

  it('uma área de dentro que ainda rola para esse lado rola primeiro', () => {
    const stop = document.createElement('div')
    const scroller = document.createElement('div')
    const leaf = document.createElement('span')
    stop.appendChild(scroller)
    scroller.appendChild(leaf)
    document.body.appendChild(stop)
    scroller.style.overflowX = 'auto'
    Object.defineProperty(scroller, 'scrollWidth', { value: 1000 })
    Object.defineProperty(scroller, 'clientWidth', { value: 400 })
    scroller.scrollLeft = 0
    expect(innerCanScroll(leaf, stop, 1)).toBe(true)
    expect(innerCanScroll(leaf, stop, -1)).toBe(false)
    Object.defineProperty(scroller, 'scrollLeft', { value: 600, configurable: true })
    expect(innerCanScroll(leaf, stop, 1)).toBe(false)
    expect(innerCanScroll(leaf, stop, -1)).toBe(true)
    stop.remove()
  })
})

describe('DaySwipe — o gesto responde desde o commit em que o Dia aparece', () => {
  // A Agenda monta o DaySwipe no mesmo commit em que chegam os dados. Com os ouvintes num
  // `useEffect`, a roda antes de o React correr os efeitos não era do dia: o navegador voltava
  // à página anterior ou rolava a janela.
  it('a roda para o lado logo a seguir ao commit, antes dos efeitos, já é do dia', async () => {
    const { el: root, unmount } = await mountAtCommit(
      <DaySwipe enabled date="2026-12-14" labelOf={(d) => d} onStep={() => {}}>
        <div>dia</div>
      </DaySwipe>,
      '.agenda-dayswipe',
    )
    let taken = false
    act(() => {
      taken = !fireEvent.wheel(root, { deltaX: 40, deltaY: 0 })
    })
    expect(taken).toBe(true)
    unmount()
  })
})
