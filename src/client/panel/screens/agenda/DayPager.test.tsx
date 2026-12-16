// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountAtCommit } from '../../../test/commitRace'
import { DayPager, PAGER_RADIUS } from './DayPager'

const W = 390

function Host({ onChange }: { onChange: (d: string) => void }) {
  const [date, setDate] = useState('2026-10-28')
  return (
    <DayPager
      date={date}
      onChange={(d) => {
        onChange(d)
        setDate(d)
      }}
      renderDay={(d) => <p>{d}</p>}
    />
  )
}

function setup() {
  const onChange = vi.fn()
  render(<Host onChange={onChange} />)
  const pager = document.querySelector('.agenda-pager') as HTMLElement
  Object.defineProperty(pager, 'clientWidth', { configurable: true, value: W })
  // offsetLeft segue a posição real de cada painel na fila (a fila muda quando a âncora muda).
  const measure = () =>
    [...pager.children].forEach((c) => {
      Object.defineProperty(c, 'offsetWidth', { configurable: true, value: W })
      Object.defineProperty(c, 'offsetLeft', {
        configurable: true,
        get: () => [...pager.children].indexOf(c) * W,
      })
    })
  measure()
  const writes: number[] = []
  let left = PAGER_RADIUS * W
  Object.defineProperty(pager, 'scrollLeft', {
    configurable: true,
    get: () => left,
    set: (v: number) => {
      writes.push(v)
      left = v
    },
  })
  /** O dedo (ou o impulso) leva a rolagem a `panels` painéis depois do centro da fila. */
  const to = (panels: number) => {
    left = (PAGER_RADIUS + panels) * W
    fireEvent.scroll(pager)
  }
  const swipe = (panels: number) => {
    fireEvent.touchStart(pager, { touches: [{ clientX: 10, clientY: 10 }] })
    to(panels)
    fireEvent.touchEnd(pager, { touches: [] })
  }
  return { pager, onChange, to, swipe, writes, measure, left: () => left }
}

const shown = () =>
  [...document.querySelectorAll('.agenda-pager-panel')]
    .filter((p) => !p.hasAttribute('inert'))
    .map((p) => p.getAttribute('data-day'))

describe('DayPager — DEC-330: deslizes rápidos não travam', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.setItem('tredane.agenda.daySwiped', '1')
  })
  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  it('com o dedo parado no ecrã, a data não muda; ao sair, muda', () => {
    const { pager, onChange, to } = setup()
    fireEvent.touchStart(pager, { touches: [{ clientX: 10, clientY: 10 }] })
    to(1)
    act(() => vi.advanceTimersByTime(1000))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.touchEnd(pager, { touches: [] })
    act(() => vi.advanceTimersByTime(200))
    expect(onChange).toHaveBeenCalledWith('2026-10-29')
  })

  it('o encaixe muda a data sem escrever na rolagem: o deslize seguinte não é cortado', () => {
    const { onChange, swipe, writes } = setup()
    const before = writes.length
    swipe(1)
    act(() => vi.advanceTimersByTime(200))
    expect(onChange).toHaveBeenLastCalledWith('2026-10-29')
    swipe(2)
    act(() => vi.advanceTimersByTime(200))
    expect(onChange).toHaveBeenLastCalledWith('2026-10-30')
    swipe(3)
    act(() => vi.advanceTimersByTime(200))
    expect(onChange).toHaveBeenLastCalledWith('2026-10-31')
    expect(writes.length).toBe(before)
    expect(shown()).toEqual(['2026-10-31'])
  })

  it('parada um segundo, a fila volta a centrar-se no dia', () => {
    const { swipe, measure, left } = setup()
    swipe(2)
    act(() => vi.advanceTimersByTime(200))
    measure()
    act(() => vi.advanceTimersByTime(1000))
    measure()
    const panels = [...document.querySelectorAll('.agenda-pager-panel')]
    expect(panels[PAGER_RADIUS]!.getAttribute('data-day')).toBe('2026-10-30')
    expect(left()).toBe(PAGER_RADIUS * W)
  })

  it('a fila tem a âncora ao meio e só o dia à vista é lido', () => {
    setup()
    const panels = [...document.querySelectorAll('.agenda-pager-panel')]
    expect(panels).toHaveLength(PAGER_RADIUS * 2 + 1)
    expect(panels[PAGER_RADIUS]!.getAttribute('data-day')).toBe('2026-10-28')
    expect(shown()).toEqual(['2026-10-28'])
  })

  it('o scroller dos dias não tem rolagem suave por CSS: no Safari o encaixe engolia o deslize seguinte', () => {
    const css = readFileSync(join(__dirname, '..', '..', '..', 'ui', 'panel.css'), 'utf8')
    const blocks = [...css.matchAll(/\.agenda-pager\s*\{([^}]*)\}/g)].map((m) => m[1]!)
    expect(blocks.length).toBeGreaterThan(0)
    for (const b of blocks) expect(b).not.toMatch(/scroll-behavior\s*:\s*smooth/)
  })
})

describe('DayPager — o gesto responde desde o commit em que o painel aparece', () => {
  afterEach(() => localStorage.clear())

  // O Dia do celular monta o DayPager no mesmo commit em que chegam os dados. Com os ouvintes num
  // `useEffect`, um deslize antes de o React correr os efeitos perdia-se (no CI, o teste DEC-328 de
  // AgendaDayWeek.mobile.test.tsx esgotava os 4 s à espera de «Amanhã»).
  it('rolagem logo a seguir ao commit, antes dos efeitos, já mostra o dia que passou do meio', async () => {
    localStorage.setItem('tredane.agenda.daySwiped', '1')
    const onPeek = vi.fn()
    const { el: pager, unmount } = await mountAtCommit(
      <DayPager date="2026-10-28" onChange={() => {}} onPeek={onPeek} renderDay={(d) => <p>{d}</p>} />,
      '.agenda-pager',
    )
    const mid = pager.children[PAGER_RADIUS] as HTMLElement
    Object.defineProperty(pager, 'clientWidth', { configurable: true, value: W })
    Object.defineProperty(mid, 'offsetWidth', { configurable: true, value: W })
    Object.defineProperty(mid, 'offsetLeft', { configurable: true, value: PAGER_RADIUS * W })
    act(() => {
      fireEvent.touchStart(pager, { touches: [{ clientX: 200, clientY: 300 }] })
      pager.scrollLeft = PAGER_RADIUS * W + 250
      fireEvent.scroll(pager)
    })
    expect(onPeek).toHaveBeenLastCalledWith('2026-10-29')
    unmount()
  })

  // Os ouvintes passam a existir no commit; o recentramento que o próprio componente faz ao
  // montar gera um evento de rolagem que já os apanha. Não é um passo do gesto: não anuncia nada.
  it('a rolagem do recentramento, já no dia da data, não anuncia um dia ao cabeçalho', async () => {
    localStorage.setItem('tredane.agenda.daySwiped', '1')
    const onPeek = vi.fn()
    const { el: pager, unmount } = await mountAtCommit(
      <DayPager date="2026-10-28" onChange={() => {}} onPeek={onPeek} renderDay={(d) => <p>{d}</p>} />,
      '.agenda-pager',
    )
    const mid = pager.children[PAGER_RADIUS] as HTMLElement
    Object.defineProperty(pager, 'clientWidth', { configurable: true, value: W })
    Object.defineProperty(mid, 'offsetWidth', { configurable: true, value: W })
    Object.defineProperty(mid, 'offsetLeft', { configurable: true, value: PAGER_RADIUS * W })
    act(() => {
      pager.scrollLeft = PAGER_RADIUS * W
      fireEvent.scroll(pager)
    })
    expect(onPeek).not.toHaveBeenCalled()
    unmount()
  })
})
