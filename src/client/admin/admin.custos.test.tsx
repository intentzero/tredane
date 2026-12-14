/**
 * DEC-269 (passos 3 a 6) — PA-22/PA-29 Custos por clínica, PA-23/PA-30 aba Custos, PA-24 Lançar tempo,
 * PA-25 Preços e câmbio, PA-26 Lançar fatura, PA-27 Novo preço, PA-28 Mudar um valor, plano e
 * mensalidade, infra pelo rateio da fatura. Dados fictícios.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../ui/panel.css'
import { writeSynthUserId } from '../panel/auth/session'
import type { AiCostMonth, CostRates, InfraMonth, PeopleCostMonth, PremiseMonth, RevenueMonth, TenantPlan, TenantTime } from './api'
import { AdminApp } from './AdminApp'
import { costToday, monthName, shiftMonth } from './custos/costFormat'

const TODAY = costToday()
const CURRENT = TODAY.slice(0, 7)
const PREVIOUS = shiftMonth(CURRENT, -1)
const T0 = Date.UTC(2026, 9, 20)

/** Os meses da vista de seis, do corrente para trás, até ao mês de criação. */
function sixMonthsSince(created: string): string[] {
  return Array.from({ length: 6 }, (_, i) => shiftMonth(CURRENT, -i)).filter((m) => m >= created)
}

const tokens = (i: number, o: number, w: number, r: number) => ({
  ai_input: i,
  ai_output: o,
  ai_cache_write: w,
  ai_cache_read: r,
})

function costMonth(month: string, opts: { empty?: boolean; missing?: boolean } = {}): AiCostMonth {
  if (opts.empty) {
    return {
      month,
      timeZone: 'America/Sao_Paulo',
      closed: true,
      tenants: [],
      totals: { calls: 0, usd: 0, brl: 0, remittanceBrl: 0 },
      missing: [],
      complete: true,
    }
  }
  return {
    month,
    timeZone: 'America/Sao_Paulo',
    closed: month !== CURRENT,
    tenants: [
      {
        tenantId: 'aurora',
        calls: 22,
        usd: 0.0042,
        brl: 0.02,
        remittanceBrl: 0.01,
        complete: true,
        models: [{ model: 'claude-haiku-5-5', calls: 22, tokens: tokens(10_999, 3_247, 9_028, 33_659), usd: 0.0042 }],
      },
      {
        tenantId: 'lume',
        calls: 300,
        usd: 0.5,
        brl: 2.87,
        remittanceBrl: 0.18,
        complete: !opts.missing,
        models: [
          { model: 'claude-haiku-5-5', calls: 280, tokens: tokens(600_000, 70_000, 0, 1_000_000), usd: 0.5 },
          ...(opts.missing
            ? [{ model: 'claude-opus-5-5', calls: 20, tokens: tokens(12_000, 500, 0, 0), usd: 0 }]
            : []),
        ],
      },
    ],
    totals: { calls: 322, usd: 0.5042, brl: 2.89, remittanceBrl: 0.19 },
    missing: opts.missing
      ? [
          { metric: 'ai_input', model: 'claude-opus-5-5', firstDay: `${CURRENT}-03` },
          { metric: 'remittance_tax', model: null, firstDay: `${CURRENT}-01` },
        ]
      : [],
    complete: !opts.missing,
  }
}

function peopleMonth(month: string, opts: { empty?: boolean } = {}): PeopleCostMonth {
  const base = { month, timeZone: 'America/Sao_Paulo', closed: month !== CURRENT, missing: [], complete: true }
  if (opts.empty) {
    return {
      ...base,
      tenants: [],
      totals: { supportMinutes: 0, onboardingMinutesInMonth: 0, supportBrl: 0, onboardingBrl: 0, brl: 0 },
    }
  }
  return {
    ...base,
    tenants: [
      {
        tenantId: 'lume',
        support: { minutes: 60, brl: 80, sessions: 1, sessionMinutes: 35, chatEntries: 1, chatMinutes: 25 },
        onboarding: { brl: 26.67, minutesInMonth: 0, sources: [{ month: PREVIOUS, minutes: 240, months: 12 }] },
        brl: 106.67,
        complete: true,
      },
    ],
    totals: { supportMinutes: 60, onboardingMinutesInMonth: 0, supportBrl: 80, onboardingBrl: 26.67, brl: 106.67 },
  }
}

function revenueMonth(month: string): RevenueMonth {
  return {
    month,
    timeZone: 'America/Sao_Paulo',
    closed: month !== CURRENT,
    refDay: month === CURRENT ? TODAY : `${month}-28`,
    tenants: [{ tenantId: 'lume', plan: 'clinica', cycle: 'mensal', planSince: '2026-11-19', feeBrl: 247, invoiceTaxBrl: 14.82 }],
    totals: { feeBrl: 247, invoiceTaxBrl: 14.82 },
    missing: [],
    complete: true,
  }
}

/** Premissa do estudo (piloto, migração 0044) e volume do mês: Lume 30 conversas e 12 marcações, Aurora 10 conversas. */
const PREMISE_CLINICA = { ai: 2.44, infra: 5.4, remittance: 3.68, support: 120, onboarding: 26.67 }
function premiseMonth(month: string): PremiseMonth {
  return {
    month,
    timeZone: 'America/Sao_Paulo',
    closed: month !== CURRENT,
    refDay: month === CURRENT ? TODAY : `${month}-28`,
    premises: [
      { plan: 'estudio', lines: { ai: 0.88, infra: 5.4, remittance: 2.95, support: 80, onboarding: 20 }, total: 109.23 },
      { plan: 'clinica', lines: PREMISE_CLINICA, total: 158.19 },
      { plan: 'casa', lines: { ai: 5.68, infra: 5.4, remittance: 5.2, support: 200, onboarding: 40 }, total: 256.28 },
    ],
    volume: [
      { tenantId: 'aurora', conversations: 10, bookings: 0 },
      { tenantId: 'lume', conversations: 30, bookings: 12 },
    ],
  }
}

/** Mensagens do mês: Lume 300, Aurora 100. Com fatura (só mês fechado): US$ 25 − mínimo de US$ 5. */
function infraMonth(month: string, invoice: boolean, testIds: string[] = []): InfraMonth {
  const closed = month !== CURRENT
  const messages = [
    { tenantId: 'aurora', messages: 100 },
    { tenantId: 'lume', messages: 300 },
  ]
  const base = {
    month,
    timeZone: 'America/Sao_Paulo',
    closed,
    messagesTotal: 400,
    messages,
    noMessages: false,
    missing: [],
    testTenantIds: testIds,
  }
  if (!invoice || !closed) {
    return {
      ...base,
      invoice: null,
      minimumUsd: null,
      fxUsdBrl: null,
      remittanceTax: null,
      sharedUsd: 0,
      fixed: null,
      tenants: [],
      test: null,
      complete: false,
    }
  }
  const shares = [
    { tenantId: 'aurora', messages: 100, usd: 5, brl: 27.5, remittanceBrl: 4.13 },
    { tenantId: 'lume', messages: 300, usd: 15, brl: 82.5, remittanceBrl: 12.38 },
  ]
  const tests = shares.filter((t) => testIds.includes(t.tenantId))
  return {
    ...base,
    invoice: { id: 'inv1', month, amountUsd: 25, reference: 'INV-1', createdAt: T0, actorClerkUserId: 'user_superadmin' },
    minimumUsd: 5,
    fxUsdBrl: 5.5,
    remittanceTax: 0.15,
    sharedUsd: 20,
    fixed: { usd: 5, brl: 27.5, remittanceBrl: 4.13 },
    tenants: shares.filter((t) => !testIds.includes(t.tenantId)),
    test:
      tests.length > 0
        ? {
            messages: tests.reduce((a, t) => a + t.messages, 0),
            usd: tests.reduce((a, t) => a + t.usd, 0),
            brl: tests.reduce((a, t) => a + t.brl, 0),
            remittanceBrl: tests.reduce((a, t) => a + t.remittanceBrl, 0),
          }
        : null,
    complete: true,
  }
}

function tenantPlan(testClinic = false): TenantPlan {
  const row = {
    id: 'p1',
    tenantId: 'lume',
    plan: 'clinica' as const,
    cycle: 'mensal' as const,
    validFrom: '2026-11-19',
    createdAt: T0,
    actorClerkUserId: 'user_superadmin',
    feeBrl: 247,
  }
  return { today: TODAY, createdDay: '2026-10-20', timeZone: 'America/Sao_Paulo', testClinic, current: row, history: [row] }
}

function tenantTime(month: string): TenantTime {
  return {
    month,
    timeZone: 'America/Sao_Paulo',
    today: TODAY,
    createdDay: '2026-10-20',
    entries: [
      {
        id: 'te1',
        tenantId: 'lume',
        day: `${month}-02`,
        kind: 'support_chat',
        minutes: 25,
        note: 'Dúvida sobre bloqueio de agenda',
        createdAt: T0,
        actorClerkUserId: 'user_superadmin',
        updatedAt: null,
        updatedByClerkUserId: null,
      },
    ],
    sessions: [{ id: 's1', tenantId: 'lume', day: `${month}-01`, minutes: 35, inProgress: false, actorClerkUserId: 'user_superadmin' }],
    rates: {
      internalHourBrl: [{ validFrom: '2026-10-01', value: 80 }],
      onboardingDilutionMonths: [{ validFrom: '2026-10-01', value: 12 }],
    },
  }
}

function rates(): CostRates {
  const cell = (value: number) => ({ value, validFrom: '2026-12-11' })
  return {
    today: TODAY,
    timeZone: 'America/Sao_Paulo',
    models: [
      {
        model: 'claude-haiku-5-5',
        prices: { input: cell(0.1), output: cell(0.5), cacheWrite: cell(0.125), cacheRead: cell(0.01) },
        unpriced: false,
      },
      {
        model: 'claude-opus-5-5',
        prices: { input: null, output: null, cacheWrite: null, cacheRead: null },
        unpriced: true,
      },
    ],
    platform: {
      fx_usd_brl: cell(5.7344),
      remittance_tax: null,
      invoice_tax: null,
      internal_hour_brl: null,
      onboarding_dilution_months: null,
      cf_minimum_usd: { value: 5, validFrom: '2026-10-01' },
      cf_workers_requests_usd: { value: 0.3, validFrom: '2026-12-01' },
      cf_workers_cpu_usd: { value: 0.02, validFrom: '2026-12-01' },
      cf_do_requests_usd: { value: 0.15, validFrom: '2026-12-01' },
      cf_do_duration_usd: { value: 12.5, validFrom: '2026-12-01' },
      cf_rows_read_usd: { value: 0.001, validFrom: '2026-12-01' },
      cf_rows_written_usd: { value: 1, validFrom: '2026-12-01' },
    },
    plans: [
      { plan: 'estudio', cycle: 'mensal', fee: { value: 149, validFrom: '2026-11-19' } },
      { plan: 'estudio', cycle: 'anual', fee: { value: 124, validFrom: '2026-11-19' } },
      { plan: 'clinica', cycle: 'mensal', fee: { value: 247, validFrom: '2026-11-19' } },
      { plan: 'clinica', cycle: 'anual', fee: { value: 206, validFrom: '2026-11-19' } },
      { plan: 'casa', cycle: 'mensal', fee: { value: 397, validFrom: '2026-11-19' } },
      { plan: 'casa', cycle: 'anual', fee: null },
    ],
    premises: [
      { plan: 'estudio', lines: { ai: cell(0.88), infra: cell(5.4), remittance: cell(2.95), support: cell(80), onboarding: cell(20) } },
      {
        plan: 'clinica',
        lines: { ai: cell(2.44), infra: cell(5.4), remittance: cell(3.68), support: cell(120), onboarding: cell(26.67) },
      },
      { plan: 'casa', lines: { ai: cell(5.68), infra: cell(5.4), remittance: cell(5.2), support: cell(200), onboarding: cell(40) } },
    ],
    invoices: [],
    history: [
      {
        id: 'r2',
        metric: 'fx_usd_brl',
        model: null,
        value: 5.7344,
        validFrom: '2026-12-11',
        source: 'PTAX venda do Banco Central',
        createdAt: T0 + 2,
        actorClerkUserId: 'agent:claude-code',
      },
      {
        id: 'r1',
        metric: 'fx_usd_brl',
        model: null,
        value: 5.4,
        validFrom: '2026-11-01',
        source: null,
        createdAt: T0 + 1,
        actorClerkUserId: 'user_superadmin',
      },
      {
        id: 'r0',
        metric: 'cf_minimum_usd',
        model: null,
        value: 5,
        validFrom: '2026-10-01',
        source: 'Plano Workers Paid da Cloudflare',
        createdAt: 0,
        actorClerkUserId: 'agent:migration-0042',
      },
    ],
  }
}

type Server = {
  missing: boolean
  previousEmpty: boolean
  posts: Array<{ url: string; method?: string; body: unknown }>
  postError?: string
  /** Fatura da Cloudflare lançada nos meses fechados. */
  invoice?: boolean
  /** Clínicas marcadas como de teste. */
  testIds?: string[]
  /** O mês fechado sem nada de nenhuma clínica: sem plano, sem volume e sem mensagens. */
  previousBare?: boolean
  /**
   * Atraso (ms) das leituras que cada parte da aba Custos da clínica faz por conta própria
   * (plano e tempo do mês). Com a suíte inteira a correr elas chegam depois do resto; o atraso
   * torna essa ordem certa em vez de depender da carga.
   */
  slowSectionsMs?: number
}

/** Partes da aba Custos da clínica que carregam sozinhas, com o seu «Carregando…». */
const SECTION_READS = ['/api/platform/tenants/lume/plan', '/api/platform/tenants/lume/time?month=']
const SLOW_SECTIONS_MS = Number(process.env.CUSTOS_SLOW_MS ?? 0)

function mount(server: Server) {
  const requests: string[] = []
  const j = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const slow = server.slowSectionsMs ?? SLOW_SECTIONS_MS
      if (slow > 0 && (!init?.method || init.method === 'GET') && SECTION_READS.some((p) => url.startsWith(p))) {
        await new Promise((resolve) => setTimeout(resolve, slow))
      }
      if (url.includes('/api/auth/client-config')) return j({ authMode: 'synthetic', clerkPublishableKey: null })
      if (url.endsWith('/api/me')) return j({ kind: 'human', clerkUserId: 'u', sessionId: 's', isSuperadmin: true })
      if (url === '/api/platform/tenants') {
        return j({
          tenants: [
            { id: 'aurora', name: 'Clínica Aurora' },
            { id: 'lume', name: 'Espaço Lume' },
          ],
        })
      }
      if (url === '/api/platform/tenants/lume') {
        return j({
          tenant: {
            id: 'lume',
            name: 'Espaço Lume',
            timezone: 'America/Sao_Paulo',
            status: 'active',
            createdAt: T0,
            updatedAt: T0,
            suspendedAt: null,
            pendingDeletionAt: null,
          },
          members: [],
          owners: [],
          integration: {
            whatsapp: { status: 'connected', note: '' },
            pix: { status: 'not_configured', note: '' },
          },
          deletionCommand: null,
          invitations: [],
          clinicalAccess: false,
        })
      }
      requests.push(url)
      const bare = (month: string) => server.previousBare === true && month !== CURRENT
      if (url.startsWith('/api/platform/ai-cost?month=')) {
        const month = decodeURIComponent(url.split('month=')[1]!)
        const empty = month !== CURRENT && server.previousEmpty
        return j({ ...costMonth(month, { empty, missing: server.missing }), clinicalAccess: false })
      }
      if (url.startsWith('/api/platform/people-cost?month=')) {
        const month = decodeURIComponent(url.split('month=')[1]!)
        return j({ ...peopleMonth(month, { empty: month !== CURRENT && server.previousEmpty }), clinicalAccess: false })
      }
      if (url.startsWith('/api/platform/revenue?month=')) {
        const month = decodeURIComponent(url.split('month=')[1]!)
        const r = revenueMonth(month)
        return j(bare(month) ? { ...r, tenants: [], totals: { feeBrl: 0, invoiceTaxBrl: 0 } } : r)
      }
      if (url.startsWith('/api/platform/premise?month=')) {
        const month = decodeURIComponent(url.split('month=')[1]!)
        const p = premiseMonth(month)
        return j(bare(month) ? { ...p, volume: [] } : p)
      }
      if (url.startsWith('/api/platform/infra-cost?month=')) {
        const month = decodeURIComponent(url.split('month=')[1]!)
        const infra = infraMonth(month, server.invoice === true, server.testIds ?? [])
        // Sem mensagens no mês: a fatura toda (US$ 25) fica como custo fixo da plataforma.
        return j(
          bare(month) && infra.invoice
            ? { ...infra, messages: [], messagesTotal: 0, noMessages: true, sharedUsd: 0, tenants: [], test: null, fixed: { usd: 25, brl: 137.5, remittanceBrl: 20.63 } }
            : infra,
        )
      }
      if (url === '/api/platform/cloudflare-invoices' && init?.method === 'POST') {
        server.posts.push({ url, method: 'POST', body: JSON.parse(String(init.body)) })
        if (server.postError) return j({ error: server.postError }, 400)
        return j({ invoice: { id: 'inv2' } }, 201)
      }
      if (url === '/api/platform/tenants/lume/test-clinic' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { isTest: boolean }
        server.posts.push({ url, method: 'POST', body })
        server.testIds = body.isTest ? [...(server.testIds ?? []), 'lume'] : (server.testIds ?? []).filter((id) => id !== 'lume')
        return j({ isTest: body.isTest, changed: true })
      }
      if (url === '/api/platform/tenants/lume/plan') {
        if (init?.method === 'POST') {
          server.posts.push({ url, method: 'POST', body: JSON.parse(String(init.body)) })
          return j({ plan: { id: 'p2' } }, 201)
        }
        return j(tenantPlan((server.testIds ?? []).includes('lume')))
      }
      if (url.startsWith('/api/platform/tenants/lume/time?month=')) {
        return j(tenantTime(decodeURIComponent(url.split('month=')[1]!)))
      }
      if (url.startsWith('/api/platform/tenants/lume/time') && init?.method && init.method !== 'GET') {
        server.posts.push({ url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : null })
        if (server.postError) return j({ error: server.postError }, 400)
        return init.method === 'DELETE' ? j({ ok: true }) : j({ entry: { id: 'te2' } }, init.method === 'POST' ? 201 : 200)
      }
      if (url === '/api/platform/cost-rates' && (!init?.method || init.method === 'GET')) return j(rates())
      if (url.startsWith('/api/platform/cost-rates/') && init?.method === 'POST') {
        server.posts.push({ url, body: JSON.parse(String(init.body)) })
        if (server.postError) return j({ error: server.postError }, 400)
        return j({ ids: ['x'] }, 201)
      }
      return j({ error: 'not_found' }, 404)
    }),
  )
  return requests
}

/**
 * Espera que nenhuma parte da tela ainda esteja a carregar (`LoadingState`: `role="status"` com
 * `aria-busy`). A aba Custos da clínica tem partes que leem sozinhas (plano, tempo do mês): esperar
 * por um texto de uma delas não garante que as outras já chegaram.
 */
async function sectionsLoaded(): Promise<void> {
  await waitFor(
    () => expect(screen.queryAllByRole('status').filter((el) => el.getAttribute('aria-busy') === 'true')).toEqual([]),
    { timeout: 5000 },
  )
}

describe('Platform Admin — custos (DEC-269, passo 3)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    writeSynthUserId('user_synth_superadmin')
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('área Custos: abre no mês fechado e, sem uso nele, passa ao mês aberto', async () => {
    const server: Server = { missing: false, previousEmpty: true, posts: [] }
    const requests = mount(server)
    window.history.replaceState(null, '', '/admin/custos')
    const { container } = render(<AdminApp />)

    // Primeiro teste do ficheiro: o arranque a frio (módulos, react-aria) com a suíte inteira a correr
    // passa do segundo de espera por defeito; o nome do link depende ainda da lista de clínicas.
    expect(await screen.findByRole('link', { name: 'Espaço Lume' }, { timeout: 5000 })).toBeTruthy()
    expect(requests.filter((r) => r.startsWith('/api/platform/ai-cost'))).toEqual([
      `/api/platform/ai-cost?month=${PREVIOUS}`,
      `/api/platform/ai-cost?month=${CURRENT}`,
    ])
    // Mês aberto: a faixa diz o que ainda não é medido; sem zeros inventados.
    expect(screen.getByText(/está aberto: os números vão até/)).toBeTruthy()
    expect(screen.getAllByText('não medido').length).toBe(2)
    expect(screen.getByText('Custo até agora: IA, remessa e gente')).toBeTruthy()
    // IA e remessa (R$ 3,08) mais gente (R$ 106,67).
    expect(screen.getByText('R$ 109,75')).toBeTruthy()
    expect(screen.getByText('Tempo de gente, 97 % do custo')).toBeTruthy()
    expect(screen.getByRole('row', { name: /Espaço Lume/ }).textContent).toContain('R$ 106,67')
    // Mensalidade do plano e sobra = 247 − 14,82 de imposto da nota − 109,72 de custo.
    expect(screen.getByText('Mensalidades: 1 clínica paga')).toBeTruthy()
    expect(screen.getByRole('row', { name: /Espaço Lume/ }).textContent).toMatch(/R\$ 247,00Clínica · mensal/)
    expect(screen.getAllByText('R$ 122,46').length).toBe(2)
    expect(screen.getByRole('row', { name: /Clínica Aurora/ }).textContent).toContain('sem plano')
    // Menor sobra primeiro; sem plano, no fim.
    const links = screen.getAllByRole('link', { name: /Clínica Aurora|Espaço Lume/ })
    expect(links.map((a) => a.textContent)).toEqual(['Espaço Lume', 'Clínica Aurora'])
    expect(links[0]!.getAttribute('href')).toBe('/admin/clinicas/lume/custos')
    expect(screen.getByRole('link', { name: /Custos/, current: 'page' })).toBeTruthy()

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('preço em falta: faixa vermelha e a clínica fica incompleta', async () => {
    mount({ missing: true, previousEmpty: false, posts: [] })
    window.history.replaceState(null, '', '/admin/custos')
    render(<AdminApp />)
    expect(
      await screen.findByText(/Sem valor na tabela: Opus 5\.5 desde 03\/\d\d; Tributos da remessa desde 01\/\d\d\./),
    ).toBeTruthy()
    expect(screen.getByText('incompleto: falta valor')).toBeTruthy()
    // Com o custo incompleto, a sobra sairia maior do que é: fica sem valor.
    expect(screen.getByRole('row', { name: /Espaço Lume/ }).textContent).toContain('falta valor')
    // A clínica conta como pagante, mas sem sobra o total também fica sem valor.
    expect(screen.getByText('Mensalidades: 1 clínica paga')).toBeTruthy()
    expect(screen.getByText('Sobra: falta valor na tabela ou o custo está incompleto')).toBeTruthy()
    // Sem tributo na tabela, a remessa não é zero: falta o valor.
    expect(screen.getAllByText('sem valor').length).toBe(2)
  })

  it('mês escolhido vai ao servidor', async () => {
    const requests = mount({ missing: false, previousEmpty: false, posts: [] })
    window.history.replaceState(null, '', '/admin/custos')
    render(<AdminApp />)
    await screen.findByRole('link', { name: 'Espaço Lume' })
    const costReads = () => requests.filter((r) => r.startsWith('/api/platform/ai-cost'))
    expect(costReads()).toEqual([`/api/platform/ai-cost?month=${PREVIOUS}`])
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mês' }), CURRENT)
    await waitFor(() => expect(costReads().at(-1)).toBe(`/api/platform/ai-cost?month=${CURRENT}`))
  })

  it('aba Custos da clínica: linha a linha com suporte, onboarding diluído e o tempo do mês', async () => {
    // As partes que leem sozinhas chegam depois do resto, como com a suíte inteira a correr.
    mount({ missing: false, previousEmpty: true, posts: [], slowSectionsMs: 50 })
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    const { container } = render(<AdminApp />)
    expect(await screen.findByText('Linha a linha')).toBeTruthy()
    await sectionsLoaded()
    expect(screen.getByRole('link', { name: 'Custos', current: 'page' })).toBeTruthy()
    expect(screen.getByText('600 mil de entrada · 70 mil de saída · 1 M lidos do cache')).toBeTruthy()
    expect(screen.getAllByText('não medido').length).toBe(1)
    expect(screen.getByText('Custo até agora')).toBeTruthy()
    const plan = screen.getByRole('region', { name: 'Plano' })
    expect(plan.textContent).toMatch(/Clínica · mensal · R\$ 247,00 por mês · desde 19\/11\/2026/)
    expect(screen.getByText('Clínica · mensal · imposto da nota R$ 14,82')).toBeTruthy()
    // 247 − 14,82 − (2,87 + 0,18 + 106,67).
    expect(screen.getByText('R$ 122,46')).toBeTruthy()
    expect(screen.getByRole('row', { name: /^Suporte/ }).textContent).toContain('1 h · 1 sessão de suporte e 1 lançamento')
    expect(screen.getByRole('row', { name: /^Onboarding/ }).textContent).toMatch(/4 h em \S+, diluído em 12 meses.*R\$ 26,67/)
    const time = screen.getByRole('region', { name: /Tempo lançado em/ })
    expect(within(time).getByRole('row', { name: /Sessão de suporte/ }).textContent).toContain('automático')
    expect(within(time).getByRole('row', { name: /Dúvida sobre bloqueio de agenda/ }).textContent).toContain('25 min')
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('Preços e câmbio: em vigor, modelo sem preço e histórico com o valor anterior', async () => {
    mount({ missing: true, previousEmpty: false, posts: [] })
    window.history.replaceState(null, '', '/admin/custos/precos')
    const { container } = render(<AdminApp />)
    const today = await screen.findByRole('region', { name: 'Em vigor hoje' })
    expect(within(today).getByText('R$ 5,7344')).toBeTruthy()
    expect(within(today).getAllByText('—').length).toBe(4)
    expect(screen.getByText(/Um modelo usado não tem preço/)).toBeTruthy()
    const opus = screen.getByRole('row', { name: /Opus 5\.5/ })
    expect(within(opus).getAllByText('sem preço').length).toBe(4)
    expect(within(opus).getByText('12,5 mil tokens neste mês fora do custo')).toBeTruthy()
    const changed = screen.getByRole('row', { name: /PTAX venda do Banco Central/ })
    expect(within(changed).getByText('R$ 5,40')).toBeTruthy()
    expect(within(changed).getByText('Agente (D1 direto)')).toBeTruthy()
    // Linha semeada por migração: sem momento de gravação (created_at 0), diz qual migração.
    const seeded = screen.getByRole('row', { name: /Plano Workers Paid da Cloudflare/ })
    expect(within(seeded).getByText('Migração 0042')).toBeTruthy()
    expect(seeded.textContent).not.toMatch(/31\/12|1969|1970/)
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('Definir preço: pode recuar ao primeiro dia sem preço e envia os quatro preços', async () => {
    const server: Server = { missing: true, previousEmpty: false, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/custos/precos')
    render(<AdminApp />)
    await userEvent.click(await screen.findByRole('button', { name: 'Definir preço de Opus 5.5' }))
    const dialog = await screen.findByRole('dialog', { name: /Definir preço · Opus 5\.5/ })
    expect((within(dialog).getByLabelText('Vale a partir de') as HTMLInputElement).value).toBe(`${CURRENT}-03`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar preço' }))
    expect(within(dialog).getAllByText('Escreva um número.').length).toBe(4)
    expect(server.posts).toEqual([])

    const fill = async (label: string, v: string) => {
      const input = within(dialog).getByLabelText(`${label}, US$ por milhão de tokens`)
      await userEvent.clear(input)
      await userEvent.type(input, v)
    }
    await fill('Entrada', '4')
    await fill('Saída', '20')
    await fill('Escrita de cache', '5')
    await fill('Leitura de cache', '0,2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar preço' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/cost-rates/models',
      body: {
        model: 'claude-opus-5-5',
        validFrom: `${CURRENT}-03`,
        prices: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
      },
    })
    expect(await screen.findByText('Preço de Opus 5.5 guardado.')).toBeTruthy()
  })

  it('Novo preço de um modelo com preço: começa hoje e mostra o que muda', async () => {
    const server: Server = { missing: false, previousEmpty: false, posts: [], postError: 'date_in_past' }
    mount(server)
    window.history.replaceState(null, '', '/admin/custos/precos')
    render(<AdminApp />)
    await userEvent.click(await screen.findByRole('button', { name: 'Novo preço de Haiku 5.5' }))
    const dialog = await screen.findByRole('dialog', { name: /Novo preço · Haiku 5\.5/ })
    expect((within(dialog).getByLabelText('Vale a partir de') as HTMLInputElement).value).toBe(TODAY)
    const output = within(dialog).getByLabelText('Saída, US$ por milhão de tokens')
    expect((output as HTMLInputElement).value).toBe('0,50')
    await userEvent.clear(output)
    await userEvent.type(output, '0,4')
    expect(within(dialog).getByText('hoje 0,50 · muda')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar preço' }))
    // O erro do servidor fica no diálogo, em palavras.
    expect(await within(dialog).findByText(/Um valor novo começa hoje ou depois/)).toBeTruthy()
  })

  it('Mudar um valor: a percentagem vai como fração', async () => {
    const server: Server = { missing: false, previousEmpty: false, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/custos/precos')
    render(<AdminApp />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mudar um valor' }))
    const dialog = await screen.findByRole('dialog', { name: /Mudar um valor/ })
    expect((within(dialog).getByLabelText('Novo valor de câmbio do dólar') as HTMLInputElement).value).toBe('5,7344')
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Valor' }), 'remittance_tax')
    const input = within(dialog).getByLabelText('Novo valor de tributos da remessa')
    await userEvent.type(input, '6,38')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar valor' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/cost-rates/values',
      body: { metric: 'remittance_tax', value: 0.0638, validFrom: TODAY },
    })
  })

  it('Lançar tempo: custo à hora do dia, onboarding diluído, e o que vai ao servidor', async () => {
    const server: Server = { missing: false, previousEmpty: true, posts: [] }
    // O mês fechado tem uso: a aba abre nele, e o lançamento de hoje vai para o mês aberto.
    server.previousEmpty = false
    mount(server)
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    const { baseElement } = render(<AdminApp />)
    await sectionsLoaded()
    await waitFor(() =>
      expect((screen.getByRole('combobox', { name: 'Mês' }) as unknown as { value: string }).value).toBe(PREVIOUS),
    )
    await screen.findByRole('row', { name: /Dúvida sobre bloqueio de agenda/ })
    await userEvent.click(screen.getByRole('button', { name: 'Lançar tempo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Lançar tempo' })
    expect((within(dialog).getByLabelText('Dia') as HTMLInputElement).value).toBe(TODAY)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Lançar' }))
    expect(within(dialog).getByText('Escreva minutos inteiros, de 1 a 600.')).toBeTruthy()
    expect(server.posts).toEqual([])

    await userEvent.type(within(dialog).getByLabelText('Minutos'), '40')
    expect(within(dialog).getByText('R$ 53,33')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Onboarding' }))
    expect(within(dialog).getByText(/Diluído em 12 meses a partir de .*: R\$ 4,44 por mês\./)).toBeTruthy()
    await userEvent.type(within(dialog).getByLabelText('Nota (opcional)'), 'Política de sinal')
    const results = await axe.run(baseElement, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lançar' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/tenants/lume/time',
      method: 'POST',
      body: { day: TODAY, minutes: 40, kind: 'onboarding', note: 'Política de sinal' },
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // A aba passa ao mês do dia lançado (o de hoje), onde o lançamento conta.
    await waitFor(() =>
      expect((screen.getByRole('combobox', { name: 'Mês' }) as unknown as { value: string }).value).toBe(CURRENT),
    )
  })

  it('Corrigir e apagar um lançamento; a sessão de suporte não se edita', async () => {
    const server: Server = { missing: false, previousEmpty: true, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    render(<AdminApp />)
    await sectionsLoaded()
    const session = await screen.findByRole('row', { name: /Sessão de suporte/ })
    expect(within(session).queryByRole('button')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: /^Corrigir suporte por chat de/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Corrigir tempo' })
    const minutes = within(dialog).getByLabelText('Minutos')
    expect((minutes as HTMLInputElement).value).toBe('25')
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '35')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toMatchObject({
      url: '/api/platform/tenants/lume/time/te1',
      method: 'PATCH',
      body: { minutes: 35, kind: 'support_chat', note: 'Dúvida sobre bloqueio de agenda' },
    })
    // Guardar relê o tempo do mês.
    await sectionsLoaded()

    await userEvent.click(await screen.findByRole('button', { name: /^Apagar suporte por chat de/ }))
    const confirm = await screen.findByRole('dialog', { name: 'Apagar este lançamento?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Apagar' }))
    await waitFor(() => expect(server.posts.length).toBe(2))
    expect(server.posts[1]).toMatchObject({ url: '/api/platform/tenants/lume/time/te1', method: 'DELETE' })
  })

  it('Mudar plano: depois de um plano, a mudança começa hoje ou depois', async () => {
    const server: Server = { missing: false, previousEmpty: true, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    const { baseElement } = render(<AdminApp />)
    await sectionsLoaded()
    await userEvent.click(await screen.findByRole('button', { name: 'Mudar plano' }))
    const dialog = await screen.findByRole('dialog', { name: 'Mudar plano' })
    expect((within(dialog).getByLabelText('Começa em') as HTMLInputElement).min).toBe(TODAY)
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Casa' }))
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Anual' }))
    // Casa anual não tem preço na tabela: o diálogo diz o que falta.
    expect(await within(dialog).findByText(/falta o preço deste plano/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Mensal' }))
    expect(await within(dialog).findByText('R$ 397,00')).toBeTruthy()
    const results = await axe.run(baseElement, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/tenants/lume/plan',
      method: 'POST',
      body: { plan: 'casa', cycle: 'mensal', validFrom: TODAY },
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('Preços e câmbio: mensalidades dos planos e Mudar', async () => {
    const server: Server = { missing: false, previousEmpty: false, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/custos/precos')
    render(<AdminApp />)
    const plans = await screen.findByRole('region', { name: 'Mensalidades dos planos' })
    expect(within(plans).getByRole('row', { name: /Estúdio/ }).textContent).toMatch(/R\$ 149,00.*R\$ 124,00/)
    expect(within(plans).getByRole('row', { name: /Casa/ }).textContent).toContain('sem valor')
    await userEvent.click(within(plans).getByRole('button', { name: 'Mudar a mensalidade Estúdio · mensal' }))
    const dialog = await screen.findByRole('dialog', { name: /Mensalidade Estúdio · mensal/ })
    const input = within(dialog).getByLabelText('Nova mensalidade de Estúdio · mensal')
    expect((input as HTMLInputElement).value).toBe('149')
    await userEvent.clear(input)
    await userEvent.type(input, '159,90')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar valor' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/cost-rates/plans',
      body: { plan: 'estudio', cycle: 'mensal', value: 159.9, validFrom: TODAY },
    })
    expect(await screen.findByText('Mensalidade Estúdio · mensal guardada.')).toBeTruthy()
  })

  it('com a fatura do mês: a infra entra pelas mensagens e a sobra fica depois da infra', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/custos')
    render(<AdminApp />)
    const lume = await screen.findByRole('row', { name: /Espaço Lume/ })
    expect(screen.getByText('Custo do mês: IA, infra, remessa e gente')).toBeTruthy()
    // Lume: IA 2,87 + gente 106,67 + infra 82,50 + remessa (0,18 da IA + 12,38 da infra).
    expect(lume.textContent).toContain('R$ 82,50')
    expect(lume.textContent).toContain('300 mensagens')
    expect(lume.textContent).toContain('R$ 12,56')
    expect(lume.textContent).toContain('R$ 204,60')
    // 247 − 14,82 − 204,60.
    expect(lume.textContent).toMatch(/R\$ 27,58depois da infra/)
    expect(screen.getByRole('row', { name: /Clínica Aurora/ }).textContent).toContain('R$ 31,66')
    expect(screen.getByText(/custo fixo da plataforma: o mínimo da conta, US\$ 5,00 \(R\$ 31,63 com a remessa\)/)).toBeTruthy()
    expect(screen.queryByText('não medido')).toBeNull()
    expect(screen.queryByText(/Falta a fatura da Cloudflare/)).toBeNull()
  })

  it('clínica de teste à parte: fora dos cartões e da sobra; a infra dela vai para a plataforma', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true, testIds: ['aurora'] })
    window.history.replaceState(null, '', '/admin/custos')
    const { container } = render(<AdminApp />)
    const clinics = await screen.findByRole('region', { name: 'Clínicas' })
    const tests = screen.getByRole('region', { name: 'Clínicas de teste' })
    expect(within(clinics).queryByRole('row', { name: /Clínica Aurora/ })).toBeNull()
    const aurora = within(tests).getByRole('row', { name: /Clínica Aurora/ })
    expect(aurora.textContent).toContain('da plataforma')
    expect(aurora.textContent).toContain('100 mensagens')
    // A Lume paga a mesma parte que sem a marca: 82,50 pelas suas 300 mensagens; custo 204,60.
    const lume = within(clinics).getByRole('row', { name: /Espaço Lume/ })
    expect(lume.textContent).toContain('R$ 82,50')
    expect(lume.textContent).toContain('R$ 204,60')
    // O cartão do custo é só da Lume; a parte da Aurora soma-se ao custo fixo da plataforma.
    expect(screen.getByText('R$ 204,60', { selector: '.admin-stat b' })).toBeTruthy()
    expect(screen.getByText(/e a parte das clínicas de teste, US\$ 5,00 \(R\$ 31,63 com a remessa\)/)).toBeTruthy()
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('marcar como clínica de teste na aba Custos: vai ao servidor e a aba relê', async () => {
    const server: Parameters<typeof mount>[0] = { missing: false, previousEmpty: false, posts: [], invoice: true }
    mount(server)
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    render(<AdminApp />)
    await sectionsLoaded()
    await userEvent.click(await screen.findByRole('button', { name: 'Marcar como clínica de teste' }))
    expect(server.posts).toContainEqual({ url: '/api/platform/tenants/lume/test-clinic', method: 'POST', body: { isTest: true } })
    // A aba relê tudo, incluindo as partes que leem sozinhas.
    await sectionsLoaded()
    expect(await screen.findByRole('button', { name: 'Tirar a marca de teste' })).toBeTruthy()
    expect(await screen.findByText('Sobra: clínica de teste, fora da sobra')).toBeTruthy()
    const infra = screen.getByRole('row', { name: /^Infra Cloudflare/ })
    expect(infra.textContent).toContain('da plataforma')
  })

  it('mês fechado sem uso de nenhuma clínica, com a fatura: o custo fixo da plataforma aparece', async () => {
    mount({ missing: false, previousEmpty: true, previousBare: true, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/custos')
    render(<AdminApp />)
    await screen.findByRole('link', { name: 'Espaço Lume' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mês' }), PREVIOUS)
    expect(await screen.findByText('Ainda não há uso medido neste mês')).toBeTruthy()
    // A fatura não depende de uso: sem mensagens, ela toda fica como custo fixo da plataforma.
    const note = screen.getByText(/Fora das clínicas, como custo fixo da plataforma/).textContent
    expect(note).toContain('a fatura toda, porque não houve mensagens no mês')
    expect(note).toContain('US$ 25,00')
  })

  it('mês fechado sem fatura: a faixa pede a fatura e a infra fica por medir', async () => {
    mount({ missing: false, previousEmpty: false, posts: [] })
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    render(<AdminApp />)
    await sectionsLoaded()
    expect(await screen.findByText(/Falta a fatura da Cloudflare de \S+: a infra fica «não medido»/)).toBeTruthy()
    const infra = screen.getByRole('row', { name: /^Infra Cloudflare/ })
    expect(infra.textContent).toContain('300 mensagens, 75 % das do mês')
    expect(infra.textContent).toContain('não medido')
    expect(screen.getByText('Sobra antes da infra')).toBeTruthy()
  })

  it('aba Custos com a fatura: a linha Infra mostra a parte da clínica', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    render(<AdminApp />)
    await sectionsLoaded()
    const infra = await screen.findByRole('row', { name: /^Infra Cloudflare/ })
    expect(infra.textContent).toContain('Fatura de US$ 25,00 menos o mínimo da conta (US$ 5,00)')
    expect(infra.textContent).toContain('R$ 82,50')
    expect(screen.getByRole('row', { name: /^Tributos da remessa/ }).textContent).toContain('R$ 12,56')
    expect(screen.getByText('Sobra depois da infra')).toBeTruthy()
  })

  it('últimos seis meses: desde a criação, mesma sobra do mês, mês aberto sem sobra', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    const { container } = render(<AdminApp />)
    await sectionsLoaded()
    const six = await screen.findByRole('region', { name: 'Últimos seis meses' })
    const rows = await within(six).findAllByRole('row')
    // Cabeçalho + os meses desde outubro de 2026, do mais recente ao mais antigo. T0 é 0h UTC de 20/10,
    // ainda 19/10 em São Paulo: o dia da criação conta-se no fuso da clínica.
    const months = sixMonthsSince('2026-10')
    expect(rows.length).toBe(1 + months.length)
    expect(rows[1]!.textContent).toMatch(/aberto/)
    expect(rows[1]!.textContent).toContain('—')
    const oldest = rows.at(-1)!
    if (months.at(-1) === '2026-10') expect(oldest.textContent).toContain('parcial, desde 19/10')
    // O mês fechado mostra a mesma sobra da vista do mês (um só cálculo).
    const stat = screen.getByText('Sobra depois da infra').previousElementSibling!.textContent!
    const previous = within(six).getByRole('row', { name: new RegExp(`^${monthName(PREVIOUS)}`, 'i') })
    expect(previous.textContent).toContain(stat)
    expect(previous.textContent).toMatch(/\d+ %/)
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('premissa por plano: custo médio medido ao lado do estudo, e custo por conversa', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/custos')
    const { container } = render(<AdminApp />)
    const byPlan = await screen.findByRole('region', { name: 'Medido e premissa do estudo, por plano' })
    // Clínica: só a Lume (R$ 204,60) contra os R$ 158,19 do estudo; sobra 27,58 de 247.
    const clinica = within(byPlan).getByRole('row', { name: /^Clínica/ })
    expect(clinica.textContent).toMatch(/1R\$ 204,60R\$ 158,19\+R\$ 46,4111 %/)
    // Sem clínicas no plano: a premissa aparece, a diferença não.
    expect(within(byPlan).getByRole('row', { name: /^Estúdio/ }).textContent).toMatch(/0—R\$ 109,23——/)
    // Lume: 204,60 / 30 conversas; o cartão divide o custo das duas clínicas reais (236,26) por 40 conversas.
    const lume = screen.getByRole('row', { name: /Espaço Lume/ })
    expect(lume.textContent).toContain('R$ 6,82 cada')
    expect(screen.getByText('Custo por conversa: 40 conversas')).toBeTruthy()
    expect(screen.getByText('R$ 5,91', { selector: '.admin-stat b' })).toBeTruthy()
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('aba Custos com a fatura: premissa e diferença linha a linha, custo por conversa e por marcação', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    const { container } = render(<AdminApp />)
    await sectionsLoaded()
    const ia = await screen.findByRole('row', { name: /^IA/ })
    // IA 2,87 medido contra 2,44 do estudo.
    expect(ia.textContent).toMatch(/R\$ 2,87R\$ 2,44\+R\$ 0,43$/)
    expect(screen.getByRole('row', { name: /^Infra Cloudflare/ }).textContent).toMatch(/R\$ 82,50R\$ 5,40\+R\$ 77,10$/)
    expect(screen.getByRole('row', { name: /^Suporte/ }).textContent).toMatch(/R\$ 80,00R\$ 120,00−R\$ 40,00$/)
    expect(screen.getByRole('row', { name: /^Custo do mês/ }).textContent).toMatch(/R\$ 204,60R\$ 158,19\+R\$ 46,41$/)
    const volume = screen.getByRole('region', { name: 'Volume e custo por unidade' })
    expect(volume.textContent).toMatch(/Conversas no mês30Custo por conversaR\$ 6,82Marcações no mês12Custo por marcaçãoR\$ 17,05/)
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('aba Custos no mês aberto: a premissa aparece, a diferença espera o fecho', async () => {
    mount({ missing: false, previousEmpty: true, posts: [] })
    window.history.replaceState(null, '', '/admin/clinicas/lume/custos')
    render(<AdminApp />)
    await sectionsLoaded()
    const ia = await screen.findByRole('row', { name: /^IA/ })
    expect(ia.textContent).toMatch(/R\$ 2,44—$/)
    expect(screen.getByRole('row', { name: /^Custo até agora/ }).textContent).toMatch(/R\$ 158,19—$/)
    expect(screen.getByText(/A diferença aparece quando o mês fechar\./)).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Volume e custo por unidade' }).textContent).toContain('Conversas até agora')
  })

  it('Preços e câmbio: premissas do estudo e Mudar as cinco linhas de um plano', async () => {
    const server: Server = { missing: false, previousEmpty: false, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/custos/precos')
    const { container } = render(<AdminApp />)
    const premises = await screen.findByRole('region', { name: 'Premissas do estudo' })
    expect(within(premises).getByRole('row', { name: /^Clínica/ }).textContent).toMatch(/R\$ 2,44.*R\$ 120,00R\$ 26,67R\$ 158,19/)
    await userEvent.click(within(premises).getByRole('button', { name: 'Mudar a premissa de Clínica' }))
    const dialog = await screen.findByRole('dialog', { name: /Premissa do estudo · Clínica/ })
    const support = within(dialog).getByLabelText('Suporte na premissa de Clínica')
    expect((support as HTMLInputElement).value).toBe('120')
    await userEvent.clear(support)
    await userEvent.type(support, '100')
    expect(within(dialog).getByText('Total da premissa: R$ 138,19 por mês.')).toBeTruthy()
    let results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar premissa' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/cost-rates/premises',
      body: { plan: 'clinica', values: { ...PREMISE_CLINICA, support: 100 }, validFrom: TODAY },
    })
    expect(await screen.findByText('Premissa de Clínica guardada.')).toBeTruthy()
    results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('filtro por plano: só a tabela das clínicas muda; os cartões continuam da plataforma', async () => {
    mount({ missing: false, previousEmpty: false, posts: [], invoice: true })
    window.history.replaceState(null, '', '/admin/custos')
    const { container } = render(<AdminApp />)
    const clinics = await screen.findByRole('region', { name: 'Clínicas' })
    const plan = within(clinics).getByRole('group', { name: 'Plano' })
    // Lume no plano Clínica; Aurora sem plano. Planos sem clínicas aparecem com zero.
    expect(within(plan).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Todos (2)',
      'Estúdio (0)',
      'Clínica (1)',
      'Casa (0)',
      'Sem plano (1)',
    ])
    await userEvent.click(within(plan).getByRole('button', { name: 'Sem plano (1)' }))
    expect(within(plan).getByRole('button', { name: 'Sem plano (1)' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(clinics).queryByRole('row', { name: /Espaço Lume/ })).toBeNull()
    expect(within(clinics).getByRole('row', { name: /Clínica Aurora/ })).toBeTruthy()
    expect(within(clinics).getByText(/^1 clínica de 2 com uso/)).toBeTruthy()
    // O custo do cartão continua o das duas clínicas (204,60 + 31,66).
    expect(screen.getByText('R$ 236,26', { selector: '.admin-stat b' })).toBeTruthy()
    await userEvent.click(within(plan).getByRole('button', { name: 'Casa (0)' }))
    expect(within(clinics).getByRole('status').textContent).toBe('Nenhuma clínica no plano Casa neste mês.')
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  it('Lançar fatura: só meses fechados, mostra o que vai às clínicas e envia o valor', async () => {
    const server: Server = { missing: false, previousEmpty: false, posts: [] }
    mount(server)
    window.history.replaceState(null, '', '/admin/custos/precos')
    const { baseElement } = render(<AdminApp />)
    const section = await screen.findByRole('region', { name: 'Fatura da Cloudflare' })
    expect(within(section).getByText(/Nenhuma fatura lançada/)).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Em vigor hoje' })).getByText('US$ 5,00')).toBeTruthy()
    await userEvent.click(within(section).getByRole('button', { name: 'Lançar fatura' }))
    const dialog = await screen.findByRole('dialog', { name: 'Lançar fatura da Cloudflare' })
    const month = within(dialog).getByRole('combobox', { name: 'Mês' }) as unknown as { value: string; options: ArrayLike<{ value: string }> }
    expect(month.value).toBe(PREVIOUS)
    expect(Array.from(month.options).map((o) => o.value)).not.toContain(CURRENT)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lançar fatura' }))
    expect(within(dialog).getByText('Escreva o valor da fatura em dólares.')).toBeTruthy()
    expect(server.posts).toEqual([])
    await userEvent.type(within(dialog).getByLabelText(/^Valor da fatura de/), '25')
    expect(within(dialog).getByRole('status').textContent).toMatch(/Vai para as clínicas: US\$ 20,00.*custo fixo da plataforma: US\$ 5,00/)
    await userEvent.type(within(dialog).getByLabelText('Referência (opcional)'), 'INV-1')
    const results = await axe.run(baseElement, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lançar fatura' }))
    await waitFor(() => expect(server.posts.length).toBe(1))
    expect(server.posts[0]).toEqual({
      url: '/api/platform/cloudflare-invoices',
      method: 'POST',
      body: { month: PREVIOUS, amountUsd: 25, reference: 'INV-1' },
    })
    expect(await screen.findByText(/^Fatura de .* lançada\.$/)).toBeTruthy()
  })
})
