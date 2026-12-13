/**
 * PA-31 «Custos agora» (DEC-285, fase 3; mock aprovado por Paulo a 12/12/2026): o gasto de hoje
 * com o modelo por clínica, o estado do interruptor, o uso da Cloudflare já gravado pelo cron e os
 * avisos de hoje. Só leitura: lê o que a fase 2 e a fase 3 já medem, sem chamar a API da Cloudflare
 * (essa leitura é do cron) e sem ler mensagens.
 */
import { AI_SWITCH_CACHE_MS, AI_SWITCH_PLATFORM_SCOPE, listAiSwitches, type AiSwitchRow } from '../ai/switch'
import type { AsyncAdminDb } from '../db/admin/async-store'
import {
  CF_INCLUDED_MONTHLY,
  CF_USAGE_METRICS,
  estimateCfCost,
  type CfUsageByDay,
  type CfUsageMetric,
} from './cf-usage'
import { RateBook, listCostRates } from './rates'
import { measureSpend, type SpendThresholds } from './spend-watch'

export type CostsNowOpts = {
  thresholds: SpendThresholds
  cfWarnUsd: number
  /** `CF_ACCOUNT_ID` e `CF_ANALYTICS_TOKEN` presentes: a medição da Cloudflare corre. */
  cfConfigured: boolean
}

type SwitchView = {
  level: 'on' | 'off'
  reason: string | null
  /** `system:spend-watch` quando foi o teto automático. */
  actorClerkUserId: string | null
  updatedAt: number | null
}

const view = (row: AiSwitchRow | undefined): SwitchView =>
  row
    ? { level: row.level === 'on' ? 'on' : 'off', reason: row.reason, actorClerkUserId: row.actorClerkUserId, updatedAt: row.updatedAt }
    : { level: 'on', reason: null, actorClerkUserId: null, updatedAt: null }

const round4 = (v: number) => Math.round(v * 10_000) / 10_000

export async function getCostsNow(db: AsyncAdminDb, nowMs: number, opts: CostsNowOpts) {
  const [measure, switches] = await Promise.all([measureSpend(db, nowMs), listAiSwitches(db)])
  const byScope = new Map(switches.map((s) => [s.scope, s]))

  // Clínicas com gasto ou chamadas hoje, mais as que têm o modelo desligado (sem gasto, mas é
  // aí que se religa).
  const ids = new Set(measure.clinics.map((c) => c.tenantId))
  for (const s of switches) if (s.scope !== AI_SWITCH_PLATFORM_SCOPE && s.level !== 'on') ids.add(s.scope)
  const names = new Map<string, { name: string; isTest: boolean }>()
  for (const id of ids) {
    const t = await db.get<{ name: string; is_test: number }>('SELECT name, is_test FROM tenants WHERE id = ?', id)
    if (t) names.set(id, { name: t.name, isTest: Number(t.is_test) === 1 })
  }
  const spend = new Map(measure.clinics.map((c) => [c.tenantId, c]))
  const clinics = [...ids]
    .filter((id) => names.has(id))
    .map((id) => {
      const s = spend.get(id)
      return {
        tenantId: id,
        name: names.get(id)!.name,
        isTest: names.get(id)!.isTest,
        todayUsd: round4(s?.todayUsd ?? 0),
        calls10m: s?.calls10m ?? 0,
        unpricedModels: s?.unpricedModels ?? [],
        switch: view(byScope.get(id)),
      }
    })
    .sort((a, b) => b.todayUsd - a.todayUsd || b.calls10m - a.calls10m || a.name.localeCompare(b.name))

  // Cloudflare: o mês UTC gravado pelo cron (a fatura conta em UTC).
  const utcToday = new Date(nowMs).toISOString().slice(0, 10)
  const usageRows = await db.all<{ day: string; metric: string; quantity: number; read_at: number }>(
    'SELECT day, metric, quantity, read_at FROM platform_usage_daily WHERE day >= ? AND day <= ?',
    `${utcToday.slice(0, 7)}-01`,
    utcToday,
  )
  const days: CfUsageByDay = new Map()
  let readAt: number | null = null
  for (const r of usageRows) {
    const d = days.get(r.day) ?? {}
    d[r.metric as CfUsageMetric] = Number(r.quantity)
    days.set(r.day, d)
    if (r.day === utcToday) readAt = Math.max(readAt ?? 0, Number(r.read_at))
  }
  const book = new RateBook(await listCostRates(db))
  const est = estimateCfCost(days, utcToday, (m, day) => book.valueOn(m, '', day))
  const [y, mo] = utcToday.split('-').map(Number) as [number, number]
  const perDay = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  const todayUse = days.get(utcToday) ?? {}
  const metrics = CF_USAGE_METRICS.map((metric) => ({
    metric,
    today: todayUse[metric] ?? null,
    dailyQuota: CF_INCLUDED_MONTHLY[metric] / perDay,
    overUsd: round4(est.todayByMetric[metric] ?? 0),
  })).sort((a, b) => b.overUsd - a.overUsd || (b.today ?? 0) / b.dailyQuota - (a.today ?? 0) / a.dailyQuota)

  // Avisos de hoje (dia de São Paulo, como o gasto de IA), mais recentes primeiro.
  const alertRows = await db.all<{ occurred_at: number; action: string; tenant_id: string | null; metadata_json: string | null }>(
    `SELECT occurred_at, action, tenant_id, metadata_json FROM central_audit_events
      WHERE action IN ('ai_spend.alert', 'cf_spend.alert') AND occurred_at >= ?
      ORDER BY occurred_at DESC LIMIT 50`,
    measure.dayStartMs,
  )
  const alerts = []
  for (const r of alertRows) {
    let meta: { level?: string; reasons?: string[]; cutApplied?: boolean; emailed?: string } = {}
    try {
      meta = JSON.parse(r.metadata_json ?? '{}') as typeof meta
    } catch {
      meta = {}
    }
    let tenantName: string | null = null
    if (r.tenant_id) {
      tenantName =
        names.get(r.tenant_id)?.name ??
        (await db.get<{ name: string }>('SELECT name FROM tenants WHERE id = ?', r.tenant_id))?.name ??
        null
    }
    alerts.push({
      occurredAt: Number(r.occurred_at),
      source: r.action === 'cf_spend.alert' ? ('cloudflare' as const) : ('ai' as const),
      tenantId: r.tenant_id,
      tenantName,
      level: meta.level === 'cut' ? ('cut' as const) : ('warn' as const),
      reasons: Array.isArray(meta.reasons) ? meta.reasons.filter((x) => typeof x === 'string') : [],
      cutApplied: meta.cutApplied === true,
      emailed: meta.emailed === 'sent' || meta.emailed === 'failed' ? meta.emailed : ('no_recipient' as const),
    })
  }

  return {
    status: 200 as const,
    body: {
      generatedAt: nowMs,
      day: new Date(measure.dayStartMs + 12 * 3_600_000).toISOString().slice(0, 10),
      appliesWithinMs: AI_SWITCH_CACHE_MS,
      platformSwitch: view(byScope.get(AI_SWITCH_PLATFORM_SCOPE)),
      ai: {
        todayUsd: round4(measure.platformUsd),
        unpricedModels: measure.unpricedModels,
        thresholds: opts.thresholds,
        clinics,
      },
      cloudflare: {
        configured: opts.cfConfigured,
        day: utcToday,
        readAt,
        warnUsd: opts.cfWarnUsd,
        todayOverQuotaUsd: round4(est.todayOverQuotaUsd),
        monthToDateUsd: round4(est.monthToDateUsd),
        daysInMonth: perDay,
        unpriced: est.unpriced,
        metrics,
      },
      alerts,
    },
  }
}
