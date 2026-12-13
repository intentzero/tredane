// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { publishHomeQueueCount, resetHomeQueueCounts } from '../screens/inicio/homeQueueCount'
import { publishNeedsPersonCount, resetNeedsPersonCounts } from '../screens/inbox/needsPersonCount'
import { BottomNav } from './BottomNav'

vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: null }) }))
vi.mock('../agendaNovelties', () => ({ useAgendaNovelties: () => [] }))
vi.mock('./ShellActions', () => ({ ShellActions: () => null }))

afterEach(() => {
  cleanup()
  resetHomeQueueCounts()
  resetNeedsPersonCounts()
})

function link(name: RegExp) {
  return screen.getByRole('link', { name })
}

describe('selos da barra (DEC-306)', () => {
  it('Conversas mostra «Precisa de alguém» com teto 99+; o Início não repete as conversas', () => {
    render(<BottomNav tenantId="t" active="agenda" showClinica={false} />)
    act(() => {
      publishNeedsPersonCount('t', 324)
      // Fila do Início: 327 no total, dos quais 3 não são conversa (Pix e presença).
      publishHomeQueueCount('t', 327, 3)
    })
    const conversas = link(/^Conversas/)
    expect(within(conversas).getByText('99+').className).toContain('panel-nav-badge--attention')
    expect(conversas.textContent).toContain('324 precisam de alguém')
    const inicio = link(/^Início/)
    expect(within(inicio).getByText('3')).toBeTruthy()
    expect(inicio.textContent).not.toContain('327')
  })

  it('sem conversas à espera, a aba Conversas fica sem selo', () => {
    render(<BottomNav tenantId="t" active="agenda" showClinica={false} />)
    act(() => {
      publishNeedsPersonCount('t', 0)
      publishHomeQueueCount('t', 2, 0)
    })
    expect(link(/^Conversas/).querySelector('.panel-nav-badge')).toBeNull()
    expect(link(/^Início/).querySelector('.panel-nav-badge')).toBeNull()
  })
})
