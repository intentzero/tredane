// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AgendaAppointmentItem,
  ClinicConfigSnapshot,
  HomeSummary,
  PanelApi,
} from '../../api'
import { homeRoute, panelHref, resolvePanelRoute } from '../../routes'
import { InicioContent } from './InicioScreen'
import { NeedsYouQueue } from './NeedsYouQueue'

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
    // Várias conversas com você abrem Conversas já em «Minhas».
    expect(
      rows[4]!.querySelector('a.inicio-queue-main')?.getAttribute('href') ?? rows[4]!.querySelector('a')?.getAttribute('href'),
    ).toBe('/c/t/conversas?filtro=minhas')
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

    // DEC-271(a): abaixo de 1280 px, Assistente e Esta semana numa linha cada,
    // o título por cima e cada dado inteiro (a quebra só cai entre dados).
    const ai = await screen.findByRole('link', { name: /Assistente ligada/ })
    expect(ai.textContent).toMatch(/Assistente ligada atende 5 conversas agora/)
    // DEC-326 (3): as respostas e as marcações de hoje vão para «O que correu bem hoje».
    const good = screen.getByRole('region', { name: 'O que correu bem hoje' })
    expect(within(good).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '14conversas respondidas pela assistente',
      '4marcações feitas pelas clientes',
    ])
    expect(ai.getAttribute('href')).toBe('/c/t/clinica/assistente')
    const week = screen.getByRole('link', { name: /Esta semana/ })
    expect(week.textContent).toMatch(/Esta semana 30 em andamento · R\$\s?350 em sinais · 2 faltas/)
    expect(
      [...week.querySelectorAll('.inicio-line-fact')].map((el) => el.textContent?.replace(/\s/g, ' ')),
    ).toEqual(['30 em andamento', 'R$ 350 em sinais', '2 faltas'])
    expect(week.getAttribute('href')).toBe('/c/t/acompanhamento')
    expect(screen.queryByRole('heading', { name: 'Assistente hoje' })).toBeNull()

    // A clínica (desktop) e o ícone do cabeçalho são da responsável.
    expect(screen.getByRole('heading', { name: 'A clínica' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Configurar a clínica' })).toBeTruthy()
  })

  it('DEC-271(a) / DEC-284: a partir de 1280 px ficam o cartão do dia, a assistente e a semana', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      const api = makeApi({
        getInboxConversation: vi.fn(async () => ({
          id: 'c1', status: 'open', assigneeClerkUserId: null, messages: [], messagingWindow: { open: true },
        })),
      })
      renderInicio(api)
      // DEC-284: a assistente é um número em Fraunces ao lado do cartão do dia e da ocupação.
      expect(await screen.findByRole('heading', { name: 'A assistente hoje' })).toBeTruthy()
      expect(screen.getByText(/conversas? respondidas? · \d+ marcaç(ão|ões) pela página/)).toBeTruthy()
      expect(screen.getByRole('heading', { name: 'O dia até agora' })).toBeTruthy()
      expect(screen.getByRole('heading', { name: 'Ocupação em 7 dias' })).toBeTruthy()
      // A ocupação é a dos sete dias a contar de hoje (DEC-260), não a da semana de segunda a domingo.
      expect(api.queryAgenda).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ view: 'week', weekStart: 'date' }),
        expect.anything(),
      )
      expect(await screen.findByText('0 de 10 horas ocupadas')).toBeTruthy()
      expect(
        await screen.findByText(/30 clientes em andamento · R\$\s?350 em sinais recebidos · 2 faltas/),
      ).toBeTruthy()
      expect(screen.getByRole('img', { name: 'Novo 9, Em atendimento 6, Proposto 4, Agendado 11' })).toBeTruthy()
      expect(screen.queryByRole('region', { name: 'Resumo de hoje e da semana' })).toBeNull()
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-327 (2): no desktop «· N sinais Pix pagos» só aparece com pelo menos um', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      const { unmount } = renderInicio(
        makeApi({
        getInboxConversation: vi.fn(async () => ({
          id: 'c1', status: 'open', assigneeClerkUserId: null, messages: [], messagingWindow: { open: true },
        })),
          getHomeSummary: vi.fn(async () => summary({ todayPix: { signalsPaidCount: 0, signalsPaidCents: 0 } })),
        }),
      )
      await screen.findByRole('heading', { name: 'A assistente hoje' })
      expect(screen.queryByText(/sina(l|is) Pix pagos?/)).toBeNull()
      unmount()
      renderInicio(
        makeApi({
        getInboxConversation: vi.fn(async () => ({
          id: 'c1', status: 'open', assigneeClerkUserId: null, messages: [], messagingWindow: { open: true },
        })),
          getHomeSummary: vi.fn(async () => summary({ todayPix: { signalsPaidCount: 2, signalsPaidCents: 9000 } })),
        }),
      )
      expect(await screen.findByText(/· 2 sinais Pix pagos/)).toBeTruthy()
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-326 (2): no celular «Seu dia» vem no topo, com o anel, a faixa e a próxima, no lugar de «Hoje na agenda»', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.startsWith('not all'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      renderInicio(makeApi())
      const card = await screen.findByRole('region', { name: 'Seu dia' })
      await waitFor(() => expect(within(card).getByText('1 atendimento feito de 3')).toBeTruthy())
      expect(within(card).getByText(/Faltam 2 atendimentos/)).toBeTruthy()
      expect(card.querySelectorAll('.inicio-day-dot')).toHaveLength(3)
      expect(within(card).getByRole('link', { name: /Limpeza de pele profunda/ })).toBeTruthy()
      expect(screen.queryByRole('heading', { name: 'Hoje na agenda' })).toBeNull()
      // O cartão do dia vem antes da fila.
      const order = [...document.querySelectorAll('.inicio-col--main > section')].map((el) => el.getAttribute('aria-labelledby'))
      expect(order[0]).toBe('inicio-dia')
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-326 (2): no desktop o anel e a faixa entram no cartão do dia', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280') || (q.includes('768') && !q.startsWith('not all')),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      renderInicio(
        makeApi({
          getInboxConversation: vi.fn(async () => ({
            id: 'c1', status: 'open', assigneeClerkUserId: null, messages: [], messagingWindow: { open: true },
          })),
        }),
      )
      const hero = (await screen.findByRole('heading', { name: 'O dia até agora' })).closest('section')!
      await waitFor(() => expect(hero.querySelector('.inicio-hero-day .inicio-day-track')).toBeTruthy())
      expect(within(hero).getByText('1 atendimento feito de 3')).toBeTruthy()
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-326 (3): com os sinais de hoje (responsável), «O que correu bem hoje» tem três números', async () => {
    renderInicio(
      makeApi({
        getHomeSummary: vi.fn(async () =>
          summary({ todayPix: { signalsPaidCount: 3, signalsPaidCents: 15000 } }),
        ),
      }),
    )
    const good = await screen.findByRole('region', { name: 'O que correu bem hoje' })
    expect(within(good).getAllByRole('listitem').at(-1)?.textContent).toBe('3sinais Pix pagos')
  })

  it('DEC-327 (1): com os três números a zero, «O que correu bem hoje» não aparece', async () => {
    renderInicio(
      makeApi({
        getHomeSummary: vi.fn(async () =>
          summary({
            assistantToday: { conversationsAnswered: 0, webBookings: 0, handlingNow: 0 },
            todayPix: { signalsPaidCount: 0, signalsPaidCents: 0 },
          }),
        ),
      }),
    )
    await screen.findByRole('heading', { name: 'Como vai a clínica' })
    expect(screen.queryByRole('region', { name: 'O que correu bem hoje' })).toBeNull()
  })

  it('DEC-271(a): para a equipe a linha da assistente não abre a Clínica', async () => {
    renderInicio(makeApi(), false)
    const lines = await screen.findByRole('region', { name: 'Resumo de hoje e da semana' })
    expect(lines.textContent).toMatch(/Assistente ligada atende 5 conversas agora/)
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
     // DEC-318: abrir já sem pendências não festeja; o boneco descansa e não há confetes.
    const done = document.querySelector('.inicio-card--done')!
    expect(done.querySelector('svg.bn-descansar')).toBeTruthy()
    expect(done.querySelector('.inicio-confetti')).toBeNull()
    expect(done.getAttribute('data-celebrate')).toBeNull()
  })

  it('DEC-318: o boneco acena ao lado da saudação e só ilustra', async () => {
    renderInicio(makeApi())
    await screen.findByText('precisam de você')
    const boneco = document.querySelector('.inicio-hello svg.bn-acenar')!
    expect(boneco).toBeTruthy()
    expect(boneco.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelector('.panel-boneco')).toBeNull()
  })

  it('DEC-318: quando a fila acaba de esvaziar, o boneco festeja com confetes', () => {
    render(
      <NeedsYouQueue
        api={makeApi()}
        tenantId="t1"
        generation={1}
        summary={summary({
          needsYou: { pendingPix: 0, nextPix: null, presenceAwaiting: 0, nextPresence: null, queue: [], total: 0 },
        })}
        timezone="America/Sao_Paulo"
        now={Date.UTC(2026, 11, 14, 18)}
        onChanged={() => {}}
        celebrate
      />,
    )
    const done = document.querySelector('.inicio-card--done')!
    expect(done.getAttribute('data-celebrate')).toBe('true')
    expect(done.querySelector('svg.bn-festejar')).toBeTruthy()
    expect(done.querySelector('.inicio-confetti')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('DEC-326 (4): no celular a fila mostra 3 linhas e «Ver todas (N)» abre o resto no lugar', async () => {
    render(
      <NeedsYouQueue
        api={makeApi()}
        tenantId="t1"
        generation={1}
        summary={summary()}
        timezone="America/Sao_Paulo"
        now={NOW}
        onChanged={() => {}}
        limit={3}
      />,
    )
    expect(document.querySelectorAll('.inicio-queue-row')).toHaveLength(3)
    expect(screen.queryByText(/E mais/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Ver todas (7)' }))
    expect(document.querySelectorAll('.inicio-queue-row')).toHaveLength(5)
    expect(screen.queryByRole('button', { name: /Ver todas/ })).toBeNull()
  })

  it('DEC-326 (4): do tablet para cima a fila vem inteira, sem «Ver todas»', () => {
    render(
      <NeedsYouQueue
        api={makeApi()}
        tenantId="t1"
        generation={1}
        summary={summary()}
        timezone="America/Sao_Paulo"
        now={NOW}
        onChanged={() => {}}
      />,
    )
    expect(document.querySelectorAll('.inicio-queue-row')).toHaveLength(5)
    expect(screen.queryByRole('button', { name: /Ver todas/ })).toBeNull()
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

describe('fila única do Início (DEC-271(a))', () => {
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
    expect(remindPixCharge).toHaveBeenCalledWith('t', 'px1', { authorDisplayName: 'Larissa' }, expect.anything())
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

describe('Início no desktop: fila e pré-visualização (DEC-271(e))', () => {
  const original = window.matchMedia
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
  })
  afterEach(() => {
    window.matchMedia = original
  })

  function conv(id: string, over: Record<string, unknown> = {}) {
    return {
      id,
      status: 'open',
      assigneeClerkUserId: null,
      assigneeDisplayName: null,
      assignmentVersion: 3,
      needsPerson: true,
      contact: { id: `ct_${id}`, waId: '5511900000000', displayName: 'João Pedro Almeida', blockedAt: null },
      messagingWindow: { open: true },
      pendingCommunications: [
        // Outro tipo pendente vem antes: o motivo é só o do alerta à equipe.
        { id: 'pc0', kind: 'presence_reply', status: 'open', detailText: 'Resposta de presença', startedAt: 1, alertAfterAt: 1, alertedAt: null, proposalId: null },
        { id: 'pc1', kind: 'alter_awaiting_team', status: 'alerted', detailText: 'A IA prometeu retorno da equipe', startedAt: 1, alertAfterAt: 1, alertedAt: 1, proposalId: null },
      ],
      messages: [
        { id: 'm1', direction: 'inbound', body: 'Vocês fazem depilação a laser masculina?', authorDisplayName: null, createdAt: NOW - 42 * MIN },
        { id: 'm2', direction: 'outbound', body: 'Fazemos, sim.', authorDisplayName: 'IA', createdAt: NOW - 42 * MIN },
        { id: 'm3', direction: 'system', body: 'Conversa pausada', authorDisplayName: null, createdAt: NOW - 41 * MIN },
      ],
      ...over,
    }
  }

  function previewApi(over: Partial<Record<keyof PanelApi, unknown>> = {}) {
    return makeApi({
      getInboxConversation: vi.fn(async (_t: string, id: string) => conv(id)),
      assignInboxConversation: vi.fn(async () => ({
        versionMatched: true,
        conversation: { assigneeClerkUserId: 'user_me', assigneeDisplayName: 'Larissa', assignmentVersion: 4 },
      })),
      sendInboxMessage: vi.fn(async (_t: string, _c: string, body: { body: string }) => ({
        duplicate: false,
        conversation: {},
        message: { id: 'm9', direction: 'outbound', body: body.body, authorDisplayName: 'Larissa', createdAt: NOW },
      })),
      getAppointment: vi.fn(async () => ({
        id: 'a7',
        serviceName: 'Limpeza de pele',
        professionalName: 'Gi',
        roomResourceName: 'Sala 1',
        startsAt: Date.UTC(2026, 11, 11, 12, 0),
      })),
      ...over,
    })
  }

  function renderWide(api: PanelApi) {
    return render(
      <InicioContent api={api} tenantId="t" generation={1} isOwner firstName="Larissa" viewerId="user_me" now={NOW} />,
    )
  }

  it('abre com a primeira linha à direita: mensagens, motivo e Assumir e enviar', async () => {
    const api = previewApi()
    renderWide(api)
    const preview = await screen.findByRole('region', { name: 'Pré-visualização: João Pedro Almeida' })
    expect(await within(preview).findByText('Vocês fazem depilação a laser masculina?')).toBeTruthy()
    expect(within(preview).getByText('IA')).toBeTruthy()
    // Mensagens de sistema não entram na pré-visualização.
    expect(within(preview).queryByText('Conversa pausada')).toBeNull()
    expect(within(preview).getByText('A IA prometeu retorno da equipe')).toBeTruthy()
    expect(within(preview).queryByText('Resposta de presença')).toBeNull()
    expect(within(preview).getByRole('button', { name: 'Assumir e enviar' })).toBeTruthy()
    expect(within(preview).getByRole('link', { name: 'Abrir em Conversas' }).getAttribute('href')).toBe(
      '/c/t/conversas/c1',
    )
    const first = screen
      .getAllByRole('link', { name: /João Pedro Almeida/ })
      .find((a) => a.classList.contains('inicio-queue-main'))!
    expect(first.getAttribute('aria-current')).toBe('true')
  })

  it('Assumir e enviar atribui com a versão da conversa e envia com o nome de quem escreve', async () => {
    const api = previewApi()
    const user = userEvent.setup()
    renderWide(api)
    const field = await screen.findByRole('textbox', { name: 'Resposta para João Pedro Almeida' })
    await user.type(field, 'Oi, João! Sou a Larissa.')
    await user.click(screen.getByRole('button', { name: 'Assumir e enviar' }))
    await waitFor(() =>
      expect(api.sendInboxMessage).toHaveBeenCalledWith(
        't',
        'c1',
        expect.objectContaining({ body: 'Oi, João! Sou a Larissa.', authorDisplayName: 'Larissa' }),
        expect.anything(),
      ),
    )
    expect(api.assignInboxConversation).toHaveBeenCalledWith(
      't',
      'c1',
      { expectedAssignmentVersion: 3 },
      expect.anything(),
    )
    expect(await screen.findByText('Oi, João! Sou a Larissa.')).toBeTruthy()
    expect(screen.getByText('Enviada.')).toBeTruthy()
  })

  it('se o envio falha depois de assumir, a nova tentativa só envia (não reatribui nem acusa a própria pessoa)', async () => {
    let calls = 0
    const api = previewApi({
      sendInboxMessage: vi.fn(async (_t: string, _c: string, body: { body: string }) => {
        calls += 1
        if (calls === 1) throw new Error('rede')
        return {
          duplicate: false,
          conversation: {},
          message: { id: 'm9', direction: 'outbound', body: body.body, authorDisplayName: 'Larissa', createdAt: NOW },
        }
      }),
    })
    const user = userEvent.setup()
    renderWide(api)
    const field = await screen.findByRole('textbox', { name: 'Resposta para João Pedro Almeida' })
    await user.type(field, 'Oi!')
    await user.click(screen.getByRole('button', { name: 'Assumir e enviar' }))
    expect(await screen.findByText('A mensagem não foi enviada. Tente de novo.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText('Enviada.')).toBeTruthy()
    expect(api.assignInboxConversation).toHaveBeenCalledTimes(1)
    expect(api.sendInboxMessage).toHaveBeenCalledTimes(2)
  })

  it('se a conversa já ficou com a própria pessoa noutra versão, envia em vez de dizer que ela assumiu antes', async () => {
    const api = previewApi({
      assignInboxConversation: vi.fn(async () => ({
        versionMatched: false,
        conversation: { assigneeClerkUserId: 'user_me', assigneeDisplayName: 'Larissa', assignmentVersion: 5 },
      })),
    })
    const user = userEvent.setup()
    renderWide(api)
    const field = await screen.findByRole('textbox', { name: 'Resposta para João Pedro Almeida' })
    await user.type(field, 'Oi!')
    await user.click(screen.getByRole('button', { name: 'Assumir e enviar' }))
    expect(await screen.findByText('Enviada.')).toBeTruthy()
    expect(screen.queryByText(/assumiu antes de você/)).toBeNull()
  })

  it('se outra pessoa assumiu antes, não envia e o texto fica no campo', async () => {
    const api = previewApi({
      assignInboxConversation: vi.fn(async () => ({
        versionMatched: false,
        conversation: { assigneeClerkUserId: 'user_ana', assigneeDisplayName: 'Ana', assignmentVersion: 4 },
      })),
    })
    const user = userEvent.setup()
    renderWide(api)
    const field = await screen.findByRole('textbox', { name: 'Resposta para João Pedro Almeida' })
    await user.type(field, 'Oi!')
    await user.click(screen.getByRole('button', { name: 'Assumir e enviar' }))
    expect(await screen.findByText('Ana assumiu antes de você. A mensagem não foi enviada.')).toBeTruthy()
    expect(api.sendInboxMessage).not.toHaveBeenCalled()
  })

  it('já com você é só Enviar; com outra pessoa, fechada ou fora das 24 h leva a Conversas', async () => {
    for (const [over, text] of [
      [{ assigneeClerkUserId: 'user_ana', assigneeDisplayName: 'Ana' }, 'Está com Ana.'],
      [{ status: 'closed' }, 'A conversa está encerrada.'],
      [{ messagingWindow: { open: false } }, /24 h/],
    ] as const) {
      const api = previewApi({ getInboxConversation: vi.fn(async (_t: string, id: string) => conv(id, over)) })
      const { unmount } = renderWide(api)
      expect(await screen.findByText(text)).toBeTruthy()
      expect(screen.queryByRole('textbox', { name: /Resposta para/ })).toBeNull()
      unmount()
    }
    const api = previewApi({
      getInboxConversation: vi.fn(async (_t: string, id: string) => conv(id, { assigneeClerkUserId: 'user_me' })),
    })
    renderWide(api)
    expect(await screen.findByRole('button', { name: 'Enviar' })).toBeTruthy()
  })

  it('tocar noutra linha troca a pré-visualização sem sair do Início; presença mostra o horário', async () => {
    const navigate = await import('../../routes')
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const api = previewApi()
    const user = userEvent.setup()
    renderWide(api)
    await screen.findByRole('region', { name: 'Pré-visualização: João Pedro Almeida' })
    await user.click(screen.getByRole('link', { name: /Renata Dias/ }))
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
    const preview = await screen.findByRole('region', { name: 'Pré-visualização: Renata Dias' })
    expect(await within(preview).findByText('Limpeza de pele')).toBeTruthy()
    expect(within(preview).getByText('Gi · Sala 1')).toBeTruthy()
    expect(within(preview).getByRole('link', { name: 'Abrir na Agenda' }).getAttribute('href')).toBe(
      '/c/t/agenda/compromisso/a7',
    )
    expect(api.getAppointment).toHaveBeenCalledWith('t', 'a7', expect.anything())
  })

  it('abaixo de 1280 px não há pré-visualização e tocar na linha abre a conversa', async () => {
    window.matchMedia = original
    const api = previewApi()
    renderWide(api)
    await screen.findByText('precisam de você')
    expect(screen.queryByRole('region', { name: /Pré-visualização/ })).toBeNull()
    expect(api.getInboxConversation).not.toHaveBeenCalled()
  })

  describe('indicadores (DEC-286)', () => {
    const windows = [3, 4, 2, 30, 36, 40, 44, 43].map((arrived, i) => ({
      startsOn: `2026-${i < 2 ? '10' : i < 6 ? '11' : '12'}-0${i + 1}`,
      arrived,
      noShows: i === 7 ? 3 : 5,
      unrecorded: i === 7 ? 2 : 0,
      revenueCents: i === 7 ? 648000 : 500000,
      arrivedWithoutPrice: i === 7 ? 1 : 0,
      signalsPaidCents: i === 7 ? 84000 : 0,
    }))
    const conversation = vi.fn(async () => ({
      id: 'c1', status: 'open', assigneeClerkUserId: null, messages: [], messagingWindow: { open: true },
    }))
    const indicators = {
      windows,
      baselineReady: true,
      assistantDaily: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ date: `2026-12-0${n}`, conversationsAnswered: n })),
    }

    it('a responsável vê comparências, faltas e faturamento estimado, com a comparação em palavras', async () => {
      renderInicio(makeApi({ getInboxConversation: conversation, getHomeSummary: vi.fn(async () => summary({ indicators })) }))
      const section = await screen.findByRole('region', { name: 'Como vai a clínica' })
      const arrived = within(section).getByRole('button', { name: /Comparências/ })
      expect(arrived.textContent).toContain('43')
      expect(arrived.textContent).toContain('93% das presenças registradas · 2 sem registro')
      expect(arrived.textContent).toContain('6 a mais')
      const noShows = within(section).getByRole('button', { name: /Faltas/ })
      expect(noShows.textContent).toContain('2 a menos')
      const revenue = within(section).getByRole('button', { name: /Faturamento estimado/ })
      expect(revenue.textContent).toContain('R$ 6.480')
      expect(revenue.textContent).toContain('1 atendimento sem preço ficou de fora')
      expect(within(section).getByRole('img', { name: 'Faltas: tendência de 8 semanas' })).toBeTruthy()
      expect(
        within(section).getByRole('img', { name: 'Faltas: tendência de 8 semanas' }).getAttribute('data-kind'),
      ).toBe('trend')
    })

    it('DEC-327 (4): com valor cobrado em todas as comparências da janela, diz só «Faturamento»', async () => {
      const charged = {
        ...indicators,
        windows: windows.map((w, i) => (i === windows.length - 1 ? { ...w, arrivedCharged: w.arrived } : w)),
      }
      renderInicio(makeApi({ getInboxConversation: conversation, getHomeSummary: vi.fn(async () => summary({ indicators: charged })) }))
      const section = await screen.findByRole('region', { name: 'Como vai a clínica' })
      expect(within(section).queryByRole('button', { name: /Faturamento estimado/ })).toBeNull()
      expect(within(section).getByRole('button', { name: /^Faturamento/ })).toBeTruthy()
    })

    it('tocar num indicador abre as oito semanas em tabela e tocar de novo fecha', async () => {
      renderInicio(makeApi({ getInboxConversation: conversation, getHomeSummary: vi.fn(async () => summary({ indicators })) }))
      const section = await screen.findByRole('region', { name: 'Como vai a clínica' })
      const noShows = within(section).getByRole('button', { name: /Faltas/ })
      expect(noShows.getAttribute('aria-expanded')).toBe('false')
      fireEvent.click(noShows)
      expect(noShows.getAttribute('aria-expanded')).toBe('true')
      const detail = within(section).getByRole('region', { name: 'Faltas por semana' })
      expect(within(detail).getByText('38 faltas registradas em 8 semanas.')).toBeTruthy()
      expect(within(detail).getAllByRole('columnheader')).toHaveLength(8)
      fireEvent.click(noShows)
      expect(within(section).queryByRole('region', { name: 'Faltas por semana' })).toBeNull()
    })

    it('DEC-326 (6)(v): o detalhe das Faltas lista quem faltou nos 7 dias, com a conversa de cada pessoa', async () => {
      const navigate = await import('../../routes')
      const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
      const base = makeApi()
      const queryAgenda = vi.fn(async (_t: string, q: { date: string; view: string }) =>
        q.date === '2026-12-08'
          ? {
              appointments: [
                appt({ id: 'n1', startsAt: NOW - 50 * 60 * MIN, attendance: 'no_show', contactLabel: 'Bruna Lima', conversationId: 'c7' }),
                appt({ id: 'n2', startsAt: NOW - 20 * 60 * MIN, attendance: 'no_show', contactLabel: 'Paula Reis' }),
                appt({ id: 'ok', startsAt: NOW - 30 * 60 * MIN, attendance: 'arrived', contactLabel: 'Veio' }),
                appt({ id: 'cx', startsAt: NOW - 30 * 60 * MIN, attendance: 'no_show', status: 'cancelled', contactLabel: 'Cancelada' }),
              ],
              availability: [],
            }
          : (base.queryAgenda as (...a: unknown[]) => unknown)(_t, q),
      )
      renderInicio(
        makeApi({
          getInboxConversation: conversation,
          getHomeSummary: vi.fn(async () => summary({ indicators })),
          queryAgenda,
        }),
      )
      const section = await screen.findByRole('region', { name: 'Como vai a clínica' })
      fireEvent.click(within(section).getByRole('button', { name: /Faltas/ }))
      const detail = within(section).getByRole('region', { name: 'Faltas por semana' })
      await within(detail).findByText('Paula Reis')
      expect(queryAgenda).toHaveBeenCalledWith('t', { date: '2026-12-08', view: 'week', weekStart: 'date' }, expect.anything())
      const names = within(detail).getAllByRole('link').map((a) => a.querySelector('strong')?.textContent)
      expect(names).toEqual(['Paula Reis', 'Bruna Lima'])
      fireEvent.click(within(detail).getByRole('link', { name: /Bruna Lima/ }))
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'c7' }))
      spy.mockRestore()
    })

    it('sem os valores em dinheiro (quem não é a responsável) o faturamento não aparece', async () => {
      const redacted = {
        ...indicators,
        windows: windows.map((w) => ({ ...w, revenueCents: null, arrivedWithoutPrice: null, signalsPaidCents: null })),
      }
      renderInicio(makeApi({ getInboxConversation: conversation, getHomeSummary: vi.fn(async () => summary({ indicators: redacted })) }), false)
      const section = await screen.findByRole('region', { name: 'Como vai a clínica' })
      expect(within(section).getByRole('button', { name: /Comparências/ })).toBeTruthy()
      expect(within(section).queryByRole('button', { name: /Faturamento/ })).toBeNull()
    })

    it('clínica sem presenças registradas: a linha fica rente à base, tracejada e sem faixa', async () => {
      const empty = {
        ...indicators,
        baselineReady: false,
        windows: windows.map((w) => ({ ...w, arrived: 0, noShows: 0, unrecorded: 0, revenueCents: 0, arrivedWithoutPrice: 0, signalsPaidCents: 0 })),
      }
      renderInicio(makeApi({ getInboxConversation: conversation, getHomeSummary: vi.fn(async () => summary({ indicators: empty })) }))
      const section = await screen.findByRole('region', { name: 'Como vai a clínica' })
      const line = within(section).getByRole('img', { name: 'Faltas: tendência de 8 semanas' })
      expect(line.getAttribute('data-kind')).toBe('empty')
      expect(line.querySelector('.inicio-spark-area')).toBeNull()
      expect(line.querySelector('.inicio-spark-dot')).toBeNull()
    })
  })
})