import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, ClinicService, PanelApi } from '../../api'
import { navigatePanel } from '../../routes'
import { ServiceForm } from './ServicesScreen'

vi.mock('../../routes', async (orig) => ({
  ...(await orig<typeof import('../../routes')>()),
  navigatePanel: vi.fn(),
}))

afterEach(cleanup)
beforeEach(() => vi.mocked(navigatePanel).mockClear())

type Res = ClinicConfigSnapshot['resources'][number]
const pro = (id: string, name: string): Res =>
  ({ id, kind: 'professional', name, category: null, active: true, hoursMode: 'clinic' }) as unknown as Res
const room = (id: string, name: string, active = true): Res =>
  ({ id, kind: 'room', name, category: null, active }) as unknown as Res

function newClinic(resources: Res[], services: ClinicService[] = []): ClinicConfigSnapshot {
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

function saved(name: string): ClinicService {
  return {
    id: 'svc_1', name, durationMinutes: 45, bufferMinutes: 15, occupiedMinutes: 60, priceCents: 12000,
    clientExplanation: null, active: true, requiresSignal: false, signalKind: null, signalFixedCents: null,
    signalPercent: null, professionalIds: ['p1'], roomRequirement: { mode: 'none' }, deletable: true,
    createdAt: 0, updatedAt: 0,
  } as ClinicService
}

function api() {
  return {
    upsertService: vi.fn(async () => saved('Limpeza de pele')),
    replaceServiceZones: vi.fn(),
    replaceServiceCombos: vi.fn(),
  }
}

const form = (snap: ClinicConfigSnapshot, a: ReturnType<typeof api>) => (
  <ServiceForm tenantId="t" entityId="novo" snap={snap} api={a as unknown as PanelApi} generation={1} onSaved={async () => {}} />
)

/**
 * Guardado o primeiro serviço pelo passo rápido, segue-se para o passo que falta, seja qual for a
 * resposta a «Onde acontece?» (a escolha das salas não pode decidir para onde se vai).
 */
async function continuesToNextStep(
  rerender: (ui: ReactElement) => void,
  resources: Res[],
  a: ReturnType<typeof api>,
) {
  expect(navigatePanel).not.toHaveBeenCalled()
  rerender(form(newClinic(resources, [saved('Peeling')]), a))
  await waitFor(() =>
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'whatsapp' })),
  )
  expect(navigatePanel).not.toHaveBeenCalledWith(expect.objectContaining({ section: 'servicos' }))
}

describe('Primeiro serviço: nome, duração e preço, o resto à vista', () => {
  it('guarda com o padrão à vista e só depois de o servidor devolver o serviço segue para o passo que falta', async () => {
    const a = api()
    const { rerender } = render(form(newClinic([pro('p1', 'Ana')]), a))
    expect(screen.getByRole('heading', { name: 'Qual é o primeiro serviço?' })).toBeTruthy()
    const defaults = screen.getByRole('region', { name: 'O que já fica definido' })
    expect(defaults.textContent).toContain('Ana')
    expect(defaults.textContent).toContain('Sem sala definida')
    expect(defaults.textContent).toContain('15 min')
    expect(screen.getByText(/Sem preço, a IA não informa valor/)).toBeTruthy()
    expect(screen.getByText('A seguir: whatsapp')).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Limpeza de pele' } })
    fireEvent.change(screen.getByLabelText('Preço'), { target: { value: '120,00' } })
    expect(screen.queryByText(/Sem preço, a IA não informa valor/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))

    await waitFor(() => expect(a.upsertService).toHaveBeenCalled())
    const body = (a.upsertService.mock.calls as unknown[][])[0]![1] as Record<string, unknown>
    expect(body).toMatchObject({
      name: 'Limpeza de pele',
      priceCents: 12000,
      bufferMinutes: 15,
      professionalIds: ['p1'],
      roomRequirement: { mode: 'none' },
    })
    expect(navigatePanel).not.toHaveBeenCalled()

    rerender(form(newClinic([pro('p1', 'Ana')], [saved('Limpeza de pele')]), a))
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'whatsapp' })),
    )
  })

  it('quando o serviço é o último passo, segue para «Clínica pronta» (DEC-366)', async () => {
    const a = api()
    const before = newClinic([pro('p1', 'Ana')])
    before.readiness.missing = ['service']
    const { rerender } = render(form(before, a))
    expect(screen.getByText('A seguir: clínica pronta')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Peeling' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.upsertService).toHaveBeenCalled())
    const after = newClinic([pro('p1', 'Ana')], [saved('Peeling')])
    after.readiness.missing = []
    rerender(form(after, a))
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'pronta' })),
    )
  })

  it('com salas ativas, pergunta onde acontece sem nada escolhido e só guarda depois da escolha (DEC-364 (ii))', async () => {
    const a = api()
    const rooms = [pro('p1', 'Ana'), room('r2', 'Sala 2'), room('r1', 'Sala 1'), room('r3', 'Antiga', false)]
    const { rerender } = render(form(newClinic(rooms), a))
    const where = screen.getByRole('group', { name: 'Onde acontece' })
    const chips = [...where.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])
    expect(chips).toEqual([
      ['Sem espaço definido', 'false'],
      ['Sala 1', 'false'],
      ['Sala 2', 'false'],
    ])
    expect(screen.getByRole('region', { name: 'O que já fica definido' }).textContent).not.toContain('Onde acontece')
    fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Peeling' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    expect(await screen.findByText(/Escolha uma ou mais salas, ou Sem espaço definido/)).toBeTruthy()
    expect(a.upsertService).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Sala 2' }))
    expect(screen.queryByText(/Escolha uma ou mais salas/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.upsertService).toHaveBeenCalled())
    const body = (a.upsertService.mock.calls as unknown[][])[0]![1] as Record<string, unknown>
    expect(body.roomRequirement).toEqual({ mode: 'rooms', resourceIds: ['r2'] })
    await continuesToNextStep(rerender, rooms, a)
  })

  it('com salas, «Sem espaço definido» também vale', async () => {
    const a = api()
    const rooms = [pro('p1', 'Ana'), room('r1', 'Sala 1')]
    const { rerender } = render(form(newClinic(rooms), a))
    fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Avaliação' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sem espaço definido' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.upsertService).toHaveBeenCalled())
    const body = (a.upsertService.mock.calls as unknown[][])[0]![1] as Record<string, unknown>
    expect(body.roomRequirement).toEqual({ mode: 'none' })
    await continuesToNextStep(rerender, rooms, a)
  })

  it('com salas, «Mais opções» leva a escolha para a ficha completa', () => {
    render(form(newClinic([pro('p1', 'Ana'), room('r1', 'Sala 1'), room('r2', 'Sala 2')]), api()))
    fireEvent.click(screen.getByRole('button', { name: 'Sala 1' }))
    fireEvent.click(screen.getByRole('button', { name: /Mais opções/ }))
    expect(screen.queryByRole('heading', { name: 'Qual é o primeiro serviço?' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sala 1' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Sala 2' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('sem nome não guarda', () => {
    render(form(newClinic([pro('p1', 'Ana')]), api()))
    const save = screen.getByRole('button', { name: 'Salvar e continuar' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
  })

  it('«Mais opções» abre a ficha completa com o que já se escreveu e o padrão escolhido', () => {
    render(form(newClinic([pro('p1', 'Ana')]), api()))
    fireEvent.change(screen.getByLabelText(/Nome, como o cliente pede/), { target: { value: 'Drenagem' } })
    fireEvent.click(screen.getByRole('button', { name: /Mais opções/ }))
    expect(screen.queryByRole('heading', { name: 'Qual é o primeiro serviço?' })).toBeNull()
    expect((screen.getByLabelText('Nome no catálogo') as HTMLInputElement).value).toBe('Drenagem')
    expect(screen.getByRole('button', { name: 'Sem espaço definido' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('com um serviço já cadastrado abre a ficha completa', () => {
    render(form(newClinic([pro('p1', 'Ana')], [saved('Limpeza de pele')]), api()))
    expect(screen.queryByRole('heading', { name: 'Qual é o primeiro serviço?' })).toBeNull()
    expect(screen.getByLabelText('Nome no catálogo')).toBeTruthy()
  })
})
