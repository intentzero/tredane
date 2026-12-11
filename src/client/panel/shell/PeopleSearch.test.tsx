import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PersonSearchItem } from '../api'

const navigatePanel = vi.fn()
vi.mock('../routes', async () => {
  const actual = await vi.importActual<typeof import('../routes')>('../routes')
  return { ...actual, navigatePanel: (...args: unknown[]) => navigatePanel(...args) }
})

const searchPeople = vi.fn()
vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: { searchPeople } }) }))

import { conversationLine, PeopleSearchButton } from './PeopleSearch'

const NOW = Date.UTC(2026, 11, 11, 15, 0)

function person(over: Partial<PersonSearchItem> = {}): PersonSearchItem {
  return {
    id: 'ct_1',
    waId: '5511987650011',
    displayName: 'Luiza Prado',
    createdAt: NOW - 86_400_000,
    blockedAt: null,
    blockedByDisplayName: null,
    blockedReason: null,
    nextVisit: { startsAt: NOW + 3_600_000, serviceName: 'Limpeza de pele' },
    lastVisit: null,
    conversation: {
      id: 'cv_1',
      status: 'open',
      assigneeClerkUserId: null,
      assigneeDisplayName: 'Ana',
      lastMessageAt: NOW - 30 * 60_000,
      lastMessageDirection: 'inbound',
      unreadCount: 1,
      needsPerson: false,
      waitAlertAt: NOW - 15 * 60_000,
    },
    stage: { stage: 'em_atendimento', open: true },
    ...over,
  } as PersonSearchItem
}

describe('busca única (DEC-269(c))', () => {
  afterEach(() => {
    cleanup()
    navigatePanel.mockReset()
    searchPeople.mockReset()
  })

  it('abre pela lupa, procura e leva à conversa', async () => {
    searchPeople.mockResolvedValue({ people: [person()] })
    const user = userEvent.setup()
    render(<PeopleSearchButton tenantId="clinic-a" />)
    await user.click(screen.getByRole('button', { name: 'Buscar cliente' }))
    const field = screen.getByRole('searchbox', { name: 'Buscar cliente por nome ou telefone' })
    expect(screen.getByText(/pelo menos 2 letras/)).toBeTruthy()
    await user.type(field, 'lu')
    await waitFor(() => expect(screen.getByText('Luiza Prado')).toBeTruthy())
    expect(searchPeople).toHaveBeenLastCalledWith('clinic-a', 'lu')
    expect(screen.getByText('Em atendimento')).toBeTruthy()
    expect(screen.getByText(/Limpeza de pele/)).toBeTruthy()
    expect(screen.getByText('Ainda não veio')).toBeTruthy()

    await user.click(screen.getByRole('link', { name: 'Conversa com Luiza Prado' }))
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'cv_1' }),
    )
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('Agendar leva a cliente e Ficha abre a ficha', async () => {
    searchPeople.mockResolvedValue({ people: [person()] })
    const user = userEvent.setup()
    render(<PeopleSearchButton tenantId="clinic-a" />)
    await user.click(screen.getByRole('button', { name: 'Buscar cliente' }))
    await user.type(screen.getByRole('searchbox'), 'luiza')
    await waitFor(() => expect(screen.getByText('Luiza Prado')).toBeTruthy())
    const agendar = screen.getByRole('link', { name: 'Agendar para Luiza Prado' })
    expect(agendar.getAttribute('href')).toContain('contactId=ct_1')
    expect(screen.getByRole('link', { name: 'Ficha de Luiza Prado' }).getAttribute('href')).toContain('ct_1')
    await user.click(agendar)
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'agenda', section: 'agendar', contactId: 'ct_1' }),
    )
  })

  it('sem resultado diz que ninguém foi encontrado; bloqueada não tem Agendar', async () => {
    searchPeople.mockResolvedValueOnce({ people: [] })
    const user = userEvent.setup()
    render(<PeopleSearchButton tenantId="clinic-a" />)
    await user.click(screen.getByRole('button', { name: 'Buscar cliente' }))
    await user.type(screen.getByRole('searchbox'), 'zz')
    await waitFor(() => expect(screen.getByText('Ninguém encontrado para «zz».')).toBeTruthy())

    searchPeople.mockResolvedValueOnce({ people: [person({ blockedAt: NOW, conversation: null })] })
    await user.type(screen.getByRole('searchbox'), 'z')
    await waitFor(() => expect(screen.getByText('Bloqueado')).toBeTruthy())
    expect(screen.queryByRole('link', { name: /Agendar/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Conversa com/ })).toBeNull()
    expect(screen.getByText('Sem conversa')).toBeTruthy()
  })

  it('Esc fecha a busca', async () => {
    const user = userEvent.setup()
    render(<PeopleSearchButton tenantId="clinic-a" />)
    await user.click(screen.getByRole('button', { name: 'Buscar cliente' }))
    expect(screen.getByRole('searchbox')).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
  })

  it('a espera só fica em âmbar depois do prazo (DEC-231(1))', () => {
    const tz = 'America/Sao_Paulo'
    expect(conversationLine(person(), NOW, tz).late).toBe(true)
    const early = person()
    early.conversation!.waitAlertAt = NOW + 60_000
    const line = conversationLine(early, NOW, tz)
    expect(line.late).toBe(false)
    expect(line.text).toMatch(/^Espera resposta desde Hoje, \d\d:\d\d · com Ana$/)
    const needs = person()
    needs.conversation!.needsPerson = true
    expect(conversationLine(needs, NOW, tz)).toEqual({ text: 'Precisa de alguém · com Ana', late: true })
    const mine = person()
    mine.conversation!.assigneeClerkUserId = 'user_me'
    expect(conversationLine(mine, NOW, tz, 'user_me').text).toMatch(/· com você$/)
  })
})
