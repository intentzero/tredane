import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InboxConversationDetail, PanelApi } from '../../api'
import { InboxThread } from './InboxThread'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const NOW = Date.now()

function detail(): InboxConversationDetail {
  return {
    id: 'cnv_ficticia',
    tenantId: 'clinic-demo-a',
    contactId: 'ctc_ficticio',
    status: 'open',
    assigneeClerkUserId: 'u1',
    assigneeDisplayName: 'Ana',
    assignmentVersion: 0,
    lastMessageAt: NOW,
    lastMessagePreview: 'Posso trocar para sexta?',
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    contact: { id: 'ctc_ficticio', waId: '5511999000111', displayName: 'Cliente Fictícia', createdAt: NOW, blockedAt: null },
    messages: [],
    messagesHasMore: false,
    messagesNextBefore: null,
    messagingWindow: { open: true, lastInboundAt: NOW, closesAt: NOW + 3_600_000, remainingMs: 3_600_000 },
  } as unknown as InboxConversationDetail
}

function appt(id: string, startsAt: number, status: 'confirmed' | 'cancelled' = 'confirmed') {
  return { id, serviceId: 's1', serviceName: 'Depilação', professionalId: 'p1', professionalName: 'Gi', startsAt, endsAt: startsAt + 3_600_000, status }
}

function mockApi(upcoming: unknown[]): PanelApi {
  return {
    getInboxConversation: vi.fn(async () => detail()),
    getInboxContact: vi.fn(async () => ({ contact: detail().contact, conversations: [], appointments: { upcoming, past: [] } })),
    listConversationPixCharges: vi.fn(async () => []),
    listPixPaymentAlerts: vi.fn(async () => []),
    listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
    markInboxRead: vi.fn(async () => ({ conversation: detail() })),
    getTeamMembers: vi.fn(async () => ({ members: [] })),
  } as unknown as PanelApi
}

function renderThread(api: PanelApi, onReschedule = vi.fn()) {
  render(
    <InboxThread
      tenantId="clinic-demo-a"
      conversationId="cnv_ficticia"
      api={api}
      generation={1}
      viewerClerkUserId="u1"
      isOwner={false}
      agendarPanel={{ open: false, controlsId: 'x', onToggle: vi.fn(), onReschedule }}
    />,
  )
  return onReschedule
}

describe('InboxThread — Remarcar por ela (DEC-230)', () => {
  it('com compromisso futuro, a pílula abre a folha em modo remarcar o mais próximo', async () => {
    const onReschedule = renderThread(
      mockApi([appt('apt_depois', NOW + 2 * 86_400_000), appt('apt_cancelado', NOW + 3_600_000, 'cancelled'), appt('apt_proximo', NOW + 86_400_000)]),
    )
    const chip = await screen.findByRole('button', { name: /^Remarcar por ela: Depilação/ })
    fireEvent.click(chip)
    expect(onReschedule).toHaveBeenCalledWith('apt_proximo')
  })

  it('sem compromisso futuro, não há pílula', async () => {
    renderThread(mockApi([]))
    await screen.findByRole('textbox', { name: 'Mensagem' })
    expect(screen.queryByRole('button', { name: /Remarcar por ela/ })).toBeNull()
  })
})
