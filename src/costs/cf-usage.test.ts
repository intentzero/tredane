/**
 * DEC-285 (fase 3) — uso da conta Cloudflare em US$ estimados e aviso sem corte.
 *
 * Prova da classe: qualquer contador da conta, em qualquer dia do mês, conta para o aviso assim que
 * passa a sua quota diária (a quota do mês inteiro não esconde um pico no dia 1); o mês até hoje
 * desconta a quota do mês; contador sem preço é dito, não somado a zero às escondidas; o aviso
 * repete no máximo uma vez por hora e nunca desliga nada.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { readAiGateDecision } from '../ai/switch'
import { createSimulatedEmailTransport } from '../email/simulated'
import {
  CF_ALERT_REPEAT_MS,
  CF_INCLUDED_MONTHLY,
  CF_PRICE_METRIC,
  CF_USAGE_METRICS,
  DEFAULT_CF_WARN_USD,
  cfWarnUsdFromEnv,
  estimateCfCost,
  fetchCfUsage,
  parseCfUsage,
  runCfWatch,
  type CfUsageByDay,
  type CfUsageFetch,
} from './cf-usage'
import { RateBook, listCostRates, type PlatformMetric } from './rates'

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0) // 12/12/2026, dezembro tem 31 dias
const TODAY = '2026-12-12'
let seq = 0
const newId = () => `cf_${++seq}`

/** Preços públicos semeados pela migração 0047. */
async function seededPrices() {
  const db = asyncFromSync(bootAdminDb().db)
  const book = new RateBook(await listCostRates(db))
  return { db, priceOf: (m: PlatformMetric, d: string) => book.valueOn(m, '', d) }
}

describe('parseCfUsage', () => {
  it('soma por dia os quatro conjuntos e converte CPU para ms e a atividade dos objetos para GB-s', () => {
    const r = parseCfUsage({
      data: {
        viewer: {
          accounts: [
            {
              workers: [
                { sum: { requests: 100, cpuTimeUs: 5_000 }, dimensions: { date: TODAY } },
                { sum: { requests: 50, cpuTimeUs: 1_000 }, dimensions: { date: TODAY } },
              ],
              doInvocations: [{ sum: { requests: 7 }, dimensions: { date: TODAY } }],
              doPeriodic: [{ sum: { activeTime: 8_000_000, rowsRead: 3, rowsWritten: 2 }, dimensions: { date: '2026-12-11' } }],
              d1: [{ sum: { rowsRead: 40, rowsWritten: 4 }, dimensions: { date: TODAY } }],
            },
          ],
        },
      },
      errors: null,
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.days.get(TODAY)).toEqual({ workers_requests: 150, workers_cpu_ms: 6, do_requests: 7, d1_rows_read: 40, d1_rows_written: 4 })
    // 8 s ativos a 128 MB = 1 GB-s.
    expect(r.days.get('2026-12-11')).toEqual({ do_gb_s: 1, do_rows_read: 3, do_rows_written: 2 })
  })

  it('um erro da API (campo inexistente, token sem permissão) vira falha com a mensagem', () => {
    const r = parseCfUsage({ data: null, errors: [{ message: 'unknown field "cpuTimeUs"' }] })
    expect(r).toEqual({ ok: false, error: 'unknown field "cpuTimeUs"' })
    expect(parseCfUsage({ data: { viewer: { accounts: [] } } }).ok).toBe(false)
  })

  it('fetchCfUsage manda o token no cabeçalho, nunca no corpo, e trata HTTP e rede como falha', async () => {
    const seen: Array<{ auth: string | null; body: string }> = []
    const ok = await fetchCfUsage({
      accountId: 'acc',
      token: 'tok_synth',
      fromDate: '2026-12-01',
      toDate: TODAY,
      fetchImpl: (async (_u: string, init: RequestInit) => {
        seen.push({ auth: new Headers(init.headers).get('authorization'), body: String(init.body) })
        return new Response(JSON.stringify({ data: { viewer: { accounts: [{}] } } }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(ok.ok).toBe(true)
    expect(seen[0]!.auth).toBe('Bearer tok_synth')
    expect(seen[0]!.body).not.toContain('tok_synth')
    expect(JSON.parse(seen[0]!.body).variables).toEqual({ account: 'acc', from: '2026-12-01', to: TODAY })

    const http = await fetchCfUsage({ accountId: 'a', token: 't', fromDate: TODAY, toDate: TODAY, fetchImpl: (async () => new Response('', { status: 403 })) as unknown as typeof fetch })
    expect(http).toEqual({ ok: false, error: 'API de Analytics respondeu 403' })
    const net = await fetchCfUsage({ accountId: 'a', token: 't', fromDate: TODAY, toDate: TODAY, fetchImpl: (async () => { throw new Error('offline') }) as unknown as typeof fetch })
    expect(net.ok).toBe(false)
  })
})

describe('estimateCfCost', () => {
  it('para cada contador: a quota diária absorve o uso normal e o pico conta logo, mesmo no dia 1', async () => {
    const { priceOf } = await seededPrices()
    for (const metric of CF_USAGE_METRICS) {
      const price = priceOf(CF_PRICE_METRIC[metric], TODAY)!
      expect(price).toBeGreaterThan(0)
      const daily = CF_INCLUDED_MONTHLY[metric] / 31
      // Dentro da quota diária: zero.
      const quiet: CfUsageByDay = new Map([[TODAY, { [metric]: daily * 0.9 }]])
      expect(estimateCfCost(quiet, TODAY, priceOf).todayOverQuotaUsd).toBe(0)
      // Dia 1 do mês com 3× a quota diária: conta o excesso, apesar de a quota do mês sobrar.
      const spike: CfUsageByDay = new Map([['2026-12-01', { [metric]: daily * 3 }]])
      const e = estimateCfCost(spike, '2026-12-01', priceOf)
      expect(e.todayOverQuotaUsd).toBeCloseTo(((daily * 2) * price) / 1_000_000, 9)
      expect(e.monthToDateUsd).toBe(0)
      expect(Object.keys(e.todayByMetric)).toEqual([metric])
    }
  })

  it('o mês até hoje desconta a quota do mês uma só vez e ignora dias de outro mês', async () => {
    const { priceOf } = await seededPrices()
    const days: CfUsageByDay = new Map([
      ['2026-11-30', { workers_requests: 50_000_000 }],
      ['2026-12-01', { workers_requests: 8_000_000 }],
      [TODAY, { workers_requests: 4_000_000 }],
    ])
    // 12M no mês − 10M incluídos = 2M × US$ 0,30.
    expect(estimateCfCost(days, TODAY, priceOf).monthToDateUsd).toBeCloseTo(0.6, 9)
  })

  it('contador com uso e sem preço fica listado e não soma', () => {
    const e = estimateCfCost(new Map([[TODAY, { do_gb_s: 1e9 }]]), TODAY, () => null)
    expect(e.todayOverQuotaUsd).toBe(0)
    expect(e.unpriced).toEqual(['do_gb_s'])
  })
})

describe('cfWarnUsdFromEnv', () => {
  it('ausente ou inválido = padrão provisório; inválido é assinalado', () => {
    expect(cfWarnUsdFromEnv(undefined)).toEqual({ warnUsd: DEFAULT_CF_WARN_USD, invalid: false })
    expect(cfWarnUsdFromEnv('2.5')).toEqual({ warnUsd: 2.5, invalid: false })
    expect(cfWarnUsdFromEnv('-1')).toEqual({ warnUsd: DEFAULT_CF_WARN_USD, invalid: true })
    expect(cfWarnUsdFromEnv('abc').invalid).toBe(true)
  })
})

describe('runCfWatch', () => {
  /** 60M de pedidos aos Workers hoje: (60M − 10M/31) × US$ 0,30 ≈ US$ 17,90. */
  const spike = (): CfUsageFetch => ({
    ok: true,
    days: new Map([
      ['2026-12-01', { workers_requests: 1_000 }],
      [TODAY, { workers_requests: 60_000_000, d1_rows_read: 10 }],
    ]),
  })

  it('grava o uso do mês, avisa por e-mail e auditoria acima do limite, sem desligar nada', async () => {
    const { db } = await seededPrices()
    const email = createSimulatedEmailTransport()
    const out = await runCfWatch({ db, nowMs: NOW, warnUsd: 5, fetchUsage: async () => spike(), email, toEmails: ['ops@example.test'], appBaseUrl: 'https://app.example.test', newId })
    expect(out.ok && out.alerted && out.emailed).toBe('sent')
    const rows = await db.all<{ day: string; metric: string; quantity: number }>('SELECT day, metric, quantity FROM platform_usage_daily ORDER BY day, metric')
    expect(rows).toEqual([
      { day: '2026-12-01', metric: 'workers_requests', quantity: 1_000 },
      { day: TODAY, metric: 'd1_rows_read', quantity: 10 },
      { day: TODAY, metric: 'workers_requests', quantity: 60_000_000 },
    ])
    const audit = await db.all<{ actor_clerk_user_id: string; metadata_json: string }>(
      `SELECT actor_clerk_user_id, metadata_json FROM central_audit_events WHERE action = 'cf_spend.alert'`,
    )
    expect(audit).toHaveLength(1)
    expect(audit[0]!.actor_clerk_user_id).toBe('system:cf-watch')
    expect(JSON.parse(audit[0]!.metadata_json).emailed).toBe('sent')
    const msg = email.mailbox[0]
    const text = msg?.template === 'ai_spend_alert' ? msg.text : ''
    expect(msg?.subject).toContain('Uso da Cloudflare acima do normal')
    expect(text).toContain('Pedidos aos Workers')
    expect(text).toContain('não é a fatura')
    // Nada desligado.
    expect((await readAiGateDecision(db, 'qualquer')).allowed).toBe(true)
  })

  it('repete no máximo uma vez por hora; abaixo do limite não avisa; regravar o mesmo dia atualiza', async () => {
    const { db } = await seededPrices()
    const base = { db, warnUsd: 5, email: null, toEmails: [], appBaseUrl: 'https://app.example.test', newId }
    expect((await runCfWatch({ ...base, nowMs: NOW, fetchUsage: async () => spike() })).ok).toBe(true)
    const again = await runCfWatch({ ...base, nowMs: NOW + 10 * 60_000, fetchUsage: async () => spike() })
    expect(again.ok && again.alerted).toBe(false)
    const later = await runCfWatch({ ...base, nowMs: NOW + CF_ALERT_REPEAT_MS + 1, fetchUsage: async () => spike() })
    expect(later.ok && later.alerted && later.emailed).toBe('no_recipient')
    const quiet = await runCfWatch({
      ...base,
      nowMs: NOW + 2 * CF_ALERT_REPEAT_MS + 2,
      fetchUsage: async () => ({ ok: true, days: new Map([[TODAY, { workers_requests: 100 }]]) }),
    })
    expect(quiet.ok && quiet.alerted).toBe(false)
    const row = await db.get<{ quantity: number }>(`SELECT quantity FROM platform_usage_daily WHERE day = ? AND metric = 'workers_requests'`, TODAY)
    expect(row?.quantity).toBe(100)
  })

  it('falha da API não grava nem avisa', async () => {
    const { db } = await seededPrices()
    const out = await runCfWatch({ db, nowMs: NOW, warnUsd: 5, fetchUsage: async () => ({ ok: false, error: 'API de Analytics respondeu 403' }), email: null, toEmails: [], appBaseUrl: 'https://app.example.test', newId })
    expect(out).toEqual({ ok: false, error: 'API de Analytics respondeu 403' })
    expect(await db.get('SELECT 1 FROM platform_usage_daily')).toBeFalsy()
    expect(await db.get(`SELECT 1 FROM central_audit_events WHERE action = 'cf_spend.alert'`)).toBeFalsy()
  })
})
