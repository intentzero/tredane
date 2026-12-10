/**
 * DEC-252 (C-26, C-27) / AC-103 — cartão «Foi fácil?» na página web.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../ui/panel.css'
import { FeedbackCard } from './FeedbackCard'

type Call = { url: string; body: Record<string, unknown> }

function stub(ask: boolean) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ url, body })
      if (url === '/api/c/feedback/offer') {
        return new Response(JSON.stringify(ask ? { ask: true, feedbackId: 'cfb-1', purpose: body.purpose } : { ask: false }), { status: 200 })
      }
      return new Response(JSON.stringify({ status: 'saved' }), { status: 200 })
    }),
  )
  return calls
}

describe('FeedbackCard', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('não aparece quando a clínica diz que não', async () => {
    const calls = stub(false)
    const { container } = render(<FeedbackCard purpose="book" serviceId="svc-1" />)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(container.textContent).toBe('')
    expect(calls[0]!.body).toEqual({ purpose: 'book', serviceId: 'svc-1' })
  })

  it('«Fácil» regista logo e agradece, sem comentário', async () => {
    const calls = stub(true)
    render(<FeedbackCard purpose="reschedule" appointmentId="apt-1" />)
    expect(await screen.findByRole('heading', { name: 'Foi fácil remarcar?' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Fácil' }))
    expect(await screen.findByText('Obrigado pela resposta.')).toBeTruthy()
    expect(calls.at(-1)).toEqual({ url: '/api/c/feedback', body: { feedbackId: 'cfb-1', choice: 'easy' } })
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('«Difícil» regista a escolha e abre o comentário opcional (C-27)', async () => {
    const calls = stub(true)
    render(<FeedbackCard purpose="book" />)
    await screen.findByRole('heading', { name: 'Foi fácil marcar?' })
    await userEvent.click(screen.getByRole('button', { name: 'Difícil' }))
    expect(screen.getByRole('button', { name: 'Difícil' }).getAttribute('aria-pressed')).toBe('true')
    expect(calls.at(-1)!.body).toEqual({ feedbackId: 'cfb-1', choice: 'hard' })
    const box = screen.getByRole('textbox', { name: 'Quer contar o que foi difícil? (opcional)' })
    expect(screen.getByText('A clínica e o Tredane leem para melhorar a agenda. Não precisa pôr nome nem telefone.')).toBeTruthy()
    await userEvent.type(box, 'Não achei a Gi')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText('Obrigado pela resposta.')).toBeTruthy()
    expect(calls.at(-1)!.body).toEqual({ feedbackId: 'cfb-1', choice: 'hard', comment: 'Não achei a Gi' })
  })

  it('sem violações de acessibilidade (axe)', async () => {
    stub(true)
    const { container } = render(<FeedbackCard purpose="cancel" />)
    await screen.findByRole('heading', { name: 'Foi fácil cancelar?' })
    await userEvent.click(screen.getByRole('button', { name: 'Mais ou menos' }))
    const res = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(res.violations).toEqual([])
  })
})
