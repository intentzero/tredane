// @vitest-environment jsdom
/**
 * DEC-265 — no tablet e no desktop a Semana cabe na área que rola; a página não rola.
 *
 * No tablet (768 a 1279 px) quem rola é o <main> e a área da agenda tem a altura do próprio
 * conteúdo: medir até ao fundo dela era medir a grade, e no iPad sobravam ~130 px vazios.
 *
 * Visto no iPad a 15/12/2026: a grade passava uns 150 px do fundo da área. Ao rolar, o cabeçalho
 * (Hoje, Dia · Semana, «Agendar») saía e sobrava uma faixa vazia por baixo. Em produção, a
 * 1440 × 813, a área tinha 735 px de conteúdo para 653 à vista.
 *
 * A classe: a hora era medida contra a janela e não contra a área que rola, uma vez só, com o
 * que estava por cima da grade nesse instante. Depois entravam a régua e o resumo e a conta não
 * voltava a ser feita.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgendaWeekGrid } from './AgendaWeekGrid'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 11, 15, 16, 0, 0)
const TODAY = '2026-12-15'
const DAYS = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']

/** Geometria da página: a área vai de 100 a 1100 (padding de 16 por baixo); a grade começa em `top`. */
let top = 300
let scrollTop = 0
const AREA_BOTTOM = 1100

beforeEach(() => {
  top = 300
  scrollTop = 0
  localStorage.setItem('tredane.agenda.weekScrolled', '1')
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const el = this as HTMLElement
    const hourH = parseFloat(el.style?.getPropertyValue('--wgrid-hour') || '0')
    const bodyTop = top - scrollTop
    const bodyHeight = 11 * hourH
    if (el.classList.contains('agenda-wgrid-body')) return new DOMRect(0, bodyTop, 800, bodyHeight)
    if (el.classList.contains('panel-shell-main')) return new DOMRect(0, 100, 800, AREA_BOTTOM - 100)
    if (el.classList.contains('agenda-wgrid-strip') || el.classList.contains('agenda-wgrid-scroll')) return new DOMRect(0, bodyTop - 60, 800, boxHeight(el))
    return new DOMRect(0, 0, 0, 0)
  })
  // A caixa que rola: o que está dentro das bordas (sem a borda de 1 px de baixo).
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('agenda-wgrid-scroll') ? boxHeight(this) - 1 : 0
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

/** Cabeçalho dos dias (60) + horas + borda (1); com `max-height` em linha, a caixa fica cortada. */
function boxHeight(el: Element) {
  const body = el.querySelector<HTMLElement>('.agenda-wgrid-body')
  const full = 60 + 11 * parseFloat(body?.style.getPropertyValue('--wgrid-hour') || '0') + 1
  const box = el.classList.contains('agenda-wgrid-scroll') ? (el as HTMLElement) : el.querySelector<HTMLElement>('.agenda-wgrid-scroll')
  const max = parseFloat(box?.style.maxHeight || '')
  return Number.isFinite(max) ? Math.min(full, max) : full
}

function page() {
  return (
    <main className="panel-shell-main" style={{ paddingBottom: '16px' }}>
      {/* No tablet a área da agenda tem a altura do conteúdo: quem rola é o <main>. */}
      <div className="panel-scroll" style={{ paddingBottom: '16px' }}>
      <div className="agenda-wgrid-strip" style={{ marginBottom: '16px' }}>
        <AgendaWeekGrid
          weekDays={DAYS}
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
        />
      </div>
      </div>
    </main>
  )
}

const hour = () => parseFloat(document.querySelector<HTMLElement>('.agenda-wgrid-body')!.style.getPropertyValue('--wgrid-hour'))
/** O fundo da grade (com a margem da faixa e o padding da área da agenda) não passa o fundo do <main>. */
const fits = () => top + 11 * hour() + 1 + 16 + 16 <= AREA_BOTTOM - 16

describe('DEC-265 — a Semana cabe na área que rola', () => {
  it('a hora mede-se até ao fundo da área, não até ao fundo da janela', () => {
    vi.stubGlobal('innerHeight', 2000)
    render(page())
    expect(fits()).toBe(true)
    // E usa o espaço: uma hora a mais já não caberia.
    expect(top + 11 * (hour() + 1) + 1 + 16 + 16).toBeGreaterThan(AREA_BOTTOM - 16 - 4)
    vi.unstubAllGlobals()
  })

  it('o que entra por cima da grade (régua, resumo) volta a encolher a hora', () => {
    const { rerender } = render(page())
    const before = hour()
    top = 420
    rerender(page())
    expect(hour()).toBeLessThan(before)
    expect(fits()).toBe(true)
  })

  it('quando nem com a hora no mínimo cabe, a grade corta e as horas rolam por dentro', () => {
    const { rerender } = render(page())
    expect(document.querySelector('.agenda-wgrid-scroll--hours')).toBeNull()
    // iPad em paisagem no Safari com a barra de abas: sobra pouco por baixo do resumo e da régua.
    top = 640
    rerender(page())
    expect(hour()).toBe(38)
    const box = document.querySelector<HTMLElement>('.agenda-wgrid-scroll')!
    expect(box.classList.contains('agenda-wgrid-scroll--hours')).toBe(true)
    // A caixa acaba no fundo do <main>, com a margem da faixa e o padding da área da agenda.
    const max = parseFloat(box.style.maxHeight)
    expect(top - 60 + max + 16 + 16).toBeLessThanOrEqual(AREA_BOTTOM - 16)
    expect(top - 60 + max + 16 + 16).toBeGreaterThanOrEqual(AREA_BOTTOM - 16 - 4)
    // Uma segunda conta, já cortada, dá o mesmo (não salta entre cortar e não cortar).
    rerender(page())
    expect(parseFloat(box.style.maxHeight)).toBe(max)
    // Com espaço de novo, deixa de cortar.
    top = 300
    rerender(page())
    expect(box.classList.contains('agenda-wgrid-scroll--hours')).toBe(false)
    expect(box.style.maxHeight).toBe('')
  })

  it('com a área rolada, a conta é a mesma', () => {
    const { rerender } = render(page())
    const before = hour()
    scrollTop = 150
    document.querySelector<HTMLElement>('.panel-shell-main')!.scrollTop = 150
    rerender(page())
    expect(hour()).toBe(before)
  })
})
