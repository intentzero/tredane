/**
 * DEC-269 (passo 2) — tabela de preços com vigência e custo do modelo calculado na leitura.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync, type AsyncAdminDb } from '../db/admin/async-store'
import { createApp } from '../worker/app'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { createControllableClock } from '../db/clock'
import { insertAiUsageEvent } from '../ai/usage-store'
import type { AiUsageEvent } from '../ai/usage-meter'
import { zonedCivilToUtc, getTimeZoneOffsetMs } from '../clinic/scheduling/timezone'
import { CostRateError, RateBook, listCostRates, setCostRates, type CostMetric } from './rates'
import { computeAiCostMonth } from './ai-cost'

/** Linhas que as migrações semeiam (mensalidades, mínimo da Cloudflare) ficam fora das contagens. */
const notSeeded = (r: { actorClerkUserId: string }) => !r.actorClerkUserId.startsWith('agent:migration-')

const TZ = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12) => zonedCivilToUtc(TZ, y, m, d, h, 0, 0)
const NOV = { fromMs: at(2026, 11, 1, 0), toMs: at(2026, 12, 1, 0), offsetMs: getTimeZoneOffsetMs(TZ, at(2026, 11, 1, 0)) }

let seq = 0
const newId = () => `id_${++seq}`
const ACTOR = 'user_synth_superadmin'

async function set(
  db: AsyncAdminDb,
  validFrom: string,
  today: string,
  rates: Array<{ metric: CostMetric; model?: string; value: number }>,
  nowMs = 1,
) {
  return setCostRates(db, {
    actorClerkUserId: ACTOR,
    validFrom,
    today,
    nowMs,
    newId,
    rates: rates.map((r) => ({ ...r, model: r.model ?? '' })),
  })
}

const haiku = (input: number, output: number, write: number, read: number) => [
  { metric: 'ai_input' as const, model: 'claude-haiku-5-5', value: input },
  { metric: 'ai_output' as const, model: 'claude-haiku-5-5', value: output },
  { metric: 'ai_cache_write' as const, model: 'claude-haiku-5-5', value: write },
  { metric: 'ai_cache_read' as const, model: 'claude-haiku-5-5', value: read },
]

const usage = (over: Partial<AiUsageEvent>): AiUsageEvent => ({
  callId: `c_${++seq}`,
  occurredAt: at(2026, 11, 10),
  model: 'claude-haiku-5-5',
  purpose: 'exception',
  role: null,
  ok: true,
  inputTokens: 1_000_000,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  ...over,
})

function withDb<T>(fn: (db: AsyncAdminDb, sync: ReturnType<typeof bootAdminDb>['db']) => Promise<T>) {
  return async () => {
    const boot = bootAdminDb()
    try {
      await fn(asyncFromSync(boot.db), boot.db)
    } finally {
      boot.close()
    }
  }
}

describe('regra da data de início (DEC-269)', () => {
  it(
    'um preço nunca definido pode recuar («Definir preço»); depois disso, só hoje ou depois',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-12-11', haiku(1, 5, 1.25, 0.1))
      await expect(set(db, '2026-12-01', '2026-12-11', haiku(2, 5, 1.25, 0.1))).rejects.toMatchObject({
        code: 'date_in_past',
      })
      await expect(set(db, '2026-12-11', '2026-12-11', haiku(2, 5, 1.25, 0.1))).resolves.toHaveLength(4)
    }),
  )

  it(
    'data inválida ou a mais de um ano é recusada',
    withDb(async (db) => {
      await expect(set(db, '2026-02-30', '2026-12-11', [{ metric: 'fx_usd_brl', value: 5 }])).rejects.toBeInstanceOf(
        CostRateError,
      )
      await expect(set(db, '2028-01-01', '2026-12-11', [{ metric: 'fx_usd_brl', value: 5 }])).rejects.toMatchObject({
        code: 'date_too_far',
      })
    }),
  )

  it(
    'grava a mudança na auditoria central e nada se apaga',
    withDb(async (db) => {
      await set(db, '2026-12-11', '2026-12-11', [{ metric: 'fx_usd_brl', value: 5.4 }])
      await set(db, '2026-12-11', '2026-12-11', [{ metric: 'fx_usd_brl', value: 5.45 }], 2)
      const audit = await db.all<{ action: string; metadata_json: string }>(
        `SELECT action, metadata_json FROM central_audit_events WHERE action = 'cost_rate.set' ORDER BY occurred_at`,
      )
      expect(audit).toHaveLength(2)
      expect(JSON.parse(audit[1]!.metadata_json)).toMatchObject({ rates: [{ metric: 'fx_usd_brl', value: 5.45 }] })
      // A migração 0041 já traz os seis preços de referência dos planos.
      expect((await listCostRates(db)).filter(notSeeded)).toHaveLength(2)
    }),
  )
})

describe('RateBook (DEC-269)', () => {
  it(
    'vale a última data ≤ dia; no empate do mesmo dia vale a gravada por último',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'fx_usd_brl', value: 5 }], 1)
      await set(db, '2026-11-15', '2026-11-01', [{ metric: 'fx_usd_brl', value: 6 }], 2)
      await set(db, '2026-11-15', '2026-11-01', [{ metric: 'fx_usd_brl', value: 5.5 }], 3)
      const book = new RateBook(await listCostRates(db))
      expect(book.valueOn('fx_usd_brl', '', '2026-10-31')).toBeNull()
      expect(book.valueOn('fx_usd_brl', '', '2026-11-14')).toBe(5)
      expect(book.valueOn('fx_usd_brl', '', '2026-11-15')).toBe(5.5)
    }),
  )
})

describe('custo do modelo no mês (DEC-269)', () => {
  it(
    'custo por papel do pedido, com os mesmos preços do dia (ADR-0021; DEC-271 revista)',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-11-01', haiku(1, 5, 1.25, 0.1))
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'fx_usd_brl', value: 5 }])
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'remittance_tax', value: 0.1 }])
      // Classificador: 1M entrada = US$ 1. Redator: 200k saída = US$ 1, duas vezes. Linha antiga sem papel: US$ 1.
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({ role: 'classificador' }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({ role: 'redator', inputTokens: 0, outputTokens: 200_000 }))
      await insertAiUsageEvent(db, 'clinic-demo-b', 'clinic_do', usage({ role: 'redator', inputTokens: 0, outputTokens: 200_000 }))
      await insertAiUsageEvent(db, 'clinic-demo-b', 'clinic_do', usage({}))

      const cost = await computeAiCostMonth(db, new RateBook(await listCostRates(db)), NOV)
      expect(cost.roles).toEqual([
        { role: 'redator', calls: 2, usd: 2 },
        { role: 'classificador', calls: 1, usd: 1 },
        { role: 'desconhecido', calls: 1, usd: 1 },
      ])
      const a = cost.tenants.find((t) => t.tenantId === 'clinic-demo-a')!
      expect(a.roles).toEqual([
        { role: 'classificador', calls: 1, usd: 1 },
        { role: 'redator', calls: 1, usd: 1 },
      ])
      expect(cost.totals.usd).toBe(4)
    }),
  )

  it(
    'cada dia usa o preço e o câmbio em vigor nesse dia; os quatro tipos de token têm preço próprio',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-11-01', haiku(1, 5, 1.25, 0.1))
      await set(db, '2026-11-20', '2026-11-01', haiku(2, 5, 1.25, 0.1))
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'fx_usd_brl', value: 5 }])
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'remittance_tax', value: 0.1 }])

      // Dia 10: 1M entrada (US$ 1) + 1M leitura de cache (US$ 0,10). Dia 25: 1M entrada a US$ 2.
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({ occurredAt: at(2026, 11, 10), cacheReadTokens: 1_000_000 }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'clinic_do', usage({ occurredAt: at(2026, 11, 25) }))
      // Outra clínica: 200k de saída a US$ 5/M = US$ 1.
      await insertAiUsageEvent(db, 'clinic-demo-b', 'worker_queue', usage({ inputTokens: 0, outputTokens: 200_000 }))

      const cost = await computeAiCostMonth(db, new RateBook(await listCostRates(db)), NOV)
      expect(cost.complete).toBe(true)
      expect(cost.missing).toEqual([])
      const a = cost.tenants.find((t) => t.tenantId === 'clinic-demo-a')!
      expect(a).toMatchObject({ calls: 2, usd: 3.1, brl: 15.5, remittanceBrl: 1.55, complete: true })
      expect(a.models[0]?.tokens).toEqual({ ai_input: 2_000_000, ai_output: 0, ai_cache_write: 0, ai_cache_read: 1_000_000 })
      const b = cost.tenants.find((t) => t.tenantId === 'clinic-demo-b')!
      expect(b).toMatchObject({ usd: 1, brl: 5, remittanceBrl: 0.5 })
      expect(cost.totals).toEqual({ calls: 3, usd: 4.1, brl: 20.5, remittanceBrl: 2.05 })
    }),
  )

  it(
    'o dia é o de São Paulo: uso às 23h do dia 19 usa o preço do dia 19, não o do 20',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-11-01', haiku(1, 5, 1.25, 0.1))
      await set(db, '2026-11-20', '2026-11-01', haiku(2, 5, 1.25, 0.1))
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'fx_usd_brl', value: 5 }])
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'remittance_tax', value: 0 }])
      // 23h em São Paulo = 02h UTC do dia 20.
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({ occurredAt: at(2026, 11, 19, 23) }))
      const cost = await computeAiCostMonth(db, new RateBook(await listCostRates(db)), NOV)
      expect(cost.tenants[0]?.usd).toBe(1)
    }),
  )

  it(
    'uso sem preço não entra no custo, marca o primeiro dia em falta e deixa o mês incompleto',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'fx_usd_brl', value: 5 }])
      await set(db, '2026-11-01', '2026-11-01', [{ metric: 'remittance_tax', value: 0.1 }])
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({ occurredAt: at(2026, 11, 12) }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({ occurredAt: at(2026, 11, 5) }))
      const cost = await computeAiCostMonth(db, new RateBook(await listCostRates(db)), NOV)
      expect(cost.complete).toBe(false)
      expect(cost.missing).toEqual([{ metric: 'ai_input', model: 'claude-haiku-5-5', firstDay: '2026-11-05' }])
      expect(cost.tenants[0]).toMatchObject({ calls: 2, usd: 0, brl: 0, complete: false })
    }),
  )

  it(
    'sem câmbio, o US$ conta e os reais ficam em falta',
    withDb(async (db) => {
      await set(db, '2026-11-01', '2026-11-01', haiku(1, 5, 1.25, 0.1))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', usage({}))
      const cost = await computeAiCostMonth(db, new RateBook(await listCostRates(db)), NOV)
      expect(cost.tenants[0]).toMatchObject({ usd: 1, brl: 0, complete: false })
      expect(cost.missing).toEqual([{ metric: 'fx_usd_brl', model: null, firstDay: '2026-11-10' }])
    }),
  )
})

describe('rotas de preços e custo (DEC-269)', () => {
  const SUPER = 'user_synth_superadmin'
  const NOW = at(2026, 12, 11, 10)

  function testApp() {
    const boot = bootAdminDb()
    const clock = createControllableClock(NOW)
    const services: AuthServices = {
      sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
      authority: createSyntheticAuthorityReader(),
      adminDb: asyncFromSync(boot.db),
    }
    const app = createApp({ authServicesFactory: () => services, syncAdminDbFactory: () => boot.db, clockFactory: () => clock })
    const call = (user: string, path: string, body?: unknown) =>
      app.request(`http://localhost${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: synthAuthHeader(user),
          ...(body === undefined ? {} : { 'content-type': 'application/json', origin: 'http://localhost:5173' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    return { boot, call, db: asyncFromSync(boot.db) }
  }

  it('define preços e valores, mostra o que vale hoje e calcula o custo do mês', async () => {
    const t = testApp()
    try {
      await insertAiUsageEvent(t.db, 'clinic-demo-a', 'worker_queue', usage({ occurredAt: at(2026, 11, 10) }))

      const before = (await (await t.call(SUPER, '/api/platform/cost-rates')).json()) as {
        today: string
        models: Array<{ model: string; unpriced: boolean }>
      }
      expect(before.today).toBe('2026-12-11')
      expect(before.models).toEqual([expect.objectContaining({ model: 'claude-haiku-5-5', unpriced: true })])

      // «Definir preço»: recua a novembro porque nunca houve preço.
      const set1 = await t.call(SUPER, '/api/platform/cost-rates/models', {
        model: 'claude-haiku-5-5',
        validFrom: '2026-11-01',
        prices: { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
        source: 'tabela do provedor (exemplo)',
      })
      expect(set1.status).toBe(201)
      expect(
        (await t.call(SUPER, '/api/platform/cost-rates/values', { metric: 'fx_usd_brl', value: 5, validFrom: '2026-11-01' })).status,
      ).toBe(201)
      expect(
        (await t.call(SUPER, '/api/platform/cost-rates/values', { metric: 'remittance_tax', value: 0.1, validFrom: '2026-11-01' })).status,
      ).toBe(201)

      // Depois de haver preço, não recua.
      const back = await t.call(SUPER, '/api/platform/cost-rates/values', { metric: 'fx_usd_brl', value: 6, validFrom: '2026-12-01' })
      expect(back.status).toBe(400)
      expect(await back.json()).toMatchObject({ error: 'date_in_past' })
      expect(
        (await t.call(SUPER, '/api/platform/cost-rates/values', { metric: 'fx_usd_brl', value: -1, validFrom: '2026-12-11' })).status,
      ).toBe(400)
      expect(
        (await t.call(SUPER, '/api/platform/cost-rates/values', { metric: 'segredo', value: 1, validFrom: '2026-12-11' })).status,
      ).toBe(400)

      const rates = (await (await t.call(SUPER, '/api/platform/cost-rates')).json()) as {
        models: Array<{ prices: Record<string, { value: number; validFrom: string } | null>; unpriced: boolean }>
        platform: Record<string, { value: number } | null>
        history: Array<{ metric: string; actorClerkUserId: string }>
      }
      expect(rates.models[0]).toMatchObject({ unpriced: false, prices: { input: { value: 1, validFrom: '2026-11-01' } } })
      expect(rates.platform.fx_usd_brl).toMatchObject({ value: 5 })
      expect(rates.platform.internal_hour_brl).toBeNull()
      expect(rates.history.filter(notSeeded)).toHaveLength(6)

      const cost = (await (await t.call(SUPER, '/api/platform/ai-cost?month=2026-11')).json()) as Record<string, unknown>
      expect(cost).toMatchObject({
        month: '2026-11',
        closed: true,
        complete: true,
        totals: { calls: 1, usd: 1, brl: 5, remittanceBrl: 0.5 },
        clinicalAccess: false,
      })
      expect((await t.call(SUPER, '/api/platform/ai-cost?month=11-2026')).status).toBe(400)
    } finally {
      t.boot.close()
    }
  })

  it('quem não é superadmin não lê nem grava preços', async () => {
    const t = testApp()
    try {
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/cost-rates')).status)
      const post = await t.call('user_synth_owner_a', '/api/platform/cost-rates/values', {
        metric: 'fx_usd_brl',
        value: 5,
        validFrom: '2026-12-11',
      })
      expect([403, 404]).toContain(post.status)
      expect((await listCostRates(t.db)).filter(notSeeded)).toHaveLength(0)
    } finally {
      t.boot.close()
    }
  })
})
