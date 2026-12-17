import userEvent from '@testing-library/user-event'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { AGENDA_CHANGED_EVENT } from '../../agendaNovelties'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { InboxContactScreen } from './InboxContact'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const NOW = Date.now()
const contact = {
  id: 'ctc_ficticio',
  waId: '5511987654821',
  displayName: 'Mariana Fictícia',
  createdAt: NOW,
  blockedAt: null,
  blockedByDisplayName: null,
  blockedReason: null,
}
const conv = (id: string, status: 'new' | 'open' | 'closed', assignee: string | null) => ({
  id,
  tenantId: 't',
  contactId: contact.id,
  status,
  assigneeClerkUserId: assignee ? 'u1' : null,
  assigneeDisplayName: assignee,
  assignmentVersion: 1,
  lastMessageAt: NOW,
  lastMessagePreview: 'Olá',
  lastMessageDirection: 'inbound' as const,
  unreadCount: 0,
  createdAt: NOW,
  updatedAt: NOW,
  contact,
})

function renderPanel(detail: Record<string, unknown>) {
  const api = { getInboxContact: vi.fn(async () => ({ contact, ...detail })) } as unknown as PanelApi
  render(
    <InboxContactScreen
      tenantId="t"
      contactId={contact.id}
      conversationId="c1"
      api={api}
      generation={1}
      isOwner={false}
    />,
  )
}

describe('InboxContact — painel simplificado', () => {
  it('mostra identidade, situação e oculta o telefone até pedir', async () => {
    renderPanel({ conversations: [conv('c1', 'open', 'Ana')], appointments: { upcoming: [], past: [] } })
    expect(await screen.findByRole('heading', { name: 'Mariana Fictícia' })).toBeTruthy()
    expect(screen.getByText(/9••••-4821/)).toBeTruthy()
    expect(screen.getByText('Ana')).toBeTruthy()
    expect(screen.getByText('Nenhum marcado')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Mostrar telefone' }))
    expect(screen.getByText('+55 11 98765-4821')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ocultar telefone' })).toBeTruthy()
  })

  it('relê o próximo horário quando a agenda muda noutro sítio (cancelado na conversa)', async () => {
    const appt = {
      id: 'apt_1', serviceId: 's1', serviceName: 'Avaliação', professionalId: 'p1', professionalName: 'Gi',
      roomResourceName: null, startsAt: NOW + 86_400_000, endsAt: NOW + 90_000_000, status: 'confirmed', version: 1,
    }
    const getInboxContact = vi
      .fn()
      .mockResolvedValueOnce({ contact, conversations: [conv('c1', 'open', 'Ana')], appointments: { upcoming: [appt], past: [] } })
      .mockResolvedValue({ contact, conversations: [conv('c1', 'open', 'Ana')], appointments: { upcoming: [], past: [] } })
    render(
      <InboxContactScreen
        tenantId="t"
        contactId={contact.id}
        conversationId="c1"
        api={{ getInboxContact } as unknown as PanelApi}
        generation={1}
        isOwner={false}
      />,
    )
    await screen.findByRole('heading', { name: 'Mariana Fictícia' })
    expect(screen.queryByText('Nenhum marcado')).toBeNull()
    act(() => {
      window.dispatchEvent(new Event(AGENDA_CHANGED_EVENT))
    })
    await waitFor(() => expect(screen.getByText('Nenhum marcado')).toBeTruthy())
    expect(getInboxContact).toHaveBeenCalledTimes(2)
  })

  it('não repete a conversa aberta; as outras abrem numa folha', async () => {
    renderPanel({
      conversations: [conv('c1', 'open', null), conv('c0', 'closed', 'Bia')],
      appointments: { upcoming: [], past: [] },
    })
    await screen.findByRole('heading', { name: 'Mariana Fictícia' })
    // DEC-358: uma linha com a contagem; a lista vive na folha.
    expect(screen.queryByRole('heading', { name: 'Outras conversas' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Horários' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Acompanhamento' })).toBeNull()
    expect(screen.getByText('Ninguém assumiu')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Outras conversas\s*1$/ }))
    expect(await screen.findByRole('heading', { name: 'Outras conversas' })).toBeTruthy()
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0)
  })

  it('horários e procedimentos abrem numa folha com o próximo em destaque', async () => {
    const appt = (id: string, startsAt: number) => ({
      id,
      startsAt,
      endsAt: startsAt + 3_600_000,
      serviceName: 'Drenagem linfática',
      status: 'confirmed',
      professionalName: 'Bia',
      roomResourceName: null,
      changeReason: null,
      attendance: id === 'a0' ? 'no_show' : null,
    })
    renderPanel({
      conversations: [conv('c1', 'open', 'Ana')],
      appointments: { upcoming: [appt('a1', NOW + 86_400_000)], past: [appt('a0', NOW - 86_400_000 * 40)] },
    })
    await screen.findByRole('heading', { name: 'Mariana Fictícia' })
    // O próximo horário diz o serviço na própria ficha.
    expect(screen.getByText('Drenagem linfática')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Ver horários e procedimentos/ }))
    expect(await screen.findByRole('heading', { name: 'Próximo' })).toBeTruthy()
    expect(screen.getByText('Faltou')).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Procedimentos' }))
    expect(await screen.findByText('O histórico ainda não está disponível.')).toBeTruthy()
  })

  it('todo o cartão do painel tem a mesma moldura (recuo lateral, borda, fundo)', async () => {
    // Visto em staging a 12/12/2026: um cartão sem o recuo dos outros passava da borda do painel.
    // A moldura vem de .ic-card; as secções .ic-sec só agrupam título e cartão.
    renderPanel({ conversations: [conv('c1', 'closed', null)], appointments: { upcoming: [], past: [] } })
    await screen.findByRole('heading', { name: 'Mariana Fictícia' })
    const root = document.querySelector('.inbox-contact')!
    const cards = [...root.children].filter((el) => /^(SECTION|DL)$/.test(el.tagName) && !el.classList.contains('ic-sec'))
    expect(cards.map((el) => el.className)).toContain('ic-card ic-now')
    expect(
      cards.filter((el) => !el.classList.contains('ic-card') && !el.classList.contains('ic-danger-rows')).map((el) => el.className),
    ).toEqual([])
    for (const sec of root.querySelectorAll(':scope > .ic-sec')) {
      expect(sec.querySelector(':scope > .ic-card')).toBeTruthy()
    }
  })

  it('atendente vê só Bloquear; a responsável abre uma folha com as duas ações', async () => {
    renderPanel({ conversations: [conv('c1', 'open', 'Ana')], appointments: { upcoming: [], past: [] } })
    expect(await screen.findByRole('button', { name: 'Bloquear contato' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Excluir contato' })).toBeNull()

    cleanup()
    const api = {
      getInboxContact: vi.fn(async () => ({
        contact,
        conversations: [conv('c1', 'open', 'Ana')],
        appointments: { upcoming: [], past: [] },
      })),
    } as unknown as PanelApi
    render(
      <InboxContactScreen
        tenantId="t"
        contactId={contact.id}
        conversationId="c1"
        api={api}
        generation={1}
        isOwner
      />,
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Bloquear ou excluir contato' }))
    expect(await screen.findByRole('button', { name: 'Bloquear contato' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Excluir contato' })).toBeTruthy()
  })

  it('volta a mascarar o telefone ao trocar de contato (mesma instância)', async () => {
    const other = {
      ...contact,
      id: 'ctc_outra',
      waId: '5511912345678',
      displayName: 'Outra Fictícia',
    }
    const api = {
      getInboxContact: vi.fn(async (_t: string, id: string) =>
        id === other.id
          ? {
              contact: other,
              conversations: [{ ...conv('c2', 'open', null), contactId: other.id, contact: other }],
              appointments: { upcoming: [], past: [] },
            }
          : {
              contact,
              conversations: [conv('c1', 'open', 'Ana')],
              appointments: { upcoming: [], past: [] },
            },
      ),
    } as unknown as PanelApi
    const { rerender } = render(
      <InboxContactScreen
        tenantId="t"
        contactId={contact.id}
        conversationId="c1"
        api={api}
        generation={1}
        isOwner={false}
      />,
    )
    await screen.findByRole('heading', { name: 'Mariana Fictícia' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Mostrar telefone' }))
    expect(screen.getByText('+55 11 98765-4821')).toBeTruthy()

    rerender(
      <InboxContactScreen
        tenantId="t"
        contactId={other.id}
        conversationId="c2"
        api={api}
        generation={1}
        isOwner={false}
      />,
    )
    expect(await screen.findByRole('heading', { name: 'Outra Fictícia' })).toBeTruthy()
    expect(screen.getByText(/9••••-5678/)).toBeTruthy()
    expect(screen.queryByText('+55 11 98765-4821')).toBeNull()
    expect(screen.getByRole('button', { name: 'Mostrar telefone' })).toBeTruthy()
  })
})
