import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InboxConversationDetail, PanelApi } from '../../api'
import { resetContactPhotoCache } from '../../ui/ContactPhoto'
import { InboxThread } from './InboxThread'

/**
 * DEC-354 — o avatar do cabeçalho da conversa aparece em todas as larguras e abre «Quem é»;
 * tocar no nome continua a abrir a ficha. Dados fictícios.
 */

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetContactPhotoCache()
})

const NOW = Date.now()
const DAY = 86_400_000

function detail(over: Partial<Record<string, unknown>> = {}): InboxConversationDetail {
  return {
    id: 'cnv_ficticia',
    tenantId: 'clinic-demo-a',
    contactId: 'ctc_ficticio',
    status: 'open',
    assigneeClerkUserId: 'u1',
    assigneeDisplayName: 'Ana',
    assignmentVersion: 0,
    lastMessageAt: NOW,
    lastMessagePreview: 'Pode ser às 16h?',
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    contact: {
      id: 'ctc_ficticio',
      waId: '5511999000111',
      displayName: 'Marina Fictícia',
      preferredName: 'Mari',
      createdAt: NOW,
      blockedAt: null,
      photoId: null,
    },
    messages: [],
    messagesHasMore: false,
    messagesNextBefore: null,
    messagingWindow: { open: true, lastInboundAt: NOW, closesAt: NOW + 3_600_000, remainingMs: 3_600_000 },
    ...over,
  } as unknown as InboxConversationDetail
}

const PAST_AT = NOW - 20 * DAY

function contactResponse(over: { photo?: boolean; birthday?: boolean; spentCents?: number | null } = {}) {
  return {
    contact: detail().contact,
    conversations: [],
    appointments: {
      upcoming: [
        { id: 'apt_1', serviceId: 's1', serviceName: 'Limpeza de pele', startsAt: NOW + 3 * DAY, endsAt: NOW + 3 * DAY + 3_600_000, status: 'confirmed' },
      ],
      past: [{ id: 'apt_0', serviceId: 's2', serviceName: 'Peeling', startsAt: PAST_AT, endsAt: PAST_AT + 3_600_000, status: 'confirmed' }],
    },
    profile: { lastAttendedAt: PAST_AT, spentCents: over.spentCents ?? 45_000 },
    details: {
      preferredName: 'Mari',
      birthday: over.birthday === false ? null : { day: 12, month: 3, year: null, source: 'client', setAt: NOW },
      offers: { accepted: true, at: NOW },
      photo: over.photo ? { id: 'ph_1', source: 'team', setByDisplayName: 'Ana', setAt: NOW } : null,
      dataDeletionRequestedAt: null,
    },
    noticeTemplates: {},
  }
}

function mockApi(contact = contactResponse()) {
  return {
    getInboxConversation: vi.fn(async () => detail()),
    getInboxContact: vi.fn(async () => contact),
    listConversationPixCharges: vi.fn(async () => []),
    listPixPaymentAlerts: vi.fn(async () => []),
    listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
    markInboxRead: vi.fn(async () => ({ conversation: detail() })),
    getTeamMembers: vi.fn(async () => ({ members: [] })),
    fetchContactPhoto: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  } as unknown as PanelApi & Record<string, ReturnType<typeof vi.fn>>
}

function renderThread(api: PanelApi, onRecord = vi.fn()) {
  render(
    <InboxThread
      tenantId="clinic-demo-a"
      conversationId="cnv_ficticia"
      api={api}
      generation={1}
      viewerClerkUserId="u1"
      isOwner
      contactPanel={{ open: false, controlsId: 'ficha', onToggle: onRecord }}
    />,
  )
  return { onRecord }
}

function stubWidth(width: number) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => {
      const max = /max-width: ([\d.]+)px/.exec(q)
      const min = /min-width: ([\d.]+)px/.exec(q)
      const matches = (max ? width <= Number(max[1]) : true) && (min ? width >= Number(min[1]) : true)
      return { matches, media: q, addEventListener: () => {}, removeEventListener: () => {} }
    }),
  )
}

describe('InboxThread — avatar e «Quem é» (DEC-354)', () => {
  it('celular: o avatar está no cabeçalho e abre a folha com nome, tratamento, final do número e factos', async () => {
    stubWidth(390)
    renderThread(mockApi())
    const avatar = await screen.findByRole('button', { name: 'Ver quem é Marina Fictícia' })
    expect(avatar.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(avatar)
    const sheet = await screen.findByRole('dialog', { name: 'Marina Fictícia' })
    expect(within(sheet).getByText('Prefere «Mari» · ••0111')).toBeTruthy()
    expect(within(sheet).getByText('Próximo horário').nextElementSibling?.textContent).toMatch(/· Limpeza de pele$/)
    expect(within(sheet).getByText('Última visita').nextElementSibling?.textContent).toMatch(/^Peeling · /)
    expect(within(sheet).getByText('Aniversário').nextElementSibling?.textContent).toBe('12/03 · aceita ofertas')
    expect(within(sheet).getByRole('button', { name: 'Fechar' })).toBeTruthy()
  })

  it('sem dinheiro no cartão, mesmo para a responsável (DEC-338)', async () => {
    stubWidth(390)
    renderThread(mockApi())
    fireEvent.click(await screen.findByRole('button', { name: 'Ver quem é Marina Fictícia' }))
    const sheet = await screen.findByRole('dialog', { name: 'Marina Fictícia' })
    expect(sheet.textContent).not.toMatch(/R\$|450|gast/i)
  })

  it('sem foto, a folha oferece as três origens da DEC-349', async () => {
    stubWidth(390)
    renderThread(mockApi())
    fireEvent.click(await screen.findByRole('button', { name: 'Ver quem é Marina Fictícia' }))
    const sheet = await screen.findByRole('dialog', { name: 'Marina Fictícia' })
    expect(within(sheet).getByText(/Ainda sem foto/)).toBeTruthy()
    for (const name of [/Tirar foto/, /Da galeria/, /Do chat/]) expect(within(sheet).getByRole('button', { name })).toBeTruthy()
  })

  it('com foto, tocar na foto da folha abre a tela cheia com Trocar e Remover', async () => {
    stubWidth(390)
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:foto', revokeObjectURL: () => {} }))
    renderThread(mockApi(contactResponse({ photo: true })))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver quem é Marina Fictícia' }))
    const sheet = await screen.findByRole('dialog', { name: 'Marina Fictícia' })
    expect(within(sheet).getByText(/Tirada pela equipe · Ana/)).toBeTruthy()
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Ampliar a foto de Marina Fictícia' }))
    const viewer = await screen.findByRole('dialog', { name: 'Marina Fictícia', hidden: false })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Trocar' })).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Remover' })).toBeTruthy()
    expect(viewer).toBeTruthy()
  })

  it('«Ver ficha» e o toque no nome abrem a ficha', async () => {
    stubWidth(390)
    const { onRecord } = renderThread(mockApi())
    fireEvent.click(await screen.findByRole('button', { name: 'Informações de Marina Fictícia' }))
    expect(onRecord).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Ver quem é Marina Fictícia' }))
    const sheet = await screen.findByRole('dialog', { name: 'Marina Fictícia' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Ver ficha' }))
    expect(onRecord).toHaveBeenCalledTimes(2)
  })

  it('celular: «Agendar» fica só com o ícone, com o nome acessível «Agendar horário»', async () => {
    stubWidth(390)
    renderThread(mockApi())
    const btn = await screen.findByRole('button', { name: 'Agendar horário' })
    // O texto fica no DOM e o CSS do celular esconde-o; o nome acessível não depende dele.
    expect(btn.getAttribute('aria-label')).toBe('Agendar horário')
  })

  it('desktop: cartão junto do avatar com «Ampliar foto» e «Ver ficha», sem «Fechar»', async () => {
    stubWidth(1440)
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:foto', revokeObjectURL: () => {} }))
    renderThread(mockApi(contactResponse({ photo: true })))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver quem é Marina Fictícia' }))
    const card = await screen.findByRole('dialog', { name: 'Marina Fictícia' })
    expect(card.closest('.quem-e-card')).not.toBeNull()
    expect(await within(card).findByRole('button', { name: 'Ampliar foto' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Ver ficha' })).toBeTruthy()
    expect(within(card).queryByRole('button', { name: 'Fechar' })).toBeNull()
  })
})
