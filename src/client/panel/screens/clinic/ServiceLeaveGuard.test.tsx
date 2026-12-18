import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, ClinicService, PanelApi } from '../../api'
import { ServiceForm } from './ServicesScreen'

/**
 * Sem simular `navigatePanel`: a navegação passa pelo guarda de saída real (`leaveGuard.ts`).
 * Uma ficha guardada não está suja, seja qual for o caminho (seguir no passo rápido, ir à lista),
 * e o guarda só pergunta com uma folha que se vê, também no passo rápido.
 */

type Res = ClinicConfigSnapshot['resources'][number]
const pro = (id: string, name: string): Res =>
  ({ id, kind: 'professional', name, category: null, active: true, hoursMode: 'clinic' }) as unknown as Res
const room = (id: string, name: string): Res =>
  ({ id, kind: 'room', name, category: null, active: true }) as unknown as Res

function clinic(resources: Res[], services: ClinicService[] = []): ClinicConfigSnapshot {
  return {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
    resources,
    services,
    weeklyWindows: [{ id: 'w1', resourceId: '__clinic__', dayOfWeek: 1, startMinute: 540, endMinute: 1080 }],
    blocks: [],
    readiness: {
      missing: services.some((s) => s.active) ? ['whatsapp'] : ['service', 'whatsapp'],
      counts: { servicesActive: services.length, professionalsActive: 1, roomsActive: 0, resourcesWithWeekly: 1 },
    },
  } as unknown as ClinicConfigSnapshot
}

function saved(roomRequirement: ClinicService['roomRequirement']): ClinicService {
  return {
    id: 'svc_1', name: 'Peeling', durationMinutes: 60, bufferMinutes: 15, occupiedMinutes: 75, priceCents: null,
    clientExplanation: null, active: true, requiresSignal: false, signalKind: null, signalFixedCents: null,
    signalPercent: null, professionalIds: ['p1'], roomRequirement, deletable: true, createdAt: 0, updatedAt: 0,
  } as ClinicService
}

function api() {
  return {
    upsertService: vi.fn(async () => saved({ mode: 'none' })),
    replaceServiceZones: vi.fn(),
    replaceServiceCombos: vi.fn(),
  }
}

const form = (snap: ClinicConfigSnapshot, a: ReturnType<typeof api>): ReactElement => (
  <ServiceForm tenantId="t" entityId="novo" snap={snap} api={a as unknown as PanelApi} generation={1} onSaved={async () => {}} />
)

const START = '/c/t/clinica/servicos/novo'

beforeEach(() => window.history.replaceState(null, '', START))
afterEach(cleanup)

describe('Ficha do serviço e o guarda de saída', () => {
  const cases: { label: string; resources: Res[]; choose?: string; requirement: ClinicService['roomRequirement'] }[] = [
    { label: 'sem salas', resources: [pro('p1', 'Ana')], requirement: { mode: 'none' } },
    {
      label: 'com salas, escolhendo uma',
      resources: [pro('p1', 'Ana'), room('r1', 'Sala 1')],
      choose: 'Sala 1',
      requirement: { mode: 'rooms', resourceIds: ['r1'] },
    },
    {
      label: 'com salas, «Sem espaço definido»',
      resources: [pro('p1', 'Ana'), room('r1', 'Sala 1')],
      choose: 'Sem espaço definido',
      requirement: { mode: 'none' },
    },
  ]

  for (const c of cases) {
    it(`primeiro serviço guardado (${c.label}) segue para o passo que falta sem perguntar`, async () => {
      const a = api()
      const { rerender } = render(form(clinic(c.resources), a))
      fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Peeling' } })
      if (c.choose) fireEvent.click(screen.getByRole('button', { name: c.choose }))
      fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
      await waitFor(() => expect(a.upsertService).toHaveBeenCalled())

      rerender(form(clinic(c.resources, [saved(c.requirement)]), a))
      await waitFor(() => expect(window.location.pathname).toBe('/c/t/clinica/whatsapp'))
      expect(screen.queryByText('Sair sem salvar')).toBeNull()
    })
  }

  it('no passo rápido, «Voltar» com algo escrito pergunta com uma folha visível', async () => {
    render(form(clinic([pro('p1', 'Ana')]), api()))
    fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Peeling' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Voltar' })[0]!)
    expect(await screen.findByText('Sair sem salvar')).toBeTruthy()
    expect(window.location.pathname).toBe(START)
    fireEvent.click(screen.getByText('Sair sem salvar'))
    await waitFor(() => expect(window.location.pathname).toBe('/c/t/clinica/servicos'))
  })

  it('no passo rápido, «Voltar» sem nada escrito sai sem perguntar', () => {
    render(form(clinic([pro('p1', 'Ana')]), api()))
    fireEvent.click(screen.getAllByRole('button', { name: 'Voltar' })[0]!)
    expect(window.location.pathname).toBe('/c/t/clinica/servicos')
  })
})
