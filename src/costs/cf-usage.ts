/**
 * Uso da conta Cloudflare em US$ estimados (DEC-285, fase 3). Corre no cron de 10 minutos.
 *
 * Decisões do Paulo de 12/12/2026: medir em US$ estimados com os preços públicos guardados em
 * Preços e câmbio («US$ estimados»); passar do limite só avisa, nada é cortado («Só avisar»); o
 * limite começa provisório e alto até haver uma semana de dados («Medir uma semana antes»).
 *
 * A estimativa não é a fatura: a API de Analytics conta todo o tráfego, também o que a Cloudflare
 * não cobra, e o ciclo de faturação pode não começar no dia 1. A conta inteira entra (staging e
 * produção partilham a conta, e a fatura também).
 *
 * Duas leituras:
 * - **Hoje acima do incluído**: o uso do dia (UTC) menos a quota mensal do plano repartida pelos
 *   dias do mês. É o que avisa: um pico conta logo, mesmo no início do mês, quando a quota do mês
 *   inteiro ainda o esconderia.
 * - **Mês até hoje**: o uso acumulado menos a quota do mês, como a fatura o calcularia.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { EmailTransport } from '../email/types'
import { emitOpsAlert } from '../ops/alerts'
import { deliverToRecipients } from './alert-recipients'
import { RateBook, listCostRates, type PlatformMetric } from './rates'
import { defaultFetch } from '../worker/default-fetch'

export const CF_USAGE_METRICS = [
  'workers_requests',
  'workers_cpu_ms',
  'do_requests',
  'do_gb_s',
  'd1_rows_read',
  'd1_rows_written',
  'do_rows_read',
  'do_rows_written',
] as const
export type CfUsageMetric = (typeof CF_USAGE_METRICS)[number]

/** Preço de cada contador na tabela de preços, em US$ por milhão de unidades. */
export const CF_PRICE_METRIC: Record<CfUsageMetric, PlatformMetric> = {
  workers_requests: 'cf_workers_requests_usd',
  workers_cpu_ms: 'cf_workers_cpu_usd',
  do_requests: 'cf_do_requests_usd',
  do_gb_s: 'cf_do_duration_usd',
  d1_rows_read: 'cf_rows_read_usd',
  d1_rows_written: 'cf_rows_written_usd',
  do_rows_read: 'cf_rows_read_usd',
  do_rows_written: 'cf_rows_written_usd',
}

/**
 * Quota mensal incluída no plano Workers Paid (documentação da Cloudflare, conferida a 12/12/2026).
 * D1 e SQLite dos Durable Objects têm cada um a sua.
 */
export const CF_INCLUDED_MONTHLY: Readonly<Record<CfUsageMetric, number>> = Object.freeze({
  workers_requests: 10_000_000,
  workers_cpu_ms: 30_000_000,
  do_requests: 1_000_000,
  do_gb_s: 400_000,
  d1_rows_read: 25_000_000_000,
  d1_rows_written: 50_000_000,
  do_rows_read: 25_000_000_000,
  do_rows_written: 50_000_000,
})

/** A Cloudflare conta a duração de um Durable Object a 128 MB. */
const DO_MEMORY_GB = 128 / 1024

export const CF_USAGE_LABEL: Record<CfUsageMetric, string> = {
  workers_requests: 'Pedidos aos Workers',
  workers_cpu_ms: 'CPU dos Workers (ms)',
  do_requests: 'Pedidos aos Durable Objects',
  do_gb_s: 'Duração dos Durable Objects (GB-s)',
  d1_rows_read: 'D1: linhas lidas',
  d1_rows_written: 'D1: linhas escritas',
  do_rows_read: 'Durable Objects: linhas lidas',
  do_rows_written: 'Durable Objects: linhas escritas',
}

/** Limite provisório (Paulo, 12/12/2026: alto até haver uma semana de dados). */
export const DEFAULT_CF_WARN_USD = 5
export const CF_WATCH_ACTOR = 'system:cf-watch'
export const CF_ALERT_REPEAT_MS = 60 * 60 * 1000
const CF_SCOPE = 'cloudflare'

export type CfDayUsage = Partial<Record<CfUsageMetric, number>>
/** Dia UTC `AAAA-MM-DD` → contadores. */
export type CfUsageByDay = Map<string, CfDayUsage>

export type CfUsageFetch =
  | { ok: true; days: CfUsageByDay }
  | { ok: false; error: string }

// --- Leitura da API de Analytics ----------------------------------------------------------------

/**
 * Uma consulta para os quatro conjuntos de dados, agrupados por dia. Nomes dos campos tirados da
 * documentação da Cloudflare; o primeiro uso com o token confirma-os (um campo errado vem como
 * erro da API e fica no log `ops.cf_watch`).
 */
export const CF_USAGE_QUERY = `query TredaneUsage($account: string!, $from: Date!, $to: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      workers: workersInvocationsAdaptive(limit: 10000, filter: { date_geq: $from, date_leq: $to }) {
        sum { requests cpuTimeUs }
        dimensions { date }
      }
      doInvocations: durableObjectsInvocationsAdaptiveGroups(limit: 10000, filter: { date_geq: $from, date_leq: $to }) {
        sum { requests }
        dimensions { date }
      }
      doPeriodic: durableObjectsPeriodicGroups(limit: 10000, filter: { date_geq: $from, date_leq: $to }) {
        sum { activeTime rowsRead rowsWritten }
        dimensions { date }
      }
      d1: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: $from, date_leq: $to }) {
        sum { rowsRead rowsWritten }
        dimensions { date }
      }
    }
  }
}`

type Row = { sum?: Record<string, number | null>; dimensions?: { date?: string } }

function add(days: CfUsageByDay, date: string | undefined, metric: CfUsageMetric, v: number | null | undefined) {
  if (!date || typeof v !== 'number' || !Number.isFinite(v) || v < 0) return
  const day = days.get(date) ?? {}
  day[metric] = (day[metric] ?? 0) + v
  days.set(date, day)
}

/** Converte a resposta da API em contadores por dia (puro, testado à parte). */
export function parseCfUsage(body: unknown): CfUsageFetch {
  const b = body as { data?: { viewer?: { accounts?: Array<Record<string, Row[] | undefined>> } }; errors?: Array<{ message?: string }> | null }
  if (b?.errors && b.errors.length > 0) {
    return { ok: false, error: b.errors.map((e) => e.message ?? 'erro').join('; ').slice(0, 500) }
  }
  const acc = b?.data?.viewer?.accounts?.[0]
  if (!acc) return { ok: false, error: 'Resposta sem a conta (id da conta ou permissão do token).' }
  const days: CfUsageByDay = new Map()
  for (const r of acc.workers ?? []) {
    add(days, r.dimensions?.date, 'workers_requests', r.sum?.requests)
    const us = r.sum?.cpuTimeUs
    add(days, r.dimensions?.date, 'workers_cpu_ms', typeof us === 'number' ? us / 1000 : null)
  }
  for (const r of acc.doInvocations ?? []) add(days, r.dimensions?.date, 'do_requests', r.sum?.requests)
  for (const r of acc.doPeriodic ?? []) {
    const us = r.sum?.activeTime
    add(days, r.dimensions?.date, 'do_gb_s', typeof us === 'number' ? (us / 1_000_000) * DO_MEMORY_GB : null)
    add(days, r.dimensions?.date, 'do_rows_read', r.sum?.rowsRead)
    add(days, r.dimensions?.date, 'do_rows_written', r.sum?.rowsWritten)
  }
  for (const r of acc.d1 ?? []) {
    add(days, r.dimensions?.date, 'd1_rows_read', r.sum?.rowsRead)
    add(days, r.dimensions?.date, 'd1_rows_written', r.sum?.rowsWritten)
  }
  return { ok: true, days }
}

export async function fetchCfUsage(opts: {
  accountId: string
  token: string
  fromDate: string
  toDate: string
  fetchImpl?: typeof fetch
}): Promise<CfUsageFetch> {
  const f = opts.fetchImpl ?? defaultFetch
  let res: Response
  try {
    res = await f('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        query: CF_USAGE_QUERY,
        variables: { account: opts.accountId, from: opts.fromDate, to: opts.toDate },
      }),
    })
  } catch (err) {
    return { ok: false, error: `Sem resposta da API: ${err instanceof Error ? err.message : 'erro'}` }
  }
  if (!res.ok) return { ok: false, error: `API de Analytics respondeu ${res.status}` }
  try {
    return parseCfUsage(await res.json())
  } catch {
    return { ok: false, error: 'Resposta da API não é JSON.' }
  }
}

// --- Estimativa ---------------------------------------------------------------------------------

export type CfEstimate = {
  day: string
  /** US$ de hoje acima da quota diária (quota do mês ÷ dias do mês). */
  todayOverQuotaUsd: number
  /** US$ do mês até hoje acima da quota do mês. */
  monthToDateUsd: number
  /** Contador → US$ de hoje acima da quota diária; os maiores explicam o aviso. */
  todayByMetric: Partial<Record<CfUsageMetric, number>>
  /** Contadores com uso e sem preço na tabela: o valor acima fica por baixo. */
  unpriced: CfUsageMetric[]
}

const daysInMonthUtc = (day: string) => {
  const [y, m] = day.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** Puro: contadores do mês → US$ estimados de hoje e do mês, com os preços em vigor. */
export function estimateCfCost(days: CfUsageByDay, today: string, priceOf: (metric: PlatformMetric, day: string) => number | null): CfEstimate {
  const month = today.slice(0, 7)
  const perDay = daysInMonthUtc(today)
  const todayUse = days.get(today) ?? {}
  const unpriced = new Set<CfUsageMetric>()
  const todayByMetric: Partial<Record<CfUsageMetric, number>> = {}
  let todayOverQuotaUsd = 0
  let monthToDateUsd = 0
  for (const metric of CF_USAGE_METRICS) {
    const price = priceOf(CF_PRICE_METRIC[metric], today)
    let monthQty = 0
    for (const [d, u] of days) if (d.startsWith(month) && d <= today) monthQty += u[metric] ?? 0
    const q = todayUse[metric] ?? 0
    if (price == null) {
      if (monthQty > 0) unpriced.add(metric)
      continue
    }
    const included = CF_INCLUDED_MONTHLY[metric]
    const todayUsd = (Math.max(0, q - included / perDay) * price) / 1_000_000
    if (todayUsd > 0) todayByMetric[metric] = todayUsd
    todayOverQuotaUsd += todayUsd
    monthToDateUsd += (Math.max(0, monthQty - included) * price) / 1_000_000
  }
  return { day: today, todayOverQuotaUsd, monthToDateUsd, todayByMetric, unpriced: [...unpriced] }
}

// --- Vigia --------------------------------------------------------------------------------------

export function cfWarnUsdFromEnv(raw: string | undefined): { warnUsd: number; invalid: boolean } {
  if (raw == null || raw.trim() === '') return { warnUsd: DEFAULT_CF_WARN_USD, invalid: false }
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? { warnUsd: n, invalid: false } : { warnUsd: DEFAULT_CF_WARN_USD, invalid: true }
}

export type CfWatchDeps = {
  db: AsyncAdminDb
  nowMs: number
  warnUsd: number
  fetchUsage: (fromDate: string, toDate: string) => Promise<CfUsageFetch>
  email: EmailTransport | null
  /** Destinatários dos avisos (lista da Platform Admin); vazia, só log e auditoria. */
  toEmails: string[]
  appBaseUrl: string
  newId: () => string
}

export type CfWatchOutcome =
  | { ok: false; error: string }
  | { ok: true; estimate: CfEstimate; alerted: boolean; emailed: 'sent' | 'failed' | 'no_recipient' | null }

const fmtUsd = (v: number) => `US$ ${v.toFixed(2).replace('.', ',')}`
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

async function alreadyAlerted(db: AsyncAdminDb, sinceMs: number): Promise<boolean> {
  const row = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'cf_spend.alert' AND object_id = ? AND occurred_at > ?`,
    CF_SCOPE,
    sinceMs,
  )
  return Number(row?.n ?? 0) > 0
}

export async function runCfWatch(deps: CfWatchDeps): Promise<CfWatchOutcome> {
  const { db, nowMs } = deps
  const today = utcDay(nowMs)
  const fetched = await deps.fetchUsage(`${today.slice(0, 7)}-01`, today)
  if (!fetched.ok) return fetched

  for (const [day, usage] of fetched.days) {
    if (day.slice(0, 7) !== today.slice(0, 7) || day > today) continue
    for (const metric of CF_USAGE_METRICS) {
      const q = usage[metric]
      if (q == null) continue
      await db.run(
        `INSERT INTO platform_usage_daily (day, metric, quantity, read_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(day, metric) DO UPDATE SET quantity = excluded.quantity, read_at = excluded.read_at`,
        day,
        metric,
        q,
        nowMs,
      )
    }
  }

  const book = new RateBook(await listCostRates(db))
  const estimate = estimateCfCost(fetched.days, today, (metric, day) => book.valueOn(metric, '', day))
  if (estimate.todayOverQuotaUsd < deps.warnUsd) return { ok: true, estimate, alerted: false, emailed: null }
  if (await alreadyAlerted(db, nowMs - CF_ALERT_REPEAT_MS)) return { ok: true, estimate, alerted: false, emailed: null }

  const top = (Object.entries(estimate.todayByMetric) as Array<[CfUsageMetric, number]>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
  const reasons = [
    `${fmtUsd(estimate.todayOverQuotaUsd)} hoje acima do incluído no plano (aviso a ${fmtUsd(deps.warnUsd)})`,
    ...top.map(([m, usd]) => `${CF_USAGE_LABEL[m]}: ${fmtUsd(usd)}`),
    `Mês até hoje: ${fmtUsd(estimate.monthToDateUsd)} acima do incluído`,
  ]

  let emailed: 'sent' | 'failed' | 'no_recipient' = 'no_recipient'
  if (deps.email) {
    const email = deps.email
    emailed = await deliverToRecipients(deps.toEmails, (toEmail) =>
      email.sendSpendAlert({
      source: 'cloudflare',
      toEmail,
      level: 'warn',
      scope: 'platform',
      tenantId: null,
      tenantName: null,
      todayUsd: estimate.todayOverQuotaUsd,
      calls10m: null,
      reasons,
      cutApplied: false,
      unpricedModels: estimate.unpriced,
      appBaseUrl: deps.appBaseUrl,
      }),
    )
  }

  const audit = centralAuditInsert({
    id: deps.newId(),
    occurredAt: nowMs,
    actorClerkUserId: CF_WATCH_ACTOR,
    tenantId: null,
    action: 'cf_spend.alert',
    objectType: 'platform',
    objectId: CF_SCOPE,
    outcome: emailed === 'failed' ? 'error' : 'success',
    metadataJson: JSON.stringify({
      day: today,
      todayOverQuotaUsd: Math.round(estimate.todayOverQuotaUsd * 10_000) / 10_000,
      monthToDateUsd: Math.round(estimate.monthToDateUsd * 10_000) / 10_000,
      warnUsd: deps.warnUsd,
      reasons,
      unpriced: estimate.unpriced,
      emailed,
    }),
  })
  await db.run(audit.sql, ...audit.params)
  emitOpsAlert({
    kind: 'cf.spend',
    severity: 'warning',
    outcome: 'warn',
    fields: { todayOverQuotaUsd: estimate.todayOverQuotaUsd, monthToDateUsd: estimate.monthToDateUsd, emailed },
  })
  return { ok: true, estimate, alerted: true, emailed }
}
