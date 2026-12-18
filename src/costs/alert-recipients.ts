/**
 * Destinatários dos avisos de custo e, pela DEC-355 (**Confirmado**), dos erros do Worker de
 * produção (DEC-285, Paulo 13/12/2026: «só custos» e «só a lista; o
 * segredo sai»). Até 10 endereços na tabela `cost_alert_recipients`, definidos na Platform Admin
 * («Custos agora»). O vigia do gasto de IA e o da Cloudflare leem a lista em cada volta do cron.
 * Lista vazia = nenhum e-mail: o aviso continua no log e na auditoria.
 *
 * O que fica gravado é só o endereço. A auditoria regista quantos eram e quantos ficaram, não os
 * endereços.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'

export const COST_ALERT_RECIPIENTS_MAX = 10
const EMAIL_MAX = 254
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/

export class RecipientsInputError extends Error {}

/** Normaliza e valida: minúsculas, sem repetidos, até 10, cada um com forma de e-mail. */
export function validateRecipients(body: unknown): string[] {
  const raw = (body as { emails?: unknown } | null)?.emails
  if (!Array.isArray(raw)) throw new RecipientsInputError('emails tem de ser uma lista de endereços.')
  const out: string[] = []
  for (const [i, item] of raw.entries()) {
    if (typeof item !== 'string') throw new RecipientsInputError(`O item ${i + 1} tem de ser texto.`)
    const email = item.trim().toLowerCase()
    if (!email) continue
    if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) {
      throw new RecipientsInputError(`O endereço ${i + 1} não parece um e-mail.`)
    }
    if (!out.includes(email)) out.push(email)
  }
  if (out.length > COST_ALERT_RECIPIENTS_MAX) {
    throw new RecipientsInputError(`No máximo ${COST_ALERT_RECIPIENTS_MAX} endereços.`)
  }
  return out
}

export async function listCostAlertRecipients(db: AsyncAdminDb): Promise<string[]> {
  const rows = await db.all<{ email: string }>('SELECT email FROM cost_alert_recipients ORDER BY added_at, email')
  return rows.map((r) => r.email)
}

/** Grava a lista só com a diferença (apaga o que saiu, junta o que entrou) e audita se mudou. */
export async function setCostAlertRecipients(
  db: AsyncAdminDb,
  emails: string[],
  ctx: { actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<{ emails: string[]; changed: boolean }> {
  const before = await listCostAlertRecipients(db)
  const removed = before.filter((e) => !emails.includes(e))
  const added = emails.filter((e) => !before.includes(e))
  if (removed.length === 0 && added.length === 0) return { emails: before, changed: false }
  for (const email of removed) await db.run('DELETE FROM cost_alert_recipients WHERE email = ?', email)
  for (const email of added) {
    await db.run(
      'INSERT OR IGNORE INTO cost_alert_recipients (email, added_at, actor_clerk_user_id) VALUES (?, ?, ?)',
      email,
      ctx.nowMs,
      ctx.actorClerkUserId,
    )
  }
  const audit = centralAuditInsert({
    id: ctx.newId(),
    occurredAt: ctx.nowMs,
    actorClerkUserId: ctx.actorClerkUserId,
    tenantId: null,
    action: 'cost_alert_recipients.set',
    objectType: 'platform',
    objectId: 'cost_alerts',
    outcome: 'success',
    metadataJson: JSON.stringify({ before: before.length, after: emails.length, added: added.length, removed: removed.length }),
  })
  await db.run(audit.sql, ...audit.params)
  return { emails: await listCostAlertRecipients(db), changed: true }
}

/**
 * Envia o mesmo aviso a cada destinatário. `sent` se pelo menos um saiu, `failed` se havia
 * destinatários e nenhum saiu, `no_recipient` sem lista (ou sem transporte de e-mail).
 */
export async function deliverToRecipients(
  emails: string[],
  send: (toEmail: string) => Promise<{ ok: boolean }>,
): Promise<'sent' | 'failed' | 'no_recipient'> {
  if (emails.length === 0) return 'no_recipient'
  let sent = 0
  for (const to of emails) {
    try {
      if ((await send(to)).ok) sent += 1
    } catch {
      /* um endereço que falha não impede os outros */
    }
  }
  return sent > 0 ? 'sent' : 'failed'
}
