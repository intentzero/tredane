// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaViewResponse } from '../../api'
import { AgendaMiniMonth } from './AgendaMiniMonth'
import { AgendaWeekGrid, WEEK_SCROLL_SEEN_KEY } from './AgendaWeekGrid'
import { chunkStartOf, mergeChunks, neededChunks } from './weekStrip'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 11, 10, 14, 0, 0) // qui 10/12/2026 11:00 em São Paulo
const TODAY = '2026-12-10'
const COL = 140

function days(from: string, n: number): string[] {
  const [y, m, d] = from.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1, d! + i)).toISOString().slice(0, 10))
}

describe('DEC-261 — blocos de sete dias alinhados a hoje', () => {
  it('o bloco de um dia e os blocos à volta do primeiro dia à vista', () => {
    expect(chunkStartOf('2026-12-10', TODAY)).toBe('2026-12-10')
    expect(chunkStartOf('2026-12-16', TODAY)).toBe('2026-12-10')
    expect(chunkStartOf('2026-12-09', TODAY)).toBe('2026-12-03')
    expect(neededChunks('2026-12-10', TODAY)).toEqual(['2026-12-03', '2026-12-10', '2026-12-17'])
    // A meio de um bloco precisa de mais um à frente.
    expect(neededChunks('2026-12-13', TODAY)).toEqual(['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24'])
  })

  it('junta os blocos sem repetir marcações e com os dias de cada profissional', () => {
    const chunk = (start: string, ids: string[]): AgendaViewResponse => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: start,
      rangeStartsAt: 0,
      rangeEndsAt: 0,
      asOf: 0,
      appointments: ids.map((id) => ({ id }) as AgendaViewResponse['appointments'][number]),
      availability: [
        {
          professionalId: 'gi',
          professionalName: 'Gi',
          days: days(start, 7).map((date) => ({ date }) as never),
        },
      ],
    })
    const merged = mergeChunks(new Map([['2026-12-17', chunk('2026-12-17', ['b', 'c'])], ['2026-12-10', chunk('2026-12-10', ['a', 'b'])]]))
    expect(merged.days[0]).toBe('2026-12-10')
    expect(merged.days).toHaveLength(14)
    expect(merged.appointments.map((a) => a.id)).toEqual(['a', 'b', 'c'])
    expect(merged.availability?.[0]?.days).toHaveLength(14)
  })
})

describe('DEC-261 — a grade rola para os lados e diz qual é o primeiro dia à vista', () => {
  const strip = days('2026-12-03', 21)
  let offsetLeft: PropertyDescriptor | undefined
  let offsetWidth: PropertyDescriptor | undefined
  let clientWidth: PropertyDescriptor | undefined
  let scrollWidth: PropertyDescriptor | undefined

  beforeEach(() => {
    localStorage.clear()
    offsetLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft')
    offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')
    scrollWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth')
    // A região mostra 7,4 colunas; a faixa tem 21.
    const isScroller = (el: Element) => el.classList.contains('agenda-wgrid-scroll')
    Object.defineProperty(Element.prototype, 'clientWidth', {
      configurable: true,
      get(this: Element) {
        return isScroller(this) ? 56 + 7.4 * COL : 0
      },
    })
    Object.defineProperty(Element.prototype, 'scrollWidth', {
      configurable: true,
      get(this: Element) {
        return isScroller(this) ? 56 + strip.length * COL : 0
      },
    })
    // Cada cabeçalho de dia ocupa uma coluna de 140 px depois das horas (56 px).
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get(this: HTMLElement) {
        const day = this.dataset.wday
        return day ? 56 + strip.indexOf(day) * COL : 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.wday ? COL : 0
      },
    })
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      // Corre já: devolve 0 para a grade não pensar que ainda há um quadro pendente.
      cb(0)
      return 0
    })
  })
  afterEach(() => {
    cleanup()
    if (offsetLeft) Object.defineProperty(HTMLElement.prototype, 'offsetLeft', offsetLeft)
    if (offsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidth)
    if (clientWidth) Object.defineProperty(Element.prototype, 'clientWidth', clientWidth)
    if (scrollWidth) Object.defineProperty(Element.prototype, 'scrollWidth', scrollWidth)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function renderGrid(anchor: string, onAnchorChange = vi.fn(), onStep = vi.fn()) {
    const utils = render(
      <AgendaWeekGrid
        weekDays={strip}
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
        onStep={onStep}
      />,
    )
    const scroller = screen.getByRole('region', { name: /role para os lados/ })
    return { ...utils, scroller, onAnchorChange, onStep }
  }

  it('abre no primeiro dia pedido e, ao rolar, leva ao pai o novo primeiro dia', () => {
    const { scroller, onAnchorChange } = renderGrid(TODAY)
    // Hoje é o 8.º dia da faixa: 7 colunas para a esquerda.
    expect(scroller.scrollLeft).toBe(7 * COL)
    // Conta a rolagem que vem da pessoa (roda, toque, ponteiro, tecla na grade).
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000)
    fireEvent.wheel(scroller, { deltaX: 280 })
    scroller.scrollLeft = 9 * COL
    fireEvent.scroll(scroller)
    expect(onAnchorChange).toHaveBeenLastCalledWith('2026-12-12')
    // Mais de meio dia à vista ainda conta como o primeiro.
    scroller.scrollLeft = 9 * COL + 60
    fireEvent.scroll(scroller)
    expect(onAnchorChange).toHaveBeenLastCalledWith('2026-12-12')
    scroller.scrollLeft = 9 * COL + 80
    fireEvent.scroll(scroller)
    expect(onAnchorChange).toHaveBeenLastCalledWith('2026-12-13')
    // Sem a pessoa (passada a janela dela), a posição que muda por si não escolhe o primeiro dia.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    onAnchorChange.mockClear()
    scroller.scrollLeft = 12 * COL
    fireEvent.scroll(scroller)
    expect(onAnchorChange).not.toHaveBeenCalled()
  })

  it('um primeiro dia que muda por fora (mês pequeno, Hoje) leva a grade até ele', () => {
    const { scroller, rerender, onAnchorChange, onStep } = renderGrid(TODAY)
    rerender(
      <AgendaWeekGrid
        weekDays={strip}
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
        anchor="2026-12-16"
        onAnchorChange={onAnchorChange}
        onStep={onStep}
      />,
    )
    expect(scroller.scrollLeft).toBe(13 * COL)
  })

  it('um dia perto do fim do que está carregado espera pelos dias seguintes antes de rolar', () => {
    const { scroller } = renderGrid('2026-12-21')
    // 21 dez é o 19.º de 21 dias: não há 7 dias depois dele, a grade não se mexe nem para antes.
    expect(scroller.scrollLeft).toBe(0)
  })

  it('pistas: borda com seta para cada lado com dias, etiqueta até a pessoa rolar, mês no cabeçalho', () => {
    const { scroller, onStep } = renderGrid(TODAY)
    act(() => {
      fireEvent.scroll(scroller)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ver os 7 dias depois' }))
    expect(onStep).toHaveBeenCalledWith(7)
    fireEvent.click(screen.getByRole('button', { name: 'Ver os 7 dias antes' }))
    expect(onStep).toHaveBeenCalledWith(-7)
    // DEC-266: as setas ficam na linha do cabeçalho — ‹ no canto das horas, › na ponta direita.
    expect(screen.getByRole('button', { name: 'Ver os 7 dias antes' }).closest('.agenda-wgrid-month')).toBeTruthy()
    // Revisão da DEC-266 (12/12/2026): sem esbatido à esquerda, que tapava o contorno de hoje.
    expect(document.querySelector('.agenda-wgrid-edge--start')).toBeNull()
    // DEC-265: sem régua por baixo; o mês do primeiro dia à vista fica no canto das horas.
    expect(document.querySelector('.agenda-wgrid-pos')).toBeNull()
    expect(document.querySelector('.agenda-wgrid-month')?.textContent).toBe('dez')

    // A rolagem da própria grade (posicionar em hoje) não conta como a pessoa ter rolado.
    expect(screen.getByText('Role para os lados para ver outros dias')).toBeTruthy()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000)
    fireEvent.wheel(scroller, { deltaX: 140 })
    scroller.scrollLeft = 8 * COL
    act(() => {
      fireEvent.scroll(scroller)
    })
    expect(screen.queryByText('Role para os lados para ver outros dias')).toBeNull()
    expect(localStorage.getItem(WEEK_SCROLL_SEEN_KEY)).toBe('1')
  })

  it('sem rolagem a grade continua como antes (sem região nem pistas)', () => {
    render(
      <AgendaWeekGrid
        weekDays={days(TODAY, 7)}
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
      />,
    )
    expect(screen.queryByRole('region')).toBeNull()
    expect(document.querySelector('.agenda-wgrid-pos')).toBeNull()
  })
})

describe('DEC-261 — o mês pequeno marca a semana à vista também no mês vizinho', () => {
  afterEach(cleanup)
  it('28 dez – 3 jan: a faixa passa pelos dias de janeiro', () => {
    render(
      <AgendaMiniMonth
        date="2026-12-28"
        today={TODAY}
        timezone={TZ}
        marks={new Map()}
        onPick={() => {}}
        onViewMonth={() => {}}
        range={days('2026-12-28', 7)}
      />,
    )
    expect(document.querySelectorAll('.agenda-month-cell--range')).toHaveLength(7)
    const janFirst = [...document.querySelectorAll('.agenda-month-out')].find((e) => e.textContent === '1')!
    expect(janFirst.parentElement!.className).toContain('agenda-month-cell--range')
  })
})

describe('DEC-265 — o mês vive no cabeçalho dos dias', () => {
  it('mostra o mês do primeiro dia no canto das horas e o novo mês no dia 1', () => {
    render(
      <AgendaWeekGrid
        weekDays={days('2026-12-28', 7)}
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
      />,
    )
    expect(document.querySelector('.agenda-wgrid-month')?.textContent).toBe('dez')
    const marks = [...document.querySelectorAll('.agenda-wgrid-head-month')]
    expect(marks.map((m) => m.textContent)).toEqual(['janeiro'])
    expect(marks[0]!.closest('[data-wday]')?.getAttribute('data-wday')).toBe('2027-01-01')
  })

  it('cabeçalho do dia em duas linhas: a data e um só detalhe; a contagem fica no nome acessível', () => {
    render(
      <AgendaWeekGrid
        weekDays={days('2026-12-28', 7)}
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
      />,
    )
    const head = document.querySelector('[data-wday="2026-12-28"]') as HTMLElement
    expect(head.querySelectorAll(':scope > span')).toHaveLength(2)
    expect(head.textContent).not.toContain('Nenhum horário')
    expect(head.getAttribute('aria-label')).toContain('Nenhum horário')
  })
})
