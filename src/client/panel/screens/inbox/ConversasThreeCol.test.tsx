import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeAgendarOpen } from './agendarFocus'
import { ConversasThreeCol } from './ConversasArea'

const tenantState = vi.hoisted(() => ({
  active: { phase: 'none' as string, context: undefined as undefined | { tenantId: string; name: string } },
  listState: { phase: 'idle' as string, tenants: [] as { tenantId: string; name: string }[] },
}))

vi.mock('../../tenant/TenantContext', () => ({
  useTenant: () => tenantState,
  useChannelName: () => 'WhatsApp',
}))

beforeEach(() => {
  tenantState.active = { phase: 'none', context: undefined }
  tenantState.listState = { phase: 'idle', tenants: [] }
  consumeAgendarOpen()
})

afterEach(() => {
  cleanup()
  consumeAgendarOpen()
  vi.unstubAllGlobals()
})

function stubMatchMedia(wideContact: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('1280') ? wideContact : true,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

const api = new Proxy({}, { get: () => () => new Promise(() => {}) }) as never

describe('ConversasThreeCol', () => {
  it('a partir de 1280px o painel do contato abre aberto, por cima (sem coluna própria)', () => {
    localStorage.clear()
    stubMatchMedia(true)
    const { container } = render(
      <ConversasThreeCol tenantId="t" conversationId="c" api={api} generation={1} viewerId="u" isOwner />,
    )
    expect(container.querySelector('.conversas-3col')?.getAttribute('data-contact')).toBe('open')
    expect(screen.getByRole('complementary', { name: 'Contato' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver contato' })).toBeNull()
  })

  it('abaixo de 1280px abre fechado: o painel não é montado nem buscado', () => {
    localStorage.clear()
    stubMatchMedia(false)
    const { container } = render(
      <ConversasThreeCol tenantId="t" conversationId="c" api={api} generation={1} viewerId="u" isOwner />,
    )
    expect(container.querySelector('.conversas-3col')?.getAttribute('data-contact')).toBe('closed')
    expect(container.querySelector('#conversas-contact-panel')).toBeNull()
  })

  it('Esc fecha o painel, lembra a escolha e o painel fechado fica fora do alcance (inert)', () => {
    localStorage.clear()
    stubMatchMedia(true)
    const { container } = render(
      <ConversasThreeCol tenantId="t" conversationId="c" api={api} generation={1} viewerId="u" isOwner />,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('.conversas-3col')?.getAttribute('data-contact')).toBe('closed')
    expect(localStorage.getItem('tredane.contactPanel')).toBe('closed')
    const aside = container.querySelector('#conversas-contact-panel')
    expect(aside?.getAttribute('aria-hidden')).toBe('true')
    expect(aside?.hasAttribute('inert')).toBe(true)
  })

  it('a escolha lembrada vale mais que a largura da janela', () => {
    localStorage.setItem('tredane.contactPanel', 'open')
    stubMatchMedia(false)
    const { container } = render(
      <ConversasThreeCol tenantId="t" conversationId="c" api={api} generation={1} viewerId="u" isOwner />,
    )
    expect(container.querySelector('.conversas-3col')?.getAttribute('data-contact')).toBe('open')
  })

  it('sem conversa aberta: mesma moldura, estado vazio e sem painel de contato', () => {
    stubMatchMedia(true)
    const { container } = render(
      <ConversasThreeCol tenantId="t" api={api} generation={1} viewerId="u" isOwner />,
    )
    expect(container.querySelector('.conversas-3col--empty')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Escolha uma conversa' })).toBeTruthy()
    expect(screen.queryByRole('complementary', { name: 'Contato' })).toBeNull()
    expect(container.querySelector('.conversas-3col-list')).toBeTruthy()
  })

  it('cabeçalho da lista usa a mesma composição do shell (título + clínica)', () => {
    stubMatchMedia(true)
    tenantState.active = {
      phase: 'ready',
      context: { tenantId: 't', name: 'Clínica Demo' },
    }
    tenantState.listState = {
      phase: 'ready',
      tenants: [{ tenantId: 't', name: 'Clínica Demo' }],
    }
    const { container } = render(
      <ConversasThreeCol tenantId="t" api={api} generation={1} viewerId="u" isOwner />,
    )
    const head = container.querySelector('.conversas-list-head')
    expect(head).toBeTruthy()
    expect(head?.querySelector('.panel-shell-titles')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Conversas' })).toBeTruthy()
    expect(head?.querySelector('.panel-live')?.textContent).toContain('Ao vivo')
  })

  it('sem conversa aberta: mesma moldura, estado vazio e sem coluna de contato', () => {
    stubMatchMedia(true)
    const { container } = render(
      <ConversasThreeCol tenantId="t" api={api} generation={1} viewerId="u" isOwner />,
    )
    expect(container.querySelector('.conversas-3col--empty')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Escolha uma conversa' })).toBeTruthy()
    expect(screen.queryByRole('complementary', { name: 'Contato' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ver contato' })).toBeNull()
    // A lista continua no mesmo lugar (mesma coluna) que com a conversa aberta.
    expect(container.querySelector('.conversas-3col-list')).toBeTruthy()
  })

  it('DEC-074: Agendar abre um painel no lugar do contato; fechar devolve o contato lembrado', async () => {
    localStorage.clear()
    stubMatchMedia(true)
    const now = Date.now()
    const detail = {
      id: 'c',
      tenantId: 't',
      contactId: 'ctc',
      status: 'open',
      assigneeClerkUserId: 'u',
      assigneeDisplayName: 'Ana',
      assignmentVersion: 1,
      lastMessageAt: now,
      lastMessagePreview: 'Oi',
      lastMessageDirection: 'inbound',
      unreadCount: 0,
      createdAt: now,
      updatedAt: now,
      contact: { id: 'ctc', waId: '5511999000111', displayName: 'Marina Fictícia' },
      messages: [],
      messagesHasMore: false,
      messagesNextBefore: null,
      messagingWindow: { open: true, lastInboundAt: now, closesAt: now + 3_600_000, remainingMs: 3_600_000 },
    }
    const ready: Record<string, unknown> = {
      getInboxConversation: async () => detail,
      listConversationPixCharges: async () => [],
      listPixPaymentAlerts: async () => [],
      listWhatsappTemplates: async () => ({ items: [] }),
      markInboxRead: async () => ({ conversation: detail }),
    }
    const smartApi = new Proxy({}, {
      get: (_t, name: string) => (typeof ready[name] === 'function' ? ready[name] : () => new Promise(() => {})),
    }) as never
    const { container } = render(
      <ConversasThreeCol tenantId="t" conversationId="c" api={smartApi} generation={1} viewerId="u" isOwner />,
    )
    const frame = () => container.querySelector('.conversas-3col')
    expect(frame()?.getAttribute('data-contact')).toBe('open')

    fireEvent.click(await screen.findByRole('button', { name: 'Agendar horário' }))
    await screen.findByRole('complementary', { name: 'Agendar horário' })
    expect(frame()?.getAttribute('data-agendar')).toBe('open')
    expect(frame()?.getAttribute('data-contact')).toBe('closed')
    expect(screen.getByRole('button', { name: 'Agendar horário' }).getAttribute('aria-pressed')).toBe('true')

    // DEC-344: o Agendar fica ao lado da conversa; tocar na conversa ou Esc fora do painel não o fecham.
    fireEvent.pointerDown(container.querySelector('.conversas-3col-thread')!)
    const headerAgendar = screen.getByRole('button', { name: 'Agendar horário' })
    headerAgendar.focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(frame()?.getAttribute('data-agendar')).toBe('open')

    screen.getByRole('complementary', { name: 'Agendar horário' }).focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agendar horário' })).toBeNull())
    expect(frame()?.getAttribute('data-agendar')).toBeNull()
    expect(frame()?.getAttribute('data-contact')).toBe('open')
    // Fechar o Agendar não mexe na escolha lembrada do contato.
    expect(localStorage.getItem('tredane.contactPanel')).toBeNull()
  })

  it('DEC-162: Agendar no Contato da conversa abre o painel in-context (não sai da thread)', async () => {
    localStorage.clear()
    stubMatchMedia(true)
    const now = Date.now()
    const contact = {
      id: 'ctc',
      waId: '5511999000111',
      displayName: 'Marina Fictícia',
      createdAt: now,
      blockedAt: null,
      blockedByDisplayName: null,
      blockedReason: null,
    }
    const detail = {
      id: 'c',
      tenantId: 't',
      contactId: 'ctc',
      status: 'open',
      assigneeClerkUserId: 'u',
      assigneeDisplayName: 'Ana',
      assignmentVersion: 1,
      lastMessageAt: now,
      lastMessagePreview: 'Oi',
      lastMessageDirection: 'inbound',
      unreadCount: 0,
      createdAt: now,
      updatedAt: now,
      contact,
      messages: [],
      messagesHasMore: false,
      messagesNextBefore: null,
      messagingWindow: { open: true, lastInboundAt: now, closesAt: now + 3_600_000, remainingMs: 3_600_000 },
    }
    const ready: Record<string, unknown> = {
      getInboxConversation: async () => detail,
      getInboxContact: async () => ({
        contact,
        conversations: [detail],
        appointments: { upcoming: [], past: [] },
      }),
      listConversationPixCharges: async () => [],
      listPixPaymentAlerts: async () => [],
      listWhatsappTemplates: async () => ({ items: [] }),
      markInboxRead: async () => ({ conversation: detail }),
    }
    const smartApi = new Proxy({}, {
      get: (_t, name: string) => (typeof ready[name] === 'function' ? ready[name] : () => new Promise(() => {})),
    }) as never
    const { container } = render(
      <ConversasThreeCol tenantId="t" conversationId="c" api={smartApi} generation={1} viewerId="u" isOwner />,
    )
    const frame = () => container.querySelector('.conversas-3col')
    expect(frame()?.getAttribute('data-contact')).toBe('open')

    // Atalho «Agendar» da ficha do Contato (não o do cabeçalho da thread).
    const contactAgendar = await screen.findByRole('button', { name: 'Agendar' })
    fireEvent.click(contactAgendar)
    await screen.findByRole('complementary', { name: 'Agendar horário' })
    expect(frame()?.getAttribute('data-agendar')).toBe('open')
    expect(frame()?.getAttribute('data-contact')).toBe('closed')
  })

  it('DEC-343: ↓ abre a conversa seguinte da lista e o foco segue a linha; ? abre os atalhos', () => {
    localStorage.clear()
    stubMatchMedia(true)
    const { container } = render(
      <ConversasThreeCol tenantId="t" api={api} generation={1} viewerId="u" isOwner />,
    )
    const list = container.querySelector('.conversas-3col-list')!
    const clicks: string[] = []
    for (const id of ['c1', 'c2']) {
      const b = document.createElement('button')
      b.className = 'inbox-row'
      b.textContent = id
      // Como a lista real: a linha aberta fica marcada.
      b.addEventListener('click', () => {
        clicks.push(id)
        list.querySelectorAll('.inbox-row').forEach((r) => r.classList.toggle('inbox-row--active', r === b))
      })
      list.appendChild(b)
    }
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(clicks).toEqual(['c1'])
    expect(document.activeElement?.textContent).toBe('c1')
    fireEvent.keyDown(window, { key: 'j' })
    expect(clicks).toEqual(['c1', 'c2'])
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(clicks).toEqual(['c1', 'c2'])
    fireEvent.keyDown(window, { key: '?', shiftKey: true })
    expect(screen.getByRole('dialog', { name: 'Atalhos de teclado' })).toBeTruthy()
  })
})
