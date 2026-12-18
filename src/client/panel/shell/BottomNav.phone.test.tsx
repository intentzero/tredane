// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as routes from '../routes'
import { ClientesViewSwitch } from '../screens/clientes/ClientesViewSwitch'
import { resetClientesViews } from '../screens/clientes/clientesView'
import { BottomNav } from './BottomNav'
import { clearAgendarContext, setAgendarContext } from '../screens/agenda/agendarContext'

vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: null }) }))
vi.mock('../agendaNovelties', () => ({ useAgendaNovelties: () => [] }))
vi.mock('./ShellActions', () => ({ ShellActions: () => null }))

/** Simula uma largura: as consultas `max-width` e `min-width` respondem como no aparelho. */
function setWidth(px: number) {
  window.matchMedia = ((query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query)
    const min = /min-width:\s*([\d.]+)px/.exec(query)
    let matches = true
    if (max) matches = matches && px <= Number(max[1])
    if (min) matches = matches && px >= Number(min[1])
    if (query.startsWith('not all and')) matches = !matches
    return {
      matches,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as MediaQueryList
  }) as typeof window.matchMedia
}

const original = window.matchMedia

beforeEach(() => resetClientesViews())
afterEach(() => {
  cleanup()
  window.matchMedia = original
  vi.restoreAllMocks()
})

function labels(nav: HTMLElement) {
  return within(nav)
    .getAllByRole('link')
    .map((a) => a.querySelector('.panel-nav-label')?.textContent)
}

describe('barra do celular (DEC-334)', () => {
  it('Início · Conversas · Agendar · Agenda · Clientes, sem Acompanhar', () => {
    setWidth(390)
    render(<BottomNav tenantId="t" active="inicio" showClinica />)
    const nav = screen.getByRole('navigation', { name: 'Áreas' })
    // A Clínica fica na lista mas escondida por CSS no celular (DEC-240).
    expect(labels(nav)).toEqual(['Início', 'Conversas', 'Agendar', 'Agenda', 'Clientes', 'Clínica'])
    expect(nav.className).toContain('panel-nav-5')
    const agendar = within(nav).getByRole('link', { name: 'Agendar' })
    expect(agendar.getAttribute('href')).toBe('/c/t/agenda/agendar')
    expect(agendar.getAttribute('aria-current')).toBeNull()
  })

  it('DEC-341: na Agenda o «Agendar» leva o dia à vista, a profissional e a volta à Semana', () => {
    setWidth(390)
    const ctx = { tenantId: 't', date: '2026-10-30', professionalId: 'p1', fromWeek: true as const }
    act(() => setAgendarContext(ctx))
    render(<BottomNav tenantId="t" active="agenda" showClinica={false} />)
    const agendar = screen.getByRole('link', { name: 'Agendar' })
    const href = agendar.getAttribute('href') ?? ''
    expect(href).toContain('/c/t/agenda/agendar?')
    expect(href).toContain('date=2026-10-30')
    expect(href).toContain('p1')
    // Sair da Agenda limpa o contexto: o «Agendar» volta a abrir sem data.
    act(() => clearAgendarContext(ctx))
    expect(agendar.getAttribute('href')).toBe('/c/t/agenda/agendar')
    // O contexto de outra clínica não vale aqui.
    act(() => setAgendarContext({ ...ctx, tenantId: 'outra' }))
    expect(agendar.getAttribute('href')).toBe('/c/t/agenda/agendar')
    act(() => setAgendarContext(null))
  })

  it('na vista «Em andamento» (rota do Acompanhar) a aba Clientes fica marcada', () => {
    setWidth(390)
    render(<BottomNav tenantId="t" active="acompanhamento" showClinica={false} />)
    const clientes = screen.getByRole('link', { name: 'Clientes' })
    expect(clientes.getAttribute('aria-current')).toBe('page')
  })

  it('a aba Clientes volta à última vista usada; na primeira vez, «Em andamento»', async () => {
    setWidth(390)
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const user = userEvent.setup()
    const { rerender } = render(<BottomNav tenantId="t" active="inicio" showClinica={false} />)
    await user.click(screen.getByRole('link', { name: 'Clientes' }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ area: 'acompanhamento', section: 'quadro' }))

    // Escolher «Todas» guarda a vista; a aba passa a abrir a lista de Clientes.
    rerender(
      <>
        <ClientesViewSwitch tenantId="t" current="todas" />
        <BottomNav tenantId="t" active="clientes" showClinica={false} />
      </>,
    )
    await user.click(screen.getByRole('link', { name: 'Clientes' }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ area: 'clientes', section: 'lista' }))
  })

  it('no tablet e no desktop o menu lateral mantém o Acompanhar e não tem «Agendar»', () => {
    setWidth(1024)
    render(<BottomNav tenantId="t" active="acompanhamento" showClinica />)
    const nav = screen.getByRole('navigation', { name: 'Áreas' })
    expect(labels(nav)).toEqual(['Início', 'Conversas', 'Acompanhar', 'Agenda', 'Clientes', 'Clínica'])
    expect(within(nav).getByRole('link', { name: 'Acompanhar' }).getAttribute('aria-current')).toBe('page')
  })

  it('a profissional (só Agenda) não tem «Agendar» na barra', () => {
    setWidth(390)
    render(<BottomNav tenantId="t" active="agenda" showClinica={false} agendaOnly />)
    const nav = screen.getByRole('navigation', { name: 'Áreas' })
    expect(labels(nav)).toEqual(['Agenda'])
  })
})

describe('«Em andamento · Todas» (DEC-334)', () => {
  it('marca a vista atual e navega para a outra', async () => {
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    render(<ClientesViewSwitch tenantId="t" current="andamento" />)
    const nav = screen.getByRole('navigation', { name: 'Vista de Clientes' })
    expect(within(nav).getByRole('link', { name: 'Em andamento' }).getAttribute('aria-current')).toBe('page')
    const todas = within(nav).getByRole('link', { name: 'Todas' })
    expect(todas.getAttribute('href')).toBe('/c/t/clientes')
    await userEvent.setup().click(todas)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ area: 'clientes', section: 'lista' }))
  })

  it('DEC-357: título «Clientes» e dois segmentos no trilho dos seletores, o atual marcado', () => {
    render(<ClientesViewSwitch tenantId="t" current="todas" />)
    expect(screen.getByRole('heading', { level: 1, name: 'Clientes' })).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Vista de Clientes' })
    expect(nav.className).toContain('panel-segmented')
    const links = within(nav).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Em andamento', 'Todas'])
    expect(links.every((l) => l.className.includes('panel-segmented-item'))).toBe(true)
    expect(links.map((l) => l.hasAttribute('data-selected'))).toEqual([false, true])
  })
})

describe('toque repetido e Agendar marcado (DEC-338)', () => {
  it('com o Agendar aberto no celular fica marcado o «Agendar» do centro, não a Agenda', () => {
    setWidth(390)
    render(
      <BottomNav
        tenantId="t"
        active="agenda"
        showClinica={false}
        route={{ kind: 'area', area: 'agenda', tenantId: 't', section: 'agendar' }}
      />,
    )
    expect(screen.getByRole('link', { name: 'Agendar' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Agenda' }).getAttribute('aria-current')).toBeNull()
  })

  it('no tablet o Agendar aberto continua a marcar a Agenda', () => {
    setWidth(900)
    render(
      <BottomNav
        tenantId="t"
        active="agenda"
        showClinica={false}
        route={{ kind: 'area', area: 'agenda', tenantId: 't', section: 'agendar' }}
      />,
    )
    expect(screen.getByRole('link', { name: 'Agenda' }).getAttribute('aria-current')).toBe('page')
  })

  it('tocar na aba ativa com uma folha aberta volta à raiz sem acrescentar histórico', async () => {
    setWidth(390)
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const user = userEvent.setup()
    render(
      <BottomNav
        tenantId="t"
        active="agenda"
        showClinica={false}
        route={{ kind: 'area', area: 'agenda', tenantId: 't', section: 'compromisso', appointmentId: 'a' }}
      />,
    )
    await user.click(screen.getByRole('link', { name: 'Agenda' }))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ area: 'agenda', section: 'dia' }), true)
  })

  it('tocar no «Agendar» já aberto não faz nada', async () => {
    setWidth(390)
    const spy = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const user = userEvent.setup()
    render(
      <BottomNav
        tenantId="t"
        active="agenda"
        showClinica={false}
        route={{ kind: 'area', area: 'agenda', tenantId: 't', section: 'agendar' }}
      />,
    )
    await user.click(screen.getByRole('link', { name: 'Agendar' }))
    expect(spy).not.toHaveBeenCalled()
  })
})

/**
 * DEC-372 (2), quadro 6: com o fluxo do Agendar aberto, o menu marca o «Agendar» e não a Agenda,
 * em toda largura que tem um «Agendar» no menu (celular e desktop). No tablet não há «Agendar»
 * no menu lateral e a Agenda continua marcada. Uma só área marcada de cada vez.
 */
describe('Agendar aberto: o menu marca o Agendar (DEC-372 (2))', () => {
  const agendar = { kind: 'area', area: 'agenda', tenantId: 't', section: 'agendar' } as const
  const agenda = { kind: 'area', area: 'agenda', tenantId: 't', section: 'dia' } as const
  const current = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole('link')
      .filter((a) => a.getAttribute('aria-current') === 'page')
      .map((a) => a.querySelector('.panel-nav-label')?.textContent)

  it.each([
    [390, agendar, ['Agendar']],
    [390, agenda, ['Agenda']],
    [1024, agendar, ['Agenda']],
    [1024, agenda, ['Agenda']],
    [1440, agendar, ['Agendar']],
    [1440, agenda, ['Agenda']],
  ] as const)('a %ipx em %o marca %o', (px, route, expected) => {
    setWidth(px)
    render(<BottomNav tenantId="t" active="agenda" showClinica route={route} />)
    expect(current(screen.getByRole('navigation', { name: 'Áreas' }))).toEqual(expected)
  })

  it('no desktop, tocar de novo no Agendar aberto não navega', async () => {
    setWidth(1440)
    const go = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    render(<BottomNav tenantId="t" active="agenda" showClinica route={agendar} />)
    await userEvent.click(screen.getByRole('link', { name: 'Agendar' }))
    expect(go).not.toHaveBeenCalled()
  })
})
