/**
 * DEC-252 / REQ-122 — «Foi fácil marcar?» na página web da cliente.
 *
 * A página pede a pergunta depois de marcar, remarcar ou cancelar (`offer`); a clínica decide se
 * ela aparece (ligada, contato sem bloqueio, sem pedido para parar, nenhuma pergunta nos últimos
 * 30 dias) e regista que foi mostrada. A resposta (`answer`) só é registada: nunca abre alerta,
 * nunca pausa a IA, nunca muda a conversa nem a marcação (DEC-239).
 *
 * Sem nome nem telefone. O texto do comentário some aos 90 dias; a escolha fica.
 */
import type { Clock } from '../../db/clock'
import { writeOperationalAudit } from '../audit'
import { getService } from '../config/services'
import { ensureClinicSettings } from '../config/settings'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { ValidationError } from '../errors'
import { newId } from '../ids'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'

export const CLIENT_FEEDBACK_PURPOSES = ['book', 'reschedule', 'cancel'] as const
export type ClientFeedbackPurpose = (typeof CLIENT_FEEDBACK_PURPOSES)[number]
export const CLIENT_FEEDBACK_CHOICES = ['easy', 'medium', 'hard'] as const
export type ClientFeedbackChoice = (typeof CLIENT_FEEDBACK_CHOICES)[number]

const DAY_MS = 24 * 60 * 60 * 1000
/** No máximo uma pergunta a cada 30 dias por contato, contados desde a última mostrada. */
export const CLIENT_FEEDBACK_INTERVAL_MS = 30 * DAY_MS
/** O texto do comentário some aos 90 dias (DEC-252(8)). */
export const CLIENT_FEEDBACK_COMMENT_TTL_MS = 90 * DAY_MS
/** A resposta só vale enquanto a página que mostrou a pergunta pode estar aberta. */
export const CLIENT_FEEDBACK_ANSWER_WINDOW_MS = 60 * 60 * 1000
export const CLIENT_FEEDBACK_COMMENT_MAX = 500
/** Percentagem só a partir de 5 respostas no período (DEC-252(9)). */
export const CLIENT_FEEDBACK_MIN_FOR_RATE = 5
export const CLIENT_FEEDBACK_SUMMARY_DAYS = 30
const OWNER_COMMENTS_LIMIT = 50

export type ClientFeedbackSettings = { enabled: boolean }

export type ClientFeedbackSnapshot = {
  id: string
  conversationId: string
  purpose: ClientFeedbackPurpose
  serviceName: string | null
  hadSignal: boolean
  pageVersion: string | null
  pageVersionAt: number | null
  offeredAt: number
  choice: ClientFeedbackChoice | null
  answeredAt: number | null
  comment: string | null
  commentedAt: number | null
}

export type ClientFeedbackOverview = {
  enabled: boolean
  periodDays: number
  total: number
  counts: Record<ClientFeedbackChoice, number>
  minForRate: number
  comments: Array<{
    id: string
    choice: ClientFeedbackChoice
    purpose: ClientFeedbackPurpose
    serviceName: string | null
    comment: string
    commentedAt: number
  }>
}

type Row = {
  id: string
  contact_id: string
  conversation_id: string
  purpose: string
  service_name: string | null
  had_signal: number
  page_version: string | null
  page_version_at: number | null
  offered_at: number
  choice: string | null
  answered_at: number | null
  comment: string | null
  commented_at: number | null
}

function isPurpose(v: unknown): v is ClientFeedbackPurpose {
  return typeof v === 'string' && (CLIENT_FEEDBACK_PURPOSES as readonly string[]).includes(v)
}

function isChoice(v: unknown): v is ClientFeedbackChoice {
  return typeof v === 'string' && (CLIENT_FEEDBACK_CHOICES as readonly string[]).includes(v)
}

function snapshot(row: Row): ClientFeedbackSnapshot {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    purpose: row.purpose as ClientFeedbackPurpose,
    serviceName: row.service_name,
    hadSignal: row.had_signal === 1,
    pageVersion: row.page_version,
    pageVersionAt: row.page_version_at,
    offeredAt: row.offered_at,
    choice: isChoice(row.choice) ? row.choice : null,
    answeredAt: row.answered_at,
    comment: row.comment,
    commentedAt: row.commented_at,
  }
}

/* ------------------------------------------------------------------ */
/* Interruptor da owner                                                */
/* ------------------------------------------------------------------ */

export function getClientFeedbackSettings(db: ClinicDb, tenantId: string, clock: Clock): ClientFeedbackSettings {
  ensureClinicSettings(db, tenantId, clock)
  const row = db.get<{ client_feedback_enabled: number | null }>(
    `SELECT client_feedback_enabled FROM clinic_settings WHERE id = 1 AND tenant_id = ?`,
    tenantId,
  )
  return { enabled: (row?.client_feedback_enabled ?? 1) === 1 }
}

export function updateClientFeedbackSettingsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { enabled?: unknown },
  clock: Clock,
): ClientFeedbackSettings {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  if (typeof input.enabled !== 'boolean') {
    throw new ValidationError('invalid_client_feedback_enabled', 'enabled deve ser verdadeiro ou falso')
  }
  const before = getClientFeedbackSettings(db, meta.tenantId, clock)
  db.run(
    `UPDATE clinic_settings SET client_feedback_enabled = ?, updated_at = ? WHERE id = 1 AND tenant_id = ?`,
    input.enabled ? 1 : 0,
    clock.nowMs(),
    meta.tenantId,
  )
  writeOperationalAudit(
    db,
    {
      tenantId: meta.tenantId,
      actor: caller.actorId ?? 'system',
      action: 'config.client_feedback_updated',
      objectType: 'clinic_settings',
      objectId: '1',
      detail: { before: before.enabled, after: input.enabled },
    },
    clock,
  )
  return { enabled: input.enabled }
}

/* ------------------------------------------------------------------ */
/* Retenção                                                            */
/* ------------------------------------------------------------------ */

/** Apaga o texto dos comentários com mais de 90 dias; a escolha continua a contar. */
export function purgeExpiredClientFeedbackComments(db: ClinicDb, tenantId: string, clock: Clock): number {
  const res = db.run(
    `UPDATE client_feedback SET comment = NULL
      WHERE tenant_id = ? AND comment IS NOT NULL AND commented_at < ?`,
    tenantId,
    clock.nowMs() - CLIENT_FEEDBACK_COMMENT_TTL_MS,
  )
  return res.changes ?? 0
}

/* ------------------------------------------------------------------ */
/* Página web: mostrar a pergunta e registar a resposta                */
/* ------------------------------------------------------------------ */

export type OfferClientFeedbackInput = {
  tenantId: string
  contactId: string
  conversationId: string
  purpose: unknown
  appointmentId?: unknown
  serviceId?: unknown
  pageVersion?: string | null
  pageVersionAt?: number | null
}

export type OfferClientFeedbackResult =
  | { ask: false; reason: 'disabled' | 'blocked' | 'stop_requested' | 'recent' | 'invalid' }
  | { ask: true; feedbackId: string; purpose: ClientFeedbackPurpose }

/**
 * A sessão já foi verificada (a conversa é do contato). Decide se a pergunta aparece e, se sim,
 * regista que foi mostrada — é isso que conta para os 30 dias, responda ela ou não.
 */
export function offerClientFeedback(db: ClinicDb, input: OfferClientFeedbackInput, clock: Clock): OfferClientFeedbackResult {
  if (!isPurpose(input.purpose)) return { ask: false, reason: 'invalid' }
  const now = clock.nowMs()
  if (!getClientFeedbackSettings(db, input.tenantId, clock).enabled) return { ask: false, reason: 'disabled' }
  const contact = db.get<{ blocked_at: number | null }>(
    `SELECT blocked_at FROM contacts WHERE tenant_id = ? AND id = ?`,
    input.tenantId,
    input.contactId,
  )
  if (!contact || contact.blocked_at != null) return { ask: false, reason: 'blocked' }
  const stopped = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations
      WHERE tenant_id = ? AND contact_id = ? AND stop_requested_at IS NOT NULL`,
    input.tenantId,
    input.contactId,
  )
  if ((stopped?.n ?? 0) > 0) return { ask: false, reason: 'stop_requested' }
  const recent = db.get<{ id: string }>(
    `SELECT id FROM client_feedback WHERE tenant_id = ? AND contact_id = ? AND offered_at > ? LIMIT 1`,
    input.tenantId,
    input.contactId,
    now - CLIENT_FEEDBACK_INTERVAL_MS,
  )
  if (recent) return { ask: false, reason: 'recent' }

  // A marcação e o serviço vêm do cadastro da clínica, nunca do que a página diz.
  let appointmentId: string | null = null
  let serviceId: string | null = null
  if (typeof input.appointmentId === 'string' && input.appointmentId) {
    const appt = db.get<{ id: string; service_id: string }>(
      `SELECT id, service_id FROM appointments WHERE tenant_id = ? AND id = ? AND contact_id = ?`,
      input.tenantId,
      input.appointmentId,
      input.contactId,
    )
    if (appt) {
      appointmentId = appt.id
      serviceId = appt.service_id
    }
  }
  if (!serviceId && typeof input.serviceId === 'string' && input.serviceId) serviceId = input.serviceId
  const service = serviceId ? getService(db, input.tenantId, serviceId) : null

  const id = newId('cfb')
  db.run(
    `INSERT INTO client_feedback (
       id, tenant_id, contact_id, conversation_id, appointment_id, purpose, service_id, service_name,
       had_signal, page_version, page_version_at, offered_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.tenantId,
    input.contactId,
    input.conversationId,
    appointmentId,
    input.purpose,
    service?.id ?? null,
    service?.name ?? null,
    service?.requiresSignal ? 1 : 0,
    input.pageVersion ?? null,
    input.pageVersionAt ?? null,
    now,
  )
  return { ask: true, feedbackId: id, purpose: input.purpose }
}

export type AnswerClientFeedbackInput = {
  tenantId: string
  contactId: string
  feedbackId: unknown
  choice: unknown
  comment?: unknown
}

export type AnswerClientFeedbackResult =
  | { status: 'saved'; feedback: ClientFeedbackSnapshot }
  | { status: 'not_found' | 'expired' | 'invalid' | 'closed' }

/**
 * Regista a escolha (pode mudar até haver comentário) e, fora de «Fácil», o comentário opcional
 * (uma vez). Sem efeito na conversa.
 */
export function answerClientFeedback(db: ClinicDb, input: AnswerClientFeedbackInput, clock: Clock): AnswerClientFeedbackResult {
  if (typeof input.feedbackId !== 'string' || !input.feedbackId) return { status: 'invalid' }
  if (!isChoice(input.choice)) return { status: 'invalid' }
  let comment: string | null = null
  if (input.comment != null) {
    if (typeof input.comment !== 'string') return { status: 'invalid' }
    const trimmed = input.comment.trim()
    if (trimmed.length > CLIENT_FEEDBACK_COMMENT_MAX) return { status: 'invalid' }
    comment = trimmed || null
  }
  if (comment && input.choice === 'easy') return { status: 'invalid' }
  const row = db.get<Row>(
    `SELECT * FROM client_feedback WHERE tenant_id = ? AND id = ? AND contact_id = ?`,
    input.tenantId,
    input.feedbackId,
    input.contactId,
  )
  if (!row) return { status: 'not_found' }
  const now = clock.nowMs()
  if (now - row.offered_at > CLIENT_FEEDBACK_ANSWER_WINDOW_MS) return { status: 'expired' }
  if (row.commented_at != null) return { status: 'closed' }
  db.run(
    `UPDATE client_feedback
        SET choice = ?, answered_at = ?, comment = ?, commented_at = ?
      WHERE tenant_id = ? AND id = ?`,
    input.choice,
    now,
    comment,
    comment ? now : null,
    input.tenantId,
    row.id,
  )
  const saved = db.get<Row>(`SELECT * FROM client_feedback WHERE tenant_id = ? AND id = ?`, input.tenantId, row.id)!
  return { status: 'saved', feedback: snapshot(saved) }
}

/* ------------------------------------------------------------------ */
/* Painel da owner (M-107, M-108)                                       */
/* ------------------------------------------------------------------ */

export function readClientFeedbackOverview(db: ClinicDb, tenantId: string, clock: Clock): ClientFeedbackOverview {
  purgeExpiredClientFeedbackComments(db, tenantId, clock)
  const since = clock.nowMs() - CLIENT_FEEDBACK_SUMMARY_DAYS * DAY_MS
  const rows = db.all<{ choice: string; n: number }>(
    `SELECT choice, COUNT(*) AS n FROM client_feedback
      WHERE tenant_id = ? AND choice IS NOT NULL AND answered_at >= ?
      GROUP BY choice`,
    tenantId,
    since,
  )
  const counts: Record<ClientFeedbackChoice, number> = { easy: 0, medium: 0, hard: 0 }
  for (const r of rows) if (isChoice(r.choice)) counts[r.choice] = Number(r.n)
  const comments = db
    .all<Row>(
      `SELECT * FROM client_feedback
        WHERE tenant_id = ? AND comment IS NOT NULL AND choice IS NOT NULL
        ORDER BY commented_at DESC LIMIT ?`,
      tenantId,
      OWNER_COMMENTS_LIMIT,
    )
    .map((r) => ({
      id: r.id,
      choice: r.choice as ClientFeedbackChoice,
      purpose: r.purpose as ClientFeedbackPurpose,
      serviceName: r.service_name,
      comment: r.comment!,
      commentedAt: r.commented_at!,
    }))
  return {
    enabled: getClientFeedbackSettings(db, tenantId, clock).enabled,
    periodDays: CLIENT_FEEDBACK_SUMMARY_DAYS,
    total: counts.easy + counts.medium + counts.hard,
    counts,
    minForRate: CLIENT_FEEDBACK_MIN_FOR_RATE,
    comments,
  }
}

export function readClientFeedbackOverviewOp(db: ClinicDb, caller: ClinicCaller, clock: Clock): ClientFeedbackOverview {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  return readClientFeedbackOverview(db, meta.tenantId, clock)
}

/**
 * DEC-114: a cliente pediu para parar as automações. Fica marcado na conversa: a retoma da IA
 * depois da página web (DEC-225) não o limpa, e a avaliação não volta a aparecer a este contato.
 */
export function markStopRequested(db: ClinicDb, tenantId: string, conversationId: string, clock: Clock): void {
  db.run(
    `UPDATE conversations SET stop_requested_at = COALESCE(stop_requested_at, ?) WHERE tenant_id = ? AND id = ?`,
    clock.nowMs(),
    tenantId,
    conversationId,
  )
}

/** DEC-114 / DEC-263: conversa com pedido para parar — nenhum envio automático nem retoma da IA. Todo caminho automático novo consulta isto. */
export function isStopRequested(db: ClinicDb, tenantId: string, conversationId: string): boolean {
  const row = db.get<{ at: number | null }>(
    `SELECT stop_requested_at AS at FROM conversations WHERE tenant_id = ? AND id = ?`,
    tenantId,
    conversationId,
  )
  return row?.at != null
}
