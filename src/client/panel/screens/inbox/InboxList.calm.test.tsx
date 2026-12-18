// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InboxConversation, PanelApi } from '../../api'
import * as navigate from '../../routes'
import { InboxList, oldestWaitHint, rowStageLabel } from './InboxList'

vi.mock('../../badge', () => ({ applyAppBadge: () => undefined, setAppBadgePart: () => undefined }))

const NOW = Date.UTC(2026, 11, 11, 15, 0, 0)
const MIN = 60_000

function conv(
  id: string,
  name: string,
  over: Partial<InboxConversation> = {},
): InboxConversation {
  return {
    id,
    tenantId: 't',
    contactId: `ct_${id}`,
    status: 'open',
    assigneeClerkUserId: null,
    assigneeDisplayName: null,
    assignmentVersion: 3,
    lastMessageAt: NOW - 5 * MIN,
    waitAlertAt: NOW + 10 * MIN,
    lastMessagePreview: 'Oi',
    lastMessageDirection: 'inbound',
    unreadCount: 1,
    createdAt: 1,
    updatedAt: 1,
    stage: { stage: 'novo_contato', open: true },
    contact: { id: `ct_${id}`, displayName: name, waId: '5511900000000' },
    ...over,
  } as unknown as InboxConversation
}

function apiWith(list: InboxConversation[], assign?: PanelApi['assignInboxConversation']) {
  return {
    listInboxConversations: vi.fn(async () => ({
      conversations: list,
      counts: { all: list.length, new: 0, mine: 0, unassigned: 2, closed: 0, unread: 0 },
    })),
    assignInboxConversation: assign ?? vi.fn(),
  } as unknown as PanelApi
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('lista calma de Conversas (DEC-271(b))', () => {
  it('etapa só do ciclo aberto, no nome curto do Acompanhar', () => {
    expect(rowStageLabel(conv('a', 'A'))).toBe('Novo')
    expect(rowStageLabel(conv('a', 'A', { stage: { stage: 'horario_proposto', open: true } }))).toBe(
      'Em atendimento',
    )
    expect(rowStageLabel(conv('a', 'A', { stage: { stage: 'perdido', open: false } }))).toBeNull()
    expect(rowStageLabel(conv('a', 'A', { stage: null }))).toBeNull()
    expect(oldestWaitHint(NOW - 42 * MIN, NOW)).toBe('a mais antiga há 42 min')
  })

  it('o cabeçalho do grupo diz a espera mais antiga, em âmbar só depois dos 15 min (DEC-231(1))', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const list = [
      conv('a', 'João Pedro', { lastMessageAt: NOW - 42 * MIN, waitAlertAt: NOW - 27 * MIN }),
      conv('b', 'Maria Souza', { lastMessageAt: NOW - 12 * MIN, waitAlertAt: NOW + 3 * MIN }),
      conv('c', 'Sérgio Teixeira', {
        assigneeClerkUserId: 'u',
        assigneeDisplayName: 'Carla',
        stage: { stage: 'em_atendimento', open: true },
      }),
    ]
    render(<InboxList tenantId="t" api={apiWith(list)} generation={1} viewerClerkUserId="u" />)
    const title = await screen.findByRole('heading', { name: /Sem ninguém a atender · 2/ })
    const hint = within(title).getByText('a mais antiga há 42 min')
    expect(hint.className).toContain('inbox-group-hint--late')
    // Assumir só nas linhas sem ninguém a atender.
    expect(screen.getByRole('button', { name: 'Assumir: João Pedro' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Assumir: Maria Souza' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Assumir: Sérgio Teixeira' })).toBeNull()
    // Etapa em texto antes da prévia e avatar num só tom.
    const sergio = screen.getByRole('button', { name: /^Sérgio Teixeira/ })
    expect(sergio.textContent).toContain('Em atendimento · ')
    expect(sergio.querySelector('.inbox-avatar')?.className).toContain('inbox-avatar--neutral')
  })

  it('no celular a linha não tem «Assumir»; assume-se dentro da conversa (DEC-306)', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('767.98'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const go = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    try {
      render(
        <InboxList
          tenantId="t"
          api={apiWith([conv('a', 'João Pedro'), conv('b', 'Maria Souza')])}
          generation={1}
          viewerClerkUserId="u"
        />,
      )
      await screen.findByRole('heading', { name: /Sem ninguém a atender · 2/ })
      expect(screen.queryByRole('button', { name: /^Assumir/ })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /^João Pedro/ }))
      expect(go).toHaveBeenCalledWith(
        expect.objectContaining({ section: 'thread', conversationId: 'a' }),
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('sem espera vencida a dica fica neutra', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    render(
      <InboxList
        tenantId="t"
        api={apiWith([conv('b', 'Maria Souza', { lastMessageAt: NOW - 12 * MIN })])}
        generation={1}
        viewerClerkUserId="u"
      />,
    )
    const hint = await screen.findByText('a mais antiga há 12 min')
    expect(hint.className).not.toContain('inbox-group-hint--late')
  })

  it('Assumir atribui com a versão da linha e abre a conversa', async () => {
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const assign = vi.fn(async () => ({
      conversation: { id: 'a', assigneeDisplayName: 'Carla' },
      versionMatched: true,
    }))
    render(
      <InboxList
        tenantId="t"
        api={apiWith([conv('a', 'João Pedro')], assign as never)}
        generation={1}
        viewerClerkUserId="u"
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Assumir: João Pedro' }))
    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect(assign).toHaveBeenCalledWith('t', 'a', { expectedAssignmentVersion: 3 }, expect.anything())
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'a' }),
    )
  })

  it('se outra pessoa assumiu antes, a linha diz quem e não abre nada', async () => {
    const spy = vi.spyOn(navigate, 'navigatePanel').mockImplementation(() => undefined)
    const assign = vi.fn(async () => ({
      conversation: { id: 'a', assigneeDisplayName: 'Bruno' },
      versionMatched: false,
    }))
    render(
      <InboxList
        tenantId="t"
        api={apiWith([conv('a', 'João Pedro')], assign as never)}
        generation={1}
        viewerClerkUserId="u"
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Assumir: João Pedro' }))
    expect(await screen.findByText('Bruno assumiu antes de você.')).toBeTruthy()
    expect(spy).not.toHaveBeenCalled()
  })
})
