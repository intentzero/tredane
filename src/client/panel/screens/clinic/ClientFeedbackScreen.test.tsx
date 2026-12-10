/**
 * DEC-252 (M-107, M-108) — o que a responsável vê das avaliações.
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicClientFeedback, PanelApi } from '../../api'
import { ClientFeedbackScreen, clientFeedbackSummary } from './ClientFeedbackScreen'

const NOW = Date.UTC(2026, 11, 9, 15)
const base = (over: Partial<ClinicClientFeedback> = {}): ClinicClientFeedback => ({
  enabled: true,
  periodDays: 30,
  total: 34,
  counts: { easy: 28, medium: 4, hard: 2 },
  minForRate: 5,
  comments: [
    { id: 'c1', choice: 'hard', purpose: 'reschedule', serviceName: null, comment: 'Não achei a profissional de sempre.', commentedAt: NOW - 86_400_000 },
  ],
  ...over,
})

function api(value: ClinicClientFeedback) {
  const patch = vi.fn(async (_t: string, body: { enabled: boolean }) => ({ enabled: body.enabled }))
  return {
    api: { getClientFeedback: vi.fn(async () => value), patchClientFeedback: patch } as unknown as PanelApi,
    patch,
  }
}

describe('ClientFeedbackScreen', () => {
  afterEach(cleanup)

  it('M-107: percentagem, contagens e comentários sem nome nem telefone', async () => {
    const { api: a } = api(base())
    render(<ClientFeedbackScreen tenantId="t" api={a} generation={1} nowMs={NOW} />)
    expect(await screen.findByText('82 %')).toBeTruthy()
    expect(screen.getByText('Últimos 30 dias · 34 respostas')).toBeTruthy()
    expect(screen.getByText('Não achei a profissional de sempre.')).toBeTruthy()
    expect(screen.getByText(/Remarcar · ontem/)).toBeTruthy()
    expect(screen.getByText(/Nome e telefone da cliente não aparecem aqui/)).toBeTruthy()
  })

  it('M-108: com menos de 5 respostas não mostra percentagem', async () => {
    const { api: a } = api(base({ total: 3, counts: { easy: 2, medium: 1, hard: 0 }, comments: [] }))
    render(<ClientFeedbackScreen tenantId="t" api={a} generation={1} nowMs={NOW} />)
    expect(await screen.findByText(/Ainda poucas respostas \(3\)/)).toBeTruthy()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('o interruptor grava', async () => {
    const { api: a, patch } = api(base())
    render(<ClientFeedbackScreen tenantId="t" api={a} generation={1} nowMs={NOW} />)
    const sw = await screen.findByRole('checkbox', { name: 'Perguntar depois de marcar' })
    await userEvent.click(sw)
    expect(patch).toHaveBeenCalledWith('t', { enabled: false }, expect.anything())
  })

  it('resumo no índice do Assistente', () => {
    expect(clientFeedbackSummary(base())).toBe('82 % acharam fácil · 34 respostas em 30 dias')
    expect(clientFeedbackSummary(base({ total: 4 }))).toBe('Ainda poucas respostas (4)')
    expect(clientFeedbackSummary(base({ enabled: false }))).toBe('Pergunta desligada')
  })
})
