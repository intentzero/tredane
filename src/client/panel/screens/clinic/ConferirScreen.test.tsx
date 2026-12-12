import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClinicConfigReview, PanelApi } from '../../api'
import { ConferirScreen } from './ConferirScreen'

afterEach(cleanup)

const review: ClinicConfigReview = {
  tenantId: 'clinic-demo-a',
  timezone: 'America/Sao_Paulo',
  asOf: 0,
  services: [
    {
      serviceId: 's1',
      serviceName: 'Massagem fictícia',
      active: true,
      who: ['Ana Fictícia'],
      whereLabel: 'Sala Fictícia',
      ready: true,
      blockReason: null,
      nextSlotStartsAt: Date.UTC(2026, 11, 14, 12, 0),
      conversationPathFindings: [],
      fix: { section: 'servico', entityId: 's1' },
    },
    {
      serviceId: 's2',
      serviceName: 'Bronzeamento fictício',
      active: true,
      who: [],
      whereLabel: 'Sem espaço definido',
      ready: false,
      blockReason: 'Nenhuma profissional ativa faz este serviço.',
      nextSlotStartsAt: null,
      conversationPathFindings: [{ code: 'no_professional', message: 'Ninguém faz este serviço.' }],
      fix: { section: 'servico', entityId: 's2', part: 'quem' },
    },
  ],
} as unknown as ClinicConfigReview

const api = {
  getClinicConfigReview: async () => review,
} as unknown as PanelApi

describe('ConferirScreen — DEC-275(d)', () => {
  it('linhas a corrigir primeiro, com Estado e o caminho para resolver', async () => {
    render(<ConferirScreen tenantId="clinic-demo-a" api={api} generation={1} />)
    const rows = await screen.findAllByRole('listitem')
    expect(rows[0]!.textContent).toContain('Bronzeamento fictício')
    expect(within(rows[0]!).getByText('Não pode ser marcado')).toBeTruthy()
    expect(within(rows[0]!).getByText('Resolver na ficha → Quem faz')).toBeTruthy()
    // O aviso de conversa não repete o motivo que a linha já diz (DEC-112).
    expect(screen.queryByText('Ninguém faz este serviço.')).toBeNull()
    expect(within(rows[1]!).getByText('Pronto')).toBeTruthy()
  })

  it('filtra Todos · A corrigir · Prontos', async () => {
    render(<ConferirScreen tenantId="clinic-demo-a" api={api} generation={1} />)
    const fix = await screen.findByRole('button', { name: 'A corrigir · 1' })
    expect(screen.getByRole('button', { name: 'Todos · 2' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    fireEvent.click(fix)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Prontos · 1' }))
    expect(screen.getAllByRole('listitem')[0]!.textContent).toContain('Massagem fictícia')
  })

  it('a linha sem profissional abre a ficha em «Quem faz»', async () => {
    render(<ConferirScreen tenantId="clinic-demo-a" api={api} generation={1} />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Resolver Bronzeamento fictício: escolher quem faz',
      }),
    )
    expect(window.location.pathname).toBe('/c/clinic-demo-a/clinica/servicos/s2')
    expect(window.location.search).toBe('?parte=quem')
  })
})
