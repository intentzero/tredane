/**
 * DEC-252(8) e (11) / REQ-123 — cópia central das avaliações da cliente no D1, lida pela
 * Platform Admin (PA-21) e pelo Review MCP (`list_client_feedback`).
 *
 * Nunca guarda nome nem telefone. O texto do comentário some aos 90 dias (cron diário); a escolha
 * fica para as contagens. Sai com o contato (por conversa) e com a clínica.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'

const DAY_MS = 24 * 60 * 60 * 1000
export const CENTRAL_CLIENT_FEEDBACK_COMMENT_TTL_MS = 90 * DAY_MS
export const CENTRAL_CLIENT_FEEDBACK_PERIODS = [7, 30, 90] as const
export type CentralFeedbackPeriod = (typeof CENTRAL_CLIENT_FEEDBACK_PERIODS)[number]
export const CENTRAL_CLIENT_FEEDBACK_PAGE_SIZE = 20
export const CENTRAL_CLIENT_FEEDBACK_EXPORT_MAX = 5000

export type CentralChoice = 'easy' | 'medium' | 'hard'
export type CentralPurpose = 'book' | 'reschedule' | 'cancel'

export type CentralFeedbackCopy = {
  id: string
  conversationId: string
  purpose: CentralPurpose
  serviceName: string | null
  hadSignal: boolean
  pageVersion: string | null
  pageVersionAt: number | null
  offeredAt: number
  choice: CentralChoice
  answeredAt: number
  comment: string | null
  commentedAt: number | null
}

export async function copyCentralClientFeedback(
  db: AsyncAdminDb,
  input: { tenantId: string; tenantName: string | null; feedback: CentralFeedbackCopy; nowMs: number },
): Promise<void> {
  const f = input.feedback
  await db.run(
    `INSERT INTO client_feedback (
       id, tenant_id, tenant_name, conversation_id, purpose, service_name, had_signal,
       page_version, page_version_at, offered_at, choice, answered_at, comment, commented_at,
       comment_expires_at, copied_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       tenant_name = excluded.tenant_name,
       choice = excluded.choice,
       answered_at = excluded.answered_at,
       comment = excluded.comment,
       commented_at = excluded.commented_at,
       comment_expires_at = excluded.comment_expires_at,
       copied_at = excluded.copied_at`,
    f.id,
    input.tenantId,
    input.tenantName,
    f.conversationId,
    f.purpose,
    f.serviceName,
    f.hadSignal ? 1 : 0,
    f.pageVersion,
    f.pageVersionAt,
    f.offeredAt,
    f.choice,
    f.answeredAt,
    f.comment,
    f.commentedAt,
    f.comment && f.commentedAt != null ? f.commentedAt + CENTRAL_CLIENT_FEEDBACK_COMMENT_TTL_MS : null,
    input.nowMs,
  )
}

export async function setCentralClientFeedbackSetting(
  db: AsyncAdminDb,
  tenantId: string,
  enabled: boolean,
  nowMs: number,
): Promise<void> {
  await db.run(
    `INSERT INTO client_feedback_settings (tenant_id, enabled, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    tenantId,
    enabled ? 1 : 0,
    nowMs,
  )
}

export async function deleteCentralClientFeedbackForConversation(
  db: AsyncAdminDb,
  tenantId: string,
  conversationId: string,
): Promise<number> {
  const r = await db.run(
    `DELETE FROM client_feedback WHERE tenant_id = ? AND conversation_id = ?`,
    tenantId,
    conversationId,
  )
  return r.changes
}

export async function deleteCentralClientFeedbackForTenant(db: AsyncAdminDb, tenantId: string): Promise<number> {
  const r = await db.run(`DELETE FROM client_feedback WHERE tenant_id = ?`, tenantId)
  await db.run(`DELETE FROM client_feedback_settings WHERE tenant_id = ?`, tenantId)
  return r.changes
}

/** Cron diário: apaga o texto dos comentários com mais de 90 dias; a escolha fica. */
export async function purgeExpiredCentralClientFeedbackComments(db: AsyncAdminDb, nowMs: number): Promise<number> {
  const r = await db.run(
    `UPDATE client_feedback SET comment = NULL, comment_expires_at = NULL
      WHERE comment IS NOT NULL AND comment_expires_at IS NOT NULL AND comment_expires_at <= ?`,
    nowMs,
  )
  return r.changes
}

/* ------------------------------------------------------------------ */
/* Leitura (PA-21 e Review MCP)                                         */
/* ------------------------------------------------------------------ */

export type CentralFeedbackFilter = {
  tenantId?: string | null
  sinceMs: number
  nowMs: number
}

export type CentralFeedbackSummary = {
  total: number
  counts: Record<CentralChoice, number>
  withComment: number
  tenants: number
  disabledTenants: number
  byPurpose: Array<{ purpose: CentralPurpose; total: number } & Record<CentralChoice, number>>
  byVersion: Array<{ version: string | null; versionAt: number | null; total: number; easy: number }>
}

function scope(filter: CentralFeedbackFilter): { where: string; params: (string | number)[] } {
  const parts = ['answered_at >= ?']
  const params: (string | number)[] = [filter.sinceMs]
  if (filter.tenantId) {
    parts.push('tenant_id = ?')
    params.push(filter.tenantId)
  }
  return { where: parts.join(' AND '), params }
}

export async function readCentralClientFeedbackSummary(
  db: AsyncAdminDb,
  filter: CentralFeedbackFilter,
): Promise<CentralFeedbackSummary> {
  const { where, params } = scope(filter)
  const byChoice = await db.all<{ purpose: string; choice: string; n: number }>(
    `SELECT purpose, choice, COUNT(*) AS n FROM client_feedback WHERE ${where} GROUP BY purpose, choice`,
    ...params,
  )
  const counts: Record<CentralChoice, number> = { easy: 0, medium: 0, hard: 0 }
  const purposes: Record<CentralPurpose, { total: number } & Record<CentralChoice, number>> = {
    book: { total: 0, easy: 0, medium: 0, hard: 0 },
    reschedule: { total: 0, easy: 0, medium: 0, hard: 0 },
    cancel: { total: 0, easy: 0, medium: 0, hard: 0 },
  }
  for (const r of byChoice) {
    const c = r.choice as CentralChoice
    const p = r.purpose as CentralPurpose
    if (!(c in counts) || !(p in purposes)) continue
    counts[c] += Number(r.n)
    purposes[p][c] += Number(r.n)
    purposes[p].total += Number(r.n)
  }
  const extra = await db.get<{ with_comment: number; tenants: number }>(
    `SELECT SUM(CASE WHEN comment IS NOT NULL THEN 1 ELSE 0 END) AS with_comment,
            COUNT(DISTINCT tenant_id) AS tenants
       FROM client_feedback WHERE ${where}`,
    ...params,
  )
  const disabled = filter.tenantId
    ? await db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM client_feedback_settings WHERE enabled = 0 AND tenant_id = ?`,
        filter.tenantId,
      )
    : await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM client_feedback_settings WHERE enabled = 0`)
  const versions = await db.all<{ version: string | null; version_at: number | null; total: number; easy: number }>(
    `SELECT page_version AS version, MIN(page_version_at) AS version_at, COUNT(*) AS total,
            SUM(CASE WHEN choice = 'easy' THEN 1 ELSE 0 END) AS easy
       FROM client_feedback WHERE ${where}
      GROUP BY page_version
      ORDER BY MAX(answered_at) DESC
      LIMIT 8`,
    ...params,
  )
  return {
    total: counts.easy + counts.medium + counts.hard,
    counts,
    withComment: Number(extra?.with_comment ?? 0),
    tenants: Number(extra?.tenants ?? 0),
    disabledTenants: Number(disabled?.n ?? 0),
    byPurpose: (Object.keys(purposes) as CentralPurpose[]).map((purpose) => ({ purpose, ...purposes[purpose] })),
    byVersion: versions.map((v) => ({
      version: v.version,
      versionAt: v.version_at == null ? null : Number(v.version_at),
      total: Number(v.total),
      easy: Number(v.easy),
    })),
  }
}

export type CentralFeedbackComment = {
  id: string
  tenantId: string
  tenantName: string | null
  purpose: CentralPurpose
  serviceName: string | null
  hadSignal: boolean
  pageVersion: string | null
  pageVersionAt: number | null
  choice: CentralChoice
  comment: string
  commentedAt: number
}

export type CentralCommentFilter = CentralFeedbackFilter & {
  choice?: 'medium' | 'hard' | null
  q?: string | null
}

function commentScope(filter: CentralCommentFilter): { where: string; params: (string | number)[] } {
  const base = scope(filter)
  const parts = [base.where, 'comment IS NOT NULL']
  const params = [...base.params]
  if (filter.choice) {
    parts.push('choice = ?')
    params.push(filter.choice)
  }
  const q = filter.q?.trim()
  if (q) {
    parts.push(`LOWER(comment) LIKE ? ESCAPE '\\'`)
    params.push(`%${q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
  }
  return { where: parts.join(' AND '), params }
}

type CommentRow = {
  id: string
  tenant_id: string
  tenant_name: string | null
  purpose: string
  service_name: string | null
  had_signal: number
  page_version: string | null
  page_version_at: number | null
  choice: string
  comment: string
  commented_at: number
}

function toComment(r: CommentRow): CentralFeedbackComment {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    tenantName: r.tenant_name,
    purpose: r.purpose as CentralPurpose,
    serviceName: r.service_name,
    hadSignal: r.had_signal === 1,
    pageVersion: r.page_version,
    pageVersionAt: r.page_version_at == null ? null : Number(r.page_version_at),
    choice: r.choice as CentralChoice,
    comment: r.comment,
    commentedAt: Number(r.commented_at),
  }
}

const COMMENT_COLUMNS = `id, tenant_id, tenant_name, purpose, service_name, had_signal, page_version,
  page_version_at, choice, comment, commented_at`

export async function listCentralClientFeedbackComments(
  db: AsyncAdminDb,
  filter: CentralCommentFilter & { limit: number; offset: number },
): Promise<{ items: CentralFeedbackComment[]; total: number; counts: { all: number; medium: number; hard: number } }> {
  const { where, params } = commentScope(filter)
  const rows = await db.all<CommentRow>(
    `SELECT ${COMMENT_COLUMNS} FROM client_feedback WHERE ${where}
      ORDER BY commented_at DESC, id DESC LIMIT ? OFFSET ?`,
    ...params,
    filter.limit,
    filter.offset,
  )
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM client_feedback WHERE ${where}`, ...params)
  const base = commentScope({ ...filter, choice: null })
  const byChoice = await db.all<{ choice: string; n: number }>(
    `SELECT choice, COUNT(*) AS n FROM client_feedback WHERE ${base.where} GROUP BY choice`,
    ...base.params,
  )
  const counts = { all: 0, medium: 0, hard: 0 }
  for (const r of byChoice) {
    counts.all += Number(r.n)
    if (r.choice === 'medium' || r.choice === 'hard') counts[r.choice] = Number(r.n)
  }
  return { items: rows.map(toComment), total: Number(total?.n ?? 0), counts }
}

const CHOICE_LABEL: Record<CentralChoice, string> = { easy: 'Fácil', medium: 'Mais ou menos', hard: 'Difícil' }
const PURPOSE_LABEL: Record<CentralPurpose, string> = { book: 'Marcar', reschedule: 'Remarcar', cancel: 'Cancelar' }

function csvCell(v: string | number | null): string {
  if (v == null) return ''
  const s = String(v)
  // Evita fórmulas ao abrir na folha de cálculo.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export async function exportCentralClientFeedbackCsv(
  db: AsyncAdminDb,
  filter: CentralCommentFilter,
): Promise<{ csv: string; rows: number }> {
  const { where, params } = commentScope(filter)
  const rows = await db.all<CommentRow>(
    `SELECT ${COMMENT_COLUMNS} FROM client_feedback WHERE ${where}
      ORDER BY commented_at DESC, id DESC LIMIT ?`,
    ...params,
    CENTRAL_CLIENT_FEEDBACK_EXPORT_MAX,
  )
  const header = ['resposta', 'comentario', 'clinica', 'proposito', 'servico', 'sinal', 'versao', 'quando_iso']
  const lines = [header.join(',')]
  for (const r of rows.map(toComment)) {
    lines.push(
      [
        CHOICE_LABEL[r.choice],
        r.comment,
        r.tenantName ?? r.tenantId,
        PURPOSE_LABEL[r.purpose],
        r.serviceName,
        r.hadSignal ? 'sim' : 'não',
        r.pageVersion,
        new Date(r.commentedAt).toISOString(),
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return { csv: `${lines.join('\r\n')}\r\n`, rows: rows.length }
}

export function parseCentralPeriod(raw: string | undefined | null): CentralFeedbackPeriod {
  const n = Number(raw)
  return (CENTRAL_CLIENT_FEEDBACK_PERIODS as readonly number[]).includes(n) ? (n as CentralFeedbackPeriod) : 30
}

export function sinceForPeriod(nowMs: number, days: number): number {
  return nowMs - days * DAY_MS
}
