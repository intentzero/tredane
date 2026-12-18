/**
 * Vigia do cron de 10 minutos (DEC-355, **Confirmado**). Um cron parado não consegue avisar de que
 * parou, por isso este corre num gatilho à parte (`CRON_WATCH_CRON`, de 30 em 30 minutos) e só em
 * produção: lê a hora da última leitura de saúde de uma clínica (`tenant_health_summary.read_at`,
 * gravada a cada corrida do cron de 10 minutos, com a clínica alcançável ou não) e avisa por
 * e-mail, à mesma lista, se passaram mais de `CRON_STALE_MS`. Repete no máximo de 6 em 6 horas.
 *
 * Cobre o gatilho de 10 minutos parado ou a falhar antes da leitura. Não cobre o Worker inteiro
 * ou a Cloudflare em baixo (o segundo gatilho também não corre): isso pede um vigia externo.
 * Sem nenhuma leitura gravada (sem clínicas ativas) não há o que medir: não avisa.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { EmailTransport } from '../email/types'
import { deliverToRecipients } from '../costs/alert-recipients'
import { emitOpsAlert } from './alerts'

/** Tem de coincidir com `triggers.crons` do ambiente de produção em `wrangler.jsonc`. */
export const CRON_WATCH_CRON = '5,35 * * * *'
export const CRON_WATCH_ACTOR = 'system:cron-watch'
/** Duas corridas perdidas (20 min) mais folga; o gatilho vigia às :05 e :35. */
export const CRON_STALE_MS = 25 * 60 * 1000
export const CRON_ALERT_REPEAT_MS = 6 * 60 * 60 * 1000

export type CronWatchDeps = {
  db: AsyncAdminDb
  nowMs: number
  service: string
  email: EmailTransport | null
  toEmails: string[]
  appBaseUrl: string
  newId: () => string
}

export type CronWatchOutcome =
  | { state: 'no_data' }
  | { state: 'fresh'; ageMin: number }
  | { state: 'stale'; ageMin: number; alerted: boolean; emailed: 'sent' | 'failed' | 'no_recipient' | null }

export async function runCronWatch(deps: CronWatchDeps): Promise<CronWatchOutcome> {
  const { db, nowMs } = deps
  const row = await db.get<{ last: number | null }>(`SELECT MAX(read_at) AS last FROM tenant_health_summary`)
  const last = row?.last == null ? null : Number(row.last)
  if (last == null) return { state: 'no_data' }
  const ageMs = nowMs - last
  const ageMin = Math.floor(ageMs / 60_000)
  if (ageMs <= CRON_STALE_MS) return { state: 'fresh', ageMin }

  const recent = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'worker_errors.cron_stalled' AND occurred_at > ?`,
    nowMs - CRON_ALERT_REPEAT_MS,
  )
  if (Number(recent?.n ?? 0) > 0) return { state: 'stale', ageMin, alerted: false, emailed: null }

  let emailed: 'sent' | 'failed' | 'no_recipient' = 'no_recipient'
  if (deps.email) {
    const email = deps.email
    emailed = await deliverToRecipients(deps.toEmails, (toEmail) =>
      email.sendErrorAlert({
        toEmail,
        service: deps.service,
        windowMinutes: Math.round(CRON_STALE_MS / 60_000),
        total: 0,
        top: [],
        migration: false,
        appBaseUrl: deps.appBaseUrl,
        cronStalled: { minutes: ageMin },
      }),
    )
  }
  const audit = centralAuditInsert({
    id: deps.newId(),
    occurredAt: nowMs,
    actorClerkUserId: CRON_WATCH_ACTOR,
    tenantId: null,
    action: 'worker_errors.cron_stalled',
    objectType: 'platform',
    objectId: 'worker_errors:cron',
    outcome: emailed === 'failed' ? 'error' : 'success',
    metadataJson: JSON.stringify({ service: deps.service, ageMin, emailed }),
  })
  await db.run(audit.sql, ...audit.params)
  emitOpsAlert({
    kind: 'worker.errors',
    severity: 'critical',
    outcome: 'critical',
    fields: { service: deps.service, cronStalled: true, ageMin, emailed },
  })
  return { state: 'stale', ageMin, alerted: true, emailed }
}
