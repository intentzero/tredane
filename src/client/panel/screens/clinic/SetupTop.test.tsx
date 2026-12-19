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
  it('no primeiro serviço: «Passo 3 de 4», a barra e o que já ficou feito', () => {
    render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    expect(screen.getByText('Passo 3 de 4')).toBeTruthy()
    const bar = screen.getByRole('progressbar', { name: 'Passos prontos' })
    expect(bar.getAttribute('aria-valuetext')).toBe('Passo 3 de 4, 2 prontos')
    expect([...bar.children].map((c) => c.getAttribute('data-state'))).toEqual([
      'done',
      'done',
      'current',
      'todo',
    ])
    const chips = within(screen.getByRole('list')).getAllByRole('link')
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/^Horário da clínica, pronto: /),
      'Profissionais, pronto: Marina',
    ])
    fireEvent.click(chips[1]!)
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'recursos', entityId: 'profissionais' }),
    )
  })

  it('«Depois» leva ao Início', () => {
    render(<SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="servicos" />)
    fireEvent.click(screen.getByRole('link', { name: 'Depois' }))
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'area', area: 'inicio', tenantId: 't' })
  })

  it('no primeiro passo não há etiquetas; com o passo da tela feito, o topo some', () => {
    const fresh = snap(['weekly_availability', 'professional', 'service', 'whatsapp'], {
      weeklyWindows: [],
      resources: [],
    })
    fresh.readiness.counts.professionalsActive = 0
    const { unmount } = render(<SetupTop tenantId="t" snap={fresh} current="horario" />)
    expect(screen.getByText('Passo 1 de 4')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    unmount()
    const { container } = render(
      <SetupTop tenantId="t" snap={snap(['service', 'whatsapp'])} current="horario" />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('com um serviço que pede sala e nenhuma sala, «Salas» entra e a contagem passa a 5', () => {
    render(
      <SetupTop tenantId="t" snap={snap(['room_or_equipment', 'service', 'whatsapp'])} current="servicos" />,
    )
    expect(screen.getByText('Passo 4 de 5')).toBeTruthy()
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

