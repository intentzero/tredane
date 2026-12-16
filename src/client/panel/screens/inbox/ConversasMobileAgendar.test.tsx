// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { consumeAgendarOpen } from './agendarFocus'
import { MobileThread } from './ConversasArea'

vi.mock('../../tenant/TenantContext', () => ({
  useTenant: () => ({ active: { phase: 'none' }, listState: { phase: 'idle', tenants: [] } }),
  useChannelName: () => 'WhatsApp',
}))

afterEach(() => {
  cleanup()
  consumeAgendarOpen()
})

const TZ = 'America/Sao_Paulo'
const NOW = Date.now()

function slot(date: string, hour: number, minute = 0) {
  const [y, m, d] = date.split('-').map(Number)
  const startsAt = Date.UTC(y!, m! - 1, d!, hour + 3, minute)
  return {
    startsAt,
    endsAt: startsAt + 45 * 60_000,
    occupiesUntil: startsAt + 45 * 60_000,
    professionalId: 'pro_ana',
    professionalName: 'Dra. Ana',
    roomResourceId: 'room_1',
    roomResourceName: 'Sala 1',
  }
}

const detail = {
  id: 'cnv_1',
  tenantId: 't1',
  contactId: 'c1',
  status: 'open',
  assigneeClerkUserId: 'u1',
  assigneeDisplayName: 'Ana',
  assignmentVersion: 1,
  lastMessageAt: NOW,
  lastMessagePreview: 'Tem horário na quinta?',
  lastMessageDirection: 'inbound',
  unreadCount: 0,
  createdAt: NOW,
  updatedAt: NOW,
  contact: { id: 'c1', waId: '5500999000111', displayName: 'Marina Fictícia', createdAt: NOW, blockedAt: null },
  messages: [],
  messagesHasMore: false,
  messagesNextBefore: null,
  messagingWindow: { open: true, lastInboundAt: NOW, closesAt: NOW + 3_600_000, remainingMs: 3_600_000 },
}

function makeApi() {
  const ready: Record<string, ReturnType<typeof vi.fn>> = {
    getInboxConversation: vi.fn(async () => detail),
    getInboxContact: vi.fn(async () => ({
      contact: detail.contact,
      conversations: [],
      appointments: { upcoming: [], past: [] },
      noticeTemplates: null,
    })),
    listConversationPixCharges: vi.fn(async () => []),
    listPixPaymentAlerts: vi.fn(async () => []),
    listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
    markInboxRead: vi.fn(async () => ({ conversation: detail })),
    getClinicConfig: vi.fn(async () => ({
      settings: { tenantId: 't1', timezone: TZ, updatedAt: 0 },
      services: [
        {
          id: 'svc_limpeza',
          name: 'Limpeza',
          durationMinutes: 45,
          bufferMinutes: 0,
          occupiedMinutes: 45,
          priceCents: 18000,
          active: true,
          professionalIds: ['pro_ana'],
          requiresSignal: false,
          signalKind: null,
          signalFixedCents: null,
          signalPercent: null,
        },
      ],
      resources: [{ id: 'pro_ana', kind: 'professional', name: 'Dra. Ana', active: true }],
      weeklyWindows: [],
      blocks: [],
      readiness: { schedulingAllowed: true },
    })),
    getPix: vi.fn(async () => ({ account: { canCreateCharge: false }, signalSettings: { enabled: false } })),
    queryAvailability: vi.fn(async (_t: string, q: { date: string }) => ({
      date: q.date,
      slots: [slot(q.date, 9), slot(q.date, 14, 15)],
    })),
  }
  // O resto da API fica pendente: esta prova só olha para o Agendar e a barra.
  const api = new Proxy(ready, {
    get: (t, name: string) => (name in t ? t[name] : () => new Promise(() => {})),
  })
  return { api: api as never, ready }
}

describe('Agendar recolhido no celular (DEC-345 C)', () => {
  it('recolher não perde o que foi escolhido: a barra mostra o rascunho e «Continuar» volta ao mesmo passo', async () => {
    const { api, ready } = makeApi()
    render(
      <MobileThread
        tenantId="t1"
        conversationId="cnv_1"
        api={api}
        generation={1}
        viewerId="u1"
        isOwner
        staffDisplayName={null}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Agendar horário' }))
    const sheet = await screen.findByRole('dialog', { name: 'Agendar horário' })
    const services = await within(sheet).findAllByRole('button', { name: /^Limpeza/ })
    fireEvent.click(services[services.length - 1]!)
    fireEvent.click(await within(sheet).findByRole('button', { name: /^14:15/ }))

    fireEvent.click(within(sheet).getByRole('button', { name: 'Recolher Agendar e voltar à conversa' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Agendar horário' })).toBeNull())
    const bar = await screen.findByRole('button', { name: /^Continuar a marcar: Limpeza, .*14:15, com Ana$/ })
    // O campo de escrever continua à mão com o Agendar recolhido.
    expect(screen.getByRole('textbox', { name: 'Mensagem' })).toBeTruthy()

    const configLoads = ready.getClinicConfig!.mock.calls.length
    fireEvent.click(bar)
    const again = await screen.findByRole('dialog', { name: 'Agendar horário' })
    // Mesmo passo, sem recarregar: o fluxo não foi desmontado.
    expect(within(again).queryByRole('heading', { name: 'Qual serviço?' })).toBeNull()
    expect(within(again).getByRole('button', { name: /^14:15/ })).toBeTruthy()
    expect(ready.getClinicConfig!.mock.calls.length).toBe(configLoads)
  })

  it('descartar na barra fecha o Agendar; abrir de novo começa do início', async () => {
    const { api } = makeApi()
    render(
      <MobileThread
        tenantId="t1"
        conversationId="cnv_1"
        api={api}
        generation={1}
        viewerId="u1"
        isOwner
        staffDisplayName={null}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Agendar horário' }))
    const sheet = await screen.findByRole('dialog', { name: 'Agendar horário' })
    const services = await within(sheet).findAllByRole('button', { name: /^Limpeza/ })
    fireEvent.click(services[services.length - 1]!)
    await within(sheet).findByRole('button', { name: /^14:15/ })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Recolher Agendar e voltar à conversa' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar o agendamento em andamento' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Continuar a marcar/ })).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Agendar horário' }))
    const fresh = await screen.findByRole('dialog', { name: 'Agendar horário' })
    expect(await within(fresh).findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
  })
})
