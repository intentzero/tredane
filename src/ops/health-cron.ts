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
import { runSpendWatch, spendThresholdsFromEnv } from '../costs/spend-watch'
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
    const toEmail = env.OPS_ALERT_EMAIL?.trim() || null
    const result = await runSpendWatch({
      db: fromD1(env.DB),
      nowMs,
      thresholds,
      email: toEmail ? resolveEmailTransport(env) : null,
      toEmail,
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
        recipient: toEmail ? 'configured' : 'missing',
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
