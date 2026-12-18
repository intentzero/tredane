import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InboxConversationDetail, PanelApi } from '../../api'
import { InboxThread } from './InboxThread'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const NOW = Date.now()
const CLOSED = { open: false, lastInboundAt: NOW - 2 * 86_400_000, closesAt: NOW - 86_400_000, remainingMs: 0 }

function detail(over: Record<string, unknown>): InboxConversationDetail {
  return {
    id: 'cnv_ficticia',
    tenantId: 'clinic-demo-a',
    contactId: 'ctc_ficticio',
    status: 'open',
    assigneeClerkUserId: 'u1',
    assigneeDisplayName: 'Ana',
    assignmentVersion: 0,
    lastMessageAt: NOW,
    lastMessagePreview: 'Oi',
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    contact: { id: 'ctc_ficticio', waId: '5511999000111', displayName: 'Cliente Fictícia', createdAt: NOW, blockedAt: null },
    messages: [],
    messagesHasMore: false,
    messagesNextBefore: null,
    messagingWindow: CLOSED,
    ...over,
  } as unknown as InboxConversationDetail
}

function appt(id: string, startsAt: number) {
  return { id, serviceId: 's1', serviceName: 'Depilação', professionalId: 'p1', professionalName: 'Gi', roomResourceName: null, startsAt, endsAt: startsAt + 3_600_000, status: 'confirmed', version: 1 }
}

function api(over: Record<string, unknown>, upcoming: unknown[], templates: Record<string, boolean> | null) {
  return {
    getInboxConversation: vi.fn(async () => detail(over)),
    getInboxContact: vi.fn(async () => ({
      contact: detail(over).contact,
      conversations: [],
      appointments: { upcoming, past: [] },
      noticeTemplates: templates,
    })),
    listConversationPixCharges: vi.fn(async () => []),
    listPixPaymentAlerts: vi.fn(async () => []),
    listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
    markInboxRead: vi.fn(async () => ({ conversation: detail(over) })),
    getTeamMembers: vi.fn(async () => ({ members: [] })),
    listAppointmentReasons: vi.fn(async () => []),
    getAppointmentPaidSignal: vi.fn(async () => null),
  } as unknown as PanelApi
}

const ALL = { reschedule_request: true, talk: true, cancelled: true, moved: true }
const NONE = { reschedule_request: false, talk: false, cancelled: false, moved: false }

/**
 * A janela de 24 h fechada diz-se uma só vez na conversa, em todas as combinações que
 * mostram o compositor (quem atende, estado, horário marcado, modelo aprovado ou não).
 * Até 18/12/2026 a barra repetia «Passaram 24 horas…» por cima do aviso no lugar do campo.
 */
describe('InboxThread — aviso da janela de 24 h uma só vez', () => {
  const combos: Array<{ name: string; over: Record<string, unknown>; upcoming: unknown[]; templates: Record<string, boolean> | null }> = []
  for (const assignee of ['u1', 'u2', null]) {
    for (const status of ['open', 'closed']) {
      for (const upcoming of [[], [appt('apt_1', NOW + 86_400_000)]]) {
        for (const templates of [ALL, NONE, null]) {
          combos.push({
            name: `atende=${assignee} estado=${status} horários=${upcoming.length} modelos=${templates === ALL ? 'sim' : templates === NONE ? 'não' : 'sem dado'}`,
            over: { assigneeClerkUserId: assignee, assigneeDisplayName: assignee ? 'Ana' : null, status },
            upcoming,
            templates,
          })
        }
      }
    }
  }

  it.each(combos)('$name', async ({ over, upcoming, templates }) => {
    render(
      <InboxThread
        tenantId="clinic-demo-a"
        conversationId="cnv_ficticia"
        api={api(over, upcoming, templates)}
        generation={1}
        viewerClerkUserId="u1"
        isOwner={false}
        agendarPanel={{ open: false, controlsId: 'x', onToggle: vi.fn() }}
      />,
    )
    // Espera a conversa e a agenda do contato (o aviso muda com os horários).
    await screen.findAllByText(/Cliente/)
    await new Promise((r) => setTimeout(r, 30))
    const notices = Array.from(document.querySelectorAll('p, strong')).filter((el) =>
      /Passaram 24 horas|janela de 24 h fechada/.test(el.textContent ?? ''),
    )
    expect(notices.length).toBeLessThanOrEqual(1)
  })
})
