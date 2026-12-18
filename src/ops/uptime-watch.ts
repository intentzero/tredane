/**
 * Vigia do vigia externo (DEC-355, **Confirmado**). O Worker `tredane-uptime` vigia a produção
 * minuto a minuto; se ele parar, a página de estado diz «Sem verificação recente», mas ninguém é
 * avisado. Este passo, no cron de 10 minutos do Worker principal e só em produção
 * (`UPTIME_STATUS_URL`), lê `status.json` e avisa se a última verificação tem mais de 5 minutos ou se
 * a página não responde. Assim cada Worker vigia o outro.
 *
 * Duas corridas seguidas em falha (a janela de 15 min só cabe duas) para uma falha isolada da rede
 * não acordar ninguém; repete no máximo de 6 em 6 horas. O estado «down» da página (a produção em
 * baixo) não interessa aqui: se este código corre, a produção está de pé.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { EmailTransport } from '../email/types'
import { deliverToRecipients } from '../costs/alert-recipients'
import { emitOpsAlert } from './alerts'

export const UPTIME_WATCH_ACTOR = 'system:uptime-watch'
/** O vigia externo verifica a cada minuto: 5 minutos sem verificação já é paragem. */
export const UPTIME_STALE_MS = 5 * 60 * 1000
export const UPTIME_FAIL_RUNS = 2
export const UPTIME_FAIL_WINDOW_MS = 15 * 60 * 1000
export const UPTIME_ALERT_REPEAT_MS = 6 * 60 * 60 * 1000

export type UptimeRead = { ok: true; ageMin: number } | { ok: false; reason: string }

/** Lê `status.json` do vigia externo. Nunca lança. */
export async function readUptimeStatus(url: string, fetchImpl: typeof fetch, nowMs: number, timeoutMs = 10_000): Promise<UptimeRead> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, { headers: { 'cache-control': 'no-cache' }, signal: controller.signal })
    if (res.status !== 200) return { ok: false, reason: `a página de estado respondeu HTTP ${res.status}` }
    const body = (await res.json().catch(() => null)) as { lastCheckAt?: unknown } | null
    if (!body || typeof body !== 'object') return { ok: false, reason: 'a página de estado não devolveu JSON' }
    const last = typeof body.lastCheckAt === 'number' ? body.lastCheckAt : null
    if (last == null) return { ok: false, reason: 'a página de estado não tem nenhuma verificação' }
    const ageMs = nowMs - last
    const ageMin = Math.max(0, Math.floor(ageMs / 60_000))
    if (ageMs > UPTIME_STALE_MS) return { ok: false, reason: `a última verificação foi há ${ageMin} minutos` }
    return { ok: true, ageMin }
  } catch {
    return { ok: false, reason: 'a página de estado não respondeu' }
  } finally {
    clearTimeout(timer)
  }
}

export type UptimeWatchDeps = {
  db: AsyncAdminDb
  nowMs: number
  service: string
  read: () => Promise<UptimeRead>
  email: EmailTransport | null
  toEmails: string[]
  appBaseUrl: string
  newId: () => string
}

export type UptimeWatchOutcome =
  | { ok: true; ageMin: number }
  | { ok: false; reason: string; failedRuns: number; alerted: boolean; emailed: 'sent' | 'failed' | 'no_recipient' | null }

export async function runUptimeWatch(deps: UptimeWatchDeps): Promise<UptimeWatchOutcome> {
  const { db, nowMs } = deps
  const read = await deps.read()
  if (read.ok) return read
  const failure = centralAuditInsert({
    id: deps.newId(),
    occurredAt: nowMs,
    actorClerkUserId: UPTIME_WATCH_ACTOR,
    tenantId: null,
    action: 'worker_errors.uptime_check_failed',
    objectType: 'platform',
    objectId: 'worker_errors:uptime',
    outcome: 'error',
    metadataJson: JSON.stringify({ reason: read.reason }),
  })
  await db.run(failure.sql, ...failure.params)

  const failed = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'worker_errors.uptime_check_failed' AND occurred_at > ?`,
    nowMs - UPTIME_FAIL_WINDOW_MS,
  )
  const failedRuns = Number(failed?.n ?? 0)
  const base = { ok: false as const, reason: read.reason, failedRuns }
  if (failedRuns < UPTIME_FAIL_RUNS) return { ...base, alerted: false, emailed: null }
  const recent = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'worker_errors.uptime_stalled' AND occurred_at > ?`,
    nowMs - UPTIME_ALERT_REPEAT_MS,
  )
  if (Number(recent?.n ?? 0) > 0) return { ...base, alerted: false, emailed: null }

  let emailed: 'sent' | 'failed' | 'no_recipient' = 'no_recipient'
  if (deps.email) {
    const email = deps.email
    emailed = await deliverToRecipients(deps.toEmails, (toEmail) =>
      email.sendErrorAlert({
        toEmail,
        service: deps.service,
        windowMinutes: Math.round(UPTIME_FAIL_WINDOW_MS / 60_000),
        total: 0,
        top: [],
        migration: false,
        appBaseUrl: deps.appBaseUrl,
        uptimeStalled: { reason: read.reason },
      }),
    )
  }
  const alert = centralAuditInsert({
    id: deps.newId(),
    occurredAt: nowMs,
    actorClerkUserId: UPTIME_WATCH_ACTOR,
    tenantId: null,
    action: 'worker_errors.uptime_stalled',
    objectType: 'platform',
    objectId: 'worker_errors:uptime',
    outcome: emailed === 'failed' ? 'error' : 'success',
    metadataJson: JSON.stringify({ reason: read.reason, failedRuns, emailed }),
  })
  await db.run(alert.sql, ...alert.params)
  emitOpsAlert({
    kind: 'worker.errors',
    severity: 'warning',
    outcome: 'warn',
    fields: { service: deps.service, uptimeStalled: true, failedRuns, emailed },
  })
  return { ...base, alerted: true, emailed }
}
