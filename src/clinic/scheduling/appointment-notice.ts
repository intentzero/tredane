/**
 * DEC-304 — a clínica avisa a cliente sobre um horário já marcado.
 *
 * Um só caminho para os quatro avisos (pedido de remarcar, pedido para falar, cancelamento e
 * remarcação feitos pela equipe): quem chama nunca testa a janela de 24 h. Dentro dela sai
 * mensagem normal; fora dela, o modelo fixo de utilidade, com um botão de resposta rápida. O
 * toque abre a janela e só então sai o link da página (o link dura 60 min, DEC-199).
 *
 * Cada aviso fica numa linha de `appointment_notices`: estado no horário, limite de insistência
 * e a quem passa a conversa quando a cliente responde (`claimAppointmentNoticeReply`).
 * O texto é do código (DEC-104); a equipe escolhe o motivo e não escreve no modelo.
 */
import type { Clock } from '../../db/clock'
import { clientWebFirstName } from '../../clientweb/first-name'
import { writeOperationalAudit } from '../audit'
import { pauseAiForStaffTakeover } from '../ai/human-handoff'
import { getService } from '../config/services'
import { ensureClinicSettings } from '../config/settings'
import { readZoneSnapshots, zoneLabel } from '../config/zones'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller, workerCaller } from '../envelopes'
import { ConflictError, NotFoundError, ValidationError } from '../errors'
import { isStopRequested } from '../feedback/client-feedback'
import { newId } from '../ids'
import { setConversationAssignee } from '../inbox/conversations'
import { isHumanStaffAuthor } from '../inbox/human-prefix'
import { sendOutboundMessageOp } from '../inbox/operations'
import {
  SYNTHETIC_WHATSAPP_TEMPLATES,
  getWhatsappTemplate,
  upsertWhatsappTemplates,
} from '../inbox/templates'
import { messagingWindowForConversation } from '../inbox/window'
import { assertClinicSchemaReady } from '../migrations'
import type { OutboxRow } from '../outbox'
import { syncOpenOpportunityAssignee } from '../pipeline/appointment-stage'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { formatBookedWhenAt } from './format-booked-when'

import type { AppointmentNoticeKind, NoticeChannel } from './appointment-notice-view'
import { appointmentNoticeBody, type NoticeFacts } from './appointment-notice-copy'

export { appointmentNoticeBody, type NoticeFacts } from './appointment-notice-copy'

export type { AppointmentNoticeKind, AppointmentNoticeView, NoticeChannel } from './appointment-notice-view'
export { latestAppointmentNotices } from './appointment-notice-view'

/** Motivos que a equipe escolhe na folha «Avisar sobre este horário». */
export const STAFF_NOTICE_KINDS = ['reschedule_request', 'talk'] as const
export type StaffNoticeKind = (typeof STAFF_NOTICE_KINDS)[number]

export function isStaffNoticeKind(v: unknown): v is StaffNoticeKind {
  return v === 'reschedule_request' || v === 'talk'
}

export const APPOINTMENT_NOTICE_ACTOR = 'system:appointment-notice'
export const NOTICE_TEMPLATE_LANGUAGE = 'pt_BR'

export const NOTICE_TEMPLATES: Record<AppointmentNoticeKind, string> = {
  reschedule_request: 'tredane_remarcar_horario',
  talk: 'tredane_falar_sobre_horario',
  cancelled: 'tredane_cancelamento_clinica',
  moved: 'tredane_horario_alterado',
}

export const NOTICE_AGENDA_TITLE = 'Abrir agenda'
export const NOTICE_TALK_TITLE = 'Pode falar'

/** Proposto (DEC-304 (v)): um pedido do mesmo motivo por horário a cada 24 h. */
export const NOTICE_REPEAT_MS = 24 * 60 * 60 * 1000
/** Proposto: a resposta da cliente conta como resposta ao aviso durante 7 dias. */
export const NOTICE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export type NoticeButtonAction = 'agenda' | 'talk'

export function noticeButtonId(noticeId: string, action: NoticeButtonAction): string {
  return `notice:${noticeId}:${action}`
}

export function parseNoticeButtonId(
  raw: string,
): { noticeId: string; action: NoticeButtonAction } | null {
  const m = /^notice:([^:]+):(agenda|talk)$/.exec(raw.trim())
  return m ? { noticeId: m[1]!, action: m[2] as NoticeButtonAction } : null
}

function buttonFor(kind: AppointmentNoticeKind): { action: NoticeButtonAction; title: string } {
  return kind === 'talk'
    ? { action: 'talk', title: NOTICE_TALK_TITLE }
    : { action: 'agenda', title: NOTICE_AGENDA_TITLE }
}

type AppointmentRow = {
  id: string
  service_id: string
  starts_at: number
  status: string
  conversation_id: string | null
  contact_label: string | null
}

function loadAppointmentRow(db: ClinicDb, tenantId: string, appointmentId: string) {
  return db.get<AppointmentRow>(
    `SELECT id, service_id, starts_at, status, conversation_id, contact_label
     FROM appointments WHERE tenant_id = ? AND id = ?`,
    tenantId,
    appointmentId,
  )
}

export function noticeFacts(
  db: ClinicDb,
  tenantId: string,
  apt: AppointmentRow,
  clinicName: string | null,
  clock: Clock,
): NoticeFacts {
  const tz = ensureClinicSettings(db, tenantId, clock).timezone
  const svc = getService(db, tenantId, apt.service_id)
  return {
    nome_contato: clientWebFirstName(apt.contact_label) ?? 'tudo bem',
    nome_clinica: clinicName?.trim() || 'clínica',
    data_hora: formatBookedWhenAt(tz, apt.starts_at),
    servico: zoneLabel(svc?.name ?? 'Atendimento', readZoneSnapshots(db, tenantId, 'appointment', apt.id)),
  }
}

/** Modelo aprovado nesta clínica; acrescenta-o do catálogo se a clínica é anterior a ele. */
function ensureNoticeTemplate(db: ClinicDb, tenantId: string, name: string, clock: Clock): boolean {
  const existing = getWhatsappTemplate(db, tenantId, name, NOTICE_TEMPLATE_LANGUAGE)
  if (existing) return existing.status === 'approved'
  const seed = SYNTHETIC_WHATSAPP_TEMPLATES.find(
    (t) => t.name === name && t.language === NOTICE_TEMPLATE_LANGUAGE,
  )
  if (!seed) return false
  upsertWhatsappTemplates(db, tenantId, [seed], clock)
  return seed.status === 'approved'
}

export type DeliverNoticeResult =
  | {
      status: 'sent'
      channel: NoticeChannel
      noticeId: string
      outbox: OutboxRow[]
    }
  | { status: 'window_closed' | 'no_template' | 'failed'; outbox: OutboxRow[] }

export type DeliverNoticeInput = {
  appointmentId: string
  kind: AppointmentNoticeKind
  clientRequestId: string
  /** Pessoa da equipe que avisou (a resposta da cliente passa para ela). */
  actorClerkUserId: string
  actorDisplayName: string | null
  clinicName: string | null
  /**
   * Dentro da janela, cancelamento e remarcação mantêm o texto curto que já existia
   * (`Cancelado: …`). Omitido: o texto do aviso.
   */
  inWindowBody?: string
  /** Autor da mensagem dentro da janela (cancelamento e remarcação mantêm o seu). */
  inWindowAuthor?: { id: string; displayName: string }
  /**
   * Fora da janela sai o modelo só quando uma pessoa da equipe agiu (painel). Um caminho
   * da própria cliente (página, proposta) fica como estava: sem mensagem.
   */
  allowTemplate: boolean
}

/**
 * O caminho único (DEC-304(4)). Não lança por falha de envio: devolve o estado para o
 * chamador mostrar («Não foi entregue», «janela fechada»).
 */
export function deliverAppointmentNotice(
  db: ClinicDb,
  tenantId: string,
  input: DeliverNoticeInput,
  clock: Clock,
): DeliverNoticeResult {
  const apt = loadAppointmentRow(db, tenantId, input.appointmentId)
  if (!apt?.conversation_id) return { status: 'failed', outbox: [] }
  const conversationId = apt.conversation_id
  const now = clock.nowMs()
  const window = messagingWindowForConversation(db, tenantId, conversationId, now)
  if (!window.open && !input.allowTemplate) return { status: 'window_closed', outbox: [] }

  const facts = noticeFacts(db, tenantId, apt, input.clinicName, clock)
  const noticeId = newId('ntc')
  const button = buttonFor(input.kind)
  const author = input.inWindowAuthor ?? {
    id: APPOINTMENT_NOTICE_ACTOR,
    displayName: input.actorDisplayName?.trim() || 'Equipe',
  }
  const caller = workerCaller(tenantId, author.id)
  let channel: NoticeChannel
  let messageId: string
  let outbox: OutboxRow[]
  try {
    if (window.open) {
      channel = 'text'
      const body = input.inWindowBody ?? appointmentNoticeBody(input.kind, facts)
      // Remarcar leva o botão; falar, cancelar e remarcação feita vão como texto.
      const withButton = !input.inWindowBody && input.kind === 'reschedule_request'
      const sent = sendOutboundMessageOp(
        db,
        caller,
        {
          conversationId,
          body,
          ...(withButton
            ? { interactive: { buttons: [{ id: noticeButtonId(noticeId, button.action), title: button.title }] } }
            : {}),
          omitHumanTeamAugment: true,
          clientRequestId: input.clientRequestId,
          authorClerkUserId: author.id,
          authorDisplayName: author.displayName,
        },
        clock,
      )
      messageId = sent.value.message.id
      outbox = sent.outbox
    } else {
      channel = 'template'
      const name = NOTICE_TEMPLATES[input.kind]
      if (!ensureNoticeTemplate(db, tenantId, name, clock)) return { status: 'no_template', outbox: [] }
      const sent = sendOutboundMessageOp(
        db,
        caller,
        {
          conversationId,
          template: {
            name,
            language: NOTICE_TEMPLATE_LANGUAGE,
            params: { ...facts },
            quickReplyPayloads: [noticeButtonId(noticeId, button.action)],
          },
          clientRequestId: input.clientRequestId,
          authorClerkUserId: APPOINTMENT_NOTICE_ACTOR,
          authorDisplayName: input.actorDisplayName?.trim() || 'Equipe',
        },
        clock,
      )
      messageId = sent.value.message.id
      outbox = sent.outbox
    }
  } catch (err) {
    if (err instanceof ValidationError && err.code.startsWith('template_')) {
      return { status: 'no_template', outbox: [] }
    }
    if (err instanceof ValidationError || err instanceof ConflictError) {
      return { status: 'failed', outbox: [] }
    }
    throw err
  }

  db.run(
    `INSERT INTO appointment_notices (
      id, tenant_id, appointment_id, conversation_id, kind, channel, message_id,
      author_clerk_user_id, author_display_name, sent_at, answered_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    noticeId,
    tenantId,
    apt.id,
    conversationId,
    input.kind,
    channel,
    messageId,
    input.actorClerkUserId,
    input.actorDisplayName,
    now,
  )
  writeOperationalAudit(
    db,
    {
      tenantId,
      actor: input.actorClerkUserId,
      action: 'appointment.notice_sent',
      objectType: 'appointment',
      objectId: apt.id,
      detail: { kind: input.kind, channel, noticeId },
    },
    clock,
  )
  return { status: 'sent', channel, noticeId, outbox }
}

export type StaffNoticeInput = {
  appointmentId: string
  kind: StaffNoticeKind
  clientRequestId: string
  actorClerkUserId: string
  actorDisplayName: string | null
}

/**
 * Folha «Avisar sobre este horário» (M-123). Recusa: horário que já não é futuro e
 * confirmado, contato bloqueado ou que pediu para parar (DEC-114, padrão Proposto do
 * ponto (iv)) e o mesmo motivo repetido em menos de 24 h (ponto (v)).
 */
export function sendStaffAppointmentNotice(
  db: ClinicDb,
  tenantId: string,
  input: StaffNoticeInput,
  deps: { clinicName: string | null },
  clock: Clock,
): Extract<DeliverNoticeResult, { status: 'sent' }> | { status: 'no_template' | 'failed'; outbox: OutboxRow[] } {
  if (!isStaffNoticeKind(input.kind)) {
    throw new ValidationError('invalid_notice_kind', 'Motivo do aviso inválido')
  }
  const now = clock.nowMs()
  const apt = loadAppointmentRow(db, tenantId, input.appointmentId)
  if (!apt) throw new NotFoundError('appointment_not_found', `compromisso ${input.appointmentId}`)
  if (apt.status !== 'confirmed' || apt.starts_at <= now) {
    throw new ConflictError('notice_not_applicable', 'Só dá para avisar sobre um horário futuro confirmado')
  }
  if (!apt.conversation_id) {
    throw new ConflictError('notice_no_conversation', 'Este horário não tem conversa no WhatsApp')
  }
  const blocked = db.get<{ blocked_at: number | null }>(
    `SELECT c.blocked_at FROM conversations v JOIN contacts c
       ON c.tenant_id = v.tenant_id AND c.id = v.contact_id
     WHERE v.tenant_id = ? AND v.id = ?`,
    tenantId,
    apt.conversation_id,
  )
  if (blocked?.blocked_at != null) {
    throw new ValidationError('contact_blocked', 'Este contato está bloqueado.')
  }
  if (isStopRequested(db, tenantId, apt.conversation_id)) {
    throw new ConflictError('contact_stopped', 'O contato pediu para não receber mensagens automáticas.')
  }
  const recent = db.get<{ sent_at: number }>(
    `SELECT sent_at FROM appointment_notices
     WHERE tenant_id = ? AND appointment_id = ? AND kind = ? AND sent_at > ?
     ORDER BY sent_at DESC LIMIT 1`,
    tenantId,
    apt.id,
    input.kind,
    now - NOTICE_REPEAT_MS,
  )
  if (recent) {
    throw new ConflictError('notice_too_soon', 'Este aviso já saiu nas últimas 24 horas', {
      sentAt: recent.sent_at,
    })
  }
  const result = deliverAppointmentNotice(
    db,
    tenantId,
    {
      appointmentId: apt.id,
      kind: input.kind,
      clientRequestId: input.clientRequestId,
      actorClerkUserId: input.actorClerkUserId,
      actorDisplayName: input.actorDisplayName,
      clinicName: deps.clinicName,
      allowTemplate: true,
    },
    clock,
  )
  if (result.status === 'sent') return result
  return { status: result.status === 'no_template' ? 'no_template' : 'failed', outbox: result.outbox }
}

/**
 * A cliente escreveu ou tocou num botão (dentro da transação do ingest). Marca os avisos
 * ainda sem resposta como respondidos e, se o último foi um modelo ou um pedido da equipe,
 * passa a conversa a quem avisou e pausa a IA (DEC-304(7)). Sem frase automática.
 */
export function claimAppointmentNoticeReply(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  clock: Clock,
  opts: { reopened?: boolean } = {},
): OutboxRow[] {
  const now = clock.nowMs()
  const open = db.all<{
    id: string
    kind: AppointmentNoticeKind
    channel: NoticeChannel
    author_clerk_user_id: string
    author_display_name: string | null
  }>(
    `SELECT id, kind, channel, author_clerk_user_id, author_display_name
     FROM appointment_notices
     WHERE tenant_id = ? AND conversation_id = ? AND answered_at IS NULL AND sent_at > ?
     ORDER BY sent_at DESC, id DESC`,
    tenantId,
    conversationId,
    now - NOTICE_REPLY_WINDOW_MS,
  )
  if (open.length === 0) return []
  db.run(
    `UPDATE appointment_notices SET answered_at = ?
     WHERE tenant_id = ? AND conversation_id = ? AND answered_at IS NULL`,
    now,
    tenantId,
    conversationId,
  )
  const latest = open[0]!
  const routes =
    (latest.channel === 'template' || isStaffNoticeKind(latest.kind)) &&
    isHumanStaffAuthor(latest.author_clerk_user_id)
  if (!routes) return []
  const conv = db.get<{ assignee: string | null }>(
    `SELECT assignee_clerk_user_id AS assignee FROM conversations WHERE tenant_id = ? AND id = ?`,
    tenantId,
    conversationId,
  )
  // Outra pessoa da equipe já está com a conversa: fica com ela. Numa conversa
  // encerrada ninguém está a atender: o responsável que ficou do encerramento não
  // conta (encerrar não o limpa), e a resposta passa a quem avisou.
  const someoneAttending = !opts.reopened && isHumanStaffAuthor(conv?.assignee)
  if (!someoneAttending && conv?.assignee !== latest.author_clerk_user_id) {
    setConversationAssignee(db, {
      tenantId,
      conversationId,
      assigneeClerkUserId: latest.author_clerk_user_id,
      assigneeDisplayName: latest.author_display_name,
      updatedAt: now,
    })
    syncOpenOpportunityAssignee(db, {
      tenantId,
      conversationId,
      assigneeClerkUserId: latest.author_clerk_user_id,
      assigneeDisplayName: latest.author_display_name,
      updatedAt: now,
    })
  }
  return pauseAiForStaffTakeover(db, tenantId, conversationId, clock)
}

/** Aviso pelo id (toque no botão do modelo ou da mensagem). */
export function loadAppointmentNotice(
  db: ClinicDb,
  tenantId: string,
  noticeId: string,
): { id: string; appointmentId: string; conversationId: string; kind: AppointmentNoticeKind } | null {
  const row = db.get<{
    id: string
    appointment_id: string
    conversation_id: string
    kind: AppointmentNoticeKind
  }>(
    `SELECT id, appointment_id, conversation_id, kind FROM appointment_notices
     WHERE tenant_id = ? AND id = ?`,
    tenantId,
    noticeId,
  )
  return row
    ? { id: row.id, appointmentId: row.appointment_id, conversationId: row.conversation_id, kind: row.kind }
    : null
}

/** Operação da rota (o DO e o gateway em memória): valida quem chama e a clínica. */
export function staffNoticeOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: StaffNoticeInput,
  deps: { clinicName: string | null },
  clock: Clock,
): {
  value:
    | { status: 'sent'; channel: NoticeChannel; noticeId: string }
    | { status: 'no_template' | 'failed' }
  outbox: OutboxRow[]
} {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const r = sendStaffAppointmentNotice(db, meta.tenantId, input, deps, clock)
  return r.status === 'sent'
    ? { value: { status: 'sent', channel: r.channel, noticeId: r.noticeId }, outbox: r.outbox }
    : { value: { status: r.status }, outbox: r.outbox }
}
