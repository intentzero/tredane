import { ensureClinicSettings } from '../config/settings'
import { clinicCivilDateFromUtc } from '../scheduling/timezone'
import { readContactDetails, type ContactDetails } from '../profile/contact-details'
import type { Clock } from '../../db/clock'
import { closeRequestByTeam, listOpenRequests, type ClientWebRequest } from '../../clientweb/requests'
import {
  latestAppointmentNotices,
  noticeTemplateApprovals,
  type AppointmentNoticeKind,
  type AppointmentNoticeView,
} from '../scheduling/appointment-notice-view'
import { readContactProfile, readProfilesByContact, type ContactProfile } from '../profile/contact-profile'
import { attachSuggestionToOutboundOp } from '../ai/operations'
import { clearBookingFrame, getBookingFrame, getScheduleSession } from '../ai/schedule-session'
import { writeOperationalAudit } from '../audit'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { ClinicError, ConflictError, NotFoundError, ValidationError } from '../errors'
import { recordInboundEvent } from '../inbound'
import { assertClinicSchemaReady } from '../migrations'
import {
  acknowledgeOutboxResult,
  insertOutboxEvent,
  type OutboxRow,
} from '../outbox'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import {
  clearConversationUnread,
  countInboxFilters,
  createConversation,
  findConversationForContact,
  getConversation,
  getConversationWithContact,
  isContactLabelFilter,
  listContactsDirectory,
  listConversations,
  contactVisitsByContact,
  loadContactSummary,
  requireConversation,
  setConversationAssignee,
  setConversationStatus,
  touchConversationMessage,
  type ContactDirectoryFilter,
} from './conversations'
import { getService } from '../config/services'
import { getResource } from '../config/resources'
import { occupiedMinutes } from '../config/validation'
import { readZoneSnapshots, zoneLabel } from '../config/zones'
import { AI_AUTOBOOK_ACTOR } from '../constants'
import type { AppointmentListItem } from '../scheduling/booking-types'
import { findMessageByExternalId, insertMessage, listMessages } from './messages'
import { captionFromBody, listAttachmentsForMessage, summarizeAttachment } from '../attachments'
import {
  clearIdleSuppressed,
  rescheduleConversationIdle,
} from '../followup/idle-state'
import { CLIENT_WEB_CTA_TEXT } from '../../clientweb/offer'
import {
  applyHumanOutboundPrefix,
  isHumanStaffAuthor,
  isRoleOnlyDisplayName,
  shouldPrefixHumanOutbound,
} from './human-prefix'
import {
  augmentOutboundWithHumanTeam,
  augmentIntentWithHumanTeam,
  HUMAN_HANDOFF_BUTTON_ID,
  HUMAN_HANDOFF_BUTTON_TITLE,
  pauseAiForStaffTakeover,
  resumeAiReply,
} from '../ai/human-handoff'
import { isStopRequested } from '../feedback/client-feedback'
import {
  HANDOVER_NOTICE_ACTOR,
  HANDOVER_NOTICE_DISPLAY,
  handoverKindForAssignment,
  handoverNoticeText,
  isHandoverNoticeAuthor,
  type HandoverNoticeKind,
} from './handover-notice'
import { AI_ACTOR_NAME, isAiActorId } from '../ai-actor'
import {
  applyOutboundDeliveryUpdate,
  recordOutboundProviderError,
  recordOutboundPricing,
  findOutboundByClientRequestId,
  findOutboundByProviderMessageId,
  insertOutboundMessage,
  setOutboundOutboxEventId,
  type OutboundMessageRow,
} from './outbound'
import { outboundIntent, type OutboundIntent, type OutboundPurpose } from '../channel/intent'
import type { DeliveryVerdict } from '../channel/port'
import { contactHasPendingPix } from './pending-pix'
import { isDemoTenantId } from '../demo/ids'
import {
  CHANNEL_CAPABILITIES,
  CLINIC_DEFAULT_CHANNEL,
  channelCanSpeak,
  channelConversationWindow,
  channelPreApprovedActionLabels,
  channelPreApprovedReady,
  getWhatsappChannel,
  applyOutboundIntent,
  validateTemplateSend,
} from '../whatsapp'
import { advanceToInServiceIfNew } from '../pipeline/auto-stage'
import { syncOpenOpportunityAssignee } from '../pipeline/appointment-stage'
import { findOpenOpportunityForConversation } from '../pipeline/opportunities'
import { OPPORTUNITY_STAGE_LABELS } from '../constants'
import { closeOpenOpportunityIfNoFuture } from '../followup/terminar-close-opportunity'
import {
  getActiveProposalForConversation,
  retireActiveProposal,
} from '../proposals/proposals'
import {
  listOpenPendingCommunicationsForConversation,
  resolvePendingCommunication,
} from '../proposals/pending-communication'
import type {
  AssignConversationInput,
  BlockContactInput,
  CloseConversationInput,
  ConversationDetail,
  ConversationListItem,
  ConversationRow,
  InboxCounts,
  ListConversationsInput,
  MarkReadInput,
  MessageRow,
  SendOutboundInput,
  UnblockContactInput,
} from './types'
import {
  clearConversationReviewFlag,
  flagConversationForReview,
  type ReviewFlagReason,
  type ReviewFlagSource,
} from './review-flag'
import { makeWaitAlertCalculator } from './wait-alert'
import {
  CHANNEL_MARK_READ_TYPE,
  CHANNEL_SEND_TYPE,
  parseChannelDeliveryState,
} from '../channel/port'

export type InboxMutationResult<T> = {
  value: T
  outbox: OutboxRow[]
}

function requireActor(caller: ClinicCaller): string {
  if (!caller.actorId) {
    throw new ValidationError('actor_required', 'Actor obrigatório para esta operação')
  }
  return caller.actorId
}

export function listConversationsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: ListConversationsInput,
  clock: Clock,
): { items: ConversationListItem[]; nextBefore: number | null; counts: InboxCounts } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const listed = listConversations(db, meta.tenantId, input)
  const counts = countInboxFilters(db, meta.tenantId, input.viewerClerkUserId)
  const waitAlertAt = makeWaitAlertCalculator(db, meta.tenantId, clock)
  // DEC-349 (REQ-133): o próximo horário ou o último procedimento separa homónimos na lista.
  const visits = contactVisitsByContact(
    db,
    meta.tenantId,
    [...new Set(listed.items.map((it) => it.contactId))],
    clock.nowMs(),
  )
  const items = listed.items.map((it) => {
    const withVisit = {
      ...it,
      nextVisit: visits.next.get(it.contactId) ?? null,
      lastVisit: visits.last.get(it.contactId) ?? null,
    }
    return it.status !== 'closed' && it.lastMessageDirection === 'inbound' && it.lastMessageAt != null
      ? { ...withVisit, waitAlertAt: waitAlertAt(it.lastMessageAt) }
      : withVisit
  })
  return { ...listed, items, counts }
}

export function getConversationDetailOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { conversationId: string; messageLimit?: number; before?: number | null },
  clock: Clock,
): ConversationDetail {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const item = getConversationWithContact(db, meta.tenantId, input.conversationId)
  if (!item) {
    throw new NotFoundError('conversation_not_found', 'Conversa não encontrada nesta clínica')
  }
  const page = listMessages(db, meta.tenantId, {
    conversationId: input.conversationId,
    limit: input.messageLimit,
    before: input.before,
  })
  // O tempo que falta para a equipe vem do canal (ADR-0024 §3.4).
  const messagingWindow = channelConversationWindow(
    db,
    meta.tenantId,
    input.conversationId,
    clock.nowMs(),
  )
  const messages = page.messages.map((m) => {
    const atts = listAttachmentsForMessage(db, meta.tenantId, m.id, { includeDeleted: true })
    if (atts.length === 0) return m
    return {
      ...m,
      caption: captionFromBody(m.body),
      attachments: atts.map((a) => summarizeAttachment(a)),
    }
  })
  return {
    ...item,
    messages,
    messagesHasMore: page.hasMore,
    messagesNextBefore: page.nextBefore,
    messagingWindow,
    contactHasPendingPix: contactHasPendingPix(db, meta.tenantId, item.contactId, clock.nowMs()),
    opportunity: (() => {
      const opp = findOpenOpportunityForConversation(db, meta.tenantId, input.conversationId)
      if (!opp) return null
      const stage = opp.stage === 'horario_proposto' ? 'em_atendimento' : opp.stage
      return {
        id: opp.id,
        stage,
        label: OPPORTUNITY_STAGE_LABELS[stage],
        updatedAt: opp.updatedAt,
      }
    })(),
    activeProposal: (() => {
      const p = getActiveProposalForConversation(
        db,
        meta.tenantId,
        input.conversationId,
        clock,
      )
      if (!p) return null
      return {
        id: p.id,
        version: p.version,
        state: p.state,
        serviceName: p.serviceName,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
        expiresAt: p.expiresAt,
        resultKind: p.resultKind,
        sendProviderMessageId: p.sendProviderMessageId,
      }
    })(),
    pendingCommunications: listOpenPendingCommunicationsForConversation(
      db,
      meta.tenantId,
      input.conversationId,
    ).map((c) => ({
      id: c.id,
      kind: c.kind,
      status: c.status,
      startedAt: c.startedAt,
      alertAfterAt: c.alertAfterAt,
      alertedAt: c.alertedAt,
      detailText: c.detailText,
      proposalId: c.proposalId,
    })),
    aiReplyPause: (() => {
      const row = db.get<{ at: number | null; reason: string | null }>(
        `SELECT ai_reply_paused_at AS at, ai_reply_pause_reason AS reason
         FROM conversations WHERE tenant_id = ? AND id = ?`,
        meta.tenantId,
        input.conversationId,
      )
      if (!row?.at) return null
      return { at: row.at, reason: row.reason ?? 'off_purpose' }
    })(),
    scheduleHint: (() => {
      const session = getScheduleSession(db, meta.tenantId, input.conversationId)
      if (!session) return null
      const frame = getBookingFrame(db, meta.tenantId, input.conversationId)
      return {
        serviceId: session.serviceId,
        // #472: day_label órfã — não expor valor relativo; painel usa `date`.
        dayLabel: null,
        date: frame?.date ?? null,
        period: session.period,
      }
    })(),
  }
}

export type ContactAppointmentItem = AppointmentListItem & {
  /** DEC-304(8): último aviso da clínica sobre este horário. */
  lastNotice?: AppointmentNoticeView | null
}

function listAppointmentsForContact(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  clock: Clock,
): { upcoming: ContactAppointmentItem[]; past: ContactAppointmentItem[] } {
  const now = clock.nowMs()
  const rows = db.all<{
    id: string
    service_id: string
    professional_id: string
    room_resource_id: string | null
    starts_at: number
    ends_at: number
    status: string
    contact_label: string | null
    contact_id: string | null
    conversation_id: string | null
    opportunity_id: string | null
    version: number | null
    change_reason: string | null
    occupies_until: number | null
    default_duration_minutes: number | null
    applied_duration_minutes: number | null
    confirmed_by: string | null
    attendance: string | null
  }>(
    `SELECT id, service_id, professional_id, room_resource_id,
            starts_at, ends_at, status, contact_label,
            contact_id, conversation_id, opportunity_id,
            version, change_reason, occupies_until,
            default_duration_minutes, applied_duration_minutes, confirmed_by,
            attendance
     FROM appointments
     WHERE tenant_id = ? AND contact_id = ?
     ORDER BY starts_at DESC, id
     LIMIT 40`,
    tenantId,
    contactId,
  )

  const items: ContactAppointmentItem[] = []
  for (const row of rows) {
    const svc = getService(db, tenantId, row.service_id)
    const pro = getResource(db, tenantId, row.professional_id, clock)
    const room = row.room_resource_id
      ? getResource(db, tenantId, row.room_resource_id, clock)
      : null
    const occupiesUntil =
      row.occupies_until ??
      (svc
        ? row.starts_at + occupiedMinutes(svc.durationMinutes, svc.bufferMinutes) * 60_000
        : row.ends_at)
    items.push({
      id: row.id,
      serviceId: row.service_id,
      serviceName: zoneLabel(
        svc?.name ?? row.service_id,
        readZoneSnapshots(db, tenantId, 'appointment', row.id),
      ),
      professionalId: row.professional_id,
      professionalName: pro?.name ?? row.professional_id,
      roomResourceId: row.room_resource_id,
      roomResourceName: room?.name ?? null,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      occupiesUntil,
      status: row.status as 'confirmed' | 'cancelled',
      contactLabel: row.contact_label,
      contactId: row.contact_id,
      conversationId: row.conversation_id,
      opportunityId: row.opportunity_id,
      version: row.version ?? 1,
      changeReason: row.change_reason,
      durationAdjusted:
        row.applied_duration_minutes != null &&
        row.default_duration_minutes != null &&
        row.applied_duration_minutes !== row.default_duration_minutes,
      bookedByAi: row.confirmed_by === AI_AUTOBOOK_ACTOR,
      // DEC-358: a folha «Horários e procedimentos» mostra Compareceu ou Faltou por horário.
      attendance: row.attendance === 'arrived' || row.attendance === 'no_show' ? row.attendance : null,
    })
  }

  const notices = latestAppointmentNotices(
    db,
    tenantId,
    items.filter((a) => a.startsAt > now && a.status === 'confirmed').map((a) => a.id),
  )
  for (const a of items) {
    const n = notices.get(a.id)
    if (n) a.lastNotice = n
  }
  const upcoming = items
    .filter((a) => a.startsAt > now && a.status === 'confirmed')
    .sort((a, b) => a.startsAt - b.startsAt)
  const past = items
    .filter((a) => a.startsAt <= now || a.status === 'cancelled')
    .sort((a, b) => b.startsAt - a.startsAt)
  return { upcoming, past }
}

export function listContactsDirectoryOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: {
    q?: string | null
    filter?: ContactDirectoryFilter
    limit?: number
  },
  clock: Clock,
): {
  contacts: ReturnType<typeof listContactsDirectory>['items']
  nextBefore: null
} {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const nowMs = clock.nowMs()
  // DEC-349: «o mês» é o da clínica, não o do servidor.
  const tz = ensureClinicSettings(db, meta.tenantId, clock).timezone || 'America/Sao_Paulo'
  // DEC-281 (M-121): só os filtros por etiqueta leem os perfis (a mesma regra da ficha).
  const profiles =
    input.filter && isContactLabelFilter(input.filter)
      ? new Map(
          [...readProfilesByContact(db, meta.tenantId, nowMs)].map(([id, p]) => [
            id,
            {
              labelIds: p.labels.map((l) => l.id),
              attended: p.attended,
              lastAttendedAt: p.lastAttendedAt,
              spentCents: p.spentCents,
            },
          ]),
        )
      : undefined
  const result = listContactsDirectory(db, meta.tenantId, {
    q: input.q,
    filter: input.filter,
    limit: input.limit,
    nowMs,
    currentMonth: Number(clinicCivilDateFromUtc(tz, nowMs).slice(5, 7)),
    profiles,
  })
  return { contacts: result.items, nextBefore: result.nextBefore }
}

export function getContactDetailOp(
  db: ClinicDb,
  caller: ClinicCaller,
  contactId: string,
  clock: Clock,
): {
  contact: NonNullable<ReturnType<typeof loadContactSummary>>
  conversations: ConversationListItem[]
  hasPendingPix: boolean
  appointments: { upcoming: ContactAppointmentItem[]; past: ContactAppointmentItem[] }
  /** DEC-281: o que as marcações dizem do contato; só informa a equipe. */
  profile: ContactProfile
  /** DEC-310: modelo de cada aviso aprovado na Meta (envio fora das 24 h). */
  noticeTemplates: Record<AppointmentNoticeKind, boolean>
  /** DEC-323 (3): pedidos da página do cliente ainda abertos (marcação com sinal pela equipe ou cancelamento). */
  clientWebRequests: ClientWebRequest[]
  /** DEC-349: aniversário, ofertas, nome de tratamento, foto e pedido de apagar. Não vai à IA. */
  details: ContactDetails
} {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const contact = loadContactSummary(db, meta.tenantId, contactId)
  if (!contact) {
    throw new NotFoundError('contact_not_found', 'Contacto não encontrado nesta clínica')
  }
  // Só as conversas deste contato: as 100 mais recentes da clínica podiam não as incluir.
  const { items: conversations } = listConversations(db, meta.tenantId, {
    filter: 'all',
    contactId,
    limit: 100,
  })
  const hasPendingPix = contactHasPendingPix(db, meta.tenantId, contactId, clock.nowMs())
  const appointments = listAppointmentsForContact(db, meta.tenantId, contactId, clock)
  const profile = readContactProfile(db, meta.tenantId, contactId, clock)!
  const noticeTemplates = noticeTemplateApprovals((purpose) =>
    channelPreApprovedReady(db, meta.tenantId, purpose),
  )
  const clientWebRequests = listOpenRequests(db, meta.tenantId, contactId, clock)
  const details = readContactDetails(db, meta.tenantId, contactId)!
  return { contact, conversations, hasPendingPix, appointments, profile, noticeTemplates, clientWebRequests, details }
}

/** DEC-323 (3): a equipe fecha um pedido da página (já tratado, recusado ou combinado de outra forma). */
export function closeClientWebRequestOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { contactId: string; requestId: string },
  clock: Clock,
): { status: 'closed' | 'not_found' } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const status = closeRequestByTeam(
    db,
    meta.tenantId,
    { ...input, actor: caller.actorId ? `user:${caller.actorId}` : 'team' },
    clock,
  )
  return { status }
}

function timelinePartyLabel(
  clerkUserId: string | null,
  displayName: string | null,
): string {
  if (isAiActorId(clerkUserId)) return AI_ACTOR_NAME
  const name = (displayName ?? '').trim()
  if (name && !isRoleOnlyDisplayName(name)) return name
  return 'membro'
}

/**
 * Assumir / transferir responsável.
 * Atribuição é campo separado do status (states.md).
 * Last-write-wins no DO; assignment_version incrementa sempre.
 */
export function assignConversationOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: AssignConversationInput,
  clock: Clock,
): InboxMutationResult<{
  conversation: ConversationListItem
  systemMessage: MessageRow | null
  versionMatched: boolean
  /** DEC-274(6): aviso ao contato pela troca de responsável. */
  handoverNotice: HandoverNoticeStatus
}> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  requireActor(caller)

  let handoverKind: Exclude<HandoverNoticeKind, 'returned_to_ai'> | null = null
  const assigned = db.transactionSync(() => {
    const before = requireConversation(db, meta.tenantId, input.conversationId)
    handoverKind = handoverKindForAssignment({
      beforeAssignee: before.assigneeClerkUserId,
      afterAssignee: input.assigneeClerkUserId,
      actor: input.actorClerkUserId,
      isHumanStaff: isHumanStaffAuthor,
    })
    const versionMatched =
      input.expectedAssignmentVersion == null ||
      input.expectedAssignmentVersion === before.assignmentVersion

    if (input.assigneeClerkUserId === before.assigneeClerkUserId) {
      const pauseOutbox =
        input.assigneeClerkUserId && isHumanStaffAuthor(input.assigneeClerkUserId)
          ? pauseAiForStaffTakeover(db, meta.tenantId, input.conversationId, clock)
          : []
      const item = getConversationWithContact(db, meta.tenantId, input.conversationId)!
      return {
        value: { conversation: item, systemMessage: null, versionMatched },
        outbox: pauseOutbox,
      }
    }

    const actorLabel = timelinePartyLabel(input.actorClerkUserId, input.actorDisplayName)
    const assigneeLabel = timelinePartyLabel(
      input.assigneeClerkUserId,
      input.assigneeDisplayName,
    )

    const now = clock.nowMs()
    const updated = setConversationAssignee(db, {
      tenantId: meta.tenantId,
      conversationId: input.conversationId,
      assigneeClerkUserId: input.assigneeClerkUserId,
      assigneeDisplayName: input.assigneeDisplayName,
      updatedAt: now,
    })
    syncOpenOpportunityAssignee(db, {
      tenantId: meta.tenantId,
      conversationId: input.conversationId,
      assigneeClerkUserId: input.assigneeClerkUserId,
      assigneeDisplayName: input.assigneeDisplayName,
      updatedAt: now,
    })

    // Quem passa a ser responsável por si mesmo assume, viesse a conversa da IA, de outra
    // pessoa ou de ninguém (nunca «Paulo transferiu para Paulo»); a mesma regra decide o
    // aviso ao contato (`handoverKindForAssignment`).
    let systemBody: string
    if (!input.assigneeClerkUserId) {
      systemBody = `${actorLabel} deixou a conversa sem ninguém a atender`
    } else if (input.assigneeClerkUserId === input.actorClerkUserId) {
      systemBody = `${actorLabel} assumiu a conversa`
    } else if (before.assigneeClerkUserId) {
      systemBody = `${actorLabel} transferiu para ${assigneeLabel}`
    } else {
      systemBody = `${actorLabel} atribuiu a ${assigneeLabel}`
    }

    const systemMessage = insertMessage(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: input.conversationId,
        direction: 'system',
        body: systemBody,
        deliveryState: 'received',
        authorClerkUserId: input.actorClerkUserId,
        authorDisplayName: input.actorDisplayName,
        createdAt: now,
      },
      clock,
    )

    touchConversationMessage(db, {
      tenantId: meta.tenantId,
      conversationId: input.conversationId,
      preview: systemBody,
      direction: 'system',
      at: now,
      bumpUnread: false,
      reopenIfClosed: false,
      // Lista: não usar «X transferiu para Y» / «assumiu» — já há marcador IA/Você.
      keepListPreview: true,
    })

    let clearedAwaitingTeam = false
    if (input.assigneeClerkUserId) {
      for (const pending of listOpenPendingCommunicationsForConversation(
        db,
        meta.tenantId,
        input.conversationId,
      )) {
        if (pending.kind === 'alter_awaiting_team') {
          resolvePendingCommunication(db, meta.tenantId, pending.id, clock)
          clearedAwaitingTeam = true
        }
      }
      if (clearedAwaitingTeam) {
        // DEC-155 / ganchos de alerta: Assumir cancela o timeout de devolução à IA.
        // A IA continua pausada até «Devolver à IA» (DEC-083).
        db.run(
          `UPDATE conversations SET ai_handoff_timeout_at = NULL, updated_at = ?
           WHERE tenant_id = ? AND id = ?`,
          now,
          meta.tenantId,
          input.conversationId,
        )
      }
    }

    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: input.actorClerkUserId,
        action: 'conversation.assigned',
        objectType: 'conversation',
        objectId: input.conversationId,
        detail: {
          from: before.assigneeClerkUserId,
          to: input.assigneeClerkUserId,
          assignmentVersion: updated.assignmentVersion,
          versionMatched,
        },
      },
      clock,
    )

    const outbox = insertOutboxEvent(
      db,
      {
        tenantId: meta.tenantId,
        type: 'conversation.assigned',
        aggregateType: 'conversation',
        aggregateId: input.conversationId,
        idempotencyKey: `conversation.assigned:${input.conversationId}:v${updated.assignmentVersion}`,
        payload: {
          conversationId: input.conversationId,
          assigneeClerkUserId: input.assigneeClerkUserId,
          assigneeDisplayName: input.assigneeDisplayName,
          assignmentVersion: updated.assignmentVersion,
          actorClerkUserId: input.actorClerkUserId,
          systemMessageId: systemMessage.id,
          // Gancho para alertas do painel (DEC-156): Assumir limpa badge/toast/notifs.
          clearedAwaitingTeam,
        },
      },
      clock,
    )

    // DEC-062: assumir a conversa tira a oportunidade de «Novo contato» (transferir não altera).
    const staffPauseOutbox =
      input.assigneeClerkUserId && isHumanStaffAuthor(input.assigneeClerkUserId)
        ? pauseAiForStaffTakeover(db, meta.tenantId, input.conversationId, clock)
        : []

    const stageOutbox =
      input.assigneeClerkUserId && input.assigneeClerkUserId === input.actorClerkUserId
        ? advanceToInServiceIfNew(
            db,
            {
              tenantId: meta.tenantId,
              conversationId: input.conversationId,
              actorClerkUserId: input.actorClerkUserId,
              actorDisplayName: input.actorDisplayName,
              now,
              reason: 'assumed',
            },
            clock,
          )
        : null

    const item = getConversationWithContact(db, meta.tenantId, input.conversationId)!
    const base = stageOutbox ? [outbox, stageOutbox] : [outbox]
    return {
      value: { conversation: item, systemMessage, versionMatched },
      outbox: [...base, ...staffPauseOutbox],
    }
  })

  // DEC-274(6): fora da transacção — o envio abre a sua (como o aviso do Encerrar).
  const kind = handoverKind as Exclude<HandoverNoticeKind, 'returned_to_ai'> | null
  const notice = kind
    ? sendHandoverNoticeOp(
        db,
        caller,
        { conversationId: input.conversationId, kind, staffDisplayName: input.assigneeDisplayName },
        clock,
      )
    : { status: 'skipped' as const, outbox: [] as OutboxRow[] }
  const conversation = notice.outbox.length
    ? getConversationWithContact(db, meta.tenantId, input.conversationId)!
    : assigned.value.conversation
  return {
    value: { ...assigned.value, conversation, handoverNotice: notice.status },
    outbox: [...assigned.outbox, ...notice.outbox],
  }
}

export type HandoverNoticeStatus = 'sent' | 'skipped' | 'window_closed' | 'failed'

/**
 * DEC-274(6) — envia ao contato a frase fixa da troca de mãos.
 *
 * Melhor esforço, como o aviso do Encerrar: nunca impede a troca. Não sai com a conversa
 * encerrada, o contato bloqueado (o envio recusa), pedido para parar (DEC-114) ou a janela
 * de 24 h fechada. Não repete: se a última mensagem enviada ao contato já é a mesma frase
 * (assumir e devolver várias vezes sem o contato escrever), não envia outra vez.
 */
export function sendHandoverNoticeOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { conversationId: string; kind: HandoverNoticeKind; staffDisplayName?: string | null },
  clock: Clock,
): { status: HandoverNoticeStatus; outbox: OutboxRow[] } {
  const tenantId = caller.tenantId
  const conv = getConversation(db, tenantId, input.conversationId)
  if (!conv || conv.status === 'closed') return { status: 'skipped', outbox: [] }
  if (isStopRequested(db, tenantId, input.conversationId)) return { status: 'skipped', outbox: [] }
  const now = clock.nowMs()
  // DEC-274: o aviso só sai em texto livre; o canal decide se pode (ADR-0024 F3).
  if (canSpeak(db, tenantId, input.conversationId, 'troca_de_maos', now).mode !== 'free') {
    return { status: 'window_closed', outbox: [] }
  }
  const body = handoverNoticeText(input.kind, input.staffDisplayName)
  const last = db.get<{ body: string | null }>(
    `SELECT body FROM messages
     WHERE tenant_id = ? AND conversation_id = ? AND direction IN ('inbound', 'outbound')
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    tenantId,
    input.conversationId,
  )
  if (last?.body === body) return { status: 'skipped', outbox: [] }
  try {
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId: input.conversationId,
        // Devolver à IA leva «Falar com a equipe» (DEC-274).
        intent: outboundIntent('troca_de_maos', body, {
          actions:
            input.kind === 'returned_to_ai'
              ? [{ id: HUMAN_HANDOFF_BUTTON_ID, label: HUMAN_HANDOFF_BUTTON_TITLE }]
              : null,
        }),
        clientRequestId: `handover.${input.kind}:${input.conversationId}:${now}`,
        authorClerkUserId: HANDOVER_NOTICE_ACTOR,
        authorDisplayName: HANDOVER_NOTICE_DISPLAY,
      },
      clock,
    )
    return { status: 'sent', outbox: sent.outbox }
  } catch (err) {
    if (err instanceof ClinicError) return { status: 'failed', outbox: [] }
    throw err
  }
}

/**
 * «Devolver à IA» no painel (DEC-083), com o aviso ao contato (DEC-274(6)).
 *
 * Só avisa se a conversa estava de facto com a equipe (responsável humano ou IA pausada);
 * devolver uma conversa que já era da IA não escreve nada. Os outros caminhos que retomam a
 * IA (prazo de 30 min com a sua frase, DEC-155; Terminar; marcação na página, DEC-225;
 * Encerrar) chamam `resumeAiReply` directamente e não passam por aqui.
 */
export function returnConversationToAiOp(
  db: ClinicDb,
  caller: ClinicCaller,
  conversationId: string,
  clock: Clock,
  /** Corre entre a retomada e o aviso: o rascunho da IA para a última mensagem do contato
   * enfileira-se antes de o aviso passar a ser a última mensagem da conversa. */
  afterResume?: () => void,
): { outbox: OutboxRow[]; handoverNotice: HandoverNoticeStatus } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const before = requireConversation(db, meta.tenantId, conversationId)
  const pausedRow = db.get<{ paused: number | null }>(
    `SELECT ai_reply_paused_at AS paused FROM conversations WHERE tenant_id = ? AND id = ?`,
    meta.tenantId,
    conversationId,
  )
  const wasWithTeam = isHumanStaffAuthor(before.assigneeClerkUserId) || pausedRow?.paused != null
  const outbox = resumeAiReply(db, meta.tenantId, conversationId, clock)
  afterResume?.()
  if (!wasWithTeam) return { outbox, handoverNotice: 'skipped' }
  const notice = sendHandoverNoticeOp(db, caller, { conversationId, kind: 'returned_to_ai' }, clock)
  return { outbox: [...outbox, ...notice.outbox], handoverNotice: notice.status }
}

export function markConversationReadOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: MarkReadInput,
  clock: Clock,
): InboxMutationResult<ConversationListItem> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  return db.transactionSync(() => {
    const now = clock.nowMs()
    clearConversationUnread(db, meta.tenantId, input.conversationId, now)
    const item = getConversationWithContact(db, meta.tenantId, input.conversationId)!
    // Lida por quem abriu (só mensagens da cliente ainda não lidas).
    const lastUnread = db.get<{ external_message_id: string | null }>(
      `SELECT external_message_id FROM messages
       WHERE tenant_id = ? AND conversation_id = ? AND direction = 'inbound' AND read_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      meta.tenantId,
      input.conversationId,
    )
    const outboxes = []
    if (lastUnread && input.readerClerkUserId) {
      db.run(
        `UPDATE messages SET read_by_clerk_user_id = ?, read_by_display_name = ?, read_at = ?
         WHERE tenant_id = ? AND conversation_id = ? AND direction = 'inbound' AND read_at IS NULL`,
        input.readerClerkUserId,
        input.readerDisplayName?.trim() || null,
        now,
        meta.tenantId,
        input.conversationId,
      )
      const ext = lastUnread.external_message_id ?? ''
      // external_message_id das recebidas = providerEventKey «wa:msg:<wamid>».
      const wamid = ext.startsWith('wa:msg:') ? ext.slice('wa:msg:'.length) : ''
      if (wamid) {
        // Recibo de leitura à Meta só quando a atendente abre a conversa.
        outboxes.push(
          insertOutboxEvent(
            db,
            {
              tenantId: meta.tenantId,
              type: CHANNEL_MARK_READ_TYPE,
              aggregateType: 'conversation',
              aggregateId: input.conversationId,
              idempotencyKey: `${CHANNEL_MARK_READ_TYPE}:${wamid}`,
              payload: {
                conversationId: input.conversationId,
                providerMessageId: wamid,
              },
            },
            clock,
          ),
        )
      }
    }
    const outbox = insertOutboxEvent(
      db,
      {
        tenantId: meta.tenantId,
        type: 'conversation.read',
        aggregateType: 'conversation',
        aggregateId: input.conversationId,
        idempotencyKey: `conversation.read:${input.conversationId}:${now}`,
        payload: {
          conversationId: input.conversationId,
          unreadCount: 0,
          readByDisplayName: input.readerDisplayName?.trim() || null,
        },
      },
      clock,
    )
    return { value: item, outbox: [...outboxes, outbox] }
  })
}

const BLOCK_REASONS_MAX = 120

/**
 * Bloquear contato (Proposto, 27/10/2026): mensagens novas deste número não
 * criam conversa nem mensagem; ninguém envia até desbloquear. Histórico e
 * compromissos ficam; as conversas abertas são encerradas com mensagem de sistema.
 */
export function blockContactOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: BlockContactInput,
  clock: Clock,
): InboxMutationResult<{ contact: NonNullable<ReturnType<typeof loadContactSummary>>; closedConversationIds: string[] }> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const reason = input.reason?.trim().slice(0, BLOCK_REASONS_MAX) || null
  return db.transactionSync(() => {
    const existing = loadContactSummary(db, meta.tenantId, input.contactId)
    if (!existing) {
      throw new NotFoundError('contact_not_found', 'Contato não encontrado nesta clínica')
    }
    const now = clock.nowMs()
    const outboxes: OutboxRow[] = []
    const closedConversationIds: string[] = []
    if (existing.blockedAt == null) {
      db.run(
        `UPDATE contacts SET blocked_at = ?, blocked_by_display_name = ?, blocked_reason = ?
         WHERE tenant_id = ? AND id = ?`,
        now,
        input.actorDisplayName,
        reason,
        meta.tenantId,
        input.contactId,
      )
      const open = db.all<{ id: string }>(
        `SELECT id FROM conversations
         WHERE tenant_id = ? AND contact_id = ? AND status != 'closed'`,
        meta.tenantId,
        input.contactId,
      )
      const systemBody = `${input.actorDisplayName} bloqueou este cliente`
      for (const row of open) {
        setConversationStatus(db, {
          tenantId: meta.tenantId,
          conversationId: row.id,
          status: 'closed',
          closedReason: 'blocked',
          updatedAt: now,
        })
        const systemMessage = insertMessage(
          db,
          {
            tenantId: meta.tenantId,
            conversationId: row.id,
            direction: 'system',
            body: systemBody,
            deliveryState: 'received',
            authorClerkUserId: input.actorClerkUserId,
            authorDisplayName: input.actorDisplayName,
            createdAt: now,
          },
          clock,
        )
        touchConversationMessage(db, {
          tenantId: meta.tenantId,
          conversationId: row.id,
          preview: systemBody,
          direction: 'system',
          at: now,
          bumpUnread: false,
          reopenIfClosed: false,
        })
        closedConversationIds.push(row.id)
        outboxes.push(
          insertOutboxEvent(
            db,
            {
              tenantId: meta.tenantId,
              type: 'conversation.closed',
              aggregateType: 'conversation',
              aggregateId: row.id,
              idempotencyKey: `conversation.closed:${row.id}:${now}`,
              payload: { conversationId: row.id, systemMessageId: systemMessage.id },
            },
            clock,
          ),
        )
      }
      writeOperationalAudit(
        db,
        {
          tenantId: meta.tenantId,
          actor: input.actorClerkUserId,
          action: 'contact.blocked',
          objectType: 'contact',
          objectId: input.contactId,
          detail: { hasReason: reason != null },
        },
        clock,
      )
    }
    const contact = loadContactSummary(db, meta.tenantId, input.contactId)!
    return { value: { contact, closedConversationIds }, outbox: outboxes }
  })
}

export function unblockContactOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: UnblockContactInput,
  clock: Clock,
): InboxMutationResult<{ contact: NonNullable<ReturnType<typeof loadContactSummary>> }> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  return db.transactionSync(() => {
    const existing = loadContactSummary(db, meta.tenantId, input.contactId)
    if (!existing) {
      throw new NotFoundError('contact_not_found', 'Contato não encontrado nesta clínica')
    }
    if (existing.blockedAt != null) {
      db.run(
        `UPDATE contacts SET blocked_at = NULL, blocked_by_display_name = NULL, blocked_reason = NULL
         WHERE tenant_id = ? AND id = ?`,
        meta.tenantId,
        input.contactId,
      )
      writeOperationalAudit(
        db,
        {
          tenantId: meta.tenantId,
          actor: input.actorClerkUserId,
          action: 'contact.unblocked',
          objectType: 'contact',
          objectId: input.contactId,
          detail: {},
        },
        clock,
      )
    }
    const contact = loadContactSummary(db, meta.tenantId, input.contactId)!
    return { value: { contact }, outbox: [] }
  })
}

/**
 * Aviso WhatsApp à cliente quando a equipe encerra no painel (Paulo 20/11/2026).
 * Distinto do evento system «X encerrou a conversa» (só painel).
 * Actor = mesmos ids de `post-booking` (sem import circular).
 */
export const STAFF_CLOSE_CLIENT_BODY =
  'Encerramos este atendimento. Se precisar de algo, é só escrever aqui.'
const STAFF_CLOSE_WA_ACTOR = 'system:conversational-followup'
const STAFF_CLOSE_WA_DISPLAY = 'Sistema'

export function closeConversationOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: CloseConversationInput,
  clock: Clock,
): InboxMutationResult<{ conversation: ConversationListItem; systemMessage: MessageRow }> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const outbox: OutboxRow[] = []
  const notifyAt = clock.nowMs()

  // Aviso à cliente enquanto a conversa ainda está aberta (sendOutbound rearma
  // reopenIfClosed). Best-effort: fora da janela 24 h não bloqueia o Encerrar.
  try {
    if (canSpeak(db, meta.tenantId, input.conversationId, 'resposta', notifyAt).mode === 'free') {
      const notice = sendOutboundMessageOp(
        db,
        caller,
        {
          conversationId: input.conversationId,
          body: STAFF_CLOSE_CLIENT_BODY,
          clientRequestId: `conversation.close.notify:${input.conversationId}:${notifyAt}`,
          authorClerkUserId: STAFF_CLOSE_WA_ACTOR,
          authorDisplayName: STAFF_CLOSE_WA_DISPLAY,
        },
        clock,
      )
      outbox.push(...notice.outbox)
    }
  } catch {
    /* janela / canal — Encerrar segue */
  }

  // `moveOpportunityStageOp` (via closeOpenOpportunityIfNoFuture) já abre
  // transactionSync — corre depois do fecho da conversa para evitar nested BEGIN.
  const closed = db.transactionSync(() => {
    const now = clock.nowMs()
    setConversationStatus(db, {
      tenantId: meta.tenantId,
      conversationId: input.conversationId,
      status: 'closed',
      closedReason: 'staff',
      updatedAt: now,
    })
    const systemBody = `${input.actorDisplayName} encerrou a conversa`
    const systemMessage = insertMessage(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: input.conversationId,
        direction: 'system',
        body: systemBody,
        deliveryState: 'received',
        authorClerkUserId: input.actorClerkUserId,
        authorDisplayName: input.actorDisplayName,
        createdAt: now,
      },
      clock,
    )
    touchConversationMessage(db, {
      tenantId: meta.tenantId,
      conversationId: input.conversationId,
      preview: systemBody,
      direction: 'system',
      at: now,
      bumpUnread: false,
      reopenIfClosed: false,
    })
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: input.actorClerkUserId,
        action: 'conversation.closed',
        objectType: 'conversation',
        objectId: input.conversationId,
        detail: {},
      },
      clock,
    )
    const txOutbox: OutboxRow[] = []
    // CF-28 / #508: encerrar no painel limpa o BookingFrame (não salta passos ao reabrir).
    retireActiveProposal(db, meta.tenantId, input.conversationId, clock)
    const frameOb = clearBookingFrame(db, meta.tenantId, input.conversationId, clock)
    if (frameOb) txOutbox.push(frameOb)
    txOutbox.push(
      insertOutboxEvent(
        db,
        {
          tenantId: meta.tenantId,
          type: 'conversation.closed',
          aggregateType: 'conversation',
          aggregateId: input.conversationId,
          idempotencyKey: `conversation.closed:${input.conversationId}:${now}`,
          payload: {
            conversationId: input.conversationId,
            systemMessageId: systemMessage.id,
          },
        },
        clock,
      ),
    )
    const item = getConversationWithContact(db, meta.tenantId, input.conversationId)!
    return { value: { conversation: item, systemMessage }, outbox: txOutbox }
  })
  outbox.push(...closed.outbox)

  // Paulo 20/11/2026: Encerrar devolve à IA mesmo após Assumir — próxima mensagem
  // da cliente não fica «pendente de resposta humana».
  outbox.push(
    ...resumeAiReply(db, meta.tenantId, input.conversationId, clock, {
      source: 'manual_resume',
    }),
  )

  // Sem horário futuro: Perdido (parity Terminar / #989). Com futuro: Agendado
  // permanece (DEC-228); o gémeo «Atendimento em curso» some porque a conversa
  // está closed (`hasOpenAttendance`).
  const closedOpp = closeOpenOpportunityIfNoFuture(
    db,
    caller,
    meta.tenantId,
    input.conversationId,
    clock,
    'Equipe: Encerrar conversa',
    {
      actorClerkUserId: input.actorClerkUserId,
      actorDisplayName: input.actorDisplayName,
    },
  )
  outbox.push(...closedOpp.outbox)

  return {
    value: closed.value,
    outbox,
  }
}

/**
 * Envio humano (#33): intenção persistente + outbox `whatsapp.send`.
 * Idempotente por clientRequestId (outbound_messages). Janela 24 h no backend.
 * Não toca appointments (REQ-033).
 */
/**
 * A intenção vira a forma do canal (ADR-0024 F2). O «Falar com a equipe» (DEC-216) junta-se
 * à intenção, não à forma; `canSpeak` decide se sai a mensagem pré-aprovada (F3).
 */
function renderIntentForSend(
  db: ClinicDb,
  tenantId: string,
  input: SendOutboundInput,
  intent: OutboundIntent,
  clock: Clock,
): SendOutboundInput {
  const postBooking = (intent.actions ?? []).some((a) => a.id.startsWith('fu:post:'))
  const augmented =
    postBooking || input.omitHumanTeamAugment
      ? intent
      : augmentIntentWithHumanTeam(intent, CHANNEL_CAPABILITIES)
  const verdict = canSpeak(db, tenantId, input.conversationId, intent.purpose, clock.nowMs())
  return applyOutboundIntent(input, augmented, { windowOpen: verdict.mode === 'free' })
}

/**
 * O canal da clínica enquanto houver um só (ADR-0024 §3.5, F4): contatos criados pela própria
 * clínica (demonstração, sementes) correm nele. Vem do adaptador.
 */
export const DEFAULT_CHANNEL: string = CLINIC_DEFAULT_CHANNEL

/**
 * Posso falar com o contato desta conversa, com este propósito, agora? (ADR-0024 §3.4, F3)
 * O domínio pergunta isto em vez de ler a janela do provedor; quem responde é o canal.
 */
export function canSpeak(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  purpose: OutboundPurpose,
  nowMs: number,
): DeliveryVerdict {
  return channelCanSpeak(db, tenantId, conversationId, purpose, nowMs)
}

/** O propósito tem mensagem pré-aprovada pronta nesta clínica (DEC-310). */
export function outboundPreApprovedReady(
  db: ClinicDb,
  tenantId: string,
  purpose: OutboundPurpose,
): boolean {
  return channelPreApprovedReady(db, tenantId, purpose)
}

/** Rótulos das respostas da mensagem pré-aprovada em cada versão que já saiu, pela posição. */
export function outboundPreApprovedActionLabels(
  purpose: OutboundPurpose,
): ReadonlyArray<readonly string[]> {
  return channelPreApprovedActionLabels(purpose)
}

export function sendOutboundMessageOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SendOutboundInput,
  clock: Clock,
): InboxMutationResult<{
  conversation: ConversationListItem
  message: MessageRow
  outbound: OutboundMessageRow
  duplicate: boolean
}> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)

  // Pós-agendamento DEC-086 (fu:post:…): Paulo 18/11/2026 — T3 «Abrir agenda»|«Terminar»
  // sem injectar «Falar com a equipe» (DEC-202: marcar só na página).
  // Ack de pedido de equipe: só «Abrir agenda» (Equipe seria redundante).
  const intentRendered = Boolean(input.intent)
  if (input.intent) {
    input = renderIntentForSend(db, meta.tenantId, input, input.intent, clock)
  }
  const isPostBookingFollowup = Boolean(
    input.interactive?.buttons?.some((b) => b.id.startsWith('fu:post:')),
  )
  if (
    !intentRendered &&
    !isPostBookingFollowup &&
    !input.omitHumanTeamAugment &&
    (input.interactive?.buttons?.length || input.interactive?.list?.sections?.length)
  ) {
    const augmented = augmentOutboundWithHumanTeam(db, meta.tenantId, clock, {
      body: input.body ?? '',
      interactive: input.interactive ?? null,
    })
    input = {
      ...input,
      body: augmented.body,
      interactive: augmented.interactive ?? input.interactive,
    }
  }

  if (!input.clientRequestId.trim()) {
    throw new ValidationError('client_request_id_required', 'clientRequestId obrigatório')
  }

  const hasTemplate = Boolean(input.template?.name?.trim())
  const hasButtons = Boolean(input.interactive?.buttons?.length)
  const hasList = Boolean(input.interactive?.list?.sections?.length)
  const hasFlow = Boolean(input.interactive?.flow?.flowId?.trim())
  const hasCtaUrl = Boolean(input.interactive?.ctaUrl?.url?.trim())
  const interactiveModes = [hasButtons, hasList, hasFlow, hasCtaUrl].filter(Boolean).length
  if (interactiveModes > 1) {
    throw new ValidationError(
      'send_interactive_modes_conflict',
      'Envie botões, lista, Flow ou botão de URL, não mais do que um',
    )
  }
  const hasInteractive = hasButtons || hasList || hasFlow || hasCtaUrl
  const rawBody = (input.body ?? '').trim()
  const modes = [hasTemplate, hasInteractive, Boolean(rawBody && !hasInteractive)].filter(Boolean)
    .length
  // interactive exige body + botões/lista/Flow; text e template são exclusivos entre si.
  if (hasTemplate && hasInteractive) {
    throw new ValidationError(
      'send_template_and_interactive',
      'Envie modelo ou mensagem com botões, não ambos',
    )
  }
  if (hasTemplate && rawBody) {
    throw new ValidationError(
      'send_body_and_template',
      'Envie texto livre ou modelo, não ambos',
    )
  }
  if (hasInteractive && !rawBody) {
    throw new ValidationError('empty_body', 'Mensagem interativa sem corpo')
  }
  if (!hasTemplate && !hasInteractive && !rawBody) {
    throw new ValidationError('empty_body', 'Mensagem vazia')
  }
  if (rawBody.length > 4000) {
    throw new ValidationError('body_too_long', 'Mensagem demasiado longa')
  }
  void modes

  return db.transactionSync(() => {
    const convForSend = requireConversation(db, meta.tenantId, input.conversationId)
    const sendContact = loadContactSummary(db, meta.tenantId, convForSend.contactId)
    if (sendContact?.blockedAt != null) {
      throw new ValidationError(
        'contact_blocked',
        'Este cliente está bloqueado. Desbloqueie para enviar mensagens.',
      )
    }

    const existingOb = findOutboundByClientRequestId(
      db,
      meta.tenantId,
      input.clientRequestId,
    )
    if (existingOb) {
      const existingMsg = db.get<{
        id: string
        tenant_id: string
        conversation_id: string
        direction: string
        body: string
        external_message_id: string | null
        delivery_state: string
        author_clerk_user_id: string | null
        author_display_name: string | null
        created_at: number
      }>(
        `SELECT * FROM messages WHERE tenant_id = ? AND id = ?`,
        meta.tenantId,
        existingOb.messageId,
      )
      if (!existingMsg) {
        throw new ConflictError('outbound_orphan', 'Intenção de envio sem mensagem')
      }
      const message: MessageRow = {
        id: existingMsg.id,
        tenantId: existingMsg.tenant_id,
        conversationId: existingMsg.conversation_id,
        direction: existingMsg.direction as MessageRow['direction'],
        body: existingMsg.body,
        externalMessageId: existingMsg.external_message_id,
        deliveryState: existingMsg.delivery_state as MessageRow['deliveryState'],
        authorClerkUserId: existingMsg.author_clerk_user_id,
        authorDisplayName: existingMsg.author_display_name,
        createdAt: existingMsg.created_at,
      }
      const item = getConversationWithContact(db, meta.tenantId, input.conversationId)!
      return {
        value: { conversation: item, message, outbound: existingOb, duplicate: true },
        outbox: [],
      }
    }

    const channel = getWhatsappChannel(db, meta.tenantId)
    // Clínica demo / Lab (DEC-186): nada sai para a Meta; o consumer marca entregue
    // de forma sintética. Sem canal real, o opt-in da IA ainda tem de poder responder.
    if (
      !isDemoTenantId(meta.tenantId) &&
      (!channel || channel.status !== 'connected')
    ) {
      throw new ValidationError(
        'whatsapp_not_connected',
        channel?.status === 'interrupted'
          ? 'WhatsApp interrompido — reconecte antes de enviar (sem reenvio automático)'
          : 'WhatsApp não conectado nesta clínica',
      )
    }

    // Validação da forma renderizada: a janela do canal, lida no adaptador.
    const window = channelConversationWindow(
      db,
      meta.tenantId,
      input.conversationId,
      clock.nowMs(),
    )

    let body: string
    let kind: 'text' | 'template' | 'interactive' = 'text'
    let templateName: string | null = null
    let templateLanguage: string | null = null
    let templateParams: Record<string, string> | null = null
    let templateQuickReplies: string[] | null = null
    let interactiveButtons: Array<{ id: string; title: string }> | null = null
    type InteractiveListPayload = {
      button: string
      sections: Array<{
        title?: string
        rows: Array<{ id: string; title: string; description?: string }>
      }>
    }
    let interactiveList: InteractiveListPayload | null = null
    type InteractiveFlowPayload = {
      flowId: string
      flowCta: string
      flowToken: string
      flowAction: 'data_exchange'
      flowMessageVersion: string
      mode: 'published' | 'draft'
    }
    let interactiveFlow: InteractiveFlowPayload | null = null
    let interactiveCtaUrl: { displayText: string; url: string } | null = null

    if (hasTemplate) {
      const tpl = input.template!
      const validated = validateTemplateSend(db, meta.tenantId, {
        name: tpl.name.trim(),
        language: (tpl.language || 'pt_BR').trim(),
        params: tpl.params ?? {},
      })
      body = validated.body
      kind = 'template'
      // DEC-311: o nome na Meta da versão que sai (`nome` ou `nome_vN`).
      templateName = validated.template.metaName
      templateLanguage = validated.template.language
      templateParams = { ...tpl.params }
      const payloads = (tpl.quickReplyPayloads ?? []).map((p) => p.trim())
      if (payloads.some((p) => !p || p.length > 256)) {
        throw new ValidationError(
          'template_quick_reply_invalid',
          'Payload de botão do modelo vazio ou com mais de 256 caracteres',
        )
      }
      templateQuickReplies = payloads.length > 0 ? payloads : null
    } else if (hasInteractive) {
      if (!window.open) {
        throw new ValidationError(
          'outside_messaging_window',
          'Fora da janela de 24 h do WhatsApp — mensagem com botões exige janela aberta; use a equipe (sem envio irregular)',
        )
      }
      if (rawBody.length > 1024) {
        throw new ValidationError(
          'interactive_body_too_long',
          'Corpo interativo limitado a 1024 caracteres',
        )
      }
      body = rawBody
      kind = 'interactive'
      if (hasCtaUrl) {
        const ctaIn = input.interactive!.ctaUrl!
        const displayText = ctaIn.displayText.trim()
        const url = ctaIn.url.trim()
        if (!displayText || displayText.length > 20) {
          throw new ValidationError(
            'interactive_cta_url_text_invalid',
            'Botão de URL exige texto com até 20 caracteres',
          )
        }
        let parsedUrl: URL | null = null
        try {
          parsedUrl = new URL(url)
        } catch {
          parsedUrl = null
        }
        if (!parsedUrl || parsedUrl.protocol !== 'https:' || url.length > 2000) {
          throw new ValidationError(
            'interactive_cta_url_invalid',
            'Botão de URL exige um endereço https válido (até 2000 caracteres)',
          )
        }
        interactiveCtaUrl = { displayText, url }
      } else if (hasFlow) {
        const flowIn = input.interactive!.flow!
        const flowId = flowIn.flowId.trim()
        const flowCta = flowIn.flowCta.trim()
        const flowToken = flowIn.flowToken.trim()
        if (!flowId || !flowCta || !flowToken) {
          throw new ValidationError(
            'interactive_flow_invalid',
            'Flow exige flowId, flowCta e flowToken',
          )
        }
        if (flowCta.length > 30) {
          throw new ValidationError(
            'interactive_flow_cta_too_long',
            'flow_cta limitado a 30 caracteres',
          )
        }
        interactiveFlow = {
          flowId,
          flowCta,
          flowToken,
          flowAction: 'data_exchange',
          flowMessageVersion: (flowIn.flowMessageVersion ?? '3').trim() || '3',
          mode: flowIn.mode === 'draft' ? 'draft' : 'published',
        }
      } else if (hasList) {
        const listIn = input.interactive!.list!
        const button = listIn.button.trim()
        if (!button || button.length > 20) {
          throw new ValidationError(
            'interactive_list_button_invalid',
            'Lista interativa exige botão de abertura com até 20 caracteres',
          )
        }
        const sections: InteractiveListPayload['sections'] = []
        let rowCount = 0
        for (const sec of listIn.sections) {
          const rows: InteractiveListPayload['sections'][number]['rows'] = []
          for (const r of sec.rows ?? []) {
            const id = r.id.trim()
            const title = r.title.trim()
            if (!id || !title) continue
            if (title.length > 24) {
              throw new ValidationError(
                'interactive_list_row_title_too_long',
                'Título de linha da lista limitado a 24 caracteres',
              )
            }
            if (id.length > 200) {
              throw new ValidationError(
                'interactive_list_row_id_too_long',
                'Id de linha da lista limitado a 200 caracteres',
              )
            }
            const description = r.description?.trim()
            if (description && description.length > 72) {
              throw new ValidationError(
                'interactive_list_row_description_too_long',
                'Descrição de linha da lista limitada a 72 caracteres',
              )
            }
            rows.push(description ? { id, title, description } : { id, title })
            rowCount += 1
          }
          if (rows.length === 0) continue
          const title = sec.title?.trim()
          if (title && title.length > 24) {
            throw new ValidationError(
              'interactive_list_section_title_too_long',
              'Título de secção da lista limitado a 24 caracteres',
            )
          }
          sections.push(title ? { title, rows } : { rows })
        }
        if (sections.length < 1 || sections.length > 10 || rowCount < 1 || rowCount > 10) {
          throw new ValidationError(
            'interactive_list_invalid',
            'Lista interativa exige 1 a 10 linhas no total (até 10 secções)',
          )
        }
        interactiveList = { button, sections }
      } else {
        const buttons = (input.interactive!.buttons ?? [])
          .map((b) => ({ id: b.id.trim(), title: b.title.trim() }))
          .filter((b) => b.id && b.title)
        if (buttons.length < 1 || buttons.length > 3) {
          throw new ValidationError(
            'interactive_buttons_invalid',
            'Mensagem interativa exige 1 a 3 botões',
          )
        }
        for (const b of buttons) {
          if (b.title.length > 20) {
            throw new ValidationError(
              'interactive_button_title_too_long',
              'Título de botão WhatsApp limitado a 20 caracteres',
            )
          }
          if (b.id.length > 256) {
            throw new ValidationError(
              'interactive_button_id_too_long',
              'Id de botão WhatsApp limitado a 256 caracteres',
            )
          }
        }
        interactiveButtons = buttons
      }
    } else {
      if (!window.open) {
        throw new ValidationError(
          'outside_messaging_window',
          'Fora da janela de 24 h do WhatsApp — use um modelo aprovado',
        )
      }
      body = rawBody
    }

    // DEC-088: `[Nome] ` só no payload WhatsApp à cliente — o body persistido/API
    // permanece o texto livre (painel, sanitização, preview). Nome = pessoa
    // (nunca rótulo de papel); sem nome útil → «Equipe».
    const whatsappBody =
      shouldPrefixHumanOutbound({
        kind,
        authorClerkUserId: input.authorClerkUserId,
        authorDisplayName: input.authorDisplayName,
      })
        ? applyHumanOutboundPrefix(body, input.authorDisplayName)
        : body

    const now = clock.nowMs()
    const message = insertMessage(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: input.conversationId,
        direction: 'outbound',
        body,
        externalMessageId: null,
        deliveryState: 'pending',
        authorClerkUserId: input.authorClerkUserId,
        authorDisplayName: input.authorDisplayName,
        createdAt: now,
      },
      clock,
    )

    const outbound = insertOutboundMessage(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: input.conversationId,
        messageId: message.id,
        clientRequestId: input.clientRequestId,
        kind,
        templateName,
        templateLanguage,
        templateParams,
        interactiveButtons,
        interactiveList,
        interactiveFlow,
        interactiveCtaUrl,
        deliveryState: 'pending',
      },
      clock,
    )

    // ADR-0015: frame (+ booking_frame.updated) na mesma TX que mensagem/outbox.
    const frameOutbox = input.afterPersist
      ? input.afterPersist({
          db,
          tenantId: meta.tenantId,
          conversationId: input.conversationId,
          messageId: message.id,
          outboundId: outbound.id,
          now,
        })
      : []

    // DEC-274(6): o aviso de troca de mãos não é resposta — não muda a prévia nem a direção.
    const handoverNotice = isHandoverNoticeAuthor(input.authorClerkUserId)
    // DEC-304(6): um modelo só sai com a janela fechada. Não reabre a conversa, não rearma
    // o fecho por inatividade (a despedida não poderia sair) e não toma o responsável:
    // a conversa abre quando a cliente responder.
    const isTemplateSend = kind === 'template'
    const wasClosed = convForSend.status === 'closed'
    touchConversationMessage(db, {
      tenantId: meta.tenantId,
      conversationId: input.conversationId,
      preview: body,
      direction: 'outbound',
      at: now,
      bumpUnread: false,
      reopenIfClosed: !isTemplateSend,
      keepListPreview: handoverNotice,
    })
    // DEC-087 / DEC-202: outbound útil reinicia idle. «Abrir agenda» é nova intenção de
    // marcação (substitui a sessão de funil) — limpa idle_suppressed após Terminar/tchau
    // para o timeout DEC-208 voltar a armar (staging: farewell → Quero agendar → sem fecho).
    try {
      if (interactiveCtaUrl?.displayText === CLIENT_WEB_CTA_TEXT) {
        clearIdleSuppressed(db, meta.tenantId, input.conversationId, now)
      }
      if (!handoverNotice && !isTemplateSend) {
        rescheduleConversationIdle(db, meta.tenantId, input.conversationId, clock, {
          progressAt: now,
        })
      }
    } catch {
      /* schema/idle best-effort */
    }
    const afterTouch = requireConversation(db, meta.tenantId, input.conversationId)
    // Aviso de sistema (cancelar, reagendar, follow-up) não toma o cartão. A IA e a equipe tomam.
    const claimsAssignee =
      !isTemplateSend &&
      (!input.authorClerkUserId.startsWith('system:') || input.authorClerkUserId === 'system:ai-autodraft')
    // DEC-304(1): quem da equipe escreve numa conversa encerrada reabre-a e fica com ela.
    const staffReopens =
      wasClosed && !isTemplateSend && isHumanStaffAuthor(input.authorClerkUserId)
    if ((!afterTouch.assigneeClerkUserId || staffReopens) && claimsAssignee) {
      setConversationAssignee(db, {
        tenantId: meta.tenantId,
        conversationId: input.conversationId,
        assigneeClerkUserId: input.authorClerkUserId,
        assigneeDisplayName: input.authorDisplayName,
        updatedAt: now,
      })
      syncOpenOpportunityAssignee(db, {
        tenantId: meta.tenantId,
        conversationId: input.conversationId,
        assigneeClerkUserId: input.authorClerkUserId,
        assigneeDisplayName: input.authorDisplayName,
        updatedAt: now,
      })
    }

    const createdOutbox = insertOutboxEvent(
      db,
      {
        tenantId: meta.tenantId,
        type: 'message.created',
        aggregateType: 'message',
        aggregateId: message.id,
        idempotencyKey: `message.created:${input.clientRequestId}`,
        payload: {
          conversationId: input.conversationId,
          messageId: message.id,
          outboundId: outbound.id,
          direction: 'outbound',
          bodyPreview: body.slice(0, 120),
          deliveryState: 'pending',
          kind,
        },
      },
      clock,
    )

    const sendOutbox = insertOutboxEvent(
      db,
      {
        tenantId: meta.tenantId,
        type: CHANNEL_SEND_TYPE,
        aggregateType: 'outbound_message',
        aggregateId: outbound.id,
        idempotencyKey: `${CHANNEL_SEND_TYPE}:${input.clientRequestId}`,
        payload: {
          conversationId: input.conversationId,
          messageId: message.id,
          outboundId: outbound.id,
          clientRequestId: input.clientRequestId,
          kind,
          templateName,
          templateLanguage,
          // Endereço do contato no canal da conversa (ADR-0024 §3.5).
          address: getConversationWithContact(db, meta.tenantId, input.conversationId)!.contact
            .address,
          phoneNumberId: channel?.phoneNumberId ?? null,
          // Corpo só na fila interna — logs do consumer não devem ecoá-lo.
          // Texto livre humano: body com prefixo [Nome] (DEC-088).
          body: whatsappBody,
          templateParams,
          templateQuickReplies,
          interactiveButtons,
          interactiveList,
          interactiveFlow,
          interactiveCtaUrl,
        },
      },
      clock,
    )
    setOutboundOutboxEventId(db, meta.tenantId, outbound.id, sendOutbox.id)

    // Origem assistiva (#41): só após envio humano explícito; não reenvia.
    if (input.aiSuggestionId?.trim()) {
      attachSuggestionToOutboundOp(
        db,
        caller,
        {
          suggestionId: input.aiSuggestionId.trim(),
          outboundMessageId: outbound.id,
          messageId: message.id,
          revisedText: body,
          actorClerkUserId: input.authorClerkUserId,
          actorDisplayName: input.authorDisplayName,
        },
        clock,
      )
    }

    // DEC-062: a primeira resposta humana tira a oportunidade de «Novo contato».
    // O aviso de troca de mãos não é resposta (transferir não altera a etapa).
    const stageOutbox = handoverNotice || isTemplateSend
      ? null
      : advanceToInServiceIfNew(
          db,
          {
            tenantId: meta.tenantId,
            conversationId: input.conversationId,
            actorClerkUserId: input.authorClerkUserId,
            actorDisplayName: input.authorDisplayName,
            now,
            reason: 'first_reply',
          },
          clock,
        )

    const item = getConversationWithContact(db, meta.tenantId, input.conversationId)!
    const outboundFresh = findOutboundByClientRequestId(
      db,
      meta.tenantId,
      input.clientRequestId,
    )!
    const staffPauseOutbox = isHumanStaffAuthor(input.authorClerkUserId) && !isTemplateSend
      ? pauseAiForStaffTakeover(db, meta.tenantId, input.conversationId, clock)
      : []
    const baseOutbox = stageOutbox
      ? [createdOutbox, sendOutbox, stageOutbox]
      : [createdOutbox, sendOutbox]
    return {
      value: {
        conversation: item,
        message,
        outbound: outboundFresh,
        duplicate: false,
      },
      outbox: [...baseOutbox, ...frameOutbox, ...staffPauseOutbox],
    }
  })
}

/**
 * Resultado do consumer Meta → DO (#33).
 * Timeout/uncertain → unknown (sem retry automático).
 */
export function applyOutboundSendResultOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: {
    outboundId: string
    outboxEventId: string
    idempotencyKey: string
    outcome: 'succeeded' | 'failed' | 'uncertain'
    providerMessageId?: string | null
    errorCode?: string | null
    providerErrorCode?: number | null
  },
  clock: Clock,
): InboxMutationResult<{
  outbound: OutboundMessageRow
  message: MessageRow
  advanced: boolean
}> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)

  return db.transactionSync(() => {
    const nextState =
      input.outcome === 'succeeded'
        ? 'accepted'
        : input.outcome === 'failed'
          ? 'failed'
          : 'unknown'

    const updated = applyOutboundDeliveryUpdate(
      db,
      {
        tenantId: meta.tenantId,
        outboundId: input.outboundId,
        nextState,
        providerMessageId: input.providerMessageId ?? null,
        failureReason: input.errorCode ?? null,
        providerErrorCode: nextState === 'failed' ? (input.providerErrorCode ?? null) : null,
      },
      clock,
    )
    if (!updated) {
      throw new NotFoundError('outbound_not_found', 'Intenção de envio não encontrada')
    }

    const outboxes: OutboxRow[] = []
    if (updated.advanced) {
      outboxes.push(
        insertOutboxEvent(
          db,
          {
            tenantId: meta.tenantId,
            type: 'message.delivery_updated',
            aggregateType: 'message',
            aggregateId: updated.message.id,
            idempotencyKey: `message.delivery:${updated.outbound.id}:${nextState}:${input.outboxEventId}`,
            payload: {
              conversationId: updated.outbound.conversationId,
              messageId: updated.message.id,
              outboundId: updated.outbound.id,
              deliveryState: nextState,
              providerMessageId: updated.outbound.providerMessageId,
            },
          },
          clock,
        ),
      )
    }

    // Status da Meta que chegaram ANTES de sabermos o id do provedor ficavam órfãos
    // (bolha presa num só tique). Reaplica-os agora, de forma monotónica.
    if (input.outcome === 'succeeded' && input.providerMessageId) try {
      const orphans = db.all<{ payload_json: string; provider_event_key: string }>(
        `SELECT payload_json, provider_event_key FROM inbound_events
         WHERE tenant_id = ? AND json_valid(payload_json)
           AND json_extract(payload_json, '$.statusMessageId') = ?
         ORDER BY received_at ASC`,
        meta.tenantId,
        input.providerMessageId,
      )
      for (const o of orphans) {
        let status = ''
        let saved: OrphanStatusExtras = { providerErrorCode: null, pricingCategory: null, pricingType: null }
        try {
          const parsed = JSON.parse(o.payload_json) as Record<string, unknown>
          status = String(parsed.status ?? '')
          saved = orphanStatusExtras(parsed)
        } catch {
          continue
        }
        recordOutboundPricing(
          db,
          {
            tenantId: meta.tenantId,
            outboundId: input.outboundId,
            pricingCategory: saved.pricingCategory,
            pricingType: saved.pricingType,
          },
          clock,
        )
        const mapped = parseChannelDeliveryState(status)
        if (!mapped || mapped === 'accepted') continue
        const replay = applyOutboundDeliveryUpdate(
          db,
          {
            tenantId: meta.tenantId,
            outboundId: input.outboundId,
            nextState: mapped,
            providerMessageId: input.providerMessageId,
            failureReason:
              mapped === 'failed'
                ? saved.providerErrorCode
                  ? `meta_status_${saved.providerErrorCode}`
                  : status
                : null,
            providerErrorCode: mapped === 'failed' ? saved.providerErrorCode : null,
          },
          clock,
        )
        if (mapped === 'failed') {
          recordOutboundProviderError(
            db,
            { tenantId: meta.tenantId, outboundId: input.outboundId, providerErrorCode: saved.providerErrorCode },
            clock,
          )
        }
        if (replay?.advanced) {
          outboxes.push(
            insertOutboxEvent(
              db,
              {
                tenantId: meta.tenantId,
                type: 'message.delivery_updated',
                aggregateType: 'message',
                aggregateId: replay.message.id,
                idempotencyKey: `message.delivery:${replay.outbound.id}:${mapped}:${o.provider_event_key}`,
                payload: {
                  conversationId: replay.outbound.conversationId,
                  messageId: replay.message.id,
                  outboundId: replay.outbound.id,
                  deliveryState: mapped,
                  providerMessageId: input.providerMessageId,
                },
              },
              clock,
            ),
          )
        }
      }
    } catch (err) {
      // Best-effort: nunca falhar o resultado do envio por causa da reaplicação.
      console.log(JSON.stringify({ level: 'warn', event: 'outbound.orphan_status_replay_failed', error: err instanceof Error ? err.message : 'unknown' }))
    }

    acknowledgeOutboxResult(db, {
      tenantId: meta.tenantId,
      outboxEventId: input.outboxEventId,
      idempotencyKey: input.idempotencyKey,
      outcome: input.outcome,
      providerRef: input.providerMessageId ?? undefined,
      errorCode: input.errorCode ?? undefined,
      occurredAt: clock.nowMs(),
    })

    return {
      value: {
        outbound: updated.outbound,
        message: updated.message,
        advanced: updated.advanced,
      },
      outbox: outboxes,
    }
  })
}

type OrphanStatusExtras = {
  providerErrorCode: number | null
  pricingCategory: string | null
  pricingType: string | null
}

/** Erro e pricing guardados no payload de um estado órfão (DEC-332); valores estranhos viram `null`. */
function orphanStatusExtras(payload: Record<string, unknown>): OrphanStatusExtras {
  // `metaErrorCode`: estados guardados antes da F1 do ADR-0024.
  const code = payload.providerErrorCode ?? payload.metaErrorCode
  const word = (v: unknown) => (typeof v === 'string' && /^[a-z_]{1,40}$/.test(v) ? v : null)
  return {
    providerErrorCode: typeof code === 'number' && Number.isInteger(code) && code > 0 ? code : null,
    pricingCategory: word(payload.pricingCategory),
    pricingType: word(payload.pricingType),
  }
}

/**
 * Status Meta (delivered/read/failed) reconciliado com outbound (#33).
 * Dedup inbound + avanço monotónico; fora de ordem não regride.
 */
export function reconcileOutboundStatusOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: {
    providerEventKey: string
    statusMessageId: string
    status: string
    providerTimestamp?: number | null
    /** DEC-332 (vii) e (ix): erro e pricing do estado, já validados pelo parser. */
    providerErrorCode?: number | null
    pricingCategory?: string | null
    pricingType?: string | null
  },
  clock: Clock,
): InboxMutationResult<{
  duplicate: boolean
  inboundId: string
  advanced: boolean
  message: MessageRow | null
}> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)

  return db.transactionSync(() => {
    const recorded = recordInboundEvent(
      db,
      {
        tenantId: meta.tenantId,
        providerEventKey: input.providerEventKey,
        payload: {
          kind: 'status',
          statusMessageId: input.statusMessageId,
          status: input.status,
          providerTimestamp: input.providerTimestamp ?? null,
          // Guardados para a reaplicação dos estados órfãos (DEC-332 (vii) e (ix)).
          providerErrorCode: input.providerErrorCode ?? null,
          pricingCategory: input.pricingCategory ?? null,
          pricingType: input.pricingType ?? null,
        },
      },
      clock,
    )

    if (recorded.duplicate) {
      return {
        value: {
          duplicate: true,
          inboundId: recorded.row.id,
          advanced: false,
          message: null,
        },
        outbox: [],
      }
    }

    const mapped = parseChannelDeliveryState(input.status)
    if (!mapped || !input.statusMessageId) {
      return {
        value: {
          duplicate: false,
          inboundId: recorded.row.id,
          advanced: false,
          message: null,
        },
        outbox: [],
      }
    }

    const outbound = findOutboundByProviderMessageId(
      db,
      meta.tenantId,
      input.statusMessageId,
    )
    if (!outbound) {
      // Status sem outbound local (ex.: mensagem pré-MVP) — só inbound_events.
      return {
        value: {
          duplicate: false,
          inboundId: recorded.row.id,
          advanced: false,
          message: null,
        },
        outbox: [],
      }
    }

    const updated = applyOutboundDeliveryUpdate(
      db,
      {
        tenantId: meta.tenantId,
        outboundId: outbound.id,
        nextState: mapped,
        providerMessageId: input.statusMessageId,
        // DEC-332 (vii): com código, o motivo diz qual («meta_status_131042»), como o envio
        // diz «meta_http_400_<código>»; sem código fica o estado, como antes.
        failureReason:
          mapped === 'failed'
            ? input.providerErrorCode
              ? `meta_status_${input.providerErrorCode}`
              : input.status
            : null,
        providerErrorCode: mapped === 'failed' ? (input.providerErrorCode ?? null) : null,
      },
      clock,
    )
    if (mapped === 'failed') {
      recordOutboundProviderError(
        db,
        { tenantId: meta.tenantId, outboundId: outbound.id, providerErrorCode: input.providerErrorCode ?? null },
        clock,
      )
    }
    recordOutboundPricing(
      db,
      {
        tenantId: meta.tenantId,
        outboundId: outbound.id,
        pricingCategory: input.pricingCategory ?? null,
        pricingType: input.pricingType ?? null,
      },
      clock,
    )

    const outboxes: OutboxRow[] = []
    if (updated?.advanced) {
      outboxes.push(
        insertOutboxEvent(
          db,
          {
            tenantId: meta.tenantId,
            type: 'message.delivery_updated',
            aggregateType: 'message',
            aggregateId: updated.message.id,
            idempotencyKey: `message.delivery:${outbound.id}:${mapped}:${input.providerEventKey}`,
            payload: {
              conversationId: outbound.conversationId,
              messageId: updated.message.id,
              outboundId: outbound.id,
              deliveryState: mapped,
              providerMessageId: input.statusMessageId,
            },
          },
          clock,
        ),
      )
    }

    return {
      value: {
        duplicate: false,
        inboundId: recorded.row.id,
        advanced: updated?.advanced ?? false,
        message: updated?.message ?? null,
      },
      outbox: outboxes,
    }
  })
}

/**
 * Garante conversa + mensagem inbound a partir do ingest (chamado dentro da TX do ingest).
 */
export function appendInboundToConversation(
  db: ClinicDb,
  input: {
    tenantId: string
    contactId: string
    /** Canal por onde a mensagem chegou; a conversa nova corre nele (ADR-0024 §3.5). */
    channel?: string
    providerEventKey: string
    body: string
    /** Timestamp do provedor (ms) — ordenação Meta (#32). */
    occurredAtMs?: number
  },
  clock: Clock,
): {
  conversation: ConversationRow
  message: MessageRow
  createdConversation: boolean
  /** A conversa estava encerrada antes desta mensagem (e esta a reabriu). */
  reopened: boolean
} {
  assertClinicSchemaReady(db)
  const existingMsg = findMessageByExternalId(db, input.tenantId, input.providerEventKey)
  if (existingMsg) {
    const conv = requireConversation(db, input.tenantId, existingMsg.conversationId)
    return { conversation: conv, message: existingMsg, createdConversation: false, reopened: false }
  }

  let createdConversation = false
  let conversation = findConversationForContact(db, input.tenantId, input.contactId)
  if (!conversation) {
    conversation = createConversation(
      db,
      {
        tenantId: input.tenantId,
        contactId: input.contactId,
        status: 'new',
        ...(input.channel ? { channel: input.channel } : {}),
      },
      clock,
    )
    createdConversation = true
  }
  const reopened = conversation.status === 'closed'

  const now =
    input.occurredAtMs != null && Number.isFinite(input.occurredAtMs)
      ? input.occurredAtMs
      : clock.nowMs()
  let message: MessageRow
  try {
    message = insertMessage(
      db,
      {
        tenantId: input.tenantId,
        conversationId: conversation.id,
        direction: 'inbound',
        body: input.body,
        externalMessageId: input.providerEventKey,
        deliveryState: 'received',
        createdAt: now,
      },
      clock,
    )
  } catch (err) {
    if (err instanceof ConflictError && err.code === 'message_duplicate') {
      const again = findMessageByExternalId(db, input.tenantId, input.providerEventKey)!
      return {
        conversation: requireConversation(db, input.tenantId, again.conversationId),
        message: again,
        createdConversation: false,
        reopened: false,
      }
    }
    throw err
  }

  conversation = touchConversationMessage(db, {
    tenantId: input.tenantId,
    conversationId: conversation.id,
    preview: input.body,
    direction: 'inbound',
    at: now,
    bumpUnread: true,
    reopenIfClosed: true,
  })
  // DEC-087: inbound reinicia o relógio de idle (system não passa por aqui).
  try {
    rescheduleConversationIdle(db, input.tenantId, conversation.id, clock, {
      progressAt: now,
    })
  } catch {
    /* schema/idle best-effort */
  }

  return { conversation, message, createdConversation, reopened }
}

export function flagConversationForReviewOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: {
    conversationId: string
    source?: ReviewFlagSource
    reason?: ReviewFlagReason
  },
  clock: Clock,
): InboxMutationResult<ConversationListItem> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  requireActor(caller)
  const result = flagConversationForReview(
    db,
    meta.tenantId,
    input.conversationId,
    {
      source: input.source ?? 'staff',
      reason: input.reason ?? 'staff',
    },
    clock,
  )
  const item = getConversationWithContact(db, meta.tenantId, input.conversationId)
  if (!item) {
    throw new NotFoundError('conversation_not_found', 'Conversa não encontrada nesta clínica')
  }
  return { value: item, outbox: result.outbox }
}

export function clearConversationReviewFlagOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { conversationId: string },
  clock: Clock,
): InboxMutationResult<ConversationListItem> {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  requireActor(caller)
  const result = clearConversationReviewFlag(
    db,
    meta.tenantId,
    input.conversationId,
    clock,
  )
  const item = getConversationWithContact(db, meta.tenantId, input.conversationId)
  if (!item) {
    throw new NotFoundError('conversation_not_found', 'Conversa não encontrada nesta clínica')
  }
  return { value: item, outbox: result.outbox }
}

/** API estável /review — só conversas flagged (DEC-157). */
export function getReviewConversationDetailOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { conversationId: string; messageLimit?: number; before?: number | null },
  clock: Clock,
): ConversationDetail {
  const detail = getConversationDetailOp(db, caller, input, clock)
  if (!detail.forReview) {
    throw new NotFoundError(
      'review_conversation_not_found',
      'Conversa não está na fila de revisão',
    )
  }
  return detail
}
