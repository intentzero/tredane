import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeSynthUserId } from '../auth/session'
import { PanelApp } from '../PanelApp'

/*
 * Abrir a clínica do endereço acontece uma vez. Qualquer falha fica na tela de estado e só a
 * pessoa repete. Em staging (12/12/2026), numa janela de deploy, `/context` respondeu 403
 * `authority_verification_failed`; o router reabria a clínica a cada falha — 106 pedidos em
 * 75 s — e a tela ficava em «Abrindo clínica…». A matriz cobre todas as respostas de falha,
 * não só a que apareceu.
 */

type Outcome = { status: number; body: object } | 'network'

function stubContext(outcome: Outcome) {
  let calls = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (b: unknown, s = 200) =>
        new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } })
      if (url.includes('/api/auth/client-config')) {
        return json({ authMode: 'synthetic', clerkPublishableKey: null })
      }
      if (url.endsWith('/api/me')) {
        return json({ kind: 'human', clerkUserId: 'user_synth_x', sessionId: 's', isSuperadmin: false })
      }
      if (url.endsWith('/api/me/tenants')) return json({ tenants: [] })
      if (/\/api\/tenants\/[^/]+\/context$/.test(url)) {
        calls += 1
        if (outcome === 'network') throw new TypeError('Failed to fetch')
        return json(outcome.body, outcome.status)
      }
      return json({ error: 'not_found' }, 404)
    }),
  )
  return () => calls
}

const settle = () => new Promise((r) => setTimeout(r, 400))

describe('abrir a clínica do endereço: uma vez, sem ciclo', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    writeSynthUserId('user_synth_x')
    window.history.replaceState(null, '', '/c/clinic-x/clinica/equipe')
  })

  it.each<[string, Outcome, string]>([
    ['403 tenant_access_denied', { status: 403, body: { error: 'tenant_access_denied' } }, 'Você não tem acesso a esta área'],
    ['403 permission_denied', { status: 403, body: { error: 'permission_denied' } }, 'Você não tem acesso a esta área'],
    ['403 tenant_not_active', { status: 403, body: { error: 'tenant_not_active' } }, 'Acesso encerrado'],
    ['403 authority_verification_failed (worker antigo no deploy)', { status: 403, body: { error: 'authority_verification_failed' } }, 'Falha ao abrir a clínica'],
    ['403 forged_role_rejected', { status: 403, body: { error: 'forged_role_rejected' } }, 'Falha ao abrir a clínica'],
    ['403 sem corpo', { status: 403, body: {} }, 'Você não tem acesso a esta área'],
    ['500', { status: 500, body: { error: 'internal' } }, 'Falha ao abrir a clínica'],
    ['503 authority_unavailable', { status: 503, body: { error: 'authority_unavailable' } }, 'Falha ao abrir a clínica'],
    ['erro de rede', 'network', 'Falha ao abrir a clínica'],
  ])('%s: um pedido e a tela de estado', async (_label, outcome, heading) => {
    const calls = stubContext(outcome)
    render(<PanelApp />)
    expect(await screen.findByRole('heading', { name: heading })).toBeTruthy()
    await settle()
    expect(calls()).toBe(1)
    expect(screen.queryByText('Abrindo clínica…')).toBeNull()
  })

  it('«Tentar de novo» repete uma vez, e só quando a pessoa toca', async () => {
    const calls = stubContext({ status: 503, body: { error: 'authority_unavailable' } })
    render(<PanelApp />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Falha ao abrir a clínica' })
    await settle()
    expect(calls()).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await screen.findByRole('heading', { name: 'Falha ao abrir a clínica' })
    await settle()
    expect(calls()).toBe(2)
  })
})
