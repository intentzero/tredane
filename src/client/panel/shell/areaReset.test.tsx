// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commitPanelHref } from '../leaveGuard'
import * as routes from '../routes'
import { panelHref, type PanelRoute } from '../routes'
import { rememberAgendaView, resetAgendaViews } from '../screens/agenda/agendaView'
import { resetClientesViews } from '../screens/clientes/clientesView'
import { areaRootOf, useAreaStart } from './areaReset'
import { BottomNav } from './BottomNav'

vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: null }) }))
vi.mock('../agendaNovelties', () => ({ useAgendaNovelties: () => [] }))
vi.mock('./ShellActions', () => ({ ShellActions: () => null }))

type AreaRoute = Extract<PanelRoute, { kind: 'area' }>

function setWidth(px: number) {
  window.matchMedia = ((query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query)
    const min = /min-width:\s*([\d.]+)px/.exec(query)
    let matches = true
    if (max) matches = matches && px <= Number(max[1])
    if (min) matches = matches && px >= Number(min[1])
    return { matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList
  }) as typeof window.matchMedia
}

/** Põe a janela no endereço da rota, sem passar pelo painel. */
function goTo(route: PanelRoute) {
  window.history.replaceState(null, '', panelHref(route))
}

/** Um elemento que já rolou: o jsdom não tem layout, por isso a posição é simulada. */
function scrolled(el: HTMLElement, top: number) {
  let value = top
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => value, set: (v: number) => (value = v) })
  el.scrollTo = vi.fn((opts?: ScrollToOptions | number) => {
    value = typeof opts === 'object' ? (opts.top ?? value) : 0
  }) as unknown as typeof el.scrollTo
  return el
}

const original = window.matchMedia

beforeEach(() => {
  resetClientesViews()
  resetAgendaViews()
})
afterEach(() => {
  cleanup()
  window.matchMedia = original
  vi.restoreAllMocks()
})

describe('raiz de cada área (DEC-338 (3))', () => {
  const t = 'tn'
  it('o ecrã interior volta à raiz, na mesma vista; a raiz não muda', () => {
    const cases: [AreaRoute, PanelRoute | null][] = [
      [{ kind: 'area', area: 'inicio', tenantId: t }, null],
      [{ kind: 'area', area: 'conversas', tenantId: t, section: 'lista', filter: 'mine' }, null],
      [
        { kind: 'area', area: 'conversas', tenantId: t, section: 'thread', conversationId: 'c1' },
        { kind: 'area', area: 'conversas', tenantId: t, section: 'lista' },
      ],
      [
        { kind: 'area', area: 'acompanhamento', tenantId: t, section: 'detalhe', opportunityId: 'o1' },
        { kind: 'area', area: 'acompanhamento', tenantId: t, section: 'quadro' },
      ],
      [{ kind: 'area', area: 'agenda', tenantId: t, section: 'semana' }, null],
      [{ kind: 'area', area: 'agenda', tenantId: t, section: 'dia', date: '2026-12-20' }, null],
      [
        { kind: 'area', area: 'agenda', tenantId: t, section: 'compromisso', appointmentId: 'a1', fromWeek: true },
        { kind: 'area', area: 'agenda', tenantId: t, section: 'semana' },
      ],
      [
        { kind: 'area', area: 'agenda', tenantId: t, section: 'agendar' },
        { kind: 'area', area: 'agenda', tenantId: t, section: 'dia' },
      ],
      [
        { kind: 'area', area: 'clientes', tenantId: t, section: 'ficha', contactId: 'k1' },
        { kind: 'area', area: 'clientes', tenantId: t, section: 'lista' },
      ],
      [
        { kind: 'area', area: 'clinica', tenantId: t, section: 'servicos' },
        { kind: 'area', area: 'clinica', tenantId: t, section: 'hub' },
      ],
    ]
    for (const [route, root] of cases) expect(areaRootOf(route)).toEqual(root)
  })
})

/** Uma área de teste: a Agenda com uma data que volta a hoje. */
function FakeAgenda() {
  const [date, setDate] = useState('2026-12-20')
  useAreaStart('agenda', () => {
    if (date === '2026-12-15') return false
    setDate('2026-12-15')
    return true
  })
  return (
    <div className="panel-area" data-area="agenda" data-active="">
      <p>dia {date}</p>
      <div data-testid="lista" />
    </div>
  )
}

describe('tocar de novo na aba à vista (DEC-338 (3))', () => {
  it('um passo por toque: ecrã interior → raiz; raiz → começo; começo → topo', async () => {
    setWidth(390)
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const user = userEvent.setup()
    render(
      <>
        <FakeAgenda />
        <BottomNav tenantId="tn" active="agenda" showClinica={false} />
      </>,
    )
    const list = scrolled(screen.getByTestId('lista'), 480)
    const agenda = screen.getByRole('link', { name: 'Agenda' })

    // 1. No compromisso aberto da Semana: volta à Semana, sem mexer na data nem na rolagem.
    goTo({ kind: 'area', area: 'agenda', tenantId: 'tn', section: 'compromisso', appointmentId: 'a1', fromWeek: true })
    await user.click(agenda)
    expect(spy).toHaveBeenLastCalledWith({ kind: 'area', area: 'agenda', tenantId: 'tn', section: 'semana' })
    expect(screen.getByText('dia 2026-12-20')).toBeTruthy()

    // 2. Na raiz: a área volta ao começo (hoje); a rolagem fica.
    goTo({ kind: 'area', area: 'agenda', tenantId: 'tn', section: 'semana' })
    spy.mockClear()
    await user.click(agenda)
    expect(spy).not.toHaveBeenCalled()
    expect(screen.getByText('dia 2026-12-15')).toBeTruthy()
    expect(list.scrollTop).toBe(480)

    // 3. Já no começo: sobe ao topo.
    await user.click(agenda)
    expect(list.scrollTo).toHaveBeenCalled()
    expect(list.scrollTop).toBe(0)
    expect(spy).not.toHaveBeenCalled()
  })

  it('noutra área a aba Agenda volta à vista que ficou (Dia ou Semana)', async () => {
    setWidth(390)
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const user = userEvent.setup()
    goTo({ kind: 'area', area: 'inicio', tenantId: 'tn' })
    render(<BottomNav tenantId="tn" active="inicio" showClinica={false} />)
    await user.click(screen.getByRole('link', { name: 'Agenda' }))
    expect(spy).toHaveBeenLastCalledWith({ kind: 'area', area: 'agenda', tenantId: 'tn', section: 'dia' })
    rememberAgendaView('tn', 'week')
    await user.click(screen.getByRole('link', { name: 'Agenda' }))
    expect(spy).toHaveBeenLastCalledWith({ kind: 'area', area: 'agenda', tenantId: 'tn', section: 'semana' })
  })

  it('no celular, na vista «Em andamento», a aba Clientes leva o Acompanhar ao começo', async () => {
    setWidth(390)
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const start = vi.fn(() => true)
    function FakeBoard() {
      useAreaStart('acompanhamento', start)
      return null
    }
    const user = userEvent.setup()
    goTo({ kind: 'area', area: 'acompanhamento', tenantId: 'tn', section: 'quadro' })
    render(
      <>
        <FakeBoard />
        <BottomNav tenantId="tn" active="acompanhamento" showClinica={false} />
      </>,
    )
    await user.click(screen.getByRole('link', { name: 'Clientes' }))
    expect(start).toHaveBeenCalledTimes(1)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('endereço repetido (DEC-338 (3))', () => {
  it('ir para o endereço em que já se está não acrescenta entrada ao histórico', () => {
    goTo({ kind: 'area', area: 'inicio', tenantId: 'tn' })
    const push = vi.spyOn(window.history, 'pushState')
    const replace = vi.spyOn(window.history, 'replaceState')
    commitPanelHref('/c/tn/inicio', false)
    expect(push).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledWith(null, '', '/c/tn/inicio')
    commitPanelHref('/c/tn/conversas', false)
    expect(push).toHaveBeenCalledWith(null, '', '/c/tn/conversas')
  })
})
