import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../../../ui/panel.css'
import type { InboxConversationDetail, PanelApi } from '../../api'
import { InboxThread } from './InboxThread'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const NOW = Date.now()

function detail(blockedAt: number | null): InboxConversationDetail {
  return {
    id: 'cnv_ficticia',
    tenantId: 'clinic-demo-a',
    contactId: 'ctc_ficticio',
    status: blockedAt ? 'closed' : 'open',
    assigneeClerkUserId: 'u1',
    assigneeDisplayName: null,
    assignmentVersion: 0,
    lastMessageAt: NOW,
    lastMessagePreview: 'oi',
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    contact: {
      id: 'ctc_ficticio',
      waId: '5511999000111',
      displayName: 'Paulo Fictício',
      createdAt: NOW,
      blockedAt,
      blockedByDisplayName: blockedAt ? 'Ana' : null,
      blockedReason: null,
    },
    messages: [],
    messagesHasMore: false,
    messagesNextBefore: null,
    messagingWindow: { open: true, lastInboundAt: NOW, closesAt: NOW + 3_600_000, remainingMs: 3_600_000 },
  } as unknown as InboxConversationDetail
}

function mockApi(state: { blocked: boolean }): PanelApi {
  return {
    getInboxConversation: vi.fn(async () => detail(state.blocked ? NOW : null)),
    listConversationPixCharges: vi.fn(async () => []),
    listPixPaymentAlerts: vi.fn(async () => []),
    listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
    markInboxRead: vi.fn(async () => ({ conversation: detail(null) })),
    blockInboxContact: vi.fn(async () => {
      state.blocked = true
      return { contact: detail(NOW).contact, closedConversationIds: ['cnv_ficticia'] }
    }),
    deleteContact: vi.fn(async () => ({
      contactId: 'ctc_ficticio',
      deletedMessageCount: 1,
      deletedAttachmentCount: 0,
      anonymizedAppointmentCount: 0,
      auditEventId: 'aud_ficticio',
    })),
    getTeamMembers: vi.fn(async () => ({
      members: [
        { clerkUserId: 'u1', role: 'attendant', status: 'active' },
        { clerkUserId: 'u2', role: 'owner', status: 'active', email: 'dora@belapele.example' },
        { clerkUserId: 'u3', role: 'attendant', status: 'revoked', email: 'eva@belapele.example' },
      ],
    })),
    assignInboxConversation: vi.fn(async (_t: string, _c: string, body: { assigneeClerkUserId: string; assigneeDisplayName: string }) => ({
      conversation: { ...detail(null), assigneeClerkUserId: body.assigneeClerkUserId, assigneeDisplayName: body.assigneeDisplayName },
      systemMessage: { id: 'sys1', tenantId: 'clinic-demo-a', conversationId: 'cnv_ficticia', direction: 'system', body: 'transferiu', externalMessageId: null, deliveryState: 'received', authorClerkUserId: 'u1', authorDisplayName: 'Ana', createdAt: NOW },
      versionMatched: true,
    })),
    unblockInboxContact: vi.fn(async () => {
      state.blocked = false
      return { contact: detail(null).contact }
    }),
    flagInboxConversationForReview: vi.fn(async () => ({
      conversation: { ...detail(null), forReview: true, reviewFlaggedAt: NOW, reviewFlaggedSource: 'staff' as const },
    })),
    clearInboxConversationReviewFlag: vi.fn(async () => ({
      conversation: { ...detail(null), forReview: false, reviewFlaggedAt: null, reviewFlaggedSource: null },
    })),
  } as unknown as PanelApi
}

function renderThread(api: PanelApi, opts: { isOwner?: boolean } = {}) {
  return render(
    <InboxThread
      tenantId="clinic-demo-a"
      conversationId="cnv_ficticia"
      api={api}
      generation={1}
      viewerClerkUserId="u1"
      isOwner={opts.isOwner === true}
    />,
  )
}

describe('InboxThread — Bloquear / Excluir no ⋮ (Confirmado TR-488)', () => {
  it('menu ⋮ tem Bloquear; sem Resumo da IA; Excluir só para owner', async () => {
    const api = mockApi({ blocked: false })
    renderThread(api)
    expect(await screen.findByRole('textbox', { name: 'Mensagem' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    expect(await screen.findByRole('menuitem', { name: 'Encerrar conversa' })).toBeTruthy()
    expect((await screen.findByRole('menuitem', { name: 'Bloquear contato' }))).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Excluir contato' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Resumo da IA' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Desbloquear contato' })).toBeNull()
  })

  it('menu ⋮ não tem Marcar para revisão (DEC-159 — MCP central)', async () => {
    const api = mockApi({ blocked: false })
    renderThread(api)
    await screen.findByRole('textbox', { name: 'Mensagem' })
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    expect(await screen.findByRole('menuitem', { name: 'Encerrar conversa' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Marcar para revisão' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Tirar da revisão' })).toBeNull()
  })

  it('owner: Excluir no ⋮ abre diálogo e só chama a API após confirmar', async () => {
    const api = mockApi({ blocked: false })
    renderThread(api, { isOwner: true })
    await screen.findByRole('textbox', { name: 'Mensagem' })
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir contato' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Excluir contato?' })
    expect(dialog.textContent).toMatch(/Paulo Fictício/)
    expect(api.deleteContact).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Excluir permanentemente' }))
    await waitFor(() =>
      expect(api.deleteContact).toHaveBeenCalledWith(
        'clinic-demo-a',
        'ctc_ficticio',
        expect.anything(),
      ),
    )
  })

  it('Bloquear no ⋮ abre diálogo com o nome e confirma na API', async () => {
    const state = { blocked: false }
    const api = mockApi(state)
    renderThread(api)
    await screen.findByRole('textbox', { name: 'Mensagem' })
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Bloquear contato' }))
    expect(await screen.findByRole('heading', { name: 'Bloquear Paulo Fictício?' })).toBeTruthy()
    expect(api.blockInboxContact).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear contato' }))
    await waitFor(() =>
      expect(api.blockInboxContact).toHaveBeenCalledWith(
        'clinic-demo-a',
        'ctc_ficticio',
        { reason: null },
        expect.anything(),
      ),
    )
  })

  it('contato já bloqueado: sem compositor; «Desbloquear» no aviso chama a API e devolve o compositor', async () => {
    const state = { blocked: true }
    const api = mockApi(state)
    renderThread(api)
    expect(await screen.findByText(/Contato bloqueado\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Desbloquear' }))
    await waitFor(() => expect(api.unblockInboxContact).toHaveBeenCalled())
    expect(await screen.findByRole('textbox', { name: 'Mensagem' })).toBeTruthy()
  })

  it('menu ⋮ mantém Encerrar e Bloquear; sem Reservar bloco (Paulo 04/11/2026 Opção A)', async () => {
    const api = mockApi({ blocked: false })
    renderThread(api)
    expect(await screen.findByRole('textbox', { name: 'Mensagem' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Agendar horário' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    expect(await screen.findByRole('menuitem', { name: 'Encerrar conversa' })).toBeTruthy()
    expect((await screen.findByRole('menuitem', { name: 'Bloquear contato' }))).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Reservar bloco' })).toBeNull()
  })

  it('contato bloqueado (encerrada): sem Bloquear; owner ainda vê Excluir; Desbloquear no aviso', async () => {
    const api = mockApi({ blocked: true })
    renderThread(api, { isOwner: true })
    expect(await screen.findByText(/Contato bloqueado\./)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Desbloquear' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    expect(await screen.findByRole('menuitem', { name: 'Excluir contato' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Bloquear contato' })).toBeNull()
  })

  it('Transferir: lista só membros ativos (sem você) e atribui à pessoa escolhida', async () => {
    const api = mockApi({ blocked: false })
    renderThread(api)
    await screen.findByRole('textbox', { name: 'Mensagem' })
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Transferir para outra pessoa' }))
    // Sem nome no cadastro, o e-mail (DEC-175); quem foi revogado não aparece.
    const pick = await screen.findByRole('button', { name: 'dora@belapele.example' })
    expect(screen.queryByRole('button', { name: 'eva@belapele.example' })).toBeNull()
    fireEvent.click(pick)
    await waitFor(() =>
      expect(api.assignInboxConversation).toHaveBeenCalledWith(
        'clinic-demo-a',
        'cnv_ficticia',
        { assigneeClerkUserId: 'u2', assigneeDisplayName: null, expectedAssignmentVersion: 0 },
        expect.anything(),
      ),
    )
  })

  it('celular: folha ⋮ com Ver contato, Transferir, Encerrar e Bloquear — sem Reservar bloco nem Resumo', async () => {
    const mm = vi.fn((q: string) => ({
      matches: q.includes('max-width: 767'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    vi.stubGlobal('matchMedia', mm)
    try {
      renderThread(mockApi({ blocked: false }), { isOwner: true })
      await screen.findByRole('textbox', { name: 'Mensagem' })
      expect(screen.getByRole('button', { name: 'Agendar horário' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Mais opções da conversa' }))
      const sheet = await screen.findByRole('dialog', { name: /Conversa com/ })
      for (const name of [
        'Ver contato',
        'Transferir para outra pessoa',
        'Encerrar conversa',
        'Bloquear contato',
        'Excluir contato',
      ]) {
        expect(Array.from(sheet.querySelectorAll('button')).some((b) => b.textContent === name)).toBe(true)
      }
      for (const name of ['Reservar bloco', 'Resumo da IA', 'Ver detalhes do contato']) {
        expect(Array.from(sheet.querySelectorAll('button')).some((b) => b.textContent === name)).toBe(false)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
