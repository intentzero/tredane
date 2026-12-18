/**
 * Lista fechada das ações gravadas na auditoria central (D1 `central_audit_events`).
 *
 * Classe de defeito (#1123): uma ação gravada sem texto na Platform Admin aparece como código cru.
 * Um teste que lê literais no código não apanha ações montadas em tempo de execução. Aqui a lista é um
 * tipo: `centralAuditInsert` e `writeAudit` só aceitam `CentralAuditAction`, e o texto da Platform Admin
 * é um `Record<CentralAuditAction, string>`. Uma ação nova sem texto, ou gravada fora desta lista, não
 * compila. Nenhum módulo escreve `INSERT INTO central_audit_events` por conta própria
 * (`central-audit.test.ts`).
 */
export const CENTRAL_AUDIT_ACTIONS = [
  'tenant.create',
  'tenant.update',
  'tenant.suspend',
  'tenant.reactivate',
  'tenant.pending_deletion',
  'tenant.deletion_command.enqueue',
  'tenant.purge.step',
  'tenant.purge.memberships_revoked',
  'tenant.purge.deadline_alert',
  'tenant.purged',
  'owner.assign',
  'owner.promote',
  'owner.demote',
  'owner.remove',
  'owner.replace',
  'membership.activate',
  'membership.revoke',
  'membership.role',
  'invitation.create',
  'invitation.resend',
  'invitation.cancel',
  'invitation.accept',
  'support.request.create',
  'support.request.approve',
  'support.request.reject',
  'support.request.cancel',
  'support.request.expire',
  'support.session.activate',
  'support.session.expire',
  'support.session.revoke',
  'support.handoff.consume',
  'support.termination.request',
  'support.termination.end',
  'support.termination.keep',
  'support.termination.close_with_session',
  'email.delivery.enqueue',
  'email.delivery.sent',
  'email.delivery.failed',
  'email.delivery.abandoned',
  'review.sample.read',
  'client_feedback.read',
  'client_feedback.export',
  'whatsapp.connected',
  'whatsapp.reconnected',
  'whatsapp.disconnected',
  'whatsapp.interrupted',
  'whatsapp.connect_rejected',
  'whatsapp.dev_synced_existing_binding',
  'whatsapp.templates_sync',
  'support.access',
  'support.access.denied',
  'support.retention.purge',
  'clinic.operational_reset',
  'clinic.appointments_cleared',
  'cost_rate.set',
  'cost_time.create',
  'cost_time.update',
  'cost_time.delete',
  'tenant.plan_set',
  'cost_invoice.set',
  'tenant.test_clinic.set',
  'ai_switch.set',
  'cost_alert_recipients.set',
  'ai_spend.alert',
  'cf_spend.alert',
  'worker_errors.alert',
  'worker_errors.test',
  'worker_errors.watch_failed',
  'worker_errors.watch_alert',
  'worker_errors.cron_stalled',
  'worker_errors.uptime_check_failed',
  'worker_errors.uptime_stalled',
] as const

export type CentralAuditAction = (typeof CENTRAL_AUDIT_ACTIONS)[number]

export function isCentralAuditAction(value: string): value is CentralAuditAction {
  return (CENTRAL_AUDIT_ACTIONS as readonly string[]).includes(value)
}

export type CentralAuditOutcome = 'success' | 'denied' | 'conflict' | 'error'

export type CentralAuditRow = {
  id: string
  occurredAt: number
  actorClerkUserId: string
  subjectClerkUserId?: string | null
  tenantId?: string | null
  action: CentralAuditAction
  objectType: string
  objectId?: string | null
  outcome: CentralAuditOutcome
  supportSessionId?: string | null
  /** Já serializado e sem segredos (quem chama redige). */
  metadataJson?: string | null
}

const INSERT_SQL = `INSERT INTO central_audit_events (
    id, occurred_at, actor_clerk_user_id, subject_clerk_user_id, tenant_id,
    action, object_type, object_id, outcome, support_session_id, metadata_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

/**
 * O único INSERT na auditoria central: SQL e parâmetros por ordem. `ignoreDuplicateId` serve a
 * escritas idempotentes por chave (ex.: acesso de suporte, uma linha por minuto).
 */
export function centralAuditInsert(
  row: CentralAuditRow,
  opts: { ignoreDuplicateId?: boolean } = {},
): { sql: string; params: Array<string | number | null> } {
  return {
    sql: opts.ignoreDuplicateId ? `${INSERT_SQL} ON CONFLICT(id) DO NOTHING` : INSERT_SQL,
    params: [
      row.id,
      row.occurredAt,
      row.actorClerkUserId,
      row.subjectClerkUserId ?? null,
      row.tenantId ?? null,
      row.action,
      row.objectType,
      row.objectId ?? null,
      row.outcome,
      row.supportSessionId ?? null,
      row.metadataJson ?? null,
    ],
  }
}

/** A mesma linha como instrução D1, para `batch` ou `.run()`. */
export function centralAuditStatement(db: D1Database, row: CentralAuditRow): D1PreparedStatement {
  const { sql, params } = centralAuditInsert(row)
  return db.prepare(sql).bind(...params)
}
