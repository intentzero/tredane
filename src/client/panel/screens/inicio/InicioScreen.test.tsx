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
      // Como no servidor: a agenda marca quando só falta o WhatsApp (ou nada).
      agendaConfigured: missing.every((m) => m === 'whatsapp'),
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
    // DEC-331: como no canvas, o título fora do cartão e cada linha numa frase com o assunto.
    const head = await screen.findByRole('heading', { name: /Precisam de você/ })
    expect(head.textContent).toBe('Precisam de você · 7')
    expect(screen.getByText('o mais urgente primeiro')).toBeTruthy()
    const rows = screen.getAllByRole('listitem').filter((li) => li.classList.contains('inicio-queue-row'))
    expect(
      rows.map((r) => [r.querySelector('.inicio-queue-who')?.textContent, r.querySelector('.inicio-queue-what')?.textContent]),
    ).toEqual([
      ['João Pedro Almeida está sem ninguém a atender', 'Há 42 min'],
      ['Sinal Pix de Camila Rocha por pagar', 'sáb. 12/12 · 10:00 · vence em 18 min'],
      ['Maria Conceição Souza está sem ninguém a atender', 'Há 12 min'],
      ['Renata Dias não confirmou presença', 'Amanhã · 09:00 · prazo 18:00'],
      ['3 conversas esperam a sua resposta', 'Desde 13:47'],
    ])
    // Âmbar só no que já passou do prazo ou no Pix que vence em menos de 1 h.
    expect(rows.map((r) => r.getAttribute('data-late'))).toEqual(['true', 'true', null, null, null])
    // O ícone redondo diz o assunto: conversa, Pix, presença.
    expect(rows.map((r) => r.querySelector('.inicio-queue-icon')?.getAttribute('data-tone'))).toEqual([
      'talk',
      'pix',
      'talk',
      'presence',
      'mine',
    ])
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
    // DEC-331: a data sem a hora; no celular a curta, com a clínica.
    expect(screen.getByText('Quinta, 10 de dezembro')).toBeTruthy()
    expect(screen.getByText('Qui., 10 dez')).toBeTruthy()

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
    expect(week.textContent).toMatch(/Esta semana 30 em andamento · R\$ 350,00 em sinais · 2 faltas/)
    expect(
      [...week.querySelectorAll('.inicio-line-fact')].map((el) => el.textContent?.replace(/\s/g, ' ')),
    ).toEqual(['30 em andamento', 'R$ 350,00 em sinais', '2 faltas'])
    expect(week.getAttribute('href')).toBe('/c/t/acompanhamento')
    expect(screen.queryByRole('heading', { name: 'Assistente hoje' })).toBeNull()

    // DEC-331: o cartão «A clínica» saiu; o ícone do cabeçalho continua a ser da responsável.
    expect(screen.queryByRole('heading', { name: 'A clínica' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Configurar a clínica' })).toBeTruthy()
  })

  it('DEC-353: a partir de 1280 px o Início segue o celular: «Seu dia», a fila e a coluna da direita', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280') || (q.includes('768') && !q.startsWith('not all')),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      const api = makeApi()
      renderInicio(api)
      const day = await screen.findByRole('region', { name: 'Seu dia' })
      await waitFor(() => expect(within(day).getByText('1 atendimento feito de 3')).toBeTruthy())
      // O primeiro bloco da coluna principal é o dia; saem a frase grande e a pré-visualização.
      const order = [...document.querySelectorAll('.inicio-col--main > section')].map((el) => el.getAttribute('aria-labelledby'))
      expect(order[0]).toBe('inicio-dia')
      expect(screen.queryByRole('heading', { name: 'O dia até agora' })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'A assistente hoje' })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Hoje na agenda' })).toBeNull()
      expect(screen.queryByRole('region', { name: /Pré-visualização/ })).toBeNull()
      // À direita: o que correu bem, os indicadores com a ocupação e as linhas da assistente e da semana.
      const side = document.querySelector('.inicio-col--side') as HTMLElement
      expect(within(side).getByRole('region', { name: 'O que correu bem hoje' })).toBeTruthy()
      expect(await within(side).findByRole('heading', { name: 'Ocupação' })).toBeTruthy()
      expect(await within(side).findByText('10 h livres')).toBeTruthy()
      expect(api.queryAgenda).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ view: 'week', weekStart: 'date' }),
        expect.anything(),
      )
      expect(await within(side).findByRole('link', { name: /Assistente ligada/ })).toBeTruthy()
      expect(within(side).getByRole('link', { name: /Esta semana/ })).toBeTruthy()
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-338 (1): para a atendente a linha «Esta semana» não tem o valor dos sinais', async () => {
    renderInicio(
      makeApi({
        getHomeSummary: vi.fn(async () =>
          summary({ week: { signalsPaidCount: 7, signalsPaidCents: null, noShows: 2 } }),
        ),
      }),
      false,
    )
    const week = await screen.findByRole('link', { name: /Esta semana/ })
    expect(
      [...week.querySelectorAll('.inicio-line-fact')].map((el) => el.textContent?.replace(/\s/g, ' ')),
    ).toEqual(['30 em andamento', '2 faltas'])
    expect(week.textContent).not.toMatch(/R\$/)
  })

  it('DEC-353: no desktop «O que correu bem hoje» tem os sinais Pix pagos, como no celular', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280') || (q.includes('768') && !q.startsWith('not all')),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      renderInicio(
        makeApi({ getHomeSummary: vi.fn(async () => summary({ todayPix: { signalsPaidCount: 2, signalsPaidCents: 9000 } })) }),
      )
      const good = await screen.findByRole('region', { name: 'O que correu bem hoje' })
      expect(within(good).getAllByRole('listitem').map((li) => li.textContent)).toContain('2sinais Pix pagos')
    } finally {
      window.matchMedia = original
    }
  })

  it('DEC-326 (2): no celular «Seu dia» vem no topo, com o anel, a faixa e a próxima, no lugar de «Hoje na agenda»', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('max-width: 767.98px'),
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

  it('DEC-353: no desktop «Seu dia» tem o anel, a faixa e os próximos horários com o livre', async () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('1280') || (q.includes('768') && !q.startsWith('not all')),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    try {
      renderInicio(makeApi())
      const card = await screen.findByRole('region', { name: 'Seu dia' })
      await waitFor(() => expect(card.querySelector('.inicio-ring')).toBeTruthy())
      expect(card.querySelector('.inicio-day-track')).toBeTruthy()
      // A próxima não se repete: vai em destaque na lista, por baixo da faixa.
      expect(card.querySelector('.inicio-day-next')).toBeNull()
      expect(card.querySelector('.inicio-agenda-list > li[data-next]')).toBeTruthy()
      expect(within(card).getByRole('link', { name: 'Marcar às 16:30 com Gi' })).toBeTruthy()
      expect(within(card).getByRole('link', { name: 'Ver agenda' }).getAttribute('href')).toBe('/c/t/agenda')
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
      screen.getByText('Ninguém espera por você. A assistente atende 5 agora e avisa se precisar.'),
    ).toBeTruthy()
     // DEC-318: abrir já sem pendências não festeja; o boneco descansa e não há confetes.
    const done = document.querySelector('.inicio-card--done')!
    expect(done.querySelector('svg.bn-descansar')).toBeTruthy()
    expect(done.querySelector('.inicio-confetti')).toBeNull()
    expect(done.getAttribute('data-celebrate')).toBeNull()
  })

  it('DEC-372 (1): presença por marcar entra na fila (a mesma da Agenda) e nunca há «Tudo em dia» com ela', async () => {
    const startsAt = Date.UTC(2026, 11, 18, 12, 0) // 09:00 em São Paulo
    renderInicio(
      makeApi({
        getHomeSummary: vi.fn(async () =>
          summary({
            needsYou: {
              pendingPix: 0,
              nextPix: null,
              presenceAwaiting: 0,
              nextPresence: null,
              queue: [
                { kind: 'attendance', key: 'attendance:a1', appointmentId: 'a1', contactLabel: 'Larissa Fictícia', startsAt },
              ],
              total: 1,
              nonConversationTotal: 1,
            },
          }),
        ),
      }),
    )
    expect(await screen.findByText('Larissa Fictícia: chegou?')).toBeTruthy()
    expect(screen.queryByText('Tudo em dia')).toBeNull()
    expect(screen.getByRole('heading', { name: /Precisam de você/ }).textContent).toMatch(/1/)
  })

  it('DEC-318: o boneco acena ao lado da saudação e só ilustra', async () => {
    renderInicio(makeApi())
    await screen.findByRole('heading', { name: /Precisam de você/ })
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
    expect(await screen.findByRole('heading', { name: /Precisam de você/ })).toBeTruthy()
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
    expect(screen.getByRole('progressbar', { name: 'Configuração da clínica' }).getAttribute('aria-valuenow')).toBe('3')
    expect(screen.getByText('3 de 4')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Conectar WhatsApp' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /Precisam de você/ })).toBeNull()
    // Sem WhatsApp conectado, Assistente e Esta semana ficam escondidos.
    await waitFor(() => expect(screen.queryByText('Assistente hoje')).toBeNull())
    expect(screen.queryByText('Esta semana')).toBeNull()
  })

  it('clínica nova: o caminho a contar de 0, sem o dia por cima (DEC-367)', async () => {
    const empty = config(['weekly_availability', 'professional', 'service', 'whatsapp'])
    empty.readiness.counts = { servicesActive: 0, professionalsActive: 0, roomsActive: 0, resourcesWithWeekly: 0 }
    renderInicio(
      makeApi({
        getClinicConfig: vi.fn(async () => empty),
        getHomeSummary: vi.fn(async () =>
          summary({ clinic: { whatsapp: 'disconnected', pix: 'disconnected', presenceAskEnabled: false } }),
        ),
        queryAgenda: vi.fn(async () => ({ appointments: [] })),
      }),
    )
    expect(await screen.findByText('Prepare a clínica para atender')).toBeTruthy()
    expect(screen.getByText('Comece por aqui')).toBeTruthy()
    expect(screen.getByText('0 de 4')).toBeTruthy()
    // Salas não conta: nenhum serviço a pede.
    const steps = within(screen.getByRole('list', { name: 'Passos da configuração' })).queryAllByRole('link')
    expect(steps.map((a) => a.querySelector('strong')?.textContent)).toEqual([
      'Horário da clínica',
      'Profissionais',
      'Serviços',
      'WhatsApp',
    ])
    expect(steps[0]!.getAttribute('aria-current')).toBe('step')
    expect(within(steps[0]!).getByText('Agora')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Começar pelo horário' })).toBeTruthy()
    expect(screen.getByText('A agenda do dia aparece aqui quando a clínica puder marcar.')).toBeTruthy()
    expect(screen.queryByText(/Nenhuma marcação hoje/)).toBeNull()
  })

  it('a agenda falha sozinha e volta com «Tentar de novo» (M-99)', async () => {
    const queryAgenda = vi
      .fn()
      .mockRejectedValueOnce(new Error('falhou'))
      .mockResolvedValue({ appointments: [] })
    renderInicio(makeApi({ queryAgenda }))
    expect(await screen.findByText('Não foi possível carregar a agenda de hoje.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Precisam de você/ })).toBeTruthy()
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

describe('Início no desktop: a fila como no celular (DEC-353)', () => {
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

  it('DEC-353: sem pré-visualização; tocar na linha da fila abre a conversa', async () => {
    const navigate = await import('../../routes')
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const api = previewApi()
    const user = userEvent.setup()
    renderWide(api)
    await screen.findByRole('heading', { name: /Precisam de você/ })
    expect(screen.queryByRole('region', { name: /Pré-visualização/ })).toBeNull()
    expect(api.getInboxConversation).not.toHaveBeenCalled()
    const row = screen
      .getAllByRole('link', { name: /João Pedro Almeida/ })
      .find((a) => a.classList.contains('inicio-queue-main'))!
    expect(row.getAttribute('aria-current')).toBeNull()
    await user.click(row)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ area: 'conversas' }))
    spy.mockRestore()
  })

  it('DEC-353: a ação na linha é a mesma do celular (Assumir atribui com a versão da linha)', async () => {
    const api = previewApi()
    const user = userEvent.setup()
    renderWide(api)
    await screen.findByRole('heading', { name: /Precisam de você/ })
    await user.click(screen.getByRole('button', { name: /^Assumir: João Pedro Almeida/ }))
    await waitFor(() =>
      expect(api.assignInboxConversation).toHaveBeenCalledWith(
        't',
        'c1',
        expect.objectContaining({ expectedAssignmentVersion: expect.any(Number) }),
        expect.anything(),
      ),
    )
    expect(api.sendInboxMessage).not.toHaveBeenCalled()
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
      const arrived = within(section).getByRole('button', { name: /Presenças/ })
      expect(arrived.textContent).toContain('43')
      // DEC-331: como no canvas, a variação numa linha; o detalhe fica no painel que o cartão abre.
      expect(arrived.querySelector('.inicio-kpi-delta-long')?.textContent).toBe('↑ 15% sobre a média')
      expect(arrived.querySelector('.inicio-kpi-delta-short')?.textContent).toBe('↑ 15%')
      const noShows = within(section).getByRole('button', { name: /Faltas/ })
      expect(noShows.querySelector('.inicio-kpi-delta-long')?.textContent).toBe('↓ 2 a menos que a média')
      expect(noShows.querySelector('.inicio-kpi-delta-short')?.textContent).toBe('↓ 2')
      const revenue = within(section).getByRole('button', { name: /Faturamento estimado/ })
      expect(revenue.textContent).toContain('R$ 6.480')
      await userEvent.setup().click(arrived)
      expect(section.textContent).toContain('93% das presenças registradas · 2 sem registro')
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
      expect(within(section).getByRole('button', { name: /Presenças/ })).toBeTruthy()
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