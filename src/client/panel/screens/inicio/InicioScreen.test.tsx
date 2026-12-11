// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AgendaAppointmentItem,
  ClinicConfigSnapshot,
  HomeSummary,
  PanelApi,
} from '../../api'
import { homeRoute, panelHref, resolvePanelRoute } from '../../routes'
import { InicioContent } from './InicioScreen'

vi.mock('../../realtime/InboxRealtime', async (orig) => {
  const mod = await orig<typeof import('../../realtime/InboxRealtime')>()
  return { ...mod, useInboxRealtime: () => 'live' }
})

afterEach(() => cleanup())

// Quinta, 10/12/2026, 14:20 em São Paulo (UTC−3).
const NOW = Date.UTC(2026, 11, 10, 17, 20)
const MIN = 60_000

function summary(over: Partial<HomeSummary> = {}): HomeSummary {
  return {
    timezone: 'America/Sao_Paulo',
    today: '2026-12-10',
    weekStart: '2026-12-07',
    needsYou: {
      pendingPix: 1,
      // Sábado 12/12 10:00; vence em 18 min.
      nextPix: {
        contactLabel: 'Camila Rocha',
        amountCents: 5000,
        startsAt: Date.UTC(2026, 11, 12, 13, 0),
        expiresAt: NOW + 18 * MIN,
      },
      presenceAwaiting: 1,
      // Amanhã 9:00; prazo hoje 18:00.
      nextPresence: {
        contactLabel: 'Renata Dias',
        startsAt: Date.UTC(2026, 11, 11, 12, 0),
        deadlineAt: Date.UTC(2026, 11, 10, 21, 0),
      },
      // M-109: uma linha por pessoa, as atrasadas primeiro.
      queue: [
        {
          kind: 'unassigned',
          key: 'conv:c1',
          conversationId: 'c1',
          contactLabel: 'João Pedro Almeida',
          since: NOW - 42 * MIN,
          waitAlertAt: NOW - 27 * MIN,
          needsPerson: false,
          assignmentVersion: 3,
        },
        {
          kind: 'pix',
          key: 'pix:px1',
          chargeId: 'px1',
          conversationId: 'c9',
          contactLabel: 'Camila Rocha',
          amountCents: 5000,
          startsAt: Date.UTC(2026, 11, 12, 13, 0),
          expiresAt: NOW + 18 * MIN,
        },
        {
          kind: 'unassigned',
          key: 'conv:c2',
          conversationId: 'c2',
          contactLabel: 'Maria Conceição Souza',
          since: NOW - 12 * MIN,
          waitAlertAt: NOW + 3 * MIN,
          needsPerson: false,
          assignmentVersion: 1,
        },
        {
          kind: 'presence',
          key: 'presence:a7',
          appointmentId: 'a7',
          contactLabel: 'Renata Dias',
          startsAt: Date.UTC(2026, 11, 11, 12, 0),
          deadlineAt: Date.UTC(2026, 11, 10, 21, 0),
        },
        { kind: 'mine', key: 'mine', count: 3, since: Date.UTC(2026, 11, 10, 16, 47), single: null },
      ],
      total: 7,
    },
    assistantToday: { conversationsAnswered: 14, webBookings: 4, handlingNow: 5 },
    week: { signalsPaidCount: 7, signalsPaidCents: 35000, noShows: 2 },
    clinic: { whatsapp: 'connected', pix: 'connected', presenceAskEnabled: false },
    ...over,
  }
}

function appt(over: Partial<AgendaAppointmentItem>): AgendaAppointmentItem {
  return {
    id: 'apt_1',
    serviceId: 'svc',
    serviceName: 'Limpeza de pele profunda',
    professionalId: 'pro',
    professionalName: 'Gi',
    roomResourceId: 'r1',
    roomResourceName: 'Sala 1',
    startsAt: NOW + 40 * MIN,
    endsAt: NOW + 100 * MIN,
    occupiesUntil: NOW + 100 * MIN,
    status: 'confirmed',
    contactLabel: 'Luíza Fernandes',
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
    ...over,
  } as AgendaAppointmentItem
}

function config(missing: string[] = []): ClinicConfigSnapshot {
  return {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', aiAssistEnabled: true, updatedAt: 1 },
    services: [],
    readiness: {
      missing,
      counts: { servicesActive: 3, professionalsActive: 2, roomsActive: 2 },
    },
  } as unknown as ClinicConfigSnapshot
}

function makeApi(over: Partial<Record<keyof PanelApi, unknown>> = {}) {
  return {
    getHomeSummary: vi.fn(async () => summary()),
    queryAgenda: vi.fn(async () => ({
      appointments: [
        appt({ id: 'a0', startsAt: NOW - 80 * MIN, endsAt: NOW - 20 * MIN, attendance: 'arrived' }),
        appt({ id: 'a1' }),
        appt({
          id: 'a2',
          startsAt: NOW + 100 * MIN,
          endsAt: NOW + 160 * MIN,
          contactLabel: 'João Pedro Almeida',
          presence: { state: 'confirmed' } as AgendaAppointmentItem['presence'],
        }),
      ],
      // Gi livre das 16:30 às 18:00.
      availability: [
        {
          professionalId: 'pro_gi',
          professionalName: 'Gi Souza',
          days: [
            {
              date: '2026-12-10',
              openMinutes: 600,
              busyMinutes: 0,
              windows: [],
              free: [{ startsAt: Date.UTC(2026, 11, 10, 19, 30), endsAt: Date.UTC(2026, 11, 10, 21, 0) }],
              blocks: [],
            },
          ],
        },
      ],
    })),
    listPipelineOpportunities: vi.fn(async () => ({
      opportunities: [],
      counts: [
        { stage: 'novo_contato', label: 'Novo', count: 9 },
        { stage: 'em_atendimento', label: 'Em atendimento', count: 6 },
        { stage: 'horario_proposto', label: 'Proposto', count: 4 },
        { stage: 'agendado', label: 'Agendado', count: 11 },
      ],
    })),
    getClinicConfig: vi.fn(async () => config()),
    ...over,
  } as unknown as PanelApi
}

function renderInicio(api: PanelApi, isOwner = true) {
  return render(
    <InicioContent
      api={api}
      tenantId="t"
      generation={1}
      isOwner={isOwner}
      firstName="Larissa"
      now={NOW}
    />,
  )
}

describe('Início (TEL-14 / DEC-240)', () => {
  it('mostra o que precisa de você, a agenda de hoje, a assistente e a semana', async () => {
    renderInicio(makeApi())
    expect(await screen.findByText('precisam de você')).toBeTruthy()
    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByText('A mais antiga espera há 42 min.')).toBeTruthy()
    const rows = screen.getAllByRole('listitem').filter((li) => li.classList.contains('inicio-queue-row'))
    expect(rows.map((r) => r.querySelector('.inicio-queue-who')?.textContent)).toEqual([
      'João Pedro Almeida',
      'Camila Rocha',
      'Maria Conceição Souza',
      'Renata Dias',
      '3 conversas com você',
    ])
    // Âmbar só no que já passou do prazo ou no Pix que vence em menos de 1 h.
    expect(rows.map((r) => r.getAttribute('data-late'))).toEqual(['true', 'true', null, null, null])
    expect(screen.getByText('espera há 42 min')).toBeTruthy()
    expect(screen.getByText(/Sinal de R\$\s?50 · sábado 10:00/)).toBeTruthy()
    expect(screen.getByText('Pix vence em 18 min')).toBeTruthy()
    expect(screen.getByText('Presença amanhã 9:00', { exact: false })).toBeTruthy()
    expect(screen.getByText('prazo 18:00')).toBeTruthy()
    expect(screen.getByText('desde 13:47')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Assumir: João Pedro Almeida' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lembrar: Camila Rocha' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir: Renata Dias' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Renata Dias/ }).getAttribute('href')).toBe(
      '/c/t/agenda/compromisso/a7',
    )

    expect(screen.getByText('Boa tarde, Larissa')).toBeTruthy()
    expect(screen.getByText('Quinta, 10 de dezembro · 14:20')).toBeTruthy()

    expect(
      await screen.findByText('3 marcações · 1 já atendida · a próxima às 15:00'),
    ).toBeTruthy()
    expect(screen.getByText('Luíza Fernandes')).toBeTruthy()
    expect(screen.getByText('em 40 min')).toBeTruthy()
    expect(screen.getByText('Confirmou')).toBeTruthy()
    expect(screen.getByText('Livre até 18:00 · Gi')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Marcar às 16:30 com Gi' }).getAttribute('href'),
    ).toBe('/c/t/agenda/agendar?date=2026-12-10&time=16%3A30&professionalId=pro_gi')

    // DEC-269(a): abaixo de 1280 px, Assistente e Esta semana numa linha cada.
    const ai = await screen.findByRole('link', { name: /Assistente ligada/ })
    expect(ai.textContent).toMatch(/Assistente ligada · 14 respostas · 4 marcações/)
    expect(ai.getAttribute('href')).toBe('/c/t/clinica/assistente')
    const week = screen.getByRole('link', { name: /Esta semana/ })
    expect(week.textContent).toMatch(/Esta semana · 30 em andamento · R\$\s?350 em sinais · 2 faltas/)
    expect(week.getAttribute('href')).toBe('/c/t/acompanhamento')
    expect(screen.queryByRole('heading', { name: 'Assistente hoje' })).toBeNull()

    // A clínica (desktop) e o ícone do cabeçalho são da responsável.
    expect(screen.getByRole('heading', { name: 'A clínica' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Configurar a clínica' })).toBeTruthy()
  })

  it('DEC-269(a): a partir de 1280 px ficam os cartões da assistente e da semana', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      renderInicio(makeApi())
      expect(await screen.findByRole('heading', { name: /Assistente hoje/ })).toBeTruthy()
      expect(screen.getByText('conversas respondidas')).toBeTruthy()
      expect(screen.getByText('Ligada')).toBeTruthy()
      expect(
        await screen.findByText(/30 clientes em andamento · R\$\s?350 em sinais recebidos · 2 faltas/),
      ).toBeTruthy()
      expect(screen.getByRole('img', { name: 'Novo 9, Em atendimento 6, Proposto 4, Agendado 11' })).toBeTruthy()
      expect(screen.queryByRole('region', { name: 'Resumo de hoje e da semana' })).toBeNull()
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-269(a): para a equipe a linha da assistente não abre a Clínica', async () => {
    renderInicio(makeApi(), false)
    const lines = await screen.findByRole('region', { name: 'Resumo de hoje e da semana' })
    expect(lines.textContent).toMatch(/Assistente ligada · 14 respostas · 4 marcações/)
    expect(screen.queryByRole('link', { name: /Assistente/ })).toBeNull()
    expect(screen.getByRole('link', { name: /Esta semana/ })).toBeTruthy()
  })

  it('sem nada à espera mostra «Tudo em dia»', async () => {
    renderInicio(
      makeApi({
        getHomeSummary: vi.fn(async () =>
          summary({
            needsYou: {
              pendingPix: 0,
              nextPix: null,
              presenceAwaiting: 0,
              nextPresence: null,
              queue: [],
              total: 0,
            },
          }),
        ),
      }),
    )
    expect(await screen.findByText('Tudo em dia')).toBeTruthy()
    expect(
      screen.getByText('Nenhuma conversa espera por você. A assistente atende 5 agora.'),
    ).toBeTruthy()
  })

  it('a atendente vê o mesmo Início sem «A clínica» nem o ícone da Clínica', async () => {
    renderInicio(makeApi({ getClinicConfig: vi.fn(async () => config(['whatsapp'])) }), false)
    expect(await screen.findByText('precisam de você')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'A clínica' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Configurar a clínica' })).toBeNull()
    // A configuração por acabar não substitui o bloco para a atendente.
    expect(screen.queryByText('Quase pronta para atender')).toBeNull()
  })

  it('com a clínica a configurar a responsável vê o progresso no lugar de «Precisa de você» (M-100)', async () => {
    renderInicio(
      makeApi({
        getClinicConfig: vi.fn(async () => config(['whatsapp'])),
        getHomeSummary: vi.fn(async () =>
          summary({ clinic: { whatsapp: 'disconnected', pix: 'disconnected', presenceAskEnabled: false } }),
        ),
        queryAgenda: vi.fn(async () => ({ appointments: [] })),
      }),
    )
    expect(await screen.findByText('Quase pronta para atender')).toBeTruthy()
    expect(
      await screen.findByText('Nenhuma marcação hoje. A agenda já aceita marcações feitas pela equipe.'),
    ).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'Configuração da clínica' }).getAttribute('aria-valuenow')).toBe('4')
    expect(screen.getByRole('link', { name: 'Conectar WhatsApp' })).toBeTruthy()
    expect(screen.queryByText('precisam de você')).toBeNull()
    // Sem WhatsApp conectado, Assistente e Esta semana ficam escondidos.
    await waitFor(() => expect(screen.queryByText('Assistente hoje')).toBeNull())
    expect(screen.queryByText('Esta semana')).toBeNull()
  })

  it('a agenda falha sozinha e volta com «Tentar de novo» (M-99)', async () => {
    const queryAgenda = vi
      .fn()
      .mockRejectedValueOnce(new Error('falhou'))
      .mockResolvedValue({ appointments: [] })
    renderInicio(makeApi({ queryAgenda }))
    expect(await screen.findByText('Não foi possível carregar a agenda de hoje.')).toBeTruthy()
    expect(screen.getByText('precisam de você')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Nenhuma marcação hoje.')).toBeTruthy()
  })
})

describe('fila única do Início (DEC-269(a))', () => {
  it('Assumir atribui com a versão da linha e abre a conversa', async () => {
    const navigate = await import('../../routes')
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const assignInboxConversation = vi.fn(async () => ({
      conversation: { assigneeDisplayName: 'Larissa' },
      systemMessage: null,
      versionMatched: true,
    }))
    renderInicio(makeApi({ assignInboxConversation }))
    await userEvent.click(await screen.findByRole('button', { name: 'Assumir: João Pedro Almeida' }))
    expect(assignInboxConversation).toHaveBeenCalledWith(
      't',
      'c1',
      { expectedAssignmentVersion: 3 },
      expect.anything(),
    )
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'c1' }),
      ),
    )
    spy.mockRestore()
  })

  it('Assumir tarde demais diz quem assumiu e não abre nada', async () => {
    const navigate = await import('../../routes')
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const assignInboxConversation = vi.fn(async () => ({
      conversation: { assigneeDisplayName: 'Bia' },
      systemMessage: null,
      versionMatched: false,
    }))
    renderInicio(makeApi({ assignInboxConversation }))
    await userEvent.click(await screen.findByRole('button', { name: 'Assumir: João Pedro Almeida' }))
    expect(await screen.findByText('Bia assumiu antes de você.')).toBeTruthy()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('Lembrar reenvia a cobrança uma vez e avisa quando foi há pouco', async () => {
    const remindPixCharge = vi
      .fn()
      .mockResolvedValueOnce({ messageId: 'm1', viaTemplate: false })
    renderInicio(makeApi({ remindPixCharge }))
    const btn = await screen.findByRole('button', { name: 'Lembrar: Camila Rocha' })
    await userEvent.click(btn)
    expect(remindPixCharge).toHaveBeenCalledWith('t', 'px1', expect.anything())
    expect(await screen.findByText('Lembrete enviado.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lembrar: Camila Rocha' }).textContent).toBe('Enviado')

    cleanup()
    const tooSoon = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'reminder_too_soon' }))
    renderInicio(makeApi({ remindPixCharge: tooSoon }))
    await userEvent.click(await screen.findByRole('button', { name: 'Lembrar: Camila Rocha' }))
    expect(
      await screen.findByText('O lembrete acabou de sair. Dá para lembrar de novo daqui a 10 min.'),
    ).toBeTruthy()
  })
})

describe('rota do Início (DEC-240)', () => {
  it('abre em /c/:clínica/inicio e é a tela inicial, menos para a profissional', () => {
    expect(resolvePanelRoute('/c/t/inicio')).toEqual({ kind: 'area', area: 'inicio', tenantId: 't' })
    expect(panelHref(homeRoute('t', 'owner'))).toBe('/c/t/inicio')
    expect(panelHref(homeRoute('t', 'attendant'))).toBe('/c/t/inicio')
    expect(panelHref(homeRoute('t', 'professional'))).toBe('/c/t/agenda')
  })
})
