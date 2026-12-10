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

describe('AcompanhamentoBoard (celular) — etapas finais', () => {
  it('pede as oportunidades encerradas só nas abas Concluído e Perdido', async () => {
    const list = vi.fn(async () => ({ opportunities: [], counts: [] }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(list).toHaveBeenLastCalledWith(
      't',
      expect.objectContaining({ stage: 'em_atendimento', includeClosed: false }),
      expect.anything(),
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: /Conclu/ }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        't',
        expect.objectContaining({ stage: 'concluido', includeClosed: true }),
        expect.anything(),
      ),
    )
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
    await user.click(await screen.findByRole('tab', { name: /Conclu/ }))
    expect(await screen.findByText('1 · últimos 7 dias')).toBeTruthy()
    expect(
      screen.getByText(/48 mais antigos saíram do quadro e continuam na ficha da cliente/),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver em Clientes' })).toBeTruthy()

    await user.click((await screen.findByRole('tab', { name: /Perdido/ })))
    expect(await screen.findByText('Ninguém nos últimos 30 dias')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver em Clientes' })).toBeNull()
  })

  it('faixa de etapas usa acomp-tabs (pin / fade esquerdo)', async () => {
    const list = vi.fn(async () => ({ opportunities: [], counts: [] }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    const { container } = render(
      <AcompanhamentoBoard tenantId="t" api={api} generation={1} />,
    )
    await waitFor(() => expect(list).toHaveBeenCalled())
    const tabs = container.querySelector('.panel-tabs.acomp-tabs')
    expect(tabs).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /Horário proposto/i })).toBeNull()
  })

  it('mostra «Aguardando Pix» no cartão em Em atendimento', async () => {
    const list = vi.fn(async () => ({
      opportunities: [card({ hasPendingPix: true })],
      counts: [{ stage: 'em_atendimento', count: 1 }],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    expect(await screen.findByText('Aguardando Pix')).toBeTruthy()
  })
})

describe('AcompanhamentoBoard — visual DEC-251', () => {
  it('agrupa por quem age: «Precisa de você» com ação principal, assistente e equipe', async () => {
    const list = vi.fn(async () => ({
      opportunities: [
        card({ id: 'a', boardKey: 'a', contact: { id: 'c1', waId: '1', displayName: 'Juliana Costa', createdAt: 1 }, needsPerson: true }),
        card({ id: 'b', boardKey: 'b', contact: { id: 'c2', waId: '2', displayName: 'Mariana Souza', createdAt: 1 }, assigneeClerkUserId: 'system:ai-autodraft' }),
        card({ id: 'c', boardKey: 'c', contact: { id: 'c3', waId: '3', displayName: 'Tatiane Prado', createdAt: 1 }, assigneeDisplayName: 'Camila', assigneeClerkUserId: 'user_x' }),
      ],
      counts: [{ stage: 'em_atendimento', label: 'Em atendimento', count: 3 }],
    }))
    const api = { listPipelineOpportunities: list } as unknown as PanelApi
    render(<AcompanhamentoBoard tenantId="t" api={api} generation={1} />)
    const needs = await screen.findByRole('region', { name: 'Precisa de você' })
    expect(within(needs).getByText('Juliana Costa')).toBeTruthy()
    expect(within(needs).getByRole('button', { name: 'Abrir conversa de Juliana Costa' }).textContent).toBe('Abrir conversa')
    expect(within(screen.getByRole('region', { name: 'Com a assistente' })).getByText('Mariana Souza')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Com a equipe' })).getByText('Tatiane Prado')).toBeTruthy()
    // DEC-259: a faixa do topo dá o total em andamento; a contagem por etapa fica nas abas.
    expect(screen.getByRole('region', { name: 'Contatos por etapa' }).textContent).toMatch(/^\d+ em andamento$/)
    expect((await screen.findByRole('tab', { name: /Em atendimento\s*3/ }))).toBeTruthy()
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
    await user.click(await screen.findByRole('tab', { name: /Conclu/ }))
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
    const list = vi.fn(async () => {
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
    expect(screen.getByText(/Sem responsável/)).toBeTruthy()
    expect(lastDebounceMs).toBe(400)
    expect(list).toHaveBeenCalledTimes(1)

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
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(screen.getByText(/IA/)).toBeTruthy()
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
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
  })
})
