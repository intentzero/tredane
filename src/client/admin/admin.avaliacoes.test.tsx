/**
 * DEC-252(11) / REQ-123 / AC-107 — PA-21 Avaliações das clientes.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../ui/panel.css'
import { writeSynthUserId } from '../panel/auth/session'
import type { ClientFeedbackPage } from './api'
import { AdminApp } from './AdminApp'

const NOW = Date.now()

const page = (): ClientFeedbackPage => ({
  days: 30,
  summary: {
    total: 412,
    counts: { easy: 334, medium: 41, hard: 37 },
    withComment: 61,
    tenants: 14,
    disabledTenants: 2,
    byPurpose: [
      { purpose: 'book', total: 318, easy: 264, medium: 29, hard: 25 },
      { purpose: 'reschedule', total: 61, easy: 47, medium: 6, hard: 8 },
      { purpose: 'cancel', total: 33, easy: 23, medium: 6, hard: 4 },
    ],
    byVersion: [{ version: '12.08', versionAt: NOW - 86_400_000, total: 64, easy: 46 }],
  },
  comments: [
    {
      id: 'f1',
      tenantId: 'aurora',
      tenantName: 'Clínica Aurora',
      purpose: 'reschedule',
      serviceName: 'Depilação a laser',
      hadSignal: false,
      pageVersion: '12.08',
      pageVersionAt: NOW - 86_400_000,
      choice: 'hard',
      comment: 'Não achei a profissional de sempre.',
      commentedAt: NOW - 3_600_000,
    },
  ],
  commentCounts: { all: 61, medium: 32, hard: 29 },
  total: 61,
  page: 1,
  pageSize: 20,
})

function mount() {
  const requests: string[] = []
  const j = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/auth/client-config')) return j({ authMode: 'synthetic', clerkPublishableKey: null })
      if (url.endsWith('/api/me')) return j({ kind: 'human', clerkUserId: 'u', sessionId: 's', isSuperadmin: true })
      if (url === '/api/platform/tenants') return j({ tenants: [] })
      requests.push(url)
      if (url.startsWith('/api/platform/client-feedback/export.csv')) return new Response('resposta\r\n', { status: 200 })
      if (url.startsWith('/api/platform/client-feedback')) return j({ ...page(), clinicalAccess: false })
      return j({ error: 'not_found' }, 404)
    }),
  )
  return requests
}

describe('Platform Admin — avaliações das clientes (PA-21)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    writeSynthUserId('user_synth_superadmin')
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('números, propósito, versão e comentários; filtros vão ao servidor', async () => {
    const requests = mount()
    window.history.replaceState(null, '', '/admin/avaliacoes')
    const { container } = render(<AdminApp />)
    expect(await screen.findByText('Respostas em 14 clínicas')).toBeTruthy()
    expect(screen.getByText('Fácil (334 de 412)')).toBeTruthy()
    // Cada cartão mede uma coisa: Difícil só conta difíceis; comentários têm cartão próprio (de qualquer resposta).
    expect(screen.getByText('Difícil (37 de 412)')).toBeTruthy()
    expect(screen.queryByText(/Difícil \(\d+\) · /)).toBeNull()
    expect(screen.getByText('Respostas com comentário')).toBeTruthy()
    expect(screen.getByText('Clínicas com a pergunta desligada')).toBeTruthy()
    expect(screen.getByText('«Não achei a profissional de sempre.»')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Avaliações/ })).toBeTruthy()
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: /^Difícil \(29\)/ }))
    await waitFor(() => expect(requests.at(-1)).toContain('choice=hard'))
    await userEvent.click(screen.getByRole('button', { name: '90 dias' }))
    await waitFor(() => expect(requests.at(-1)).toContain('days=90'))
  })

  it('Exportar CSV pede o ficheiro com os filtros', async () => {
    const requests = mount()
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    window.history.replaceState(null, '', '/admin/avaliacoes')
    render(<AdminApp />)
    await screen.findByText('Respostas em 14 clínicas')
    await userEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    await waitFor(() => expect(requests.some((r) => r.startsWith('/api/platform/client-feedback/export.csv?days=30'))).toBe(true))
  })
})
