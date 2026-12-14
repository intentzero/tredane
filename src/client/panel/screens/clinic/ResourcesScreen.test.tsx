import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, ClinicResource, PanelApi } from '../../api'
import { PanelApiError } from '../../api'
import { ResourceForm, ResourcesList } from './ResourcesScreen'

afterEach(cleanup)

function res(over: Partial<ClinicResource>): ClinicResource {
  return {
    id: 'pro_1',
    kind: 'professional',
    name: 'Dra. Paula Reis',
    category: null,
    active: true,
    futureAppointmentCount: 0,
    hasAppointmentHistory: true,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

function snap(resources: ClinicResource[]): ClinicConfigSnapshot {
  return {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
    resources,
    services: [],
    weeklyWindows: [],
    blocks: [],
  } as unknown as ClinicConfigSnapshot
}

function renderForm(resource: ClinicResource, api: Partial<PanelApi> = {}) {
  const onSaved = vi.fn(async () => {})
  // DEC-204: a ficha profissional lê a Equipe (getTeam) e o login ligado.
  const panelApi = {
    getTeam: vi.fn(async () => ({ tenantId: 't', members: [], invitations: [] })),
    getProfessionalLogin: vi.fn(async () => null),
    ...api,
  } as PanelApi
  render(
    <ResourceForm
      tenantId="t"
      kind={resource.kind === 'professional' ? 'professional' : 'room'}
      entityId={resource.id}
      snap={snap([resource])}
      api={panelApi}
      generation={1}
      onSaved={onSaved}
    />,
  )
  return { onSaved, api: panelApi }
}

describe('ResourcesList — filtro de inativos', () => {
  it('esconde inativos por padrão e mostra ao ligar «Mostrar inativas»', () => {
    render(
      <ResourcesList
        tenantId="t"
        snap={snap([res({ id: 'a', name: 'Ativa' }), res({ id: 'b', name: 'Antiga', active: false })])}
      />,
    )
    expect(screen.getByText('Ativa')).toBeTruthy()
    expect(screen.queryByText('Antiga')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Mostrar inativas (1)' }))
    expect(screen.getByText('Antiga')).toBeTruthy()
  })
})

describe('ResourceForm — ciclo de vida', () => {
  it('não tem mais a caixa de seleção; mostra «Desativar» e sem «Excluir» com histórico', () => {
    renderForm(res({}), {})
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Desativar' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Excluir/ })).toBeNull()
    expect(screen.queryByText(/Desactivar/)).toBeNull()
  })

  it('sem compromissos futuros desativa direto', async () => {
    const deactivateResource = vi.fn(async () => ({
      ...res({ active: false }),
      reassigned: [],
      keptAppointmentIds: [],
    }))
    renderForm(res({}), { deactivateResource } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Desativar' }))
    await waitFor(() => expect(deactivateResource).toHaveBeenCalled())
    expect((deactivateResource.mock.calls[0] as unknown[])[2]).toEqual([])
    await screen.findByText(/foi desativado para novos agendamentos/)
  })

  it('com futuros abre a lista com sugestão e envia remanejamento escolhido', async () => {
    const listResourceFutureAppointments = vi.fn(async () => ({
      resource: res({ futureAppointmentCount: 2 }),
      appointments: [
        {
          appointmentId: 'apt_1',
          serviceId: 's',
          serviceName: 'Limpeza de pele',
          contactLabel: 'Paciente A',
          startsAt: Date.UTC(2030, 0, 7, 13),
          endsAt: Date.UTC(2030, 0, 7, 14),
          professionalId: 'pro_1',
          roomResourceId: null,
          version: 3,
          candidates: [{ id: 'pro_2', name: 'Bia Souza' }],
          suggestedResourceId: 'pro_2',
        },
        {
          appointmentId: 'apt_2',
          serviceId: 's',
          serviceName: 'Limpeza de pele',
          contactLabel: null,
          startsAt: Date.UTC(2030, 0, 7, 15),
          endsAt: Date.UTC(2030, 0, 7, 16),
          professionalId: 'pro_1',
          roomResourceId: null,
          version: 1,
          candidates: [],
          suggestedResourceId: null,
        },
      ],
    }))
    const deactivateResource = vi.fn(async () => ({
      ...res({ active: false }),
      reassigned: [{ appointmentId: 'apt_1', fromResourceId: 'pro_1', toResourceId: 'pro_2' }],
      keptAppointmentIds: ['apt_2'],
    }))
    renderForm(res({ futureAppointmentCount: 2 }), {
      listResourceFutureAppointments,
      deactivateResource,
    } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Desativar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Há 2 compromissos futuros/)).toBeTruthy()
    expect(within(dialog).getByText('Remanejar para Bia Souza')).toBeTruthy()
    expect(within(dialog).getByText('Manter neste horário')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remanejar 1 e desativar' }))
    await waitFor(() => expect(deactivateResource).toHaveBeenCalled())
    expect((deactivateResource.mock.calls[0] as unknown[])[2]).toEqual([
      { appointmentId: 'apt_1', targetResourceId: 'pro_2', expectedVersion: 3 },
    ])
    await screen.findByText(/1 compromisso\(s\) remanejado\(s\)/)
  })

  it('«Manter todos» desativa só para novos agendamentos', async () => {
    const listResourceFutureAppointments = vi.fn(async () => ({
      resource: res({ futureAppointmentCount: 1 }),
      appointments: [
        {
          appointmentId: 'apt_1',
          serviceId: 's',
          serviceName: null,
          contactLabel: null,
          startsAt: Date.UTC(2030, 0, 7, 13),
          endsAt: Date.UTC(2030, 0, 7, 14),
          professionalId: 'pro_1',
          roomResourceId: null,
          version: 1,
          candidates: [{ id: 'pro_2', name: 'Bia Souza' }],
          suggestedResourceId: 'pro_2',
        },
      ],
    }))
    const deactivateResource = vi.fn(async () => ({
      ...res({ active: false }),
      reassigned: [],
      keptAppointmentIds: ['apt_1'],
    }))
    renderForm(res({ futureAppointmentCount: 1 }), {
      listResourceFutureAppointments,
      deactivateResource,
    } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Desativar' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Manter todos' }))
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Desativar só para novos agendamentos' }),
    )
    await waitFor(() => expect(deactivateResource).toHaveBeenCalled())
    expect((deactivateResource.mock.calls[0] as unknown[])[2]).toEqual([])
  })

  it('inativo mostra «Reativar»', async () => {
    const setResourceActive = vi.fn(async () => res({ active: true }))
    renderForm(res({ active: false }), { setResourceActive } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Reativar' }))
    await waitFor(() => expect(setResourceActive).toHaveBeenCalledWith('t', 'pro_1', true, expect.anything()))
  })

  it('sem histórico permite excluir com confirmação; erro do servidor é claro', async () => {
    const deleteResource = vi.fn(async () => {
      throw new PanelApiError(409, 'resource_has_history' as never)
    })
    renderForm(res({ hasAppointmentHistory: false }), { deleteResource } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Excluir profissional' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/não pode ser desfeita/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir permanentemente' }))
    await waitFor(() => expect(deleteResource).toHaveBeenCalled())
    await screen.findByText(/já teve compromissos/)
  })
})

describe('ResourceForm — volta para a lista certa', () => {
  it('Voltar numa sala volta para a aba Salas; num profissional, para Profissionais', () => {
    renderForm(res({ id: 'room_1', kind: 'room', name: 'Sala fictícia' }), {})
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(window.location.pathname).toMatch(/\/recursos\/salas$/)
    cleanup()
    renderForm(res({}), {})
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(window.location.pathname).toMatch(/\/recursos$/)
  })
})

// ---------------------------------------------------------------------------
// Rascunho das fichas (DEC-105, #335) e ficha da sala (DEC-106, #336).
// ---------------------------------------------------------------------------

type ServiceLite = ClinicConfigSnapshot['services'][number]

function svc(over: Partial<ServiceLite>): ServiceLite {
  return {
    id: 'svc_1',
    name: 'Peeling',
    active: true,
    durationMinutes: 60,
    bufferMinutes: 0,
    priceCents: null,
    clientExplanation: null,
    professionalIds: [],
    roomRequirement: { mode: 'none' },
    requiresSignal: false,
    signalKind: null,
    signalFixedCents: null,
    signalPercent: null,
    weeklyWindows: [],
    ...over,
  } as unknown as ServiceLite
}

function room(over: Partial<ClinicResource> = {}): ClinicResource {
  return res({ id: 'room_1', kind: 'room', name: 'Sala fictícia', capacity: 1, ...over })
}

function renderDraft(
  resource: ClinicResource,
  services: ServiceLite[],
  api: Partial<PanelApi> = {},
) {
  const onSaved = vi.fn(async () => {})
  const upsertResource = vi.fn(async () => ({ ...resource }))
  const upsertService = vi.fn(async () => ({}))
  const panelApi = {
    getTeam: vi.fn(async () => ({ tenantId: 't', members: [], invitations: [] })),
    getProfessionalLogin: vi.fn(async () => null),
    upsertResource,
    upsertService,
    ...api,
  } as unknown as PanelApi
  render(
    <ResourceForm
      tenantId="t"
      kind={resource.kind === 'professional' ? 'professional' : 'room'}
      entityId={resource.id}
      snap={{ ...snap([resource]), services } as ClinicConfigSnapshot}
      api={panelApi}
      generation={1}
      onSaved={onSaved}
    />,
  )
  return { onSaved, upsertResource, upsertService, api: panelApi }
}

const bar = () => screen.queryByRole('region', { name: 'Alterações por salvar' })
const nameInput = () => screen.getByLabelText('Nome da sala ou equipamento') as HTMLInputElement

describe('ResourceForm — rascunho da sala (DEC-105, #335)', () => {
  it('sem alterações não há barra; nome e chip só entram no rascunho e nada grava', () => {
    const { upsertResource, upsertService } = renderDraft(room(), [svc({})])
    expect(bar()).toBeNull()

    fireEvent.change(nameInput(), { target: { value: 'Sala nova' } })
    fireEvent.click(screen.getByRole('button', { name: 'Peeling' }))

    const region = bar()!
    expect(within(region).getByText('2 alterações')).toBeTruthy()
    expect(region.textContent).toContain('muda Onde acontece em Peeling')
    expect(upsertResource).not.toHaveBeenCalled()
    expect(upsertService).not.toHaveBeenCalled()
    // Com rascunho aberto não se desativa a ficha por engano.
    expect(screen.getByRole('button', { name: 'Desativar' }).hasAttribute('disabled')).toBe(true)
  })

  it('Descartar repõe nome, chip, capacidade e frase, e a barra some sem gravar', () => {
    const { upsertResource, upsertService } = renderDraft(
      room({ capacity: 2, sharedSpaceNotice: 'Espaço compartilhado.' }),
      [svc({})],
    )
    fireEvent.change(nameInput(), { target: { value: 'Sala nova' } })
    fireEvent.click(screen.getByRole('button', { name: 'Peeling' }))
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar' }))
    fireEvent.click(screen.getByRole('button', { name: /Uma profissional para todas/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mesmo sexo neste horário' }))
    fireEvent.click(screen.getByRole('button', { name: /Mais/ }))
    fireEvent.change(screen.getByLabelText(/Frase para a confirmação/), { target: { value: 'Outra.' } })
    expect(within(bar()!).getByText('6 alterações')).toBeTruthy()

    fireEvent.click(within(bar()!).getByRole('button', { name: 'Descartar' }))

    expect(bar()).toBeNull()
    expect(nameInput().value).toBe('Sala fictícia')
    expect(screen.getByRole('button', { name: 'Peeling' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('group', { name: 'Capacidade' }).textContent).toContain('2')
    expect(
      screen.getByRole('button', { name: /Cada profissional com a seu cliente/ }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      (screen.getByRole('checkbox', { name: 'Mesmo sexo neste horário' }) as HTMLInputElement).checked,
    ).toBe(false)
    expect((screen.getByLabelText(/Frase para a confirmação/) as HTMLInputElement).value).toBe(
      'Espaço compartilhado.',
    )
    expect(upsertResource).not.toHaveBeenCalled()
    expect(upsertService).not.toHaveBeenCalled()
  })

  it('Salvar grava a ficha e depois «Onde acontece» do serviço marcado', async () => {
    const { upsertResource, upsertService, onSaved } = renderDraft(room(), [svc({})])
    fireEvent.change(nameInput(), { target: { value: 'Sala nova' } })
    fireEvent.click(screen.getByRole('button', { name: 'Peeling' }))
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(upsertResource).toHaveBeenCalledTimes(1)
    const [, body, opts] = upsertResource.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
      { resourceId?: string },
    ]
    expect(body).toMatchObject({ kind: 'room', name: 'Sala nova', capacity: 1 })
    expect(opts.resourceId).toBe('room_1')
    expect(upsertService).toHaveBeenCalledTimes(1)
    const [, svcBody, svcOpts] = upsertService.mock.calls[0] as unknown as [
      string,
      { roomRequirement: unknown },
      { serviceId: string },
    ]
    expect(svcBody.roomRequirement).toEqual({ mode: 'rooms', resourceIds: ['room_1'] })
    expect(svcOpts.serviceId).toBe('svc_1')
  })

  it('falha ao salvar mantém o que foi digitado e a barra', async () => {
    const upsertResource = vi.fn(async () => {
      throw new Error('rede')
    })
    const { onSaved } = renderDraft(room(), [svc({})], { upsertResource } as unknown as Partial<PanelApi>)
    fireEvent.change(nameInput(), { target: { value: 'Sala nova' } })
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Salvar' }))

    expect((await screen.findByRole('alert')).textContent).toBeTruthy()
    expect(nameInput().value).toBe('Sala nova')
    expect(within(bar()!).getByText('1 alteração')).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('desmarcar o único lugar de um serviço é recusado e o serviço não é gravado (DEC-082)', async () => {
    const { upsertService } = renderDraft(room(), [
      svc({ roomRequirement: { mode: 'rooms', resourceIds: ['room_1'] } } as Partial<ServiceLite>),
    ])
    const chip = screen.getByRole('button', { name: 'Peeling' })
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(chip)
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Salvar' }))

    expect((await screen.findByRole('alert')).textContent).toContain('único lugar do serviço')
    expect(upsertService).not.toHaveBeenCalled()
    expect(chip.getAttribute('aria-pressed')).toBe('false')
  })

  it('Voltar com rascunho pergunta antes de sair; «Continuar a editar» mantém o rascunho', async () => {
    renderDraft(room(), [svc({})])
    fireEvent.change(nameInput(), { target: { value: 'Sala nova' } })
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Alterações não salvas')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar a editar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(nameInput().value).toBe('Sala nova')
  })
})

describe('ResourceForm — rascunho da profissional (DEC-105, #335)', () => {
  it('chip de serviço nomeia o efeito em «Quem faz» e só grava com Salvar; Descartar repõe', () => {
    const { upsertResource, upsertService } = renderDraft(res({}), [svc({})])
    fireEvent.click(screen.getByRole('button', { name: 'Peeling' }))
    expect(bar()!.textContent).toContain('1 alteração')
    expect(bar()!.textContent).toContain('muda Quem faz em Peeling')
    expect(upsertResource).not.toHaveBeenCalled()
    expect(upsertService).not.toHaveBeenCalled()

    fireEvent.click(within(bar()!).getByRole('button', { name: 'Descartar' }))
    expect(bar()).toBeNull()
    expect(screen.getByRole('button', { name: 'Peeling' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('Descartar repõe também «Também atende no WhatsApp»', () => {
    renderDraft(res({}), [])
    const sw = screen.getByRole('switch', { name: 'Também atende no WhatsApp' }) as HTMLInputElement
    fireEvent.click(sw)
    expect(bar()!.textContent).toContain('1 alteração')
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Descartar' }))
    expect(bar()).toBeNull()
    expect(sw.checked).toBe(false)
  })
})

describe('ResourceForm — ficha da sala (DEC-106, #336)', () => {
  it('capacidade 1: sem modo nem sexo; ao subir para 2 aparecem os dois cartões e «Mesmo sexo»', () => {
    renderDraft(room(), [])
    expect(screen.getByRole('button', { name: 'Diminuir' }).hasAttribute('disabled')).toBe(true)
    expect(screen.queryByRole('radiogroup', { name: 'Modo de atendimento' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Mesmo sexo neste horário' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Aumentar' }))

    const modes = screen.getByRole('radiogroup', { name: 'Modo de atendimento' })
    expect(within(modes).getAllByRole('button')).toHaveLength(2)
    expect(screen.getByRole('checkbox', { name: 'Mesmo sexo neste horário' })).toBeTruthy()
  })

  it('capacidade para em 50', () => {
    renderDraft(room({ capacity: 50 }), [])
    expect(screen.getByRole('button', { name: 'Aumentar' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Diminuir' }).hasAttribute('disabled')).toBe(false)
  })

  it('ao voltar a 1, o que se grava é modo por profissional e sem «Mesmo sexo»', async () => {
    const { upsertResource } = renderDraft(
      room({ capacity: 2, attendanceMode: 'uma_para_todas', sameSexInSlot: true }),
      [],
    )
    fireEvent.click(screen.getByRole('button', { name: 'Diminuir' }))
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(upsertResource).toHaveBeenCalled())
    expect((upsertResource.mock.calls[0] as unknown[])[1]).toMatchObject({
      capacity: 1,
      attendanceMode: 'cada_profissional',
      sameSexInSlot: false,
    })
  })

  it('«Mais» fechado esconde a frase do WhatsApp e a manutenção; aberto mostra e a frase grava com Salvar', async () => {
    const { upsertResource } = renderDraft(room(), [])
    expect(screen.queryByLabelText(/Frase para a confirmação/)).toBeNull()
    expect(screen.queryByText('Fechada para manutenção')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Mais/ }))
    expect(screen.getByText('Fechada para manutenção')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Frase para a confirmação/), {
      target: { value: 'O espaço é compartilhado.' },
    })
    expect(upsertResource).not.toHaveBeenCalled()
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(upsertResource).toHaveBeenCalled())
    expect((upsertResource.mock.calls[0] as unknown[])[1]).toMatchObject({
      sharedSpaceNotice: 'O espaço é compartilhado.',
    })
  })

  it('«Serviços feitos aqui» avisa que muda «Onde acontece» e só grava ao Salvar', () => {
    renderDraft(room(), [svc({})])
    expect(screen.getByRole('group', { name: 'Serviços feitos em Sala fictícia' })).toBeTruthy()
    expect(screen.getByText(/Marcar muda «Onde acontece» no serviço\. Só grava ao Salvar\./)).toBeTruthy()
  })

  it('o tipo de uma ficha já criada não muda', () => {
    renderDraft(room(), [])
    fireEvent.click(screen.getByRole('radio', { name: 'Equipamento' }))
    expect(screen.getByRole('radio', { name: 'Sala' }).getAttribute('aria-checked')).toBe('true')
    expect(bar()).toBeNull()
  })
})

describe('ResourceForm — equipamento (DEC-106, #336)', () => {
  const equipment = () => res({ id: 'eq_1', kind: 'equipment', name: 'Laser fictício' })

  it('não tem capacidade, modo, sexo, serviços nem frase do WhatsApp; «Mais» só tem manutenção', () => {
    renderDraft(equipment(), [svc({})])
    expect(screen.getByRole('radio', { name: 'Equipamento' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('group', { name: 'Capacidade' })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Modo de atendimento' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Mesmo sexo neste horário' })).toBeNull()
    expect(screen.queryByText('Serviços feitos aqui')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Mais/ }))
    expect(screen.getByText('Fechada para manutenção')).toBeTruthy()
    expect(screen.queryByLabelText(/Frase para a confirmação/)).toBeNull()
  })

  it('grava como equipamento, sem capacidade, modo nem sexo no pedido', async () => {
    const { upsertResource, upsertService } = renderDraft(equipment(), [svc({})])
    fireEvent.change(nameInput(), { target: { value: 'Laser novo' } })
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(upsertResource).toHaveBeenCalled())
    const body = (upsertResource.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(body).toMatchObject({ kind: 'equipment', name: 'Laser novo' })
    for (const key of ['capacity', 'attendanceMode', 'sameSexInSlot', 'sharedSpaceNotice']) {
      expect(body).not.toHaveProperty(key)
    }
    expect(upsertService).not.toHaveBeenCalled()
  })
})
