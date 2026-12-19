// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgendaAppointmentItem } from '../../api'
import { AgendaDayTeam } from './AgendaDayTeam'
import { fitHourWidth, hourWidthFor, lineRowsOf, openingScrollLeft, TIME_BLOCK_PX, timeBlockPx } from './lineRows'

const TZ = 'America/Sao_Paulo'
const at = (h: number, m = 0) => Date.UTC(2026, 11, 18, h + 3, m)

/**
 * Largura da caixa da linha do tempo no Dia do desktop a 1440×900 (medida a 18/12/2026, clínica
 * demo): menu lateral, margens da folha e do cartão já descontados. Menos a coluna dos nomes
 * (148 px) e as duas bordas, sobram 960 px para as horas.
 */
const BOX_1440 = 1110
const TRACK_1440 = BOX_1440 - 148 - 2
/** Expediente da clínica demo: 08:00–19:00. */
const HOURS = 11

/**
 * Um dia cheio por profissional, como na clínica demo: marcações de 30, 45 e 60 min de 08:00
 * às 19:00, encostadas umas às outras.
 */
function busyDay(pros: number): AgendaAppointmentItem[] {
  const durations = [30, 45, 60, 30, 60, 45, 30]
  const items: AgendaAppointmentItem[] = []
  for (let p = 0; p < pros; p++) {
    let t = at(8) + p * 15 * 60_000
    let k = 0
    while (t + 30 * 60_000 <= at(19)) {
      const dur = durations[(k + p) % durations.length]!
      items.push({
        id: `a${p}-${k}`,
        serviceId: 's',
        serviceName: 'Limpeza',
        professionalId: `p${p}`,
        professionalName: `Pro ${p}`,
        roomResourceId: null,
        roomResourceName: null,
        startsAt: t,
        endsAt: Math.min(t + dur * 60_000, at(19)),
        occupiesUntil: t + dur * 60_000,
        status: 'confirmed',
        contactLabel: `Cliente ${p}-${k}`,
        contactId: null,
        conversationId: null,
        opportunityId: null,
        version: 1,
        changeReason: null,
      } as AgendaAppointmentItem)
      t += dur * 60_000
      k++
    }
  }
  return items
}

const minutes = (a: { startsAt: number; endsAt: number }) => (a.endsAt - a.startsAt) / 60_000

describe('DEC-372 (1) — a linha do tempo do Dia cabe a 1440 px', () => {
  it.each([3, 6])('com %i profissionais, 08:00–19:00 cabe sem rolar e nenhuma hora fica cortada', (pros) => {
    const items = busyDay(pros)
    const fit = fitHourWidth(TRACK_1440, HOURS, items)
    expect(fit.scrolls).toBe(false)
    expect(fit.trackPx).toBe(TRACK_1440)
    expect(fit.hourWidth * HOURS).toBeCloseTo(TRACK_1440)
    // DEC-270: o bloco mais curto ainda tem lugar para a hora de início inteira.
    for (const a of items) expect((minutes(a) / 60) * fit.hourWidth).toBeGreaterThanOrEqual(TIME_BLOCK_PX)
    // Antes (DEC-270, hora e nome): a mesma faixa precisava de rolar.
    expect(hourWidthFor(items) * HOURS).toBeGreaterThan(TRACK_1440)
  })

  it('só alarga quando a hora não caberia: com 15 min, rola e a hora mede o que a hora de início pede', () => {
    const items = busyDay(3)
    items[0] = { ...items[0]!, endsAt: items[0]!.startsAt + 15 * 60_000 }
    const fit = fitHourWidth(TRACK_1440, HOURS, items)
    expect(fit.scrolls).toBe(true)
    expect(fit.hourWidth).toBe(TIME_BLOCK_PX * 4)
    expect(fit.trackPx).toBe(TIME_BLOCK_PX * 4 * HOURS)
  })

  it('sem marcações, a hora é a largura a dividir pelas horas', () => {
    expect(fitHourWidth(TRACK_1440, HOURS, [])).toEqual({ hourWidth: TRACK_1440 / HOURS, trackPx: TRACK_1440, scrolls: false })
  })

  it('quando rola, abre na hora atual com uma hora antes à vista, e nunca antes do começo', () => {
    expect(openingScrollLeft(20 * 60, 8, 168)).toBe(11 * 168)
    expect(openingScrollLeft(8 * 60 + 30, 8, 168)).toBe(0)
  })
})

describe('DEC-372 (1) — AgendaDayTeam no desktop', () => {
  const original = {
    client: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
    scroll: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth'),
  }
  afterEach(() => {
    cleanup()
    if (original.client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original.client)
    if (original.scroll) Object.defineProperty(Element.prototype, 'scrollWidth', original.scroll)
  })

  /** jsdom não faz layout: a caixa mede `box` px e o conteúdo o `--dteam-min` mais os nomes. */
  function layout(box: number) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('agenda-dteam') ? box : 0
      },
    })
    Object.defineProperty(Element.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        const min = parseFloat(this.style?.getPropertyValue('--dteam-min') || '0')
        return this.classList.contains('agenda-dteam') ? min + 150 : 0
      },
    })
  }

  const draw = (items: AgendaAppointmentItem[], now: number) => {
    const pros = [...new Set(items.map((a) => a.professionalId))].map((id) => ({ id, name: `Pro ${id}` }))
    render(
      <AgendaDayTeam
        rows={lineRowsOf('professional', pros, pros, [], [], items)}
        items={items}
        availability={undefined}
        pendingPix={[]}
        date="2026-12-18"
        timezone={TZ}
        now={now}
        isToday
        onOpen={() => {}}
        onPickRow={() => {}}
        fit
      />,
    )
    return document.querySelector('.agenda-dteam') as HTMLElement
  }

  it('a 1440 px a faixa ocupa a caixa e não rola', () => {
    layout(BOX_1440)
    const box = draw(busyDay(3), at(10, 30))
    expect(box.style.getPropertyValue('--dteam-min')).toBe(`${TRACK_1440}px`)
    expect(box.classList.contains('agenda-dteam--fit')).toBe(true)
    expect(box.scrollLeft).toBe(0)
  })

  it('às 20h, se a faixa tem de rolar, abre na hora atual e não às 08:00', () => {
    layout(BOX_1440)
    const items = busyDay(3)
    items[0] = { ...items[0]!, endsAt: items[0]!.startsAt + 15 * 60_000 }
    const late = { ...items[1]!, id: 'late', startsAt: at(20), endsAt: at(21) }
    const box = draw([...items, late], at(20, 0))
    expect(box.classList.contains('agenda-dteam--fit')).toBe(false)
    const hourWidth = parseFloat(box.style.getPropertyValue('--dteam-min')) / Number(box.style.getPropertyValue('--dteam-hours'))
    expect(box.scrollLeft).toBe(openingScrollLeft(20 * 60, 8, hourWidth))
    expect(box.scrollLeft).toBeGreaterThan(0)
  })
})

describe('DEC-380: o mínimo do bloco segue o tamanho da legenda', () => {
  it('a 12 px é a medida da DEC-372; com letra maior cresce na mesma proporção', () => {
    expect(timeBlockPx(12)).toBe(TIME_BLOCK_PX)
    expect(timeBlockPx(14)).toBe(48)
    expect(timeBlockPx(Number.NaN)).toBe(TIME_BLOCK_PX)
  })

  // Propriedade: para qualquer tamanho de legenda, a marcação mais curta tem lugar para a hora.
  it('para qualquer legenda de 12 a 18 px, o bloco mais curto do dia tem a largura da hora', () => {
    const start = Date.UTC(2026, 11, 18, 12, 0)
    for (const caption of [12, 13, 14, 15, 16, 18]) {
      for (const shortest of [15, 20, 30, 45]) {
        const items = [
          { startsAt: start, endsAt: start + 60 * 60_000 },
          { startsAt: start, endsAt: start + shortest * 60_000 },
        ]
        const fit = fitHourWidth(900, 11, items, timeBlockPx(caption))
        expect((shortest / 60) * fit.hourWidth).toBeGreaterThanOrEqual(timeBlockPx(caption))
      }
    }
  })
})

