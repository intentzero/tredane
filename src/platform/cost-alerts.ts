/**
 * Rotas dos destinatários dos avisos de custo (DEC-285, Paulo 13/12/2026), sem Hono: recebem o D1
 * da plataforma e o corpo e devolvem o JSON. `src/platform/routes.ts` verifica o superadmin.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { EmailTransport } from '../email/types'
import {
  COST_ALERT_RECIPIENTS_MAX,
  deliverToRecipients,
  RecipientsInputError,
  listCostAlertRecipients,
  setCostAlertRecipients,
  validateRecipients,
} from '../costs/alert-recipients'

type Result = { status: 200 | 400 | 409; body: Record<string, unknown> }
type Ctx = { actorClerkUserId: string; nowMs: number; newId: () => string }

export async function getCostAlertRecipients(db: AsyncAdminDb): Promise<Result> {
  return { status: 200, body: { emails: await listCostAlertRecipients(db), max: COST_ALERT_RECIPIENTS_MAX } }
}

export async function putCostAlertRecipients(db: AsyncAdminDb, body: unknown, ctx: Ctx): Promise<Result> {
  let emails: string[]
  try {
    emails = validateRecipients(body)
  } catch (err) {
    if (err instanceof RecipientsInputError) {
      return { status: 400, body: { error: 'invalid_recipients', message: err.message } }
    }
    throw err
  }
  const out = await setCostAlertRecipients(db, emails, ctx)
  return { status: 200, body: { emails: out.emails, changed: out.changed, max: COST_ALERT_RECIPIENTS_MAX } }
}

/**
 * DEC-355 (**Confirmado**): aviso de erros de **teste** à lista de destinatários, para provar que o
 * e-mail chega antes de haver um erro de verdade. O texto diz TESTE, não toca no vigia nem na
 * deduplicação (`worker_errors.alert`) e grava só `worker_errors.test` na auditoria, com a contagem
 * de destinatários e não os endereços.
 */
export async function sendTestErrorAlert(
  db: AsyncAdminDb,
  email: EmailTransport,
  appBaseUrl: string,
  service: string,
  ctx: Ctx,
): Promise<Result> {
  const toEmails = await listCostAlertRecipients(db)
  if (toEmails.length === 0) {
    return { status: 409, body: { error: 'no_recipients', message: 'A lista de destinatários está vazia.' } }
  }
  const emailed = await deliverToRecipients(toEmails, (toEmail) =>
    email.sendErrorAlert({
      toEmail,
      service: `${service || 'worker'} (TESTE)`,
      windowMinutes: 11,
      total: 1,
      top: [{ message: 'TESTE: aviso de exemplo, não há erro nenhum', count: 1 }],
      migration: false,
      appBaseUrl,
    }),
  )
  const audit = centralAuditInsert({
    id: ctx.newId(),
    occurredAt: ctx.nowMs,
    actorClerkUserId: ctx.actorClerkUserId,
    tenantId: null,
    action: 'worker_errors.test',
    objectType: 'platform',
    objectId: 'worker_errors:test',
    outcome: emailed === 'sent' ? 'success' : 'error',
    metadataJson: JSON.stringify({ recipients: toEmails.length, emailed }),
  })
  await db.run(audit.sql, ...audit.params)
  return { status: 200, body: { emailed, recipients: toEmails.length } }
}
