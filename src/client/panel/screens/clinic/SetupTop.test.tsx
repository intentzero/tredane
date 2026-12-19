import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot } from '../../api'
import { CLINIC_SCOPE_ID } from './clinicHours'

vi.mock('../../routes', async (orig) => ({
  ...(await orig<typeof import('../../routes')>()),
  navigatePanel: vi.fn(),
}))

import { navigatePanel } from '../../routes'
import { SetupTop } from './SetupTop'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

type Readiness = ClinicConfigSnapshot['readiness']

function snap(missing: Readiness['missing'], over: Partial<ClinicConfigSnapshot> = {}) {
  return {
    readiness: {
      agendaConfigured: false,
      readyToServe: false,
      missing,
      counts: { servicesActive: 0, professionalsActive: 1, roomsActive: 0, resourcesWithWeekly: 1 },
    } as unknown as Readiness,
    weeklyWindows: [1, 2, 3, 4, 5].map((d) => ({
      resourceId: CLINIC_SCOPE_ID,
      dayOfWeek: d,
      startMinute: 480,
      endMinute: 1080,
    })) as ClinicConfigSnapshot['weeklyWindows'],
    resources: [
      { id: 'p1', kind: 'professional', name: 'Marina', active: true },
      { id: 'p2', kind: 'professional', name: 'Antiga', active: false },
    ] as unknown as ClinicConfigSnapshot['resources'],
    services: [],
    ...over,
  }
}

describe('topo dos passos da configuração (DEC-368)', () => {
  const steps = () => within(screen.getByRole('navigation', { name: 'Preparar a clínica' })).getAllByRole('listitem')

  it('DEC-385: no primeiro serviço, os passos com o nome: feitos com visto e toque, este marcado', () => {
    render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    expect(steps().map((s) => s.getAttribute('data-state'))).toEqual(['done', 'done', 'current', 'todo'])
    expect(steps().map((s) => s.textContent)).toEqual(['Horário da clínica', 'Profissionais', '3Serviços', '4WhatsApp'])
    const done = steps().slice(0, 2).map((s) => within(s).getByRole('link'))
    expect(done.map((c) => c.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/^1\. Horário da clínica, pronto: /),
      '2. Profissionais, pronto: Marina',
    ])
    expect(within(steps()[2]!).getByText('Serviços').closest('[aria-current]')?.getAttribute('aria-current')).toBe('step')
    fireEvent.click(done[1]!)
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'recursos', entityId: 'profissionais' }),
    )
    // Um só lugar diz onde a pessoa está: nada de «Passo N de M» nem barra.
    expect(screen.queryByText(/Passo \d de \d/)).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('«Depois» leva ao Início', () => {
    render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    fireEvent.click(screen.getByRole('link', { name: 'Depois' }))
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'area', area: 'inicio', tenantId: 't' })
  })

  it('no primeiro passo nenhum passo leva a lado nenhum; com o passo da tela feito, o topo some', () => {
    const fresh = snap(['weekly_availability', 'professional', 'service', 'whatsapp'], {
      weeklyWindows: [],
      resources: [],
    })
    fresh.readiness.counts.professionalsActive = 0
    const { unmount } = render(<SetupTop tenantId="t" snap={fresh} current="horario" />)
    expect(steps().map((s) => s.getAttribute('data-state'))).toEqual(['current', 'todo', 'todo', 'todo'])
    expect(screen.queryAllByRole('link').map((l) => l.textContent)).toEqual(['Depois'])
    unmount()
    const { container } = render(
      <SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="horario" />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('com um serviço que pede sala e nenhuma sala, «Salas» entra e os passos passam a 5', () => {
    render(
      <SetupTop tenantId="t" snap={snap(['room_or_equipment', 'service', 'whatsapp'])} current="servicos" />,
    )
    expect(steps()).toHaveLength(5)
    expect(steps()[3]!.getAttribute('data-state')).toBe('current')
  })
})

describe('preparação sem menus (DEC-381)', () => {
  const focus = () => document.documentElement.dataset.setupFocus

  it('com o passo da tela por fazer, a raiz fica marcada; ao sair, deixa de ficar', () => {
    const view = render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    expect(focus()).toBe('true')
    view.unmount()
    expect(focus()).toBeUndefined()
  })

  it('com o passo da tela feito, a raiz não fica marcada, e desmarca quando o passo fica feito', () => {
    const view = render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="horario" />)
    expect(focus()).toBeUndefined()
    view.rerender(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    expect(focus()).toBe('true')
    const withService = snap(['whatsapp'])
    withService.readiness = {
      ...withService.readiness,
      counts: { ...withService.readiness.counts, servicesActive: 1 },
    }
    view.rerender(<SetupTop tenantId="t" snap={withService} current="servicos" />)
    expect(focus()).toBeUndefined()
  })

  // A lista por trás e a ficha por cima montam cada uma o seu topo: fechar uma não desliga a outra.
  it('dois topos ao mesmo tempo: a raiz só desmarca quando o último sai', () => {
    const a = render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    const b = render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    a.unmount()
    expect(focus()).toBe('true')
    b.unmount()
    expect(focus()).toBeUndefined()
  })
})

