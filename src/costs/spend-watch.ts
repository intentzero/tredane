/**
 * Vigia do gasto com o modelo (DEC-285, fase 2). Corre no cron de 10 minutos (DEC-193).
 *
 * Decisões do Paulo de 12/12/2026: acima de um teto, desliga o modelo só nessa clínica (as outras
 * seguem); valores medidos em staging (aviso a US$ 1/dia ou 60 chamadas em 10 min por clínica, teto
 * a US$ 5/dia ou 300 em 10 min, aviso da plataforma a US$ 10/dia), em variáveis do Worker; aviso
 * ao superadmin por e-mail, no máximo um por âmbito e nível a cada hora.
 *
 * O gasto do dia usa o mesmo cálculo da área Custos (`computeAiCostMonth`, preços em vigor em cada
 * dia, America/Sao_Paulo). Um modelo sem preço não entra no custo: o aviso diz quais, e o limite por
 * chamadas em 10 minutos continua a valer para ele.
 *
 * Religar é manual. Se uma pessoa religou a clínica hoje, o teto automático não a volta a desligar
 * até ao fim do dia (só avisa): quem religou já viu o gasto e decidiu.
 *
 * Uma clínica já desligada não gera aviso: o gasto não cresce e quem a desligou já sabe.
 */
import { AI_SWITCH_PLATFORM_SCOPE, setAiSwitch } from '../ai/switch'
import { AI_USAGE_MONTH_TIMEZONE } from '../ai/usage-store'
import { clinicCivilDateFromUtc, getTimeZoneOffsetMs, zonedCivilToUtc } from '../clinic/scheduling/timezone'
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { EmailTransport } from '../email/types'
import { emitOpsAlert } from '../ops/alerts'
import { deliverToRecipients } from './alert-recipients'
import { computeAiCostMonth } from './ai-cost'
import { RateBook, listCostRates } from './rates'

export type SpendThresholds = {
  clinicWarnUsd: number
  clinicCutUsd: number
  clinicWarnCalls10m: number
  clinicCutCalls10m: number
  platformWarnUsd: number
}

/** Valores escolhidos pelo Paulo a 12/12/2026 («Proposta medida»). */
export const DEFAULT_SPEND_THRESHOLDS: Readonly<SpendThresholds> = Object.freeze({
  clinicWarnUsd: 1,
  clinicCutUsd: 5,
  clinicWarnCalls10m: 60,
  clinicCutCalls10m: 300,
  platformWarnUsd: 10,
})

export const SPEND_WINDOW_MS = 10 * 60 * 1000
export const SPEND_ALERT_REPEAT_MS = 60 * 60 * 1000
export const SPEND_WATCH_ACTOR = 'system:spend-watch'

const ENV_KEYS: Record<keyof SpendThresholds, string> = {
  clinicWarnUsd: 'AI_SPEND_CLINIC_WARN_USD',
  clinicCutUsd: 'AI_SPEND_CLINIC_CUT_USD',
  clinicWarnCalls10m: 'AI_SPEND_CLINIC_WARN_CALLS_10M',
  clinicCutCalls10m: 'AI_SPEND_CLINIC_CUT_CALLS_10M',
  platformWarnUsd: 'AI_SPEND_PLATFORM_WARN_USD',
}

/**
 * Lê os limiares do ambiente. Valor ausente fica no padrão; valor inválido (não positivo, não
 * número) também, e vai para `invalid`. Um teto abaixo do aviso faz o par voltar ao padrão: sem
 * isso o sistema desligaria sem nunca ter avisado.
 */
export function spendThresholdsFromEnv(env: Record<string, string | undefined>): {
  thresholds: SpendThresholds
  invalid: string[]
} {
  const invalid: string[] = []
  const t = { ...DEFAULT_SPEND_THRESHOLDS }
  for (const key of Object.keys(ENV_KEYS) as Array<keyof SpendThresholds>) {
    const raw = env[ENV_KEYS[key]]?.trim()
    if (!raw) continue
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) t[key] = n
    else invalid.push(ENV_KEYS[key])
  }
  if (t.clinicCutUsd < t.clinicWarnUsd) {
    invalid.push(ENV_KEYS.clinicCutUsd)
    t.clinicWarnUsd = DEFAULT_SPEND_THRESHOLDS.clinicWarnUsd
    t.clinicCutUsd = DEFAULT_SPEND_THRESHOLDS.clinicCutUsd
  }
  if (t.clinicCutCalls10m < t.clinicWarnCalls10m) {
    invalid.push(ENV_KEYS.clinicCutCalls10m)
    t.clinicWarnCalls10m = DEFAULT_SPEND_THRESHOLDS.clinicWarnCalls10m
    t.clinicCutCalls10m = DEFAULT_SPEND_THRESHOLDS.clinicCutCalls10m
  }
  return { thresholds: t, invalid }
}

export type ClinicSpend = {
  tenantId: string
  todayUsd: number
  calls10m: number
  unpricedModels: string[]
}

export type SpendMeasure = {
  /** Início do dia em America/Sao_Paulo, em ms UTC. */
  dayStartMs: number
  clinics: ClinicSpend[]
  platformUsd: number
  unpricedModels: string[]
}

export async function measureSpend(db: AsyncAdminDb, nowMs: number): Promise<SpendMeasure> {
  const today = clinicCivilDateFromUtc(AI_USAGE_MONTH_TIMEZONE, nowMs)
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  const dayStartMs = zonedCivilToUtc(AI_USAGE_MONTH_TIMEZONE, y, m, d, 0, 0, 0)
  const book = new RateBook(await listCostRates(db))
  const cost = await computeAiCostMonth(db, book, {
    fromMs: dayStartMs,
    toMs: nowMs + 1,
    offsetMs: getTimeZoneOffsetMs(AI_USAGE_MONTH_TIMEZONE, dayStartMs),
  })
  const recent = await db.all<{ tenant_id: string; calls: number }>(
    `SELECT tenant_id, COUNT(*) AS calls FROM tenant_ai_usage
      WHERE occurred_at > ? AND occurred_at <= ? GROUP BY tenant_id`,
    nowMs - SPEND_WINDOW_MS,
    nowMs,
  )
  const unpricedModels = [
    ...new Set(cost.missing.filter((x) => x.model != null).map((x) => x.model as string)),
  ].sort()
  const byTenant = new Map<string, ClinicSpend>()
  for (const t of cost.tenants) {
    byTenant.set(t.tenantId, {
      tenantId: t.tenantId,
      todayUsd: t.usd,
      calls10m: 0,
      unpricedModels: t.complete ? [] : t.models.map((l) => l.model).filter((mo) => unpricedModels.includes(mo)),
    })
  }
  for (const r of recent) {
    const c = byTenant.get(r.tenant_id) ?? { tenantId: r.tenant_id, todayUsd: 0, calls10m: 0, unpricedModels: [] }
    c.calls10m = Number(r.calls)
    byTenant.set(r.tenant_id, c)
  }
  return {
    dayStartMs,
    clinics: [...byTenant.values()].sort((a, b) => a.tenantId.localeCompare(b.tenantId)),
    platformUsd: cost.totals.usd,
    unpricedModels,
  }
}

export type SpendVerdict = {
  scope: 'tenant' | 'platform'
  tenantId: string | null
  level: 'warn' | 'cut'
  reasons: string[]
  todayUsd: number
  calls10m: number | null
  unpricedModels: string[]
}

const fmtUsd = (v: number) => `US$ ${v.toFixed(2).replace('.', ',')}`

/** Puro: o que passou de que limiar. */
export function assessSpend(m: SpendMeasure, t: SpendThresholds): SpendVerdict[] {
  const out: SpendVerdict[] = []
  for (const c of m.clinics) {
    const cut: string[] = []
    const warn: string[] = []
    if (c.todayUsd >= t.clinicCutUsd) cut.push(`${fmtUsd(c.todayUsd)} hoje (teto ${fmtUsd(t.clinicCutUsd)})`)
    else if (c.todayUsd >= t.clinicWarnUsd) warn.push(`${fmtUsd(c.todayUsd)} hoje (aviso a ${fmtUsd(t.clinicWarnUsd)})`)
    if (c.calls10m >= t.clinicCutCalls10m) cut.push(`${c.calls10m} chamadas em 10 min (teto ${t.clinicCutCalls10m})`)
    else if (c.calls10m >= t.clinicWarnCalls10m) warn.push(`${c.calls10m} chamadas em 10 min (aviso a ${t.clinicWarnCalls10m})`)
    if (cut.length === 0 && warn.length === 0) continue
    out.push({
      scope: 'tenant',
      tenantId: c.tenantId,
      level: cut.length ? 'cut' : 'warn',
      reasons: [...cut, ...warn],
      todayUsd: c.todayUsd,
      calls10m: c.calls10m,
      unpricedModels: c.unpricedModels,
    })
  }
  if (m.platformUsd >= t.platformWarnUsd) {
    out.push({
      scope: 'platform',
      tenantId: null,
      level: 'warn',
      reasons: [`${fmtUsd(m.platformUsd)} hoje em todas as clínicas (aviso a ${fmtUsd(t.platformWarnUsd)})`],
      todayUsd: m.platformUsd,
      calls10m: null,
      unpricedModels: m.unpricedModels,
    })
  }
  return out
}

export type SpendWatchDeps = {
  db: AsyncAdminDb
  nowMs: number
  thresholds: SpendThresholds
  email: EmailTransport | null
  /** Destinatários dos avisos (lista da Platform Admin); vazia, só log e auditoria. */
  toEmails: string[]
  appBaseUrl: string
  newId: () => string
}

export type SpendWatchOutcome = {
  verdicts: SpendVerdict[]
  /** Clínicas desligadas agora pelo teto. */
  cut: string[]
  /** Avisos registados (auditoria e log); os repetidos na hora não contam. */
  alerted: number
  emailed: number
}

type SwitchRow = { level: string; actor_clerk_user_id: string; updated_at: number }

async function alreadyAlerted(db: AsyncAdminDb, scopeKey: string, level: string, sinceMs: number): Promise<boolean> {
  const rows = await db.all<{ metadata_json: string | null }>(
    `SELECT metadata_json FROM central_audit_events
      WHERE action = 'ai_spend.alert' AND object_id = ? AND occurred_at > ?`,
    scopeKey,
    sinceMs,
  )
  return rows.some((r) => {
    try {
      return (JSON.parse(r.metadata_json ?? '{}') as { level?: string }).level === level
    } catch {
      return false
    }
  })
}

export async function runSpendWatch(deps: SpendWatchDeps): Promise<SpendWatchOutcome> {
  const { db, nowMs } = deps
  const measure = await measureSpend(db, nowMs)
  const verdicts = assessSpend(measure, deps.thresholds)
  const out: SpendWatchOutcome = { verdicts, cut: [], alerted: 0, emailed: 0 }

  for (const v of verdicts) {
    const scopeKey = v.tenantId ?? AI_SWITCH_PLATFORM_SCOPE
    const reasons = [...v.reasons]
    let cutApplied = false
    let tenantName: string | null = null

    if (v.scope === 'tenant' && v.tenantId) {
      const sw = await db.get<SwitchRow>(
        'SELECT level, actor_clerk_user_id, updated_at FROM ai_switches WHERE scope = ?',
        v.tenantId,
      )
      if (sw && sw.level !== 'on') continue
      const name = await db.get<{ name: string }>('SELECT name FROM tenants WHERE id = ?', v.tenantId)
      tenantName = name?.name ?? null
      if (v.level === 'cut') {
        const reenabledToday =
          sw != null && sw.actor_clerk_user_id !== SPEND_WATCH_ACTOR && Number(sw.updated_at) >= measure.dayStartMs
        if (reenabledToday) {
          reasons.push('Religada à mão hoje: o teto automático não volta a desligar até amanhã.')
        } else {
          await setAiSwitch(db, {
            scope: v.tenantId,
            level: 'off',
            reason: `Teto automático: ${v.reasons.join('; ')}`.slice(0, 200),
            actorClerkUserId: SPEND_WATCH_ACTOR,
            nowMs,
            newId: deps.newId,
          })
          cutApplied = true
          out.cut.push(v.tenantId)
        }
      }
    }

    if (!cutApplied && (await alreadyAlerted(db, scopeKey, v.level, nowMs - SPEND_ALERT_REPEAT_MS))) continue

    let emailed: 'sent' | 'failed' | 'no_recipient' = 'no_recipient'
    if (deps.email) {
      const email = deps.email
      emailed = await deliverToRecipients(deps.toEmails, (toEmail) =>
        email.sendSpendAlert({
          toEmail,
          level: v.level,
          scope: v.scope,
          tenantId: v.tenantId,
          tenantName,
          todayUsd: v.todayUsd,
          calls10m: v.calls10m,
          reasons,
          cutApplied,
          unpricedModels: v.unpricedModels,
          appBaseUrl: deps.appBaseUrl,
        }),
      )
      if (emailed === 'sent') out.emailed += 1
    }

    const audit = centralAuditInsert({
      id: deps.newId(),
      occurredAt: nowMs,
      actorClerkUserId: SPEND_WATCH_ACTOR,
      tenantId: v.tenantId,
      action: 'ai_spend.alert',
      objectType: v.scope === 'platform' ? 'platform' : 'tenant',
      objectId: scopeKey,
      outcome: emailed === 'failed' ? 'error' : 'success',
      metadataJson: JSON.stringify({
        level: v.level,
        reasons,
        todayUsd: Math.round(v.todayUsd * 10_000) / 10_000,
        calls10m: v.calls10m,
        cutApplied,
        unpricedModels: v.unpricedModels,
        emailed,
      }),
    })
    await db.run(audit.sql, ...audit.params)
    emitOpsAlert({
      kind: 'ai.spend',
      severity: v.level === 'cut' ? 'critical' : 'warning',
      ...(v.tenantId ? { tenantId: v.tenantId } : {}),
      outcome: cutApplied ? 'switched_off' : v.level,
      fields: { scope: v.scope, todayUsd: v.todayUsd, calls10m: v.calls10m, cutApplied, emailed },
    })
    out.alerted += 1
  }
  return out
}
