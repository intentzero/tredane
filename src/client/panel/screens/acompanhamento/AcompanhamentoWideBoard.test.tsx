// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpportunityStage, PanelApi, PipelineOpportunity } from '../../api'
import type { InboxRealtimeSignal } from '../../realtime/InboxRealtime'
import { AcompanhamentoWideBoard } from './AcompanhamentoWideBoard'
import { resetMomentsForTest } from './boardMoments'

const navigatePanel = vi.fn()
vi.mock('../../routes', async (orig) => ({
  ...(await orig<typeof import('../../routes')>()),
  navigatePanel: (...a: unknown[]) => navigatePanel(...a),
}))

let emitWideSignal: ((signals: InboxRealtimeSignal[]) => void) | null = null
let lastWideDebounceMs: number | undefined
vi.mock('../../realtime/InboxRealtime', async (orig) => {
  const mod = await orig<typeof import('../../realtime/InboxRealtime')>()
  return {
    ...mod,
    useInboxRealtime: (cb: (s: InboxRealtimeSignal[]) => void, debounceMs?: number) => {
      emitWideSignal = cb
      lastWideDebounceMs = debounceMs
    },
  }
})

const DAY = 86_400_000
const NOW = Date.now()

function card(
  id: string,
  name: string,
  stage: OpportunityStage,
  over: Partial<PipelineOpportunity> = {},
): PipelineOpportunity {
  return {
    id,
    tenantId: 't',
    contactId: `ct_${id}`,
    conversationId: `cnv_${id}`,
    stage,
    status: 'open',
    cycleNumber: 1,
    assigneeClerkUserId: 'user_eu',
    assigneeDisplayName: 'Você',
    // Fora da janela de «Conversa ativa» (DEC-305): os testes de atividade dão a sua hora.
    lastInteractionAt: NOW - 10 * 60_000,
    linkedAppointmentId: null,
    createdAt: 1,
    updatedAt: 1,
    contact: { id: `ct_${id}`, waId: '5511900000000', displayName: name, createdAt: 1 },
    missingAppointment: false,
    linkedAppointment: null,
    cardKind: 'cycle',
    boardKey: id,
    futureAppointmentCount: 0,
    hasOpenAttendance: false,
    ...over,
  }
}

const DATA: Record<string, PipelineOpportunity[]> = {
  novo_contato: [card('a', 'Maria Souza', 'novo_contato', { assigneeClerkUserId: null, assigneeDisplayName: null })],
  em_atendimento: [
    card('b', 'Sérgio Teixeira', 'em_atendimento', { hasPendingPix: true }),
    card('c', 'Fernanda Araújo', 'em_atendimento', {
      assigneeClerkUserId: 'user_outra',
      assigneeDisplayName: 'Camila',
      lastInteractionAt: NOW - 3 * DAY,
    }),
  ],
  agendado: [card('d', 'Carla Mendes', 'agendado')],
  concluido: [],
  perdido: [card('e', 'Renata Lopes', 'perdido')],
}

function makeApi(): PanelApi {
  return {
    getMe: async () => ({ clerkUserId: 'user_eu' }),
    listPipelineOpportunities: vi.fn(async (_t: string, q: { stage: string }) => ({
      opportunities: DATA[q.stage] ?? [],
      counts: [],
    })),
  } as unknown as PanelApi
}

function mount(openId?: string, api = makeApi()) {
  return render(<AcompanhamentoWideBoard tenantId="t" api={api} generation={1} openId={openId} />)
}

describe('AcompanhamentoWideBoard (quadro em largura total)', () => {
  beforeEach(() => {
    navigatePanel.mockReset()
    emitWideSignal = null
    lastWideDebounceMs = undefined
  })
  afterEach(cleanup)

  it('mostra as cinco colunas por etapa com a contagem, incluindo Perdido', async () => {
    mount()
    const board = await screen.findByRole('group', { name: 'Quadro por etapa' })
    const cols = within(board).getAllByRole('region')
    expect(cols.map((c) => c.getAttribute('aria-label'))).toEqual([
      'Novo cliente, 1',
      'Em atendimento, 2',
      'Agendado, 1',
      'Concluído, 0',
      'Perdido, 1',
    ])
    expect(screen.getByText('Renata Lopes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Perdidos' })).toBeNull()
  })

  it('a coluna conta a etapa inteira pelo servidor, não só os cartões carregados', async () => {
    const api = {
      getMe: async () => ({ clerkUserId: 'user_eu' }),
      listPipelineOpportunities: vi.fn(async (_t: string, q: { stage: string }) => ({
        opportunities: DATA[q.stage] ?? [],
        counts: [
          { stage: 'novo_contato', label: 'Novo cliente', count: 1, needsPersonCount: 0, unassignedCount: 1, mineCount: 0 },
          { stage: 'em_atendimento', label: 'Em atendimento', count: 378, needsPersonCount: 188, unassignedCount: 300, mineCount: 4 },
          { stage: 'agendado', label: 'Agendado', count: 1, needsPersonCount: 0, unassignedCount: 0, mineCount: 1 },
          { stage: 'concluido', label: 'Concluído', count: 0, archivedCount: 0 },
          { stage: 'perdido', label: 'Perdido', count: 1, archivedCount: 0 },
        ],
        activeContactCount: 380,
      })),
    } as unknown as PanelApi
    mount(undefined, api)
    const col = await screen.findByRole('region', { name: 'Em atendimento, 378' })
    expect(within(col).getByText('Mais 376 nesta etapa, mais antigos, fora do quadro.')).toBeTruthy()
    expect(within(col).getByText('188 esperam a equipe')).toBeTruthy()
    expect(screen.getByText('380 clientes em andamento')).toBeTruthy()
  })

  it('pede ao servidor as oportunidades encerradas só para Concluído e Perdido', async () => {
    const api = makeApi()
    mount(undefined, api)
    await screen.findByText('Renata Lopes')
    const calls = (api.listPipelineOpportunities as ReturnType<typeof vi.fn>).mock.calls as Array<
      [string, { stage: string; includeClosed?: boolean }]
    >
    const closedFlag = Object.fromEntries(calls.map(([, q]) => [q.stage, q.includeClosed]))
    expect(closedFlag).toMatchObject({
      novo_contato: false,
      em_atendimento: false,
      agendado: false,
      concluido: true,
      perdido: true,
    })
  })

  it('cartão: avatar com iniciais, etapas pela ordem sem ponto de cor; coluna vazia sem «Ninguém aqui»', async () => {
    mount()
    const board = await screen.findByRole('group', { name: 'Quadro por etapa' })
    const maria = within(board).getByRole('button', { name: 'Abrir Maria Souza' })
    expect(maria.querySelector('.inbox-avatar')?.textContent).toBe('MS')
    expect(maria.querySelector('.acomp-card-unassigned')?.textContent).toBe('Sem ninguém a atender')
    // DEC-305 (revê a DEC-259 no quadro largo): cada coluna tem o seu ponto de cor no título.
    expect(board.querySelectorAll('.acomp-col-dot')).toHaveLength(5)
    const heads = Array.from(board.querySelectorAll('.acomp-col')).map((c) => c.getAttribute('data-stage'))
    expect(heads).toEqual(['novo_contato', 'em_atendimento', 'agendado', 'concluido', 'perdido'])
    const empty = within(board).getByRole('region', { name: 'Concluído, 0' })
    expect(within(empty).queryByText('Ninguém aqui')).toBeNull()
    expect(empty.querySelector('.acomp-col-empty')).toBeNull()
    expect(within(empty).getByText('0')).toBeTruthy()
    const sergio = within(board).getByRole('button', { name: 'Abrir Sérgio Teixeira' })
    expect(within(sergio).getByText('Aguardando Pix')).toBeTruthy()
  })

  it('cartão: data da marcação em chip e «IA» em chip (DEC-184)', async () => {
    const previous: PipelineOpportunity[] = [...(DATA.agendado ?? [])]
    DATA.agendado = [
      card('d', 'Carla Mendes', 'agendado', {
        assigneeClerkUserId: 'system:ai-autodraft',
        assigneeDisplayName: 'IA',
        linkedAppointmentId: 'ap1',
        linkedAppointment: { id: 'ap1', startsAt: NOW + DAY, endsAt: NOW + DAY + 3_600_000, status: 'confirmed' } as never,
      }),
    ]
    try {
      mount()
      const carla = await screen.findByRole('button', { name: 'Abrir Carla Mendes' })
      expect(carla.querySelector('.acomp-card-when')).not.toBeNull()
      expect(carla.querySelector('.acomp-chip-ai')?.textContent).toBe('IA')
      // Chip «Parado» / filtro 2 dias saíram com DEC-208 (idle 30 min); cartão antigo só mostra o responsável.
      const fernanda = await screen.findByRole('button', { name: 'Abrir Fernanda Araújo' })
      expect(within(fernanda).queryByText('Parado')).toBeNull()
      expect(within(fernanda).getByText('Camila')).toBeTruthy()
    } finally {
      DATA.agendado = previous
    }
  })

  it('mantém o chip de data e o calendário depois de remarcar', async () => {
    const previous: PipelineOpportunity[] = [...(DATA.agendado ?? [])]
    DATA.agendado = [
      card('d', 'Carla Mendes', 'agendado', {
        linkedAppointmentId: 'ap1',
        linkedAppointment: {
          id: 'ap1',
          startsAt: NOW + DAY,
          endsAt: NOW + DAY + 3_600_000,
          status: 'confirmed',
          changeReason: 'contato_remarcou',
        } as never,
      }),
    ]
    try {
      mount()
      const carla = await screen.findByRole('button', { name: 'Abrir Carla Mendes' })
      const when = carla.querySelector('.acomp-card-when')
      expect(when).not.toBeNull()
      expect(when?.querySelector('svg')).not.toBeNull()
      expect(carla.querySelector('.acomp-card-line')).toBeNull()
    } finally {
      DATA.agendado = previous
    }
  })

  it('«IA» em chip só pelo id do responsável, não pelo texto do nome (DEC-184)', async () => {
    const previous: PipelineOpportunity[] = [...(DATA.agendado ?? [])]
    DATA.agendado = [
      card('d', 'Carla Mendes', 'agendado', { assigneeClerkUserId: 'user_x', assigneeDisplayName: 'IA' }),
    ]
    try {
      mount()
      const carla = await screen.findByRole('button', { name: 'Abrir Carla Mendes' })
      expect(carla.querySelector('.acomp-chip-ai')).toBeNull()
      expect(within(carla).getByText('IA')).toBeTruthy()
    } finally {
      DATA.agendado = previous
    }
  })

  it('filtros: Minhas e Sem ninguém a atender (sem «Parados há mais de 2 dias» — DEC-208)', async () => {
    mount()
    const user = userEvent.setup()
    await screen.findByText('Maria Souza')

    expect(screen.queryByRole('button', { name: /^Parados há mais de 2 dias/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: /^Minhas/ }))
    expect(screen.getByText('Sérgio Teixeira')).toBeTruthy()
    expect(screen.queryByText('Fernanda Araújo')).toBeNull()
    expect(screen.queryByText('Maria Souza')).toBeNull()

    await user.click(screen.getByRole('button', { name: /^Sem ninguém a atender/ }))
    expect(screen.getByText('Maria Souza')).toBeTruthy()
    expect(screen.queryByText('Sérgio Teixeira')).toBeNull()
  })

  it('a busca filtra pelo nome', async () => {
    mount()
    const user = userEvent.setup()
    await screen.findByText('Maria Souza')
    await user.type(screen.getByRole('searchbox', { name: 'Buscar cliente' }), 'carla')
    expect(screen.getByText('Carla Mendes')).toBeTruthy()
    expect(screen.queryByText('Maria Souza')).toBeNull()
  })

  it('tocar num cartão abre o contato (rota de detalhe); tocar no aberto fecha', async () => {
    const user = userEvent.setup()
    const { rerender } = mount()
    await user.click(await screen.findByRole('button', { name: 'Abrir Sérgio Teixeira' }))
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'detalhe', opportunityId: 'b' }),
    )
    navigatePanel.mockReset()
    rerender(<AcompanhamentoWideBoard tenantId="t" api={makeApi()} generation={1} openId="b" />)
    const open = await screen.findByRole('button', { name: 'Abrir Sérgio Teixeira' })
    expect(open.getAttribute('aria-expanded')).toBe('true')
    await user.click(open)
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'quadro' }))
  })

  it('o painel do contato aparece por cima quando há um contato aberto', async () => {
    const api = {
      ...makeApi(),
      getPipelineOpportunity: vi.fn(() => new Promise(() => undefined)),
    } as unknown as PanelApi
    const { container } = mount('b', api)
    await waitFor(() => expect(container.querySelector('#acomp-panel')).toBeTruthy())
    expect(container.querySelector('.acomp-wide')?.getAttribute('data-panel')).toBe('open')
  })
})

describe('AcompanhamentoWideBoard — filtro «Profissional» (#254)', () => {
  beforeEach(() => navigatePanel.mockReset())
  afterEach(cleanup)

  const appt = (id: string, professionalId: string) => ({
    id,
    startsAt: NOW + DAY,
    endsAt: NOW + DAY + 3_600_000,
    status: 'confirmed' as const,
    contactLabel: null,
    serviceId: 'svc',
    professionalId,
  })
  const BY_STAGE: Record<string, PipelineOpportunity[]> = {
    novo_contato: [card('a', 'Maria Souza', 'novo_contato')],
    em_atendimento: [card('b', 'Sérgio Teixeira', 'em_atendimento')],
    agendado: [
      card('d', 'Carla Mendes', 'agendado', { linkedAppointment: appt('ap1', 'p_paula') }),
      card('f', 'Ana Beatriz', 'agendado', { linkedAppointment: appt('ap2', 'p_livia') }),
    ],
    concluido: [],
  }
  const api = () =>
    ({
      getMe: async () => ({ clerkUserId: 'user_eu' }),
      listPipelineOpportunities: vi.fn(async (_t: string, q: { stage: string }) => ({
        opportunities: BY_STAGE[q.stage] ?? [],
        counts: [],
      })),
      getClinicConfig: vi.fn(async () => ({
        resources: [
          { id: 'p_paula', kind: 'professional', name: 'Dra. Paula', active: true },
          { id: 'p_livia', kind: 'professional', name: 'Lívia', active: true },
          { id: 'p_off', kind: 'professional', name: 'Inativa', active: false },
          { id: 'r1', kind: 'room', name: 'Sala 1', active: true },
        ],
      })),
    }) as unknown as PanelApi

  it('chips das profissionais ativas com a contagem pelo compromisso ligado', async () => {
    mount(undefined, api())
    const group = await screen.findByRole('group', { name: 'Filtrar por profissional' })
    expect(within(group).getByRole('button', { name: /Dra\. Paula/ }).textContent).toMatch(/1$/)
    expect(within(group).getByRole('button', { name: /Lívia/ })).toBeTruthy()
    expect(within(group).queryByText('Inativa')).toBeNull()
    expect(within(group).queryByText('Sala 1')).toBeNull()
  })

  it('filtra só cartões com compromisso dessa profissional e avisa; «Limpar» volta a tudo', async () => {
    mount(undefined, api())
    const user = userEvent.setup()
    await screen.findByText('Maria Souza')
    await user.click(screen.getByRole('button', { name: /Dra\. Paula/ }))
    expect(screen.getByText('Carla Mendes')).toBeTruthy()
    expect(screen.queryByText('Ana Beatriz')).toBeNull()
    // Sem compromisso, não há profissional: ficam ocultos.
    expect(screen.queryByText('Maria Souza')).toBeNull()
    expect(screen.queryByText('Sérgio Teixeira')).toBeNull()
    expect(screen.getByRole('status').textContent).toMatch(/só quem já tem horário com Dra\. Paula/)

    await user.click(screen.getByRole('button', { name: /Lívia/ }))
    expect(screen.getByText('Ana Beatriz')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Dra\. Paula e Lívia/)

    await user.click(screen.getByRole('button', { name: 'Limpar' }))
    expect(screen.getByText('Maria Souza')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('combina com os outros filtros (E lógico)', async () => {
    mount(undefined, api())
    const user = userEvent.setup()
    await screen.findByText('Maria Souza')
    await user.click(screen.getByRole('button', { name: /Dra\. Paula/ }))
    await user.click(screen.getByRole('button', { name: /^Sem ninguém a atender/ }))
    // Carla tem responsável (user_eu): some com «Sem ninguém a atender».
    expect(screen.queryByText('Carla Mendes')).toBeNull()
  })

  it('sem cadastro legível ou com uma só profissional, o quadro segue sem o filtro', async () => {
    const broken = { ...api(), getClinicConfig: vi.fn(async () => { throw new Error('x') }) } as unknown as PanelApi
    mount(undefined, broken)
    await screen.findByText('Maria Souza')
    expect(screen.queryByRole('group', { name: 'Filtrar por profissional' })).toBeNull()
  })
})

describe('AcompanhamentoWideBoard — cartões ao vivo', () => {
  beforeEach(() => {
    emitWideSignal = null
    lastWideDebounceMs = undefined
  })
  afterEach(cleanup)

  it('appointment.rescheduled refetch com keep e debounce 400ms (sem skeleton)', async () => {
    let n = 0
    const list = vi.fn(async (_t: string, q: { stage: string }) => {
      n += 1
      const base = DATA[q.stage] ?? []
      if (q.stage !== 'agendado') return { opportunities: base, counts: [] }
      return {
        opportunities: [
          card('d', 'Carla Mendes', 'agendado', {
            linkedAppointmentId: 'ap1',
            linkedAppointment: {
              id: 'ap1',
              startsAt: n <= 5 ? NOW + DAY : NOW + 2 * DAY,
              endsAt: (n <= 5 ? NOW + DAY : NOW + 2 * DAY) + 3_600_000,
              status: 'confirmed',
            } as never,
          }),
        ],
        counts: [],
      }
    })
    const api = {
      getMe: async () => ({ clerkUserId: 'user_eu' }),
      listPipelineOpportunities: list,
    } as unknown as PanelApi

    mount(undefined, api)
    await screen.findByText('Carla Mendes')
    expect(lastWideDebounceMs).toBe(400)
    const callsBefore = list.mock.calls.length

    await act(async () => {
      emitWideSignal?.([
        {
          kind: 'event',
          event: {
            type: 'event',
            seq: 1,
            eventId: 'e1',
            eventType: 'appointment.rescheduled',
            entity: { type: 'appointment', id: 'ap1' },
            occurredAt: Date.now(),
            payload: { opportunityId: 'd', conversationId: 'cnv_d' },
          },
        },
      ])
    })
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(callsBefore))
    // keep:true → o quadro não volta ao skeleton.
    expect(screen.getByRole('group', { name: 'Quadro por etapa' })).toBeTruthy()
    expect(screen.getByText('Carla Mendes')).toBeTruthy()
  })

  it('Precisa de alguém: chip no cartão, filtro e barra de atenção no quadro', async () => {
    const previous = [...(DATA.agendado ?? [])]
    DATA.agendado = [
      card('p', 'Paulo', 'agendado', {
        assigneeClerkUserId: null,
        assigneeDisplayName: null,
        needsPerson: true,
        hasOpenAttendance: true,
        futureAppointmentCount: 1,
        linkedAppointmentId: 'ap-p',
        linkedAppointment: {
          id: 'ap-p',
          startsAt: NOW + DAY,
          endsAt: NOW + DAY + 3_600_000,
          status: 'confirmed',
        } as never,
      }),
    ]
    DATA.em_atendimento = [
      card('p', 'Paulo', 'em_atendimento', {
        contactId: 'ct_p',
        assigneeClerkUserId: null,
        assigneeDisplayName: null,
        needsPerson: true,
        cardKind: 'open_attendance',
        boardKey: 'p:attendance',
        hasOpenAttendance: true,
        futureAppointmentCount: 1,
      }),
    ]
    try {
      mount()
      const board = await screen.findByRole('group', { name: 'Quadro por etapa' })
      const pauloCards = within(board).getAllByRole('button', {
        name: /Abrir Paulo\. Precisa de alguém/,
      })
      expect(pauloCards).toHaveLength(2)
      for (const el of pauloCards) {
        expect(el.className).toContain('acomp-card--needs-person')
        expect(within(el).getByText('Precisa de alguém')).toBeTruthy()
      }
      expect(
        pauloCards.some((el) => el.getAttribute('data-card-kind') === 'open_attendance'),
      ).toBe(true)
      const needsFilter = screen.getByRole('button', { name: /^Precisa de alguém/ })
      expect(needsFilter.className).toContain('panel-chip--warn')
      expect(within(needsFilter).getByText('2')).toBeTruthy()
    } finally {
      DATA.agendado = previous
      DATA.em_atendimento = [
        card('b', 'Sérgio Teixeira', 'em_atendimento'),
        card('c', 'Fernanda Araújo', 'em_atendimento', {
          assigneeClerkUserId: 'user_outra',
          assigneeDisplayName: 'Camila',
          lastInteractionAt: NOW - 3 * DAY,
        }),
      ]
    }
  })

  it('DEC-187: gémeo de atendimento + badge N no Agendado; total conta contactos distintos', async () => {
    const prevEarly = [...(DATA.em_atendimento ?? [])]
    const prevAg = [...(DATA.agendado ?? [])]
    DATA.em_atendimento = [
      card('d', 'Carla Mendes', 'em_atendimento', {
        contactId: 'ct_d',
        cardKind: 'open_attendance',
        boardKey: 'd:attendance',
        futureAppointmentCount: 2,
        hasOpenAttendance: true,
      }),
    ]
    DATA.agendado = [
      card('d', 'Carla Mendes', 'agendado', {
        contactId: 'ct_d',
        cardKind: 'cycle',
        boardKey: 'd',
        futureAppointmentCount: 2,
        hasOpenAttendance: true,
        linkedAppointmentId: 'ap1',
        linkedAppointment: {
          id: 'ap1',
          startsAt: NOW + DAY,
          endsAt: NOW + DAY + 3_600_000,
          status: 'confirmed',
        } as never,
      }),
    ]
    DATA.novo_contato = []
    try {
      mount()
      await screen.findByText('Atendimento em curso')
      const cols = within(await screen.findByRole('group', { name: 'Quadro por etapa' })).getAllByRole(
        'region',
      )
      expect(cols.map((c) => c.getAttribute('aria-label'))).toEqual([
        'Novo cliente, 0',
        'Em atendimento, 1',
        'Agendado, 1',
        'Concluído, 0',
        'Perdido, 1',
      ])
      // Mesmo contacto nas duas colunas → «1 contato em andamento».
      expect(screen.getByText('1 clientes em andamento')).toBeTruthy()
      const agendado = within(
        screen.getByRole('region', { name: 'Agendado, 1' }),
      ).getByRole('button', { name: 'Abrir Carla Mendes' })
      expect(agendado.querySelector('.acomp-apt-count')?.textContent).toBe('2')
    } finally {
      DATA.em_atendimento = prevEarly
      DATA.agendado = prevAg
      DATA.novo_contato = [card('a', 'Maria Souza', 'novo_contato', { assigneeClerkUserId: null, assigneeDisplayName: null })]
    }
  })
})

describe('AcompanhamentoWideBoard — arrastar e «Mover» (DEC-271(g))', () => {
  beforeEach(() => navigatePanel.mockReset())
  afterEach(cleanup)

  function moveApi() {
    const movePipelineStage = vi.fn(async () => ({ opportunity: {} }))
    return Object.assign(makeApi(), { movePipelineStage }) as unknown as PanelApi & {
      movePipelineStage: typeof movePipelineStage
    }
  }

  /** jsdom não tem DataTransfer: um objeto com o que o quadro usa. */
  function dataTransfer() {
    return { dropEffect: 'none', effectAllowed: 'all', setData: vi.fn(), getData: vi.fn() }
  }

  function column(name: RegExp) {
    return within(screen.getByRole('group', { name: 'Quadro por etapa' })).getByRole('region', { name })
  }

  function dragTo(cardName: string, col: RegExp) {
    const wrap = screen.getByRole('button', { name: `Abrir ${cardName}` }).parentElement!
    const dt = dataTransfer()
    fireEvent.dragStart(wrap, { dataTransfer: dt })
    const target = column(col)
    const over = fireEvent.dragOver(target, { dataTransfer: dt })
    fireEvent.drop(target, { dataTransfer: dt })
    fireEvent.dragEnd(wrap, { dataTransfer: dt })
    // dragOver devolve false quando o quadro aceitou (preventDefault).
    return { accepted: !over }
  }

  it('só ciclos em etapas em andamento se arrastam; gémeo e finais não', async () => {
    mount()
    await screen.findByText('Maria Souza')
    const wrap = (n: string) => screen.getByRole('button', { name: `Abrir ${n}` }).parentElement!
    expect(wrap('Maria Souza').getAttribute('draggable')).toBe('true')
    expect(wrap('Carla Mendes').getAttribute('draggable')).toBe('true')
    expect(wrap('Renata Lopes').getAttribute('draggable')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Mover Renata Lopes' })).toBeNull()
  })

  it('soltar em Em atendimento move com a versão do cartão e avisa', async () => {
    const api = moveApi()
    mount(undefined, api)
    await screen.findByText('Maria Souza')
    const { accepted } = dragTo('Maria Souza', /^Em atendimento/)
    expect(accepted).toBe(true)
    await waitFor(() =>
      expect(api.movePipelineStage).toHaveBeenCalledWith(
        't',
        'a',
        { toStage: 'em_atendimento', expectedUpdatedAt: 1 },
        expect.anything(),
      ),
    )
    expect(await screen.findByText('Maria Souza foi para Em atendimento.')).toBeTruthy()
  })

  it('Desfazer volta à etapa de antes com a versão devolvida (DEC-272)', async () => {
    const api = moveApi()
    api.movePipelineStage.mockResolvedValueOnce({ opportunity: { updatedAt: 7 } })
    mount(undefined, api)
    await screen.findByText('Maria Souza')
    dragTo('Maria Souza', /^Em atendimento/)
    await screen.findByText('Maria Souza foi para Em atendimento.')
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(() =>
      expect(api.movePipelineStage).toHaveBeenLastCalledWith(
        't',
        'a',
        { toStage: 'novo_contato', expectedUpdatedAt: 7, note: 'Desfeito no quadro' },
        expect.anything(),
      ),
    )
    expect(await screen.findByText('Maria Souza voltou para Novo cliente.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Desfazer' })).toBeNull()
  })

  it('soltar em Agendado abre o Agendar e não muda a etapa (DEC-062)', async () => {
    const api = moveApi()
    mount(undefined, api)
    await screen.findByText('Maria Souza')
    dragTo('Maria Souza', /^Agendado/)
    expect(navigatePanel).toHaveBeenCalledWith({
      kind: 'area',
      area: 'agenda',
      tenantId: 't',
      section: 'agendar',
      conversationId: 'cnv_a',
      contactId: 'ct_a',
      opportunityId: 'a',
    })
    expect(api.movePipelineStage).not.toHaveBeenCalled()
  })

  it('Concluído e Perdido não aceitam o cartão', async () => {
    const api = moveApi()
    mount(undefined, api)
    await screen.findByText('Maria Souza')
    expect(dragTo('Maria Souza', /^Perdido/).accepted).toBe(false)
    expect(dragTo('Maria Souza', /^Concluído/).accepted).toBe(false)
    expect(api.movePipelineStage).not.toHaveBeenCalled()
  })

  it('durante o arrastar, as colunas dizem o que acontece', async () => {
    mount()
    await screen.findByText('Maria Souza')
    const wrap = screen.getByRole('button', { name: 'Abrir Maria Souza' }).parentElement!
    fireEvent.dragStart(wrap, { dataTransfer: dataTransfer() })
    expect(column(/^Em atendimento/).getAttribute('data-drop')).toBe('ok')
    expect(within(column(/^Em atendimento/)).getByText('Solte para mover')).toBeTruthy()
    expect(within(column(/^Agendado/)).getByText('Solte para agendar')).toBeTruthy()
    expect(column(/^Perdido/).getAttribute('data-drop')).toBe('no')
    expect(within(column(/^Perdido/)).getByText('Pelo menu ou pelo detalhe')).toBeTruthy()
    fireEvent.dragEnd(wrap)
    expect(column(/^Perdido/).getAttribute('data-drop')).toBeNull()
  })

  it('a tecla M abre o menu; Perdido só por ali; falha repõe e explica', async () => {
    const api = moveApi()
    api.movePipelineStage.mockRejectedValueOnce(new Error('conflito'))
    const user = userEvent.setup()
    mount(undefined, api)
    await screen.findByText('Maria Souza')
    screen.getByRole('button', { name: 'Abrir Maria Souza' }).focus()
    await user.keyboard('m')
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
    const items = await within(menu).findAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual([
      'Mover para Em atendimento',
      'Agendar horário…',
      'Mover para Concluído',
      'Mover para Perdido',
    ])
    await user.click(await within(menu).findByRole('menuitem', { name: 'Mover para Perdido' }))
    await waitFor(() =>
      expect(api.movePipelineStage).toHaveBeenCalledWith(
        't',
        'a',
        { toStage: 'perdido', expectedUpdatedAt: 1 },
        expect.anything(),
      ),
    )
    expect(await screen.findByRole('alert')).toBeTruthy()
    // A releitura do servidor devolve a Maria a Novo cliente.
    await waitFor(() => expect(within(column(/^Novo cliente/)).getByText('Maria Souza')).toBeTruthy())
  })

  it('o botão «Mover» abre o mesmo menu e Agendar horário… abre o Agendar', async () => {
    const api = moveApi()
    const user = userEvent.setup()
    mount(undefined, api)
    await screen.findByText('Carla Mendes')
    await user.click(screen.getByRole('button', { name: 'Mover Maria Souza' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Agendar horário…' }))
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'agenda', section: 'agendar', opportunityId: 'a' }),
    )
    expect(api.movePipelineStage).not.toHaveBeenCalled()
  })
})

describe('AcompanhamentoWideBoard — evento remoto durante o arrastar (TEL-03)', () => {
  afterEach(cleanup)

  it('não relê enquanto arrasta; relê ao largar fora', async () => {
    const api = makeApi()
    render(<AcompanhamentoWideBoard tenantId="t" api={api} generation={1} />)
    await screen.findByText('Maria Souza')
    const list = api.listPipelineOpportunities as ReturnType<typeof vi.fn>
    const before = list.mock.calls.length
    const wrap = screen.getByRole('button', { name: 'Abrir Maria Souza' }).parentElement!
    fireEvent.dragStart(wrap, { dataTransfer: { setData: vi.fn(), effectAllowed: 'all' } })
    act(() => emitWideSignal?.([{ type: 'pipeline.changed' } as unknown as InboxRealtimeSignal]))
    expect(list.mock.calls.length).toBe(before)
    fireEvent.dragEnd(wrap)
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before))
  })
})

describe('AcompanhamentoWideBoard — atividade e momentos (DEC-305)', () => {
  beforeEach(() => {
    navigatePanel.mockReset()
    resetMomentsForTest()
  })
  afterEach(cleanup)

  function apiWith(data: Record<string, PipelineOpportunity[]>): PanelApi {
    return {
      getMe: async () => ({ clerkUserId: 'user_eu' }),
      listPipelineOpportunities: vi.fn(async (_t: string, q: { stage: string }) => ({
        opportunities: data[q.stage] ?? [],
        counts: [],
      })),
    } as unknown as PanelApi
  }

  it('mensagem há menos de 2 min em Em atendimento: «Conversa ativa»; noutra etapa ou mais antiga, não', async () => {
    const now = Date.now()
    mount(
      undefined,
      apiWith({
        em_atendimento: [
          card('b', 'Sérgio Teixeira', 'em_atendimento', { lastInteractionAt: now - 30_000 }),
          card('c', 'Fernanda Araújo', 'em_atendimento', { lastInteractionAt: now - 5 * 60_000 }),
        ],
        agendado: [card('d', 'Carla Mendes', 'agendado', { lastInteractionAt: now - 30_000 })],
      }),
    )
    const sergio = await screen.findByRole('button', { name: 'Abrir Sérgio Teixeira. Conversa ativa' })
    expect(sergio.getAttribute('data-active')).toBe('true')
    expect(within(sergio).getByText('Conversa ativa')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir Fernanda Araújo' }).getAttribute('data-active')).toBeNull()
    expect(screen.getByRole('button', { name: 'Abrir Carla Mendes' }).getAttribute('data-active')).toBeNull()
  })

  it('mensagem chega depois da última leitura do relógio: «Conversa ativa» logo, sem esperar o próximo tique', async () => {
    let clock = Date.now()
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      const fernanda = card('c', 'Fernanda Araújo', 'em_atendimento', { lastInteractionAt: clock - 5 * 60_000 })
      const data: Record<string, PipelineOpportunity[]> = { em_atendimento: [fernanda] }
      mount(undefined, apiWith(data))
      await screen.findByText('Fernanda Araújo')
      // 20 s depois (antes do tique de 30 s) chega uma mensagem nova e o quadro relê.
      clock += 20_000
      data.em_atendimento = [
        fernanda,
        card('b', 'Sérgio Teixeira', 'em_atendimento', { lastInteractionAt: clock }),
      ]
      await act(async () => {
        emitWideSignal?.([
          {
            kind: 'event',
            event: {
              type: 'event',
              seq: 1,
              eventId: 'e1',
              eventType: 'appointment.rescheduled',
              entity: { type: 'appointment', id: 'ap1' },
              occurredAt: clock,
              payload: { opportunityId: 'b', conversationId: 'cnv_b' },
            },
          },
        ])
      })
      expect(await screen.findByRole('button', { name: 'Abrir Sérgio Teixeira. Conversa ativa' })).toBeTruthy()
    } finally {
      spy.mockRestore()
    }
  })

  it('entrou há pouco em Agendado: confete e «+1»; em Perdido: assenta sem confete; só uma vez', async () => {
    const now = Date.now()
    const api = apiWith({
      agendado: [
        card('d', 'Carla Mendes', 'agendado', { stageEnteredAt: now - 10_000 }),
        card('f', 'Paula Reis', 'agendado', { stageEnteredAt: now - 3 * DAY }),
      ],
      perdido: [card('e', 'Renata Lopes', 'perdido', { stageEnteredAt: now - 10_000 })],
    })
    const first = mount(undefined, api)
    const carla = await screen.findByRole('button', { name: 'Abrir Carla Mendes' })
    await waitFor(() => expect(carla.parentElement?.getAttribute('data-moment')).toBe('won'))
    expect(carla.parentElement?.querySelectorAll('.acomp-confetti i').length).toBeGreaterThan(10)
    expect(within(screen.getByRole('region', { name: /^Agendado/ })).getByText('+1')).toBeTruthy()
    const paula = screen.getByRole('button', { name: 'Abrir Paula Reis' })
    expect(paula.parentElement?.getAttribute('data-moment')).toBeNull()
    const renata = screen.getByRole('button', { name: 'Abrir Renata Lopes' })
    expect(renata.parentElement?.getAttribute('data-moment')).toBe('lost')
    expect(renata.parentElement?.querySelector('.acomp-confetti')).toBeNull()
    // Voltar ao quadro (ex.: depois do Agendar) não repete o momento.
    first.unmount()
    mount(undefined, api)
    const again = await screen.findByRole('button', { name: 'Abrir Carla Mendes' })
    expect(again.parentElement?.getAttribute('data-moment')).toBeNull()
  })
})
