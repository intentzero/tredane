/**
 * DEC-252(11) / REQ-123 — Platform Admin: Avaliações das clientes (PA-21).
 * Lê a cópia no D1 central; nunca o Durable Object da clínica nem dados de contacto.
 * Ler comentários e exportar ficam na auditoria central.
 */
import {
  CENTRAL_CLIENT_FEEDBACK_PAGE_SIZE,
  exportCentralClientFeedbackCsv,
  listCentralClientFeedbackComments,
  parseCentralPeriod,
  readCentralClientFeedbackSummary,
  sinceForPeriod,
  type CentralCommentFilter,
} from '../client-feedback/central'
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import { newId } from '../db/admin/ids'

export async function recordClientFeedbackAccess(
  db: AsyncAdminDb,
  input: {
    actorClerkUserId: string
    tenantId: string | null
    action: 'client_feedback.read' | 'client_feedback.export'
    filter: Record<string, unknown>
    nowMs: number
  },
): Promise<void> {
  const { sql, params } = centralAuditInsert({
    id: newId('aud'),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    subjectClerkUserId: null,
    tenantId: input.tenantId,
    action: input.action,
    objectType: 'client_feedback',
    objectId: null,
    outcome: 'success',
    supportSessionId: null,
    metadataJson: JSON.stringify(input.filter),
  })
  await db.run(sql, ...params)
}

export type ClientFeedbackQuery = {
  tenantId: string | null
  days: number
  choice: 'medium' | 'hard' | null
  q: string | null
  page: number
}

export function parseClientFeedbackQuery(get: (k: string) => string | undefined): ClientFeedbackQuery {
  const choice = get('choice')
  const page = Math.max(1, Math.floor(Number(get('page') ?? '1')) || 1)
  return {
    tenantId: get('tenantId')?.trim() || null,
    days: parseCentralPeriod(get('days')),
    choice: choice === 'medium' || choice === 'hard' ? choice : null,
    q: get('q')?.trim().slice(0, 80) || null,
    page,
  }
}

function filterOf(q: ClientFeedbackQuery, nowMs: number): CentralCommentFilter {
  return { tenantId: q.tenantId, sinceMs: sinceForPeriod(nowMs, q.days), nowMs, choice: q.choice, q: q.q }
}

export async function readClientFeedbackPage(db: AsyncAdminDb, query: ClientFeedbackQuery, nowMs: number) {
  const filter = filterOf(query, nowMs)
  const [summary, comments] = await Promise.all([
    readCentralClientFeedbackSummary(db, filter),
    listCentralClientFeedbackComments(db, {
      ...filter,
      limit: CENTRAL_CLIENT_FEEDBACK_PAGE_SIZE,
      offset: (query.page - 1) * CENTRAL_CLIENT_FEEDBACK_PAGE_SIZE,
    }),
  ])
  return {
    days: query.days,
    summary,
    comments: comments.items,
    commentCounts: comments.counts,
    total: comments.total,
    page: query.page,
    pageSize: CENTRAL_CLIENT_FEEDBACK_PAGE_SIZE,
  }
}

export async function exportClientFeedback(db: AsyncAdminDb, query: ClientFeedbackQuery, nowMs: number) {
  return exportCentralClientFeedbackCsv(db, filterOf(query, nowMs))
}
