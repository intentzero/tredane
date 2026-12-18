import type {
  ContactDirectoryItem,
  ContactSummary,
  ConversationDetail,
  ConversationListItem,
  ConversationRow,
  InboxCounts,
  MessageRow,
  PersonSearchItem,
} from '../clinic/inbox'
import { attendanceOf } from '../clinic/inbox/attendance'

/** Serialização camelCase — texto nunca é marcado como HTML. */
export function serializeContact(c: ContactSummary) {
  return {
    id: c.id,
    // A API do painel continua a chamar `waId` ao endereço (F5 trata a cópia do painel).
    waId: c.address,
    displayName: c.displayName,
    createdAt: c.createdAt,
    blockedAt: c.blockedAt,
    blockedByDisplayName: c.blockedByDisplayName,
    blockedReason: c.blockedReason,
    signalWaived: c.signalWaived ?? false,
    signalWaiveReason: c.signalWaiveReason ?? null,
    signalWaivedByDisplayName: c.signalWaivedByDisplayName ?? null,
    signalWaivedAt: c.signalWaivedAt ?? null,
    photoId: c.photoId ?? null,
    ...(c.preferredName !== undefined ? { preferredName: c.preferredName } : {}),
  }
}

/** Busca única (DEC-271(c)): o contato do directório + conversa e etapa. */
export function serializePersonSearchItem(p: PersonSearchItem) {
  return {
    ...serializeDirectoryContact(p),
    conversation: p.conversation,
    stage: p.stage,
  }
}

/** Directório Clientes (DEC-165): contato + próximo horário e última visita. */
export function serializeDirectoryContact(c: ContactDirectoryItem) {
  return {
    ...serializeContact(c),
    nextVisit: c.nextVisit,
    lastVisit: c.lastVisit,
    birthday: c.birthday ?? null,
    offersAccepted: c.offersAccepted === true,
    // DEC-281 (M-121): só nos filtros por etiqueta.
    ...(c.attended != null ? { attended: c.attended } : {}),
    ...(c.spentCents != null ? { spentCents: c.spentCents } : {}),
  }
}

/**
 * DEC-281 (M-121, Paulo 18/12/2026): o gasto na linha do filtro só sai para a responsável, como
 * o gasto da ficha (`contactProfileForRole`).
 */
export function directoryContactForRole(c: ContactDirectoryItem, role: string) {
  const out = serializeDirectoryContact(c)
  if (role === 'owner') return out
  const { spentCents: _hidden, ...rest } = out
  void _hidden
  return rest
}

export function serializeConversation(c: ConversationRow | ConversationListItem) {
  const base = {
    id: c.id,
    tenantId: c.tenantId,
    contactId: c.contactId,
    status: c.status,
    closedReason: c.closedReason ?? null,
    assigneeClerkUserId: c.assigneeClerkUserId,
    assigneeDisplayName: c.assigneeDisplayName,
    assignmentVersion: c.assignmentVersion,
    lastMessageAt: c.lastMessageAt,
    lastMessagePreview: c.lastMessagePreview,
    lastMessageDirection: c.lastMessageDirection,
    unreadCount: c.unreadCount,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    needsPerson: 'needsPerson' in c ? c.needsPerson : false,
    aiDrafting: 'aiDrafting' in c ? c.aiDrafting === true : false,
    stage: 'stage' in c ? (c.stage ?? null) : null,
    forReview: 'forReview' in c ? c.forReview === true : false,
    reviewFlaggedAt: 'reviewFlaggedAt' in c ? (c.reviewFlaggedAt ?? null) : null,
    reviewFlaggedSource:
      'reviewFlaggedSource' in c ? (c.reviewFlaggedSource ?? null) : null,
    reviewFlagReason: 'reviewFlagReason' in c ? (c.reviewFlagReason ?? null) : null,
    waitAlertAt: 'waitAlertAt' in c ? (c.waitAlertAt ?? null) : null,
    nextVisit: 'nextVisit' in c ? (c.nextVisit ?? null) : null,
    lastVisit: 'lastVisit' in c ? (c.lastVisit ?? null) : null,
    /** Autor da mensagem enviada da prévia: a lista prefixa por ele, não por quem atende. */
    lastOutboundAuthorClerkUserId:
      'lastOutboundAuthorClerkUserId' in c ? (c.lastOutboundAuthorClerkUserId ?? null) : null,
    lastOutboundAuthorDisplayName:
      'lastOutboundAuthorDisplayName' in c ? (c.lastOutboundAuthorDisplayName ?? null) : null,
    /** DEC-254: estado de atendimento derivado num só sítio (`attendanceOf`). */
    attendance: attendanceOf({
      status: c.status,
      closedReason: c.closedReason ?? null,
      assigneeClerkUserId: c.assigneeClerkUserId,
      needsPerson: 'needsPerson' in c ? c.needsPerson : false,
    }),
  }
  if ('contact' in c) {
    return { ...base, contact: serializeContact(c.contact) }
  }
  return base
}

export function serializeMessage(m: MessageRow) {
  return {
    id: m.id,
    tenantId: m.tenantId,
    conversationId: m.conversationId,
    direction: m.direction,
    /** Texto plano — cliente deve renderizar como texto, nunca como HTML. */
    body: m.body,
    externalMessageId: m.externalMessageId,
    deliveryState: m.deliveryState,
    authorClerkUserId: m.authorClerkUserId,
    authorDisplayName: m.authorDisplayName,
    createdAt: m.createdAt,
    readByDisplayName: m.readByDisplayName ?? null,
    readAt: m.readAt ?? null,
    attachments: (m.attachments ?? []).map((a) => ({
      id: a.id,
      contentType: a.contentType,
      byteSize: a.byteSize,
      filename: a.filename,
      status: a.status,
      failureCode: a.failureCode,
      statusLabel: a.statusLabel,
      includedInAiContext: false as const,
    })),
    caption: m.caption ?? null,
  }
}

export function serializeConversationDetail(d: ConversationDetail) {
  return {
    ...serializeConversation(d),
    messages: d.messages.map(serializeMessage),
    messagesHasMore: d.messagesHasMore,
    messagesNextBefore: d.messagesNextBefore,
    messagingWindow: {
      open: d.messagingWindow.open,
      lastInboundAt: d.messagingWindow.lastInboundAt,
      closesAt: d.messagingWindow.closesAt,
      remainingMs: d.messagingWindow.remainingMs,
    },
    contactHasPendingPix: d.contactHasPendingPix,
    // DEC-062: a etapa mostrada na conversa; sem este campo a faixa «Etapa» nunca aparece.
    opportunity: d.opportunity
      ? {
          id: d.opportunity.id,
          stage: d.opportunity.stage,
          label: d.opportunity.label,
          updatedAt: d.opportunity.updatedAt,
        }
      : null,
    // S4 / #175 — proposta e H7 só para membros autorizados (rota já exige membership).
    activeProposal: d.activeProposal
      ? {
          id: d.activeProposal.id,
          version: d.activeProposal.version,
          state: d.activeProposal.state,
          serviceName: d.activeProposal.serviceName,
          startsAt: d.activeProposal.startsAt,
          endsAt: d.activeProposal.endsAt,
          expiresAt: d.activeProposal.expiresAt,
          resultKind: d.activeProposal.resultKind,
          sendProviderMessageId: d.activeProposal.sendProviderMessageId,
        }
      : null,
    pendingCommunications: (d.pendingCommunications ?? []).map((c) => ({
      id: c.id,
      kind: c.kind,
      status: c.status,
      startedAt: c.startedAt,
      alertAfterAt: c.alertAfterAt,
      alertedAt: c.alertedAt,
      detailText: c.detailText,
      proposalId: c.proposalId,
    })),
    aiReplyPause: d.aiReplyPause,
  }
}

export function serializeCounts(c: InboxCounts) {
  return {
    all: c.all,
    new: c.new,
    mine: c.mine,
    unassigned: c.unassigned,
    closed: c.closed,
    unread: c.unread ?? 0,
    needsPerson: c.needsPerson ?? 0,
    forReview: c.forReview ?? 0,
  }
}
