/**
 * DEC-269, passo 6 (Q-PA-07, 12/12/2026): fatura da Cloudflare menos o mínimo da conta,
 * repartida pelas mensagens de cada clínica no mês; o mínimo fica como custo fixo da plataforma.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createApp } from '../worker/app'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { createControllableClock } from '../db/clock'
import { zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { refreshTenantHealth } from '../ops/health-summary'
import { usageMonthWindows } from '../ops/usage-months'
import { CostRateError, RateBook, type CostRateRow } from './rates'
import { computeInfraMonth, validateInvoiceInput, type CloudflareInvoice } from './infra-cost'

const TZ = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12) => zonedCivilToUtc(TZ, y, m, d, h, 0, 0)

let seq = 0
const rate = (metric: CostRateRow['metric'], value: number, validFrom = '2026-10-01'): CostRateRow => ({
  id: `r_${++seq}`,
  metric,
  model: '',
  valueMicros: Math.round(value * 1_000_000),
  validFrom,
  source: null,
  createdAt: seq,
  actorClerkUserId: 'agent:test',
})
const invoice = (amountUsd: number): CloudflareInvoice => ({
  id: 'inv_1',
  month: '2026-11',
  amountUsd,
  reference: null,
  createdAt: 1,
  actorClerkUserId: 'user_synth_superadmin',
})
const BOOK = new RateBook([rate('cf_minimum_usd', 5), rate('fx_usd_brl', 5.5), rate('remittance_tax', 0.15)])
const MESSAGES = [
  { tenantId: 'clinic-a', messages: 300 },
  { tenantId: 'clinic-b', messages: 100 },
]

describe('meses contados pelo resumo de saúde', () => {
  it('o mês corrente e o anterior, com as fronteiras de São Paulo', () => {
    expect(usageMonthWindows(at(2026, 12, 12))).toEqual([
      { month: '2026-11', fromMs: at(2026, 11, 1, 0), toMs: at(2026, 12, 1, 0) },
      { month: '2026-12', fromMs: at(2026, 12, 1, 0), toMs: at(2027, 1, 1, 0) },
    ])
    // 00:30 de 1 de janeiro em São Paulo já é janeiro, embora em UTC também o seja só desde as 03:00.
    expect(usageMonthWindows(at(2027, 1, 1, 0) + 30 * 60_000).map((w) => w.month)).toEqual(['2026-12', '2027-01'])
  })
})

describe('rateio da infra', () => {
  it('sem fatura a infra fica por medir, mas as mensagens do mês já se veem', () => {
    const out = computeInfraMonth(BOOK, { lastDay: '2026-11-30', invoice: null, messages: MESSAGES })
    expect(out).toMatchObject({ invoice: null, messagesTotal: 400, tenants: [], fixed: null, complete: false })
  })

  it('tira o mínimo da conta e reparte o resto pelas mensagens, com câmbio e remessa do último dia', () => {
    const out = computeInfraMonth(BOOK, { lastDay: '2026-11-30', invoice: invoice(25), messages: MESSAGES })
    expect(out.sharedUsd).toBe(20)
    expect(out.tenants).toEqual([
      { tenantId: 'clinic-a', messages: 300, usd: 15, brl: 82.5, remittanceBrl: 12.38 },
      { tenantId: 'clinic-b', messages: 100, usd: 5, brl: 27.5, remittanceBrl: 4.13 },
    ])
    expect(out.fixed).toEqual({ usd: 5, brl: 27.5, remittanceBrl: 4.13 })
    expect(out.complete).toBe(true)
  })

  it('clínica de teste: a parte dela sai das clínicas e vai para a plataforma; as reais pagam o mesmo', () => {
    const out = computeInfraMonth(BOOK, {
      lastDay: '2026-11-30',
      invoice: invoice(25),
      messages: MESSAGES,
      testTenantIds: ['clinic-b'],
    })
    // A parte da clínica real não muda com a marca: continua 15 de 20, pelas suas mensagens.
    expect(out.tenants).toEqual([{ tenantId: 'clinic-a', messages: 300, usd: 15, brl: 82.5, remittanceBrl: 12.38 }])
    expect(out.test).toEqual({ messages: 100, usd: 5, brl: 27.5, remittanceBrl: 4.13 })
    expect(out.testTenantIds).toEqual(['clinic-b'])
    expect(out.messagesTotal).toBe(400)
    // Sem fatura: as marcas seguem na resposta, para a tela pôr as clínicas de teste à parte.
    const none = computeInfraMonth(BOOK, { lastDay: '2026-11-30', invoice: null, messages: MESSAGES, testTenantIds: ['clinic-b'] })
    expect(none).toMatchObject({ test: null, testTenantIds: ['clinic-b'], tenants: [] })
  })

  it('uma fatura abaixo do mínimo fica toda como custo fixo; sem mensagens, a fatura toda vai para a plataforma', () => {
    const small = computeInfraMonth(BOOK, { lastDay: '2026-11-30', invoice: invoice(3), messages: MESSAGES })
    expect(small.sharedUsd).toBe(0)
    expect(small.fixed?.usd).toBe(3)
    expect(small.tenants.map((t) => t.usd)).toEqual([0, 0])
    const empty = computeInfraMonth(BOOK, { lastDay: '2026-11-30', invoice: invoice(25), messages: [] })
    expect(empty).toMatchObject({ tenants: [], sharedUsd: 0, noMessages: true, complete: true })
    // A fatura toda (US$ 25) fica como custo fixo, ao câmbio (5,5) e com a remessa (15 %) do BOOK.
    expect(empty.fixed).toEqual({ usd: 25, brl: 137.5, remittanceBrl: 20.63 })
    expect(small.noMessages).toBe(false)
  })

  it('sem o mínimo na tabela nada se reparte; sem câmbio ou remessa o mês fica incompleto', () => {
    const noMin = computeInfraMonth(new RateBook([rate('fx_usd_brl', 5.5), rate('remittance_tax', 0.15)]), {
      lastDay: '2026-11-30',
      invoice: invoice(25),
      messages: MESSAGES,
    })
    expect(noMin.tenants).toEqual([])
    expect(noMin.missing).toEqual([{ metric: 'cf_minimum_usd', model: null, firstDay: '2026-11-30' }])
    const noFx = computeInfraMonth(new RateBook([rate('cf_minimum_usd', 5)]), {
      lastDay: '2026-11-30',
      invoice: invoice(25),
      messages: MESSAGES,
    })
    expect(noFx.missing.map((m) => m.metric)).toEqual(['fx_usd_brl', 'remittance_tax'])
    expect(noFx.complete).toBe(false)
  })

  it('a fatura só se lança num mês fechado, com valor e referência curta', () => {
    const code = (body: unknown) => {
      try {
        validateInvoiceInput(body, '2026-12-12')
        return 'ok'
      } catch (err) {
        return err instanceof CostRateError ? err.code : 'other'
      }
    }
    expect(validateInvoiceInput({ month: '2026-11', amountUsd: 12.4, reference: ' INV-1 ' }, '2026-12-12')).toEqual({
      month: '2026-11',
      amountUsd: 12.4,
      reference: 'INV-1',
    })
    expect(code({ month: '2026-12', amountUsd: 10 })).toBe('month_open')
    expect(code({ month: '2026-13', amountUsd: 10 })).toBe('invalid_month')
    expect(code({ month: '2026-11', amountUsd: 0 })).toBe('invalid_amount')
    expect(code({ month: '2026-11', amountUsd: 10, reference: 'a\nb' })).toBe('invalid_reference')
  })
})

describe('mensagens por mês no resumo de saúde', () => {
  it('regrava o mês corrente e o anterior a cada leitura', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      const read = (nov: number, dec: number) => async () => ({
        tenantId: 'clinic-demo-a',
        messagesByMonth: [
          { month: '2026-11', messages: nov },
          { month: '2026-12', messages: dec },
        ],
      })
      await refreshTenantHealth(db, 'clinic-demo-a', read(120, 4), at(2026, 12, 1))
      await refreshTenantHealth(db, 'clinic-demo-a', read(121, 9), at(2026, 12, 2))
      expect(
        await db.all(`SELECT month, quantity FROM tenant_usage_monthly WHERE tenant_id = 'clinic-demo-a' ORDER BY month`),
      ).toEqual([
        { month: '2026-11', quantity: 121 },
        { month: '2026-12', quantity: 9 },
      ])
    } finally {
      boot.close()
    }
  })
})

describe('rotas da infra (DEC-269, passo 6)', () => {
  const SUPER = 'user_synth_superadmin'
  const NOW = at(2026, 12, 12, 10)

  function testApp() {
    const boot = bootAdminDb()
    const clock = createControllableClock(NOW)
    const services: AuthServices = {
      sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
      authority: createSyntheticAuthorityReader(),
      adminDb: asyncFromSync(boot.db),
    }
    const app = createApp({ authServicesFactory: () => services, syncAdminDbFactory: () => boot.db, clockFactory: () => clock })
    const call = (user: string, path: string, method = 'GET', body?: unknown) =>
      app.request(`http://localhost${path}`, {
        method,
        headers: {
          Authorization: synthAuthHeader(user),
          ...(method === 'GET' ? {} : { 'content-type': 'application/json', origin: 'http://localhost:5173' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    return { boot, call, db: asyncFromSync(boot.db) }
  }

  it('lança a fatura, reparte pelas mensagens e substitui ao lançar de novo', async () => {
    const t = testApp()
    try {
      for (const [metric, value] of [
        ['fx_usd_brl', 5.5],
        ['remittance_tax', 0.15],
      ] as const) {
        expect((await t.call(SUPER, '/api/platform/cost-rates/values', 'POST', { metric, value, validFrom: '2026-11-01' })).status).toBe(201)
      }
      await t.db.run(
        `INSERT INTO tenant_usage_monthly (tenant_id, month, metric, quantity, read_at) VALUES
           ('clinic-demo-a', '2026-11', 'messages', 300, 0), ('clinic-demo-b', '2026-11', 'messages', 100, 0)`,
      )

      const rates = (await (await t.call(SUPER, '/api/platform/cost-rates')).json()) as {
        platform: Record<string, { value: number } | null>
        invoices: unknown[]
      }
      expect(rates.platform.cf_minimum_usd?.value).toBe(5)
      expect(rates.invoices).toEqual([])

      const before = (await (await t.call(SUPER, '/api/platform/infra-cost?month=2026-11')).json()) as { invoice: null; messagesTotal: number }
      expect(before).toMatchObject({ invoice: null, messagesTotal: 400, closed: true })

      const open = await t.call(SUPER, '/api/platform/cloudflare-invoices', 'POST', { month: '2026-12', amountUsd: 20 })
      expect(await open.json()).toMatchObject({ error: 'month_open' })
      expect((await t.call(SUPER, '/api/platform/cloudflare-invoices', 'POST', { month: '2026-11', amountUsd: 21 })).status).toBe(201)
      expect(
        (await t.call(SUPER, '/api/platform/cloudflare-invoices', 'POST', { month: '2026-11', amountUsd: 25, reference: 'INV-2026-11' })).status,
      ).toBe(201)

      const nov = (await (await t.call(SUPER, '/api/platform/infra-cost?month=2026-11')).json()) as {
        invoice: { amountUsd: number; reference: string }
        tenants: Array<{ tenantId: string; brl: number; remittanceBrl: number }>
        fixed: { brl: number }
      }
      expect(nov.invoice).toMatchObject({ amountUsd: 25, reference: 'INV-2026-11' })
      expect(nov.tenants.map((x) => [x.tenantId, x.brl, x.remittanceBrl])).toEqual([
        ['clinic-demo-a', 82.5, 12.38],
        ['clinic-demo-b', 27.5, 4.13],
      ])
      expect(nov.fixed.brl).toBe(27.5)

      const after = (await (await t.call(SUPER, '/api/platform/cost-rates')).json()) as { invoices: Array<{ amountUsd: number }> }
      expect(after.invoices.map((i) => i.amountUsd)).toEqual([25, 21])

      const audit = await t.db.all<{ action: string; tenant_id: string | null; metadata_json: string }>(
        `SELECT action, tenant_id, metadata_json FROM central_audit_events WHERE action = 'cost_invoice.set' ORDER BY occurred_at, rowid`,
      )
      expect(audit).toHaveLength(2)
      expect(audit[1]!.tenant_id).toBeNull()
      expect(JSON.parse(audit[1]!.metadata_json)).toEqual({
        month: '2026-11',
        after: { amountUsd: 25, reference: 'INV-2026-11' },
        before: { amountUsd: 21, reference: null },
      })
    } finally {
      t.boot.close()
    }
  })

  it('marca de clínica de teste: só o superadmin muda, audita a mudança e a infra põe-na à parte', async () => {
    const t = testApp()
    try {
      const plan = async () => (await (await t.call(SUPER, '/api/platform/tenants/clinic-demo-b/plan')).json()) as { testClinic: boolean }
      expect((await plan()).testClinic).toBe(false)
      const bad = await t.call(SUPER, '/api/platform/tenants/clinic-demo-b/test-clinic', 'POST', { isTest: 'sim' })
      expect(bad.status).toBe(400)
      const owner = await t.call('user_synth_owner_a', '/api/platform/tenants/clinic-demo-b/test-clinic', 'POST', { isTest: true })
      expect([403, 404]).toContain(owner.status)
      const missing = await t.call(SUPER, '/api/platform/tenants/nao-existe/test-clinic', 'POST', { isTest: true })
      expect(missing.status).toBe(404)

      const on = await t.call(SUPER, '/api/platform/tenants/clinic-demo-b/test-clinic', 'POST', { isTest: true })
      expect(await on.json()).toEqual({ isTest: true, changed: true })
      const again = await t.call(SUPER, '/api/platform/tenants/clinic-demo-b/test-clinic', 'POST', { isTest: true })
      expect(await again.json()).toEqual({ isTest: true, changed: false })
      expect((await plan()).testClinic).toBe(true)

      const audit = await t.db.all<{ tenant_id: string; metadata_json: string }>(
        `SELECT tenant_id, metadata_json FROM central_audit_events WHERE action = 'tenant.test_clinic.set'`,
      )
      expect(audit).toEqual([{ tenant_id: 'clinic-demo-b', metadata_json: JSON.stringify({ before: false, after: true }) }])

      for (const [metric, value] of [
        ['fx_usd_brl', 5.5],
        ['remittance_tax', 0.15],
      ] as const) {
        await t.call(SUPER, '/api/platform/cost-rates/values', 'POST', { metric, value, validFrom: '2026-11-01' })
      }
      await t.db.run(
        `INSERT INTO tenant_usage_monthly (tenant_id, month, metric, quantity, read_at) VALUES
           ('clinic-demo-a', '2026-11', 'messages', 300, 0), ('clinic-demo-b', '2026-11', 'messages', 100, 0)`,
      )
      await t.call(SUPER, '/api/platform/cloudflare-invoices', 'POST', { month: '2026-11', amountUsd: 25 })
      const nov = (await (await t.call(SUPER, '/api/platform/infra-cost?month=2026-11')).json()) as {
        tenants: Array<{ tenantId: string }>
        test: { brl: number }
        testTenantIds: string[]
      }
      expect(nov.tenants.map((x) => x.tenantId)).toEqual(['clinic-demo-a'])
      expect(nov.test.brl).toBe(27.5)
      expect(nov.testTenantIds).toEqual(['clinic-demo-b'])
    } finally {
      t.boot.close()
    }
  })

  it('quem não é superadmin não lê a infra nem lança a fatura', async () => {
    const t = testApp()
    try {
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/infra-cost?month=2026-11')).status)
      const post = await t.call('user_synth_owner_a', '/api/platform/cloudflare-invoices', 'POST', { month: '2026-11', amountUsd: 10 })
      expect([403, 404]).toContain(post.status)
      expect(await t.db.all(`SELECT id FROM cloudflare_invoices`)).toHaveLength(0)
    } finally {
      t.boot.close()
    }
  })
})
