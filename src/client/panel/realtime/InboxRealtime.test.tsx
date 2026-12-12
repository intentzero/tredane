import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENDA_CHANGED_EVENT } from '../agendaNovelties'
import type { InboxConversationDetail, PanelApi } from '../api'
import { InboxContactScreen } from '../screens/inbox/InboxContact'
import { InboxThread } from '../screens/inbox/InboxThread'
import {
  eventConcernsContact,
  eventDeletesConversation,
  InboxRealtimeProvider,
  isAcompanhamentoEvent,
  isClinicConfigEvent,
  isInboxEvent,
  isScheduleEvent,
  isTeamEvent,
} from './InboxRealtime'

class StubWebSocket {
  static all: StubWebSocket[] = []
  readyState = 0
  onopen: ((e: unknown) => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  constructor(readonly url: string) {
    StubWebSocket.all.push(this)
  }
  send() {}
  close() {}
  push(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
}

function detail(body: string): InboxConversationDetail {
  return {
    id: 'cnv_1',
    tenantId: 'clinic-demo-a',
    contactId: 'ct_1',
    status: 'open',
    assigneeClerkUserId: null,
    assigneeDisplayName: null,
    assignmentVersion: 1,
    lastMessageAt: 1,
    lastMessagePreview: body,
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: 1,
    updatedAt: 1,
    contact: { id: 'ct_1', displayName: 'Ana', waId: '5511900000000' },
    messages: [
      {
        id: `msg_${body}`,
        tenantId: 'clinic-demo-a',
        conversationId: 'cnv_1',
        direction: 'inbound',
        body,
        externalMessageId: null,
        deliveryState: 'received',
        authorClerkUserId: null,
        createdAt: 1,
      },
    ],
    messagesHasMore: false,
    messagesNextBefore: null,
    messagingWindow: { open: true, lastInboundAt: 1, closesAt: null, remainingMs: null },
  } as unknown as InboxConversationDetail
}

describe('helpers contact.deleted / agenda', () => {
  it('eventDeletesConversation reconhece conversationIds no payload', () => {
    expect(
      eventDeletesConversation(
        {
          type: 'event',
          seq: 1,
          eventId: 'e',
          eventType: 'contact.deleted',
          entity: { type: 'contact', id: 'ct_1' },
          occurredAt: 1,
          payload: { contactId: 'ct_1', conversationIds: ['cnv_1', 'cnv_2'] },
        },
        'cnv_2',
      ),
    ).toBe(true)
    expect(
      eventDeletesConversation(
        {
          type: 'event',
          seq: 1,
          eventId: 'e',
          eventType: 'contact.deleted',
          entity: { type: 'contact', id: 'ct_1' },
          occurredAt: 1,
          payload: { contactId: 'ct_1', conversationIds: ['cnv_1'] },
        },
        'cnv_other',
      ),
    ).toBe(false)
  })

  it('isScheduleEvent inclui contact.deleted (anonimiza agenda)', () => {
    expect(
      isScheduleEvent({
        type: 'event',
        seq: 1,
        eventId: 'e',
        eventType: 'contact.deleted',
        entity: { type: 'contact', id: 'ct_1' },
        occurredAt: 1,
        payload: { contactId: 'ct_1' },
      }),
    ).toBe(true)
  })

  it('isClinicConfigEvent cobre configuração, WhatsApp e Pix, e ignora o resto (DEC-240)', () => {
    const ev = (eventType: string) => ({
      type: 'event' as const,
      seq: 1,
      eventId: 'e',
      eventType,
      entity: { type: 'clinic_settings', id: '1' },
      occurredAt: 1,
      payload: {},
    })
    for (const t of [
      'config.settings_updated',
      'config.presence_updated',
      'config.weekly_updated',
      'whatsapp.channel_updated',
      'whatsapp.interrupted',
      'pix.account_connected',
      'pix.signal_settings_updated',
    ]) {
      expect(isClinicConfigEvent(ev(t)), t).toBe(true)
    }
    for (const t of ['message.created', 'appointment.confirmed', 'invitation.accepted']) {
      expect(isClinicConfigEvent(ev(t)), t).toBe(false)
    }
  })

  it('isTeamEvent reconhece invitation.accepted e ignora inbox', () => {
    expect(
      isTeamEvent({
        type: 'event',
        seq: 1,
        eventId: 'e',
        eventType: 'invitation.accepted',
        entity: { type: 'tenant_invitation', id: 'inv_1' },
        occurredAt: 1,
        payload: { invitationId: 'inv_1' },
      }),
    ).toBe(true)
    expect(
      isTeamEvent({
        type: 'event',
        seq: 2,
        eventId: 'e2',
        eventType: 'message.created',
        entity: { type: 'message', id: 'm1' },
        occurredAt: 1,
        payload: {},
      }),
    ).toBe(false)
  })

  it('isAcompanhamentoEvent cobre oportunidade, agenda e estado Pix', () => {
    const base = {
      type: 'event' as const,
      seq: 1,
      eventId: 'e',
      entity: { type: 'opportunity' as const, id: 'opp_1' },
      occurredAt: 1,
      payload: {},
    }
    expect(isAcompanhamentoEvent({ ...base, eventType: 'message.created' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'conversation.assigned' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'opportunity.created' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'opportunity.appointment_linked' })).toBe(
      true,
    )
    expect(isAcompanhamentoEvent({ ...base, eventType: 'appointment.confirmed' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'appointment.rescheduled' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'cobranca.criada' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'cobranca.expirada' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'cobranca.cancelada' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'cobranca.paga' })).toBe(true)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'contact.deleted' })).toBe(true)
    // Gaps vs inbox: appointment.* e opportunity.created não passam em isInboxEvent.
    expect(isInboxEvent({ ...base, eventType: 'appointment.confirmed' })).toBe(false)
    expect(isInboxEvent({ ...base, eventType: 'opportunity.created' })).toBe(false)
    expect(isInboxEvent({ ...base, eventType: 'opportunity.stage_changed' })).toBe(true)
    // Agenda-only / team ficam de fora.
    expect(isAcompanhamentoEvent({ ...base, eventType: 'schedule_hold.created' })).toBe(false)
    expect(isAcompanhamentoEvent({ ...base, eventType: 'invitation.accepted' })).toBe(false)
  })
})

describe('InboxRealtimeProvider + InboxThread', () => {
  beforeEach(() => {
    StubWebSocket.all = []
    vi.stubGlobal('WebSocket', StubWebSocket)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('evento da conversa aberta refaz o fetch sem perder o rascunho', async () => {
    let n = 0
    const getInboxConversation = vi.fn(async () => detail(n++ === 0 ? 'primeira' : 'segunda'))
    const api = {
      getRealtimeTicket: vi.fn(async () => ({ ticket: 'wst_t', expiresAt: 0 })),
      getInboxConversation,
      markInboxRead: vi.fn(async () => ({ conversation: { unreadCount: 0 } })),
      listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
      listConversationPixCharges: vi.fn(async () => []),
      listPixPaymentAlerts: vi.fn(async () => []),
    } as unknown as PanelApi

    render(
      <InboxRealtimeProvider tenantId="clinic-demo-a" api={api} generation={1}>
        <InboxThread
          tenantId="clinic-demo-a"
          conversationId="cnv_1"
          api={api}
          generation={1}
          viewerClerkUserId="user_a"
        />
      </InboxRealtimeProvider>,
    )

    await screen.findByText('primeira')
    await waitFor(() => expect(StubWebSocket.all).toHaveLength(1))
    expect(StubWebSocket.all[0]!.url).toContain('/api/tenants/clinic-demo-a/ws?ticket=wst_t')

    const composer = screen.getByRole('textbox')
    await userEvent.type(composer, 'rascunho em curso')

    act(() => {
      StubWebSocket.all[0]!.push({ v: 1, type: 'hello', connectionId: 'ws_1' })
    })
    act(() => {
      StubWebSocket.all[0]!.push({
        v: 1,
        type: 'event',
        seq: 2,
        eventId: 'evt_1',
        eventType: 'message.created',
        entity: { type: 'message', id: 'msg_2' },
        occurredAt: 2,
        payload: { conversationId: 'cnv_1', direction: 'inbound' },
      })
    })

    await screen.findByText('segunda')
    expect(getInboxConversation.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('rascunho em curso')
  })

  it('appointment.* do tempo real avisa a agenda (novidades e horários do contato)', async () => {
    const api = {
      getRealtimeTicket: vi.fn(async () => ({ ticket: 'wst_t', expiresAt: 0 })),
    } as unknown as PanelApi
    const seen = vi.fn()
    window.addEventListener(AGENDA_CHANGED_EVENT, seen)
    try {
      render(
        <InboxRealtimeProvider tenantId="clinic-demo-a" api={api} generation={1}>
          <p>painel</p>
        </InboxRealtimeProvider>,
      )
      await waitFor(() => expect(StubWebSocket.all).toHaveLength(1))
      act(() => {
        StubWebSocket.all[0]!.push({ v: 1, type: 'hello', connectionId: 'ws_1' })
      })
      const push = (seq: number, eventType: string) =>
        act(() => {
          StubWebSocket.all[0]!.push({
            v: 1,
            type: 'event',
            seq,
            eventId: `evt_${seq}`,
            eventType,
            entity: { type: 'appointment', id: 'apt_1' },
            occurredAt: seq,
            payload: { contactId: 'ct_1' },
          })
        })
      push(2, 'message.created')
      expect(seen).not.toHaveBeenCalled()
      push(3, 'appointment.cancelled')
      expect(seen).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener(AGENDA_CHANGED_EVENT, seen)
    }
  })

  it('evento de outra conversa não refaz o fetch da conversa aberta', async () => {
    const getInboxConversation = vi.fn(async () => detail('primeira'))
    const api = {
      getRealtimeTicket: vi.fn(async () => ({ ticket: 'wst_t', expiresAt: 0 })),
      getInboxConversation,
      markInboxRead: vi.fn(async () => ({ conversation: { unreadCount: 0 } })),
      listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
      listConversationPixCharges: vi.fn(async () => []),
      listPixPaymentAlerts: vi.fn(async () => []),
    } as unknown as PanelApi
    render(
      <InboxRealtimeProvider tenantId="clinic-demo-a" api={api} generation={1}>
        <InboxThread
          tenantId="clinic-demo-a"
          conversationId="cnv_1"
          api={api}
          generation={1}
          viewerClerkUserId="user_a"
        />
      </InboxRealtimeProvider>,
    )
    await screen.findByText('primeira')
    await waitFor(() => expect(StubWebSocket.all).toHaveLength(1))
    const callsBefore = getInboxConversation.mock.calls.length
    act(() => {
      StubWebSocket.all[0]!.push({
        v: 1,
        type: 'event',
        seq: 3,
        eventId: 'evt_2',
        eventType: 'message.created',
        entity: { type: 'message', id: 'msg_9' },
        occurredAt: 3,
        payload: { conversationId: 'cnv_other' },
      })
    })
    await new Promise((r) => setTimeout(r, 300))
    expect(getInboxConversation.mock.calls.length).toBe(callsBefore)
  })

  it('contact.deleted com conversationIds limpa a thread aberta (AC-52)', async () => {
    const getInboxConversation = vi.fn(async () => detail('antes'))
    const api = {
      getRealtimeTicket: vi.fn(async () => ({ ticket: 'wst_t', expiresAt: 0 })),
      getInboxConversation,
      markInboxRead: vi.fn(async () => ({ conversation: { unreadCount: 0 } })),
      listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
      listConversationPixCharges: vi.fn(async () => []),
      listPixPaymentAlerts: vi.fn(async () => []),
    } as unknown as PanelApi
    render(
      <InboxRealtimeProvider tenantId="clinic-demo-a" api={api} generation={1}>
        <InboxThread
          tenantId="clinic-demo-a"
          conversationId="cnv_1"
          api={api}
          generation={1}
          viewerClerkUserId="user_a"
        />
      </InboxRealtimeProvider>,
    )
    await screen.findByText('antes')
    await waitFor(() => expect(StubWebSocket.all).toHaveLength(1))
    act(() => {
      StubWebSocket.all[0]!.push({
        v: 1,
        type: 'event',
        seq: 9,
        eventId: 'evt_del',
        eventType: 'contact.deleted',
        entity: { type: 'contact', id: 'ct_1' },
        occurredAt: 9,
        payload: { contactId: 'ct_1', conversationIds: ['cnv_1'] },
      })
    })
    await screen.findByText(/Este contato foi excluído/)
    expect(screen.queryByText('antes')).toBeNull()
  })
})

describe('eventConcernsContact — o resumo do contato reconhece os eventos dele', () => {
  const ev = (eventType: string, payload: Record<string, unknown>, entity = { type: 'conversation', id: 'x' }) => ({
    type: 'event' as const,
    seq: 1,
    eventId: 'e',
    eventType,
    entity,
    occurredAt: 1,
    payload,
  })
  // Tipos `conversation.*` que o servidor emite (grep em src/clinic, 12/12/2026);
  // a maior parte só traz `conversationId`.
  const conversationTypes = [
    'conversation.assigned',
    'conversation.ai_pause',
    'conversation.ai_draft',
    'conversation.closed',
    'conversation.created',
    'conversation.read',
    'conversation.review_cleared',
    'conversation.review_flagged',
    'conversation.updated',
    'conversation.needs_person_escalate',
  ]
  it.each(conversationTypes)('%s de uma conversa do contato conta; de outra não', (type) => {
    expect(eventConcernsContact(ev(type, { conversationId: 'c_old' }), 'ct_1', ['c1', 'c_old'])).toBe(true)
    expect(eventConcernsContact(ev(type, { conversationId: 'c_other' }), 'ct_1', ['c1', 'c_old'])).toBe(false)
  })
  it('conversationId só na entidade também conta', () => {
    expect(eventConcernsContact(ev('conversation.assigned', {}, { type: 'conversation', id: 'c1' }), 'ct_1', ['c1'])).toBe(true)
  })
  it('contact.* e etapa pelo contactId contam sem conversa conhecida', () => {
    expect(eventConcernsContact(ev('contact.updated', {}, { type: 'contact', id: 'ct_1' }), 'ct_1', [])).toBe(true)
    expect(eventConcernsContact(ev('opportunity.stage_changed', { contactId: 'ct_1' }), 'ct_1', [])).toBe(true)
    expect(eventConcernsContact(ev('opportunity.stage_changed', { contactId: 'ct_2' }), 'ct_1', [])).toBe(false)
  })
})

describe('InboxRealtimeProvider + painel do contato', () => {
  beforeEach(() => {
    StubWebSocket.all = []
    vi.stubGlobal('WebSocket', StubWebSocket)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const contact = { id: 'ct_1', waId: '5511900000000', displayName: 'Ana Fictícia', createdAt: 1 }
  const conv = (id: string, assignee: string | null) => ({
    id,
    tenantId: 'clinic-demo-a',
    contactId: 'ct_1',
    status: 'open',
    assigneeClerkUserId: assignee ? 'user_a' : null,
    assigneeDisplayName: assignee,
    assignmentVersion: 1,
    lastMessageAt: 1,
    lastMessagePreview: 'Olá',
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: 1,
    updatedAt: 1,
    contact,
  })

  it('assumir a conversa atualiza «Atendendo» sem recarregar; outra conversa não relê', async () => {
    const getInboxContact = vi
      .fn()
      .mockResolvedValueOnce({ contact, conversations: [conv('cnv_1', null)], appointments: { upcoming: [], past: [] } })
      .mockResolvedValue({ contact, conversations: [conv('cnv_1', 'Paulo Fictício')], appointments: { upcoming: [], past: [] } })
    const api = {
      getRealtimeTicket: vi.fn(async () => ({ ticket: 'wst_t', expiresAt: 0 })),
      getInboxContact,
    } as unknown as PanelApi
    render(
      <InboxRealtimeProvider tenantId="clinic-demo-a" api={api} generation={1}>
        <InboxContactScreen
          tenantId="clinic-demo-a"
          contactId="ct_1"
          conversationId="cnv_1"
          api={api}
          generation={1}
          isOwner={false}
        />
      </InboxRealtimeProvider>,
    )
    await screen.findByRole('heading', { name: 'Ana Fictícia' })
    await waitFor(() => expect(StubWebSocket.all).toHaveLength(1))
    expect(screen.queryByText('Paulo Fictício')).toBeNull()
    const push = (seq: number, conversationId: string) =>
      act(() => {
        StubWebSocket.all[0]!.push({
          v: 1,
          type: 'event',
          seq,
          eventId: `evt_${seq}`,
          eventType: 'conversation.assigned',
          entity: { type: 'conversation', id: conversationId },
          occurredAt: seq,
          payload: { conversationId, assigneeClerkUserId: 'user_a' },
        })
      })

    push(2, 'cnv_other')
    await new Promise((r) => setTimeout(r, 300))
    expect(getInboxContact).toHaveBeenCalledTimes(1)

    push(3, 'cnv_1')
    expect(await screen.findByText('Paulo Fictício')).toBeTruthy()
    expect(getInboxContact).toHaveBeenCalledTimes(2)
  })
})
