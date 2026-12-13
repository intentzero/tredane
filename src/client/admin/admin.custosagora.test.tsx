/**
 * DEC-285 (fase 3) — PA-31 «Custos agora». Dados fictícios.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../ui/panel.css'
import { writeSynthUserId } from '../panel/auth/session'
import type { CostsNow } from './api'
import { AdminApp } from './AdminApp'

const NOW = Date.UTC(2026, 11, 12, 18, 40)

function costsNow(over: Partial<CostsNow> = {}): CostsNow {
  return {
    generatedAt: NOW,
    day: '2026-12-12',
    appliesWithinMs: 30_000,
    platformSwitch: { level: 'on', reason: null, actorClerkUserId: null, updatedAt: null },
    ai: {
      todayUsd: 2.14,
      unpricedModels: [],
      thresholds: { clinicWarnUsd: 1, clinicCutUsd: 5, clinicWarnCalls10m: 60, clinicCutCalls10m: 300, platformWarnUsd: 10 },
      clinics: [
        {
          tenantId: 'ipe',
          name: 'Studio Ipê',
          isTest: false,
          todayUsd: 1.32,
          calls10m: 412,
          unpricedModels: [],
          switch: { level: 'off', reason: 'Teto automático: 412 chamadas em 10 min (teto 300)', actorClerkUserId: 'system:spend-watch', updatedAt: Date.UTC(2026, 11, 12, 17, 20) },
        },
        {
          tenantId: 'lume',
          name: 'Espaço Lume',
          isTest: false,
          todayUsd: 0.41,
          calls10m: 18,
          unpricedModels: [],
          switch: { level: 'on', reason: null, actorClerkUserId: null, updatedAt: null },
        },
      ],
    },
    cloudflare: {
      configured: true,
      day: '2026-12-12',
      readAt: NOW - 60_000,
      warnUsd: 5,
      todayOverQuotaUsd: 0.08,
      monthToDateUsd: 0.31,
      daysInMonth: 31,
      unpriced: [],
      metrics: [
        { metric: 'd1_rows_written', today: 1_660_000, dailyQuota: 50_000_000 / 31, overUsd: 0.05 },
        { metric: 'workers_requests', today: 41_200, dailyQuota: 10_000_000 / 31, overUsd: 0 },
        { metric: 'do_gb_s', today: null, dailyQuota: 400_000 / 31, overUsd: 0 },
      ],
    },
    alerts: [
      { occurredAt: Date.UTC(2026, 11, 12, 17, 20), source: 'ai', tenantId: 'ipe', tenantName: 'Studio Ipê', level: 'cut', reasons: ['412 chamadas em 10 min (teto 300)'], cutApplied: true, emailed: 'sent' },
    ],
    ...over,
  }
}

function mount(data: () => CostsNow, recipients: string[] = []) {
  const puts: Array<{ url: string; body: unknown }> = []
  let saved = recipients
  const j = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/auth/client-config')) return j({ authMode: 'synthetic', clerkPublishableKey: null })
      if (url.endsWith('/api/me')) return j({ kind: 'human', clerkUserId: 'u', sessionId: 's', isSuperadmin: true })
      if (url === '/api/platform/costs-now') return j(data())
      if (url === '/api/platform/cost-alert-recipients') {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as { emails: string[] }
          puts.push({ url, body })
          saved = body.emails.map((e) => e.toLowerCase())
        }
        return j({ emails: saved, max: 10 })
      }
      if (init?.method === 'PUT' && url.endsWith('/ai-switch')) {
        puts.push({ url, body: JSON.parse(String(init.body)) })
        return j({ level: 'off', changed: true, appliesWithinMs: 30_000 })
      }
      return j({ error: 'not_found' }, 404)
    }),
  )
  window.history.replaceState(null, '', '/admin/custos/agora')
  return { puts, ...render(<AdminApp />) }
}

describe('PA-31 Custos agora (DEC-285)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    writeSynthUserId('user_synth_superadmin')
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('cartões, faixa da clínica desligada pelo teto, tabelas e avisos de hoje, sem violações de acessibilidade', async () => {
    const { container } = mount(() => costsNow())
    await screen.findByRole('heading', { name: 'IA por clínica, hoje' })
    expect(screen.getByRole('heading', { level: 1, name: 'Custos agora' })).toBeTruthy()
    expect(screen.getByText('US$ 2,14')).toBeTruthy()
    expect(screen.getByText('US$ 0,31')).toBeTruthy()
    expect(screen.getByRole('note').textContent).toContain('Studio Ipê foi desligada pelo teto')
    const ia = screen.getByRole('region', { name: 'IA por clínica, hoje' })
    const ipe = within(ia).getByRole('row', { name: /Studio Ipê/ })
    expect(within(ipe).getByText(/Desligado pelo teto/)).toBeTruthy()
    expect(within(ipe).getByRole('button', { name: 'Religar o modelo em Studio Ipê' })).toBeTruthy()
    const cf = screen.getByRole('region', { name: 'Cloudflare hoje, por contador' })
    expect(within(cf).getByRole('row', { name: /D1: linhas escritas/ }).textContent).toContain('US$ 0,05')
    // O dia da Cloudflare é UTC e diz-se; o do gasto de IA é o de São Paulo.
    expect(within(cf).getByText(/dia UTC 12\/12/)).toBeTruthy()
    expect(screen.getByText(/Cloudflare hoje \(dia UTC\)/)).toBeTruthy()
    // Contador sem leitura hoje não aparece.
    expect(within(cf).queryByText(/Duração dos Durable Objects/)).toBeNull()
    const avisos = screen.getByRole('region', { name: 'Avisos de hoje' })
    expect(within(avisos).getByText('Enviado')).toBeTruthy()
    expect(within(avisos).getByText(/modelo desligado/)).toBeTruthy()
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('desligar uma clínica pede o motivo, envia à rota da clínica e relê', async () => {
    const user = userEvent.setup()
    let reads = 0
    const { puts } = mount(() => {
      reads += 1
      return costsNow()
    })
    await user.click(await screen.findByRole('button', { name: 'Desligar o modelo em Espaço Lume' }))
    const dialog = await screen.findByRole('dialog', { name: 'Desligar o modelo em Espaço Lume' })
    await user.click(within(dialog).getByRole('button', { name: 'Desligar' }))
    expect(within(dialog).getByRole('alert').textContent).toBe('Escreva o motivo.')
    expect(puts).toHaveLength(0)
    await user.type(within(dialog).getByRole('textbox', { name: /Motivo/ }), 'Conversa em ciclo')
    await user.click(within(dialog).getByRole('button', { name: 'Desligar' }))
    await waitFor(() => expect(puts).toEqual([{ url: '/api/platform/tenants/lume/ai-switch', body: { level: 'off', reason: 'Conversa em ciclo' } }]))
    expect((await screen.findByRole('status')).textContent).toContain('Modelo desligado em Espaço Lume')
    await waitFor(() => expect(reads).toBe(2))
  })

  it('desligar em todas usa a rota da plataforma', async () => {
    const user = userEvent.setup()
    const { puts } = mount(() => costsNow())
    await user.click(await screen.findByRole('button', { name: 'Desligar em todas…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Desligar o modelo em todas as clínicas' })
    await user.type(within(dialog).getByRole('textbox', { name: /Motivo/ }), 'Pico no provedor')
    await user.click(within(dialog).getByRole('button', { name: 'Desligar' }))
    await waitFor(() => expect(puts).toEqual([{ url: '/api/platform/ai-switch', body: { level: 'off', reason: 'Pico no provedor' } }]))
  })

  it('sem token da Cloudflare, sem uso de IA e sem avisos: diz o que falta, sem zeros enganadores', async () => {
    mount(() =>
      costsNow({
        ai: { ...costsNow().ai, todayUsd: 0, clinics: [] },
        cloudflare: { ...costsNow().cloudflare, configured: false, readAt: null, metrics: [] },
        alerts: [],
      }),
    )
    expect(await screen.findByText('Nenhuma clínica usou o modelo hoje.')).toBeTruthy()
    expect(screen.getByText(/falta o token só de leitura/)).toBeTruthy()
    expect(screen.getByText('Nenhum aviso hoje.')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2)
  })

  it('sem token mas com leitura de hoje: mostra a leitura e avisa que não se atualiza', async () => {
    mount(() => costsNow({ cloudflare: { ...costsNow().cloudflare, configured: false } }))
    const cf = await screen.findByRole('region', { name: 'Cloudflare hoje, por contador' })
    expect(within(cf).getByText(/falta o token só de leitura/).textContent).toContain('não se atualizam')
    expect(within(cf).getByRole('row', { name: /D1: linhas escritas/ })).toBeTruthy()
    expect(screen.getByText('US$ 0,31')).toBeTruthy()
  })

  it('‹ Custos volta à área Custos', async () => {
    const user = userEvent.setup()
    mount(() => costsNow())
    await screen.findByRole('heading', { level: 1, name: 'Custos agora' })
    await user.click(screen.getByRole('link', { name: '‹ Custos' }))
    expect(window.location.pathname).toBe('/admin/custos')
  })

  it('destinatários dos avisos: mostra a lista, valida por linha, guarda sem repetidos e a lista vazia desliga os e-mails', async () => {
    const user = userEvent.setup()
    const { puts } = mount(() => costsNow(), ['ops@exemplo.test'])
    const box = await screen.findByRole('textbox', { name: /Endereços, um por linha/ })
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe('ops@exemplo.test'))
    const save = screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.click(box)
    await user.type(box, '{Enter}mau{Enter}Paulo@Exemplo.test')
    expect(screen.getByText('A linha 2 não parece um e-mail.')).toBeTruthy()
    expect(save.disabled).toBe(true)
    await user.clear(box)
    await user.type(box, 'ops@exemplo.test{Enter}Paulo@Exemplo.test{Enter}paulo@exemplo.test')
    expect(screen.getByText('2/10')).toBeTruthy()
    await user.click(save)
    await waitFor(() => expect(puts).toEqual([{ url: '/api/platform/cost-alert-recipients', body: { emails: ['ops@exemplo.test', 'paulo@exemplo.test'] } }]))
    expect((await screen.findByText('Guardado: 2 destinatários.')).getAttribute('role')).toBe('status')
    await user.clear(box)
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('E-mails desligados: nenhum destinatário.')).toBeTruthy()
  })

  it('mais de 10 endereços não deixa guardar', async () => {
    const user = userEvent.setup()
    mount(() => costsNow())
    const box = await screen.findByRole('textbox', { name: /Endereços, um por linha/ })
    await user.click(box)
    await user.type(box, Array.from({ length: 11 }, (_, i) => `p${i}@exemplo.test`).join('{Enter}'))
    expect(screen.getByText('No máximo 10 endereços.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
