import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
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

import { conversationLine, isSearchShortcut, PeopleSearchButton, SearchShortcut } from './PeopleSearch'
import { matchScreens, searchScreens } from './searchScreens'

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

describe('busca única (DEC-271(c))', () => {
  afterEach(() => {
    cleanup()
    navigatePanel.mockReset()
    searchPeople.mockReset()
  })

  it('abre pela lupa, procura e leva à conversa', async () => {
    searchPeople.mockResolvedValue({ people: [person()] })
    const user = userEvent.setup()
    render(<PeopleSearchButton tenantId="clinic-a" />)
    await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
    const field = screen.getByRole('searchbox', { name: 'Buscar cliente ou tela' })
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

  it('Agendar leva o cliente e Ficha abre a ficha', async () => {
    searchPeople.mockResolvedValue({ people: [person()] })
    const user = userEvent.setup()
    render(<PeopleSearchButton tenantId="clinic-a" />)
    await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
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
    await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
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
    await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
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
    expect(line.text).toMatch(/^Espera resposta desde hoje às \d\d?h(\d\d)? · com Ana$/)
    const needs = person()
    needs.conversation!.needsPerson = true
    expect(conversationLine(needs, NOW, tz)).toEqual({ text: 'Precisa de alguém · com Ana', late: true })
    const mine = person()
    mine.conversation!.assigneeClerkUserId = 'user_me'
    expect(conversationLine(mine, NOW, tz, 'user_me').text).toMatch(/· com você$/)
  })

  describe('Ir para (DEC-271(f))', () => {
    it('acha telas sem acento nem maiúsculas e Enter vai à primeira', async () => {
      searchPeople.mockResolvedValue({ people: [] })
      const user = userEvent.setup()
      render(<PeopleSearchButton tenantId="clinic-a" />)
      await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
      await user.type(screen.getByRole('searchbox'), 'agen')
      const group = screen.getByRole('region', { name: 'Ir para' })
      const links = within(group).getAllByRole('link')
      expect(links.map((l) => l.textContent)).toEqual(['Agenda', 'Agenda da semana'])
      expect(links[0]!.getAttribute('href')).toBe('/c/clinic-a/agenda')
      // Com telas à vista, «Ninguém encontrado» não aparece.
      await waitFor(() => expect(searchPeople).toHaveBeenCalled())
      expect(screen.queryByText(/Ninguém encontrado/)).toBeNull()
      await user.keyboard('{Enter}')
      expect(navigatePanel).toHaveBeenCalledWith(
        expect.objectContaining({ area: 'agenda', section: 'dia' }),
      )
      expect(screen.queryByRole('searchbox')).toBeNull()
    })

    it('as telas da Clínica são só da responsável', async () => {
      const user = userEvent.setup()
      const { unmount } = render(<PeopleSearchButton tenantId="clinic-a" />)
      await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
      await user.type(screen.getByRole('searchbox'), 'p')
      expect(screen.queryByRole('link', { name: /Serviços|Profissionais|Recebimento/ })).toBeNull()
      unmount()

      render(<PeopleSearchButton tenantId="clinic-a" isOwner />)
      await user.click(screen.getByRole('button', { name: 'Buscar cliente ou tela' }))
      await user.type(screen.getByRole('searchbox'), 'pix')
      const link = screen.getByRole('link', { name: /Recebimento de sinais/ })
      expect(link.textContent).toContain('Clínica')
      expect(link.getAttribute('href')).toBe('/c/clinic-a/clinica/recebimento')
    })

    it('não há ações no «Ir para», só telas', () => {
      for (const isOwner of [false, true]) {
        for (const sc of searchScreens('t', isOwner)) {
          expect(sc.route.kind).toBe('area')
          expect(JSON.stringify(sc.route)).not.toMatch(/agendar|compromisso|thread|ficha/)
        }
      }
    })

    it('telefone não procura telas; acentos não contam', () => {
      const list = searchScreens('t', true)
      expect(matchScreens(list, '11 98765')).toEqual([])
      expect(matchScreens(list, 'INICIO').map((s) => s.label)).toEqual(['Início'])
      // O nome vem antes do outro nome: «Agenda» também se procura por «horários».
      expect(matchScreens(list, 'horario').map((s) => s.label)).toEqual(['Horário da clínica', 'Agenda'])
    })

    it('⌘K e Ctrl+K abrem a busca; com ela aberta, voltam ao campo', async () => {
      const user = userEvent.setup()
      render(<SearchShortcut tenantId="clinic-a" isOwner={false} />)
      expect(screen.queryByRole('searchbox')).toBeNull()
      await user.keyboard('{Meta>}k{/Meta}')
      const field = await screen.findByRole('searchbox', { name: 'Buscar cliente ou tela' })
      await user.type(field, 'conv')
      expect(screen.getByRole('link', { name: 'Conversas' })).toBeTruthy()
      field.blur()
      await user.keyboard('{Control>}k{/Control}')
      expect(screen.getAllByRole('searchbox')).toHaveLength(1)
      expect(document.activeElement).toBe(field)
    })

    it('o atalho não apanha Shift, Alt nem outra tecla', () => {
      const base = { key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }
      expect(isSearchShortcut(base)).toBe(true)
      expect(isSearchShortcut({ ...base, metaKey: false, ctrlKey: true, key: 'K' })).toBe(true)
      expect(isSearchShortcut({ ...base, shiftKey: true })).toBe(false)
      expect(isSearchShortcut({ ...base, altKey: true })).toBe(false)
      expect(isSearchShortcut({ ...base, key: 'j' })).toBe(false)
      expect(isSearchShortcut({ ...base, metaKey: false })).toBe(false)
    })
  })
})
