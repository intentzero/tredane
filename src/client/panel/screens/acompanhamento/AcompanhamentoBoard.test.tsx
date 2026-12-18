// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi, PipelineOpportunity } from '../../api'
import type { InboxRealtimeSignal } from '../../realtime/InboxRealtime'
import { AcompanhamentoBoard } from './AcompanhamentoBoard'

let emitAcompSignal: ((signals: InboxRealtimeSignal[]) => void) | null = null
let lastDebounceMs: number | undefined
vi.mock('../../realtime/InboxRealtime', async (orig) => {
  const mod = await orig<typeof import('../../realtime/InboxRealtime')>()
  return {
    ...mod,
    useInboxRealtime: (cb: (s: InboxRealtimeSignal[]) => void, debounceMs?: number) => {
      emitAcompSignal = cb
      lastDebounceMs = debounceMs
    },
  }
})

afterEach(() => {
  cleanup()
  emitAcompSignal = null
  lastDebounceMs = undefined
})

function card(over: Partial<PipelineOpportunity> = {}): PipelineOpportunity {
  return {
    id: 'opp_1',
    tenantId: 't',
    contactId: 'ct_1',
    conversationId: 'cnv_1',
    stage: 'em_atendimento',
    status: 'open',
    cycleNumber: 1,
    assigneeClerkUserId: null,
    assigneeDisplayName: null,
    lastInteractionAt: Date.now() - 60_000,
    linkedAppointmentId: null,
    createdAt: 1,
    updatedAt: 1,
    contact: { id: 'ct_1', waId: '5511900000000', displayName: 'Ana Silva', createdAt: 1 },
    missingAppointment: false,
    linkedAppointment: null,
    cardKind: 'cycle',
    boardKey: 'opp_1',
    futureAppointmentCount: 0,
    hasOpenAttendance: false,
    ...over,
  }
}

/** A lista pede as três etapas em andamento de uma vez: os cartões vão só à etapa pedida. */
function only(stage: string, cards: PipelineOpportunity[]) {
  return async (_t: string, input: { stage?: string }) => (input.stage === stage ? cards : [])
}

describe('AcompanhamentoBoard (celular) — etapas finais', () => {
  it('DEC-357: abre com as três etapas em andamento e só pede as encerradas ao abrir Concluído ou Perdido', async () => {
    const list = vi.fn(async () => ({ opportunities: [], counts: [] }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    for (const stage of ['novo_contato', 'em_atendimento', 'agendado']) {
      expect(list).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ stage, includeClosed: false }),
        expect.anything(),
      )
    }
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Conclu/ }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        't',
        expect.objectContaining({ stage: 'concluido', includeClosed: true }),
        expect.anything(),
      ),
    )
    expect(list).toHaveBeenCalledTimes(4)
  })

  it('DEC-251: Concluído diz a janela de 7 dias e quantos saíram para a ficha', async () => {
    const list = vi.fn(async (_t: string, input: { stage?: string }) => ({
      opportunities:
        input.stage === 'concluido'
          ? [card({ id: 'opp_done', boardKey: 'opp_done', stage: 'concluido', status: 'closed' })]
          : [],
      counts: [
        { stage: 'concluido', label: 'Concluído', count: 1, archivedCount: 48 },
        { stage: 'perdido', label: 'Perdido', count: 0, archivedCount: 0 },
      ],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Conclu/ }))
    expect(await screen.findByRole('heading', { name: 'Concluído 1' })).toBeTruthy()
    expect(screen.getByText('últimos 7 dias')).toBeTruthy()
    expect(
      screen.getByText(/48 mais antigos saíram do quadro e continuam na ficha do cliente/),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver em Clientes' })).toBeTruthy()

    // Volta à lista em andamento e abre a outra etapa encerrada.
    await user.click(screen.getByRole('button', { name: 'Em andamento' }))
    await user.click(await screen.findByRole('button', { name: /Perdido/ }))
    expect(await screen.findByText('Ninguém nos últimos 30 dias')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver em Clientes' })).toBeNull()
  })

  it('DEC-357: uma só lista agrupada por etapa, sem faixa de etapas; Concluído e Perdido no fim', async () => {
    const mk = (id: string, stage: PipelineOpportunity['stage'], name: string) =>
      card({ id, boardKey: id, stage, contact: { id: `c_${id}`, waId: id, displayName: name, createdAt: 1 } })
    const byStage: Record<string, PipelineOpportunity[]> = {
      novo_contato: [mk('n1', 'novo_contato', 'Marina Alves')],
      em_atendimento: [mk('e1', 'em_atendimento', 'Beatriz Nunes')],
      agendado: [],
    }
    const list = vi.fn(async (_t: string, input: { stage?: string }) => ({
      opportunities: byStage[input.stage ?? ''] ?? [],
      counts: [
        { stage: 'novo_contato', count: 2 },
        { stage: 'em_atendimento', count: 1 },
        { stage: 'agendado', count: 0 },
        { stage: 'concluido', count: 4 },
        { stage: 'perdido', count: 2 },
      ],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    const { container } = render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    await screen.findByText('Marina Alves')
    // Sem faixa nem abas: o único nível de escolha é o seletor de cima.
    expect(screen.queryByRole('tab')).toBeNull()
    expect(container.querySelector('.acomp-stage-track')).toBeNull()
    // Uma secção por etapa com gente, na ordem do atendimento; a etapa vazia não aparece.
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Novo 2',
      'Em atendimento 1',
    ])
    expect(within(screen.getByRole('region', { name: 'Novo 2' })).getByText('Marina Alves')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Em atendimento 1' })).getByText('Beatriz Nunes')).toBeTruthy()
    // O resto da etapa, fora do quadro, diz-se na própria secção.
    expect(
      within(screen.getByRole('region', { name: 'Novo 2' })).getByText('Mais 1 nesta etapa, mais antigo, fora do quadro.'),
    ).toBeTruthy()
    const closed = within(screen.getByRole('navigation', { name: 'Encerrados' }))
    expect(closed.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Concluídoúltimos 7 dias4',
      'Perdidoúltimos 30 dias2',
    ])
  })

  it('DEC-357: sem ninguém nas três etapas diz que não há ninguém em andamento', async () => {
    const list = vi.fn(async () => ({ opportunities: [], counts: [] }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    expect(await screen.findByText('Ninguém em andamento agora')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Encerrados' })).toBeTruthy()
  })

  it('mostra «Aguardando Pix» no cartão em Em atendimento', async () => {
    const pix = only('em_atendimento', [card({ hasPendingPix: true })])
    const list = vi.fn(async (t: string, input: { stage?: string }) => ({
      opportunities: await pix(t, input),
      counts: [{ stage: 'em_atendimento', count: 1 }],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    expect(await screen.findByText('Aguardando Pix')).toBeTruthy()
  })
})

describe('AcompanhamentoBoard — contagens da etapa inteira', () => {
  it('«N precisam de você» e o resto da etapa vêm do servidor, não dos cartões carregados', async () => {
    const cards = only('em_atendimento', [
      card({ id: 'a', boardKey: 'a', contact: { id: 'c1', waId: '1', displayName: 'Juliana Costa', createdAt: 1 }, needsPerson: true }),
      card({ id: 'b', boardKey: 'b', contact: { id: 'c2', waId: '2', displayName: 'Mariana Souza', createdAt: 1 } }),
    ])
    const list = vi.fn(async (t: string, input: { stage?: string }) => ({
      opportunities: await cards(t, input),
      counts: [
        { stage: 'em_atendimento', label: 'Em atendimento', count: 385, needsPersonCount: 192, needsYouCount: 194 },
      ],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    await screen.findByText('Juliana Costa')
    expect(screen.getByText('194 precisam de você')).toBeTruthy()
    expect(screen.getByText('Mais 383 nesta etapa, mais antigos, fora do quadro.')).toBeTruthy()
  })
})

describe('AcompanhamentoBoard — visual DEC-251', () => {
  it('DEC-271(d): uma linha por pessoa, quem precisa de você primeiro, tempo na etapa e próximo passo', async () => {
    const now = Date.now()
    const list = vi.fn(async (_t: string, input: { stage?: string }) => ({
      opportunities: input.stage !== 'em_atendimento' ? [] : [
        card({ id: 'b', boardKey: 'b', contact: { id: 'c2', waId: '2', displayName: 'Mariana Souza', createdAt: 1 }, assigneeClerkUserId: 'system:ai-autodraft', stageEnteredAt: now - 5 * 60_000 }),
        card({ id: 'c', boardKey: 'c', conversationId: 'cnv_t', contact: { id: 'c3', waId: '3', displayName: 'Tatiane Prado', createdAt: 1 }, assigneeDisplayName: 'Camila', assigneeClerkUserId: 'user_x', stageEnteredAt: now - 2 * 86_400_000 }),
        card({ id: 'a', boardKey: 'a', contact: { id: 'c1', waId: '1', displayName: 'Juliana Costa', createdAt: 1 }, needsPerson: true, stageEnteredAt: now - 60_000 }),
      ],
      counts: [{ stage: 'em_atendimento', label: 'Em atendimento', count: 3 }],
    }))
    const send = vi.fn(async () => ({ status: 'sent' as const }))
    const api = { listPipelineOpportunities: list, sendClientWebLink: send } as unknown as PanelApi
    const { container } = render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    await screen.findByText('Juliana Costa')
    const names = [...container.querySelectorAll('.acomp-m-line .acomp-m-name')].map((n) => n.textContent)
    expect(names).toEqual(['Juliana Costa', 'Tatiane Prado', 'Mariana Souza'])
    // DEC-334(3): sem bloco à parte; uma linha leva à fila do Início e a lista é uma só.
    const homeLine = screen.getByRole('link', { name: /1 precisa de você.*Ver no Início/ })
    expect(homeLine.getAttribute('href')).toBe('/c/t/inicio')
    expect(screen.queryByRole('heading', { name: /precisa/, level: 2 })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Em andamento', level: 2 })).toBeNull()
    expect(container.querySelectorAll('.acomp-m-list')).toHaveLength(1)
    // Âmbar só para quem precisa de você.
    expect(screen.getByText('Precisa de alguém agora').className).toContain('acomp-m-age--late')
    expect(screen.getByText('há 2 dias nesta etapa').className).not.toContain('acomp-m-age--late')
    expect(screen.getByText('há 5 min nesta etapa')).toBeTruthy()
    expect(screen.getByText('com Camila')).toBeTruthy()
    expect(screen.getByText('com a assistente')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir conversa: Juliana Costa' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir conversa: Mariana Souza' })).toBeTruthy()
    // Sem «Mover» na linha: muda-se de etapa pelo detalhe.
    expect(screen.queryByRole('button', { name: /^Mover/ })).toBeNull()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Enviar agenda: Tatiane Prado' }))
    expect(send).toHaveBeenCalledWith('t', { conversationId: 'cnv_t', purpose: 'agendar' }, expect.anything())
    expect(await screen.findByText('Link da agenda enviado.')).toBeTruthy()
  })

  it('DEC-271(d): Agendado com horário leva ao compromisso na Agenda', async () => {
    const navigate = await import('../../routes')
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const list = vi.fn(async (_t: string, input: { stage?: string }) => ({
      opportunities: input.stage !== 'agendado' ? [] : [
        card({
          stage: 'agendado',
          linkedAppointmentId: 'apt_9',
          assigneeClerkUserId: 'user_x',
          assigneeDisplayName: 'Camila',
          linkedAppointment: { id: 'apt_9', startsAt: Date.UTC(2027, 0, 9, 15) } as PipelineOpportunity['linkedAppointment'],
        }),
      ],
      counts: [{ stage: 'agendado', count: 1 }],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Ver horário: Ana Silva' }))
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'agenda', section: 'compromisso', appointmentId: 'apt_9' }),
    )
    spy.mockRestore()
  })

  it('Concluído agrupa por dia, mostra «Volta» e envia a agenda a quem não voltou', async () => {
    const now = Date.now()
    const list = vi.fn(async (_t: string, input: { stage?: string }) => ({
      opportunities:
        input.stage === 'concluido'
          ? [
              card({
                id: 'd1', boardKey: 'd1', stage: 'concluido', status: 'closed', stageEnteredAt: now - 60_000,
                contact: { id: 'c1', waId: '1', displayName: 'Camila Nunes', createdAt: 1 },
                nextAppointmentStartsAt: Date.UTC(2027, 0, 9, 15),
              }),
              card({
                id: 'd2', boardKey: 'd2', stage: 'concluido', status: 'closed', stageEnteredAt: now - 86_400_000,
                conversationId: 'cnv_paula',
                contact: { id: 'c2', waId: '2', displayName: 'Paula Rocha', createdAt: 1 },
              }),
            ]
          : [],
      counts: [{ stage: 'concluido', label: 'Concluído', count: 2, archivedCount: 0 }],
    }))
    const send = vi.fn(async () => ({ status: 'sent' as const }))
    const api = { listPipelineOpportunities: list, sendClientWebLink: send } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Conclu/ }))
    const today = await screen.findByRole('region', { name: 'Hoje' })
    expect(within(today).getByText('Camila Nunes')).toBeTruthy()
    expect(within(today).getByText('Volta 09/01')).toBeTruthy()
    expect(within(today).queryByRole('button', { name: /Enviar agenda/ })).toBeNull()
    const yesterday = screen.getByRole('region', { name: 'Ontem' })
    await user.click(within(yesterday).getByRole('button', { name: 'Enviar agenda para Paula Rocha' }))
    expect(send).toHaveBeenCalledWith('t', { conversationId: 'cnv_paula', purpose: 'agendar' }, expect.anything())
    expect(await within(yesterday).findByText('Link da agenda enviado.')).toBeTruthy()
  })
})

describe('AcompanhamentoBoard — cartões ao vivo', () => {
  it('message.created e appointment.confirmed refetch com keep (sem flash) e debounce 400ms', async () => {
    let n = 0
    const list = vi.fn(async (_t: string, input: { stage?: string }) => {
      if (input.stage !== 'em_atendimento') return { opportunities: [], counts: [] }
      n += 1
      return {
        opportunities: [
          card({
            lastInteractionAt: n === 1 ? Date.now() - 60_000 : Date.now(),
            assigneeDisplayName: n === 1 ? null : 'IA',
            assigneeClerkUserId: n === 1 ? null : 'system:ai-autodraft',
          }),
        ],
        counts: [{ stage: 'em_atendimento', count: 1 }],
      }
    })
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    await screen.findByText('Ana Silva')
    expect(screen.getByText(/sem ninguém a atender/)).toBeTruthy()
    expect(lastDebounceMs).toBe(400)
    // Cada carga pede as três etapas em andamento.
    expect(list).toHaveBeenCalledTimes(3)

    await act(async () => {
      emitAcompSignal?.([
        {
          kind: 'event',
          event: {
            type: 'event',
            seq: 1,
            eventId: 'e1',
            eventType: 'message.created',
            entity: { type: 'message', id: 'm1' },
            occurredAt: Date.now(),
            payload: { conversationId: 'cnv_1' },
          },
        },
      ])
    })
    await waitFor(() => expect(list).toHaveBeenCalledTimes(6))
    expect(screen.getByText(/com a assistente/)).toBeTruthy()
    // keep:true → cartão continua visível (não volta ao skeleton).
    expect(screen.getByText('Ana Silva')).toBeTruthy()

    await act(async () => {
      emitAcompSignal?.([
        {
          kind: 'event',
          event: {
            type: 'event',
            seq: 2,
            eventId: 'e2',
            eventType: 'appointment.confirmed',
            entity: { type: 'appointment', id: 'apt_1' },
            occurredAt: Date.now(),
            payload: { opportunityId: 'opp_1', conversationId: 'cnv_1' },
          },
        },
      ])
    })
    await waitFor(() => expect(list).toHaveBeenCalledTimes(9))
  })
})
