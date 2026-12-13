/**
 * Rotas dos destinatários dos avisos de custo (DEC-285, Paulo 13/12/2026), sem Hono: recebem o D1
 * da plataforma e o corpo e devolvem o JSON. `src/platform/routes.ts` verifica o superadmin.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import {
  COST_ALERT_RECIPIENTS_MAX,
  RecipientsInputError,
  listCostAlertRecipients,
  setCostAlertRecipients,
  validateRecipients,
} from '../costs/alert-recipients'

type Result = { status: 200 | 400; body: Record<string, unknown> }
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
