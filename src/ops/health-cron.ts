/**
 * Cron de saúde (DEC-193, #833): a cada 10 minutos lê o snapshot operacional de cada clínica
 * ativa e grava o resumo no D1. Falha por clínica não pára as outras.
 */
import { workerCaller } from '../clinic'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { fromD1 } from '../db/admin/async-store'
import type { WorkerBindings } from '../worker/bindings'
import { refreshAllHealth } from './health-summary'
import { emitOpsLog, newCorrelationId } from './log'
import { listCostAlertRecipients } from '../costs/alert-recipients'
import { runSpendWatch, spendThresholdsFromEnv } from '../costs/spend-watch'
import { cfWarnUsdFromEnv, fetchCfUsage, runCfWatch } from '../costs/cf-usage'
import { errorMinFromEnv, fetchWorkerErrors, runErrorWatch } from './error-watch'
import { resolveAppBaseUrlFromEnv, resolveEmailTransport } from '../email/resolve'

/** Tem de coincidir com `triggers.crons` em `wrangler.jsonc`. */
export const HEALTH_CRON = '*/10 * * * *'

export async function runHealthRefresh(
  env: WorkerBindings,
  nowMs = Date.now(),
): Promise<{ ok: number; unreachable: number }> {
  const result = await refreshAllHealth(
    fromD1(env.DB),
    (tenantId) => env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId))).getOpsSnapshot(workerCaller(tenantId)),
    nowMs,
  )
  emitOpsLog({
    level: result.unreachable > 0 ? 'warn' : 'info',
    channel: 'ops',
    event: 'ops.health.refresh',
    correlationId: newCorrelationId('health'),
    operation: 'ops.health.refresh',
    outcome: result.unreachable > 0 ? 'partial' : 'ok',
    detail: { ok: result.ok, unreachable: result.unreachable },
  })
  return result
}

/**
 * DEC-285 (fase 2): vigia do gasto com o modelo, no mesmo cron de 10 minutos. Falha aqui nunca
 * impede a saúde (e o contrário): cada um tem o seu try.
 */
export async function runSpendWatchCron(env: WorkerBindings, nowMs = Date.now()): Promise<void> {
  const correlationId = newCorrelationId('spend')
  try {
    const { thresholds, invalid } = spendThresholdsFromEnv(env as unknown as Record<string, string | undefined>)
    const db = fromD1(env.DB)
    const toEmails = await listCostAlertRecipients(db)
    const result = await runSpendWatch({
      db,
      nowMs,
      thresholds,
      email: toEmails.length > 0 ? resolveEmailTransport(env) : null,
      toEmails,
      appBaseUrl: resolveAppBaseUrlFromEnv(env),
      newId: () => crypto.randomUUID(),
    })
    emitOpsLog({
      level: invalid.length > 0 || result.cut.length > 0 ? 'warn' : 'info',
      channel: 'ops',
      event: 'ops.spend_watch',
      correlationId,
      operation: 'ops.spend_watch',
      outcome: result.cut.length > 0 ? 'switched_off' : result.alerted > 0 ? 'alerted' : 'ok',
      detail: {
        verdicts: result.verdicts.length,
        alerted: result.alerted,
        emailed: result.emailed,
        cut: result.cut,
        invalidVars: invalid,
        recipients: toEmails.length,
      },
    })
  } catch (err) {
    emitOpsLog({
      level: 'error',
      channel: 'ops',
      event: 'ops.spend_watch',
      correlationId,
      operation: 'ops.spend_watch',
      outcome: 'error',
      detail: { error: err instanceof Error ? err.message : 'erro' },
    })
  }
}

/**
 * DEC-285 (fase 3): uso da conta Cloudflare em US$ estimados e aviso por e-mail, sem cortar nada.
 * Só corre com `CF_ACCOUNT_ID` e `CF_ANALYTICS_TOKEN`; sem eles regista `skipped` e sai.
 */
export async function runCfWatchCron(
  env: WorkerBindings,
  nowMs = Date.now(),
  fetchImpl?: typeof fetch,
): Promise<void> {
  const correlationId = newCorrelationId('cfwatch')
  const accountId = env.CF_ACCOUNT_ID?.trim()
  const token = env.CF_ANALYTICS_TOKEN?.trim()
  const base = { channel: 'ops' as const, event: 'ops.cf_watch', correlationId, operation: 'ops.cf_watch' }
  if (!accountId || !token) {
    emitOpsLog({ ...base, level: 'info', outcome: 'skipped', detail: { missing: !accountId ? 'CF_ACCOUNT_ID' : 'CF_ANALYTICS_TOKEN' } })
    return
  }
  try {
    const { warnUsd, invalid } = cfWarnUsdFromEnv(env.CF_SPEND_PLATFORM_WARN_USD)
    const db = fromD1(env.DB)
    const toEmails = await listCostAlertRecipients(db)
    const result = await runCfWatch({
      db,
      nowMs,
      warnUsd,
      fetchUsage: (fromDate, toDate) => fetchCfUsage({ accountId, token, fromDate, toDate, fetchImpl }),
      email: toEmails.length > 0 ? resolveEmailTransport(env) : null,
      toEmails,
      appBaseUrl: resolveAppBaseUrlFromEnv(env),
      newId: () => crypto.randomUUID(),
    })
    if (!result.ok) {
      emitOpsLog({ ...base, level: 'warn', outcome: 'error', detail: { error: result.error } })
      return
    }
    emitOpsLog({
      ...base,
      level: result.alerted || invalid ? 'warn' : 'info',
      outcome: result.alerted ? 'alerted' : 'ok',
      detail: {
        day: result.estimate.day,
        todayOverQuotaUsd: Math.round(result.estimate.todayOverQuotaUsd * 10_000) / 10_000,
        monthToDateUsd: Math.round(result.estimate.monthToDateUsd * 10_000) / 10_000,
        unpriced: result.estimate.unpriced,
        warnUsd,
        invalidVar: invalid,
        emailed: result.emailed,
      },
    })
  } catch (err) {
    emitOpsLog({ ...base, level: 'error', outcome: 'error', detail: { error: err instanceof Error ? err.message : 'erro' } })
  }
}

/**
 * DEC-355 (**Proposto**): erros do Worker de produção lidos no Workers Observability e avisados por
 * e-mail. Só corre com `CF_ACCOUNT_ID`, `CF_OBSERVABILITY_TOKEN` e `ERROR_WATCH_SERVICE`; sem eles
 * regista `skipped` e sai. Se a leitura falhar, regista `error` (nunca finge «zero erros»).
 */
export async function runErrorWatchCron(
  env: WorkerBindings,
  nowMs = Date.now(),
  fetchImpl?: typeof fetch,
): Promise<void> {
  const correlationId = newCorrelationId('errwatch')
  const accountId = env.CF_ACCOUNT_ID?.trim()
  const token = env.CF_OBSERVABILITY_TOKEN?.trim()
  const service = env.ERROR_WATCH_SERVICE?.trim()
  const base = { channel: 'ops' as const, event: 'ops.error_watch', correlationId, operation: 'ops.error_watch' }
  if (!accountId || !token || !service) {
    const missing = !accountId ? 'CF_ACCOUNT_ID' : !token ? 'CF_OBSERVABILITY_TOKEN' : 'ERROR_WATCH_SERVICE'
    emitOpsLog({ ...base, level: 'info', outcome: 'skipped', detail: { missing } })
    return
  }
  try {
    const { min, invalid } = errorMinFromEnv(env.ERROR_WATCH_MIN)
    const db = fromD1(env.DB)
    const toEmails = await listCostAlertRecipients(db)
    const result = await runErrorWatch({
      db,
      nowMs,
      service,
      min,
      fetchErrors: (fromMs, toMs) => fetchWorkerErrors({ accountId, token, service, fromMs, toMs, fetchImpl }),
      email: toEmails.length > 0 ? resolveEmailTransport(env) : null,
      toEmails,
      appBaseUrl: resolveAppBaseUrlFromEnv(env),
      newId: () => crypto.randomUUID(),
    })
    if (!result.ok) {
      emitOpsLog({ ...base, level: 'warn', outcome: 'error', detail: { error: result.error } })
      return
    }
    emitOpsLog({
      ...base,
      level: result.alerted || invalid ? 'warn' : 'info',
      outcome: result.alerted ? (result.migration ? 'alerted_migration' : 'alerted') : 'ok',
      detail: { service, total: result.total, min, invalidVar: invalid, emailed: result.emailed, recipients: toEmails.length },
    })
  } catch (err) {
    emitOpsLog({ ...base, level: 'error', outcome: 'error', detail: { error: err instanceof Error ? err.message : 'erro' } })
  }
}
