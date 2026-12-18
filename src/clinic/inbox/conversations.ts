import type { Clock } from '../../db/clock'
import type {
  ConversationClosedReason,
  ConversationStatus,
  InboxFilter,
  MessageDirection,
  OpportunityStage,
} from '../constants'
import { getContact, primaryAddressJoin } from '../contacts'
import { NotFoundError, ValidationError } from '../errors'
import { newId } from '../ids'
import { assertClinicSchemaReady } from '../migrations'
import { visitedAppointmentSql } from '../scheduling/outcome'
import { allInChunks } from '../sql-in'
import type { ClinicDb } from '../store'
import { HANDOVER_NOTICE_ACTOR } from './handover-notice'
import { mapContactSummary, mapConversation, previewBody } from './rows'
import type {
  ContactDirectoryItem,
  ContactSummary,
  ContactVisit,
  ConversationListItem,
  PersonSearchStage,
  ConversationRow,
  InboxCounts,
  ListConversationsInput,
} from './types'

/**
 * «Precisa de alguém» (DEC-083 / DEC-156): alerta aberto, ou IA pausada sem
 * responsável humano. Assumir (`clearedAwaitingTeam`) limpa o badge; pausa pode ficar.
 */
/** Partilhado com o quadro Acompanhar (DEC-187 / DEC-156). */
export const NEEDS_PERSON_SQL = `(
  EXISTS (
    SELECT 1 FROM pending_communications p
    WHERE p.tenant_id = c.tenant_id AND p.conversation_id = c.id
      AND p.kind = 'alter_awaiting_team' AND p.status IN ('open', 'alerted')
  )
  OR (
    c.ai_reply_paused_at IS NOT NULL
    AND (
      c.assignee_clerk_user_id IS NULL
      OR c.assignee_clerk_user_id = 'system:ai-autodraft'
    )
  )
)`

/** Mesmo critério do chip/lista Conversas (DEC-083 / DEC-156). */
/**
 * Conversas «Precisa de alguém» (DEC-156): o número da faixa, do separador, do chip de
 * Conversas e do Início. Um só sítio para que nenhuma tela conte outra coisa.
 */
export function countNeedsPersonConversations(db: ClinicDb, tenantId: string): number {
  const row = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations c
     WHERE c.tenant_id = ? AND c.status != 'closed' AND ${NEEDS_PERSON_SQL}`,
    tenantId,
  )
  return Number(row?.n ?? 0)
}

export function conversationNeedsPerson(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): boolean {
  assertClinicSchemaReady(db)
  const row = db.get<{ n: number }>(
    `SELECT 1 AS n FROM conversations c
     WHERE c.tenant_id = ? AND c.id = ? AND c.status != 'closed'
       AND ${NEEDS_PERSON_SQL}`,
    tenantId,
    conversationId,
  )
  return row != null
}

/** Job de rascunho automático ainda vivo (debounce ou a gerar). */
const AI_DRAFTING_SQL = `EXISTS (
  SELECT 1 FROM ai_autodraft_jobs j
  WHERE j.tenant_id = c.tenant_id AND j.conversation_id = c.id
)`

/**
 * Badge de atenção (DEC-160): conversa ainda não lida pelo humano **e**
 * ainda não atendida pela IA / resposta.
 *
 * - Contador de lista (`unread_count`): limpo em `markConversationReadOp`
 *   / `clearConversationUnread`, e também zerado no outbound/system sem
 *   `bumpUnread` (proxy de «IA/equipe atendeu» — o círculo some).
 * - Recibo humano (`messages.read_at` / `whatsapp.mark_read`): só ao abrir
 *   a conversa; o painel dispara `markInboxRead` por inbound com
 *   `read_at` nulo, **não** por `unread_count > 0` (senão outbound da IA
 *   impedia o stamp).
 * - IA / resposta ainda não leu: última mensagem continua `inbound`
 *   (typing DEC-136 na Meta não grava marker local).
 * - Círculo da linha da lista e chips usam a mesma regra (não só o chip).
 */
export const DUAL_UNREAD_SQL = `c.unread_count > 0
  AND c.last_message_direction = 'inbound'
  AND c.status != 'closed'`

const CONV_COLS = `c.id, c.tenant_id, c.contact_id, c.status, c.closed_reason,
  c.assignee_clerk_user_id, c.assignee_display_name, c.assignment_version,
  c.last_message_at, c.last_message_preview, c.last_message_direction,
  c.unread_count, c.created_at, c.updated_at,
  c.review_flagged_at, c.review_flagged_source, c.review_flag_reason`

/**
 * Autor da última mensagem enviada que fez a prévia da lista. O aviso de troca de mãos
 * guarda a prévia anterior (`keepListPreview`), por isso também não conta aqui.
 */
const LAST_OUTBOUND_AUTHOR_SQL = (col: 'author_clerk_user_id' | 'author_display_name') =>
  `(SELECT m.${col} FROM messages m
     WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id
       AND m.direction = 'outbound'
       AND COALESCE(m.author_clerk_user_id, '') != '${HANDOVER_NOTICE_ACTOR}'
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1)`

const LAST_OUTBOUND_AUTHOR_COLS = `${LAST_OUTBOUND_AUTHOR_SQL('author_clerk_user_id')} AS last_outbound_author_id,
       ${LAST_OUTBOUND_AUTHOR_SQL('author_display_name')} AS last_outbound_author_name`

function lastOutboundAuthorFromRow(row: {
  last_message_direction: string | null
  last_outbound_author_id?: string | null
  last_outbound_author_name?: string | null
}) {
  const outbound = row.last_message_direction === 'outbound'
  return {
    lastOutboundAuthorClerkUserId: outbound ? (row.last_outbound_author_id ?? null) : null,
    lastOutboundAuthorDisplayName: outbound ? (row.last_outbound_author_name ?? null) : null,
  }
}

type ConvSqlRow = {
  id: string
  tenant_id: string
  contact_id: string
  status: string
  closed_reason: string | null
  assignee_clerk_user_id: string | null
  assignee_display_name: string | null
  assignment_version: number
  last_message_at: number | null
  last_message_preview: string | null
  last_message_direction: string | null
  unread_count: number
  created_at: number
  updated_at: number
  review_flagged_at: number | null
  review_flagged_source: string | null
  review_flag_reason: string | null
  contact_display_name?: string | null
  contact_created_at?: number
}

export function getConversation(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): ConversationRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<ConvSqlRow>(
    `SELECT ${CONV_COLS} FROM conversations c
     WHERE c.tenant_id = ? AND c.id = ?`,
    tenantId,
    conversationId,
  )
  return row ? mapConversation(row) : undefined
}

export function requireConversation(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): ConversationRow {
  const row = getConversation(db, tenantId, conversationId)
  if (!row) {
    throw new NotFoundError('conversation_not_found', 'Conversa não encontrada nesta clínica')
  }
  return row
}

/**
 * Hipótese Proposta (#29): uma conversa por contacto.
 * Preferência: conversa não encerrada; senão a mais recente (para reabrir).
 */
export function findConversationForContact(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
): ConversationRow | undefined {
  assertClinicSchemaReady(db)
  const open = db.get<ConvSqlRow>(
    `SELECT ${CONV_COLS} FROM conversations c
     WHERE c.tenant_id = ? AND c.contact_id = ? AND c.status != 'closed'
     ORDER BY c.updated_at DESC LIMIT 1`,
    tenantId,
    contactId,
  )
  if (open) return mapConversation(open)
  const any = db.get<ConvSqlRow>(
    `SELECT ${CONV_COLS} FROM conversations c
     WHERE c.tenant_id = ? AND c.contact_id = ?
     ORDER BY c.updated_at DESC LIMIT 1`,
    tenantId,
    contactId,
  )
  return any ? mapConversation(any) : undefined
}

export function createConversation(
  db: ClinicDb,
  input: {
    tenantId: string
    contactId: string
    status?: ConversationStatus
    id?: string
    /** Canal da conversa; sem ele, o do endereço principal do contato (ADR-0024 §3.5). */
    channel?: string
  },
  clock: Clock,
): ConversationRow {
  assertClinicSchemaReady(db)
  const id = input.id ?? newId('cnv')
  const now = clock.nowMs()
  const status = input.status ?? 'new'
  const channel = input.channel ?? getContact(db, input.tenantId, input.contactId)?.channel
  if (!channel) {
    throw new ValidationError('conversation_channel_missing', 'Contato sem endereço: a conversa precisa de um canal')
  }
  db.run(
    `INSERT INTO conversations (
      id, tenant_id, contact_id, status, channel,
      assignee_clerk_user_id, assignee_display_name, assignment_version,
      last_message_at, last_message_preview, last_message_direction,
      unread_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 0, NULL, NULL, NULL, 0, ?, ?)`,
    id,
    input.tenantId,
    input.contactId,
    status,
    channel,
    now,
    now,
  )
  return requireConversation(db, input.tenantId, id)
}

export function touchConversationMessage(
  db: ClinicDb,
  input: {
    tenantId: string
    conversationId: string
    preview: string
    direction: MessageDirection
    at: number
    /** Incrementa não lidas só para inbound. */
    bumpUnread: boolean
    /** Reabre se encerrada (hipótese). */
    reopenIfClosed: boolean
    /**
     * Assumir / transferir / atribuir: atualiza ordem e unread, mas a prévia
     * da lista fica a última mensagem útil (cliente/equipe), não o evento
     * «X transferiu para Y» — o marcador IA/Você já mostra quem atende.
     */
    keepListPreview?: boolean
  },
): ConversationRow {
  const current = requireConversation(db, input.tenantId, input.conversationId)
  let status = current.status
  if (input.reopenIfClosed && status === 'closed') {
    status = current.assigneeClerkUserId ? 'open' : 'new'
  }
  // DEC-160: outbound/system sem bump = «atendido» pela IA ou equipe —
  // zera só o contador de badge (não `messages.read_at`; mark-on-open
  // humano continua a usar inbound sem `read_at`). Evita que o próximo
  // inbound some com o antigo. `bumpUnread: true` (ex. aviso system que
  // pede a equipe) continua a incrementar.
  const unread = input.bumpUnread
    ? current.unreadCount + 1
    : input.direction === 'inbound'
      ? current.unreadCount
      : 0
  const preview = input.keepListPreview
    ? current.lastMessagePreview
    : previewBody(input.preview)
  const direction = input.keepListPreview
    ? current.lastMessageDirection
    : input.direction
  db.run(
    `UPDATE conversations SET
      status = ?,
      closed_reason = CASE WHEN ? = 'closed' THEN closed_reason ELSE NULL END,
      last_message_at = ?,
      last_message_preview = ?,
      last_message_direction = ?,
      unread_count = ?,
      updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    status,
    status,
    input.at,
    preview,
    direction,
    unread,
    input.at,
    input.tenantId,
    input.conversationId,
  )
  return requireConversation(db, input.tenantId, input.conversationId)
}

export function setConversationAssignee(
  db: ClinicDb,
  input: {
    tenantId: string
    conversationId: string
    assigneeClerkUserId: string | null
    assigneeDisplayName: string | null
    updatedAt: number
  },
): ConversationRow {
  const current = requireConversation(db, input.tenantId, input.conversationId)
  // Tirar o responsável de uma conversa já aberta não a devolve a «Nova».
  const nextStatus: ConversationStatus =
    current.status === 'closed'
      ? 'closed'
      : input.assigneeClerkUserId
        ? 'open'
        : current.status === 'open'
          ? 'open'
          : 'new'
  db.run(
    `UPDATE conversations SET
      assignee_clerk_user_id = ?,
      assignee_display_name = ?,
      assignment_version = assignment_version + 1,
      status = ?,
      updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.assigneeClerkUserId,
    input.assigneeDisplayName,
    nextStatus,
    input.updatedAt,
    input.tenantId,
    input.conversationId,
  )
  return requireConversation(db, input.tenantId, input.conversationId)
}

export function setConversationStatus(
  db: ClinicDb,
  input: {
    tenantId: string
    conversationId: string
    status: ConversationStatus
    /** DEC-254: obrigatório na prática ao encerrar; ignorado (NULL) noutros estados. */
    closedReason?: ConversationClosedReason | null
    updatedAt: number
  },
): ConversationRow {
  requireConversation(db, input.tenantId, input.conversationId)
  db.run(
    `UPDATE conversations SET status = ?, closed_reason = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.status,
    input.status === 'closed' ? (input.closedReason ?? null) : null,
    input.updatedAt,
    input.tenantId,
    input.conversationId,
  )
  return requireConversation(db, input.tenantId, input.conversationId)
}

export function clearConversationUnread(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  updatedAt: number,
): ConversationRow {
  requireConversation(db, tenantId, conversationId)
  db.run(
    `UPDATE conversations SET unread_count = 0, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    updatedAt,
    tenantId,
    conversationId,
  )
  return requireConversation(db, tenantId, conversationId)
}

function filterClause(
  filter: InboxFilter | undefined,
  viewerClerkUserId: string | undefined,
): { sql: string; params: Array<string | number> } {
  switch (filter ?? 'all') {
    case 'new':
      return { sql: `AND c.status = 'new'`, params: [] }
    case 'mine':
      if (!viewerClerkUserId) {
        return { sql: `AND 1 = 0`, params: [] }
      }
      return {
        sql: `AND c.assignee_clerk_user_id = ? AND c.status != 'closed'`,
        params: [viewerClerkUserId],
      }
    case 'unassigned':
      return {
        sql: `AND c.assignee_clerk_user_id IS NULL AND c.status != 'closed'`,
        params: [],
      }
    case 'needs_person':
      return {
        sql: `AND ${NEEDS_PERSON_SQL} AND c.status != 'closed'`,
        params: [],
      }
    case 'for_review':
      return {
        sql: `AND c.review_flagged_at IS NOT NULL`,
        params: [],
      }
    case 'closed':
      return { sql: `AND c.status = 'closed'`, params: [] }
    case 'all':
    default:
      return { sql: '', params: [] }
  }
}

export function listConversations(
  db: ClinicDb,
  tenantId: string,
  input: ListConversationsInput = {},
): { items: ConversationListItem[]; nextBefore: number | null } {
  assertClinicSchemaReady(db)
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
  const { sql: filterSql, params: filterParams } = filterClause(
    input.filter,
    input.viewerClerkUserId,
  )
  const q = input.q?.trim()
  const searchSql = q
    ? `AND (
        IFNULL(ct.display_name, '') LIKE ? OR
        IFNULL(ca.address, '') LIKE ? OR
        IFNULL(c.last_message_preview, '') LIKE ?
      )`
    : ''
  const searchParams = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : []
  const beforeSql =
    input.before != null ? `AND c.last_message_at IS NOT NULL AND c.last_message_at < ?` : ''
  const beforeParams = input.before != null ? [input.before] : []
  const contactSql = input.contactId ? `AND c.contact_id = ?` : ''
  const contactParams = input.contactId ? [input.contactId] : []

  const rows = db.all<
    ConvSqlRow & {
      contact_channel: string | null
      contact_address: string | null
      contact_display_name: string | null
      contact_created_at: number
      contact_blocked_at: number | null
      contact_photo_id: string | null
      contact_blocked_by: string | null
      contact_blocked_reason: string | null
      needs_person: number
      ai_drafting: number
      last_outbound_author_id: string | null
      last_outbound_author_name: string | null
    }
  >(
    `SELECT ${CONV_COLS},
       ${LAST_OUTBOUND_AUTHOR_COLS},
       CASE WHEN ${NEEDS_PERSON_SQL} THEN 1 ELSE 0 END AS needs_person,
       CASE WHEN ${AI_DRAFTING_SQL} THEN 1 ELSE 0 END AS ai_drafting,
       ca.channel AS contact_channel,
       ca.address AS contact_address,
       ct.display_name AS contact_display_name,
       ct.created_at AS contact_created_at,
       ct.blocked_at AS contact_blocked_at,
       ct.photo_id AS contact_photo_id,
       ct.blocked_by_display_name AS contact_blocked_by,
       ct.blocked_reason AS contact_blocked_reason
     FROM conversations c
     INNER JOIN contacts ct
       ON ct.tenant_id = c.tenant_id AND ct.id = c.contact_id
     ${primaryAddressJoin()}
     WHERE c.tenant_id = ?
       ${contactSql}
       ${filterSql}
       ${searchSql}
       ${beforeSql}
     ORDER BY
       CASE WHEN c.last_message_at IS NULL THEN 1 ELSE 0 END,
       c.last_message_at DESC,
       c.updated_at DESC
     LIMIT ?`,
    tenantId,
    ...contactParams,
    ...filterParams,
    ...searchParams,
    ...beforeParams,
    limit + 1,
  )

  const page = rows.slice(0, limit)
  // DEC-271(b): a etapa em texto neutro na linha; uma consulta para a página toda.
  const stages = latestStageByContact(db, tenantId, [...new Set(page.map((r) => r.contact_id))])
  const items: ConversationListItem[] = page.map((row) => ({
    ...mapConversation(row),
    contact: mapContactSummary({
      id: row.contact_id,
      channel: row.contact_channel,
      address: row.contact_address,
      display_name: row.contact_display_name,
      created_at: row.contact_created_at,
      blocked_at: row.contact_blocked_at,
      photo_id: row.contact_photo_id,
      blocked_by_display_name: row.contact_blocked_by,
      blocked_reason: row.contact_blocked_reason,
    }),
    needsPerson: row.needs_person === 1,
    aiDrafting: row.ai_drafting === 1,
    stage: stages.get(row.contact_id) ?? null,
    ...reviewFieldsFromRow(row),
    ...lastOutboundAuthorFromRow(row),
  }))
  const nextBefore =
    rows.length > limit && page.length > 0
      ? (page[page.length - 1]!.last_message_at ?? page[page.length - 1]!.updated_at)
      : null
  return { items, nextBefore }
}

export function countInboxFilters(
  db: ClinicDb,
  tenantId: string,
  viewerClerkUserId: string | undefined,
): InboxCounts {
  assertClinicSchemaReady(db)
  // Chips Todas / Novas / Minhas / Sem responsável: só dual-unread (DEC-160).
  // A lista do filtro continua a mostrar todas as conversas do critério;
  // o número no chip é sinal de atenção, não tamanho da lista.
  const all = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations c
     WHERE c.tenant_id = ? AND ${DUAL_UNREAD_SQL}`,
    tenantId,
  )?.n ?? 0
  const neu = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations c
     WHERE c.tenant_id = ? AND c.status = 'new' AND ${DUAL_UNREAD_SQL}`,
    tenantId,
  )?.n ?? 0
  const mine = viewerClerkUserId
    ? db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM conversations c
         WHERE c.tenant_id = ? AND c.assignee_clerk_user_id = ?
           AND ${DUAL_UNREAD_SQL}`,
        tenantId,
        viewerClerkUserId,
      )?.n ?? 0
    : 0
  const unassigned = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations c
     WHERE c.tenant_id = ? AND c.assignee_clerk_user_id IS NULL
       AND ${DUAL_UNREAD_SQL}`,
    tenantId,
  )?.n ?? 0
  const closed = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations WHERE tenant_id = ? AND status = 'closed'`,
    tenantId,
  )?.n ?? 0
  const needsPerson = countNeedsPersonConversations(db, tenantId)
  const forReview = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM conversations
     WHERE tenant_id = ? AND review_flagged_at IS NOT NULL`,
    tenantId,
  )?.n ?? 0
  return {
    all,
    new: neu,
    mine,
    unassigned,
    closed,
    unread: countUnreadConversations(db, tenantId),
    needsPerson,
    forReview,
  }
}

/** Nº de conversas dual-unread — badge do ícone (sem conteúdo). DEC-160. */
export function countUnreadConversations(db: ClinicDb, tenantId: string): number {
  return (
    db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM conversations c
       WHERE c.tenant_id = ? AND ${DUAL_UNREAD_SQL}`,
      tenantId,
    )?.n ?? 0
  )
}

export function getConversationWithContact(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): ConversationListItem | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<
    ConvSqlRow & {
      contact_channel: string | null
      contact_address: string | null
      contact_display_name: string | null
      contact_created_at: number
      contact_blocked_at: number | null
      contact_photo_id: string | null
      contact_preferred_name: string | null
      contact_blocked_by: string | null
      contact_blocked_reason: string | null
      contact_signal_waived: number | null
      contact_signal_waive_reason: string | null
      contact_signal_waived_by: string | null
      contact_signal_waived_at: number | null
      needs_person: number
      ai_drafting: number
      last_outbound_author_id: string | null
      last_outbound_author_name: string | null
    }
  >(
    `SELECT ${CONV_COLS},
       ${LAST_OUTBOUND_AUTHOR_COLS},
       CASE WHEN ${NEEDS_PERSON_SQL} THEN 1 ELSE 0 END AS needs_person,
       CASE WHEN ${AI_DRAFTING_SQL} THEN 1 ELSE 0 END AS ai_drafting,
       ca.channel AS contact_channel,
       ca.address AS contact_address,
       ct.display_name AS contact_display_name,
       ct.created_at AS contact_created_at,
       ct.blocked_at AS contact_blocked_at,
       ct.photo_id AS contact_photo_id,
       ct.preferred_name AS contact_preferred_name,
       ct.blocked_by_display_name AS contact_blocked_by,
       ct.blocked_reason AS contact_blocked_reason,
       ct.signal_waived AS contact_signal_waived,
       ct.signal_waive_reason AS contact_signal_waive_reason,
       ct.signal_waived_by_display_name AS contact_signal_waived_by,
       ct.signal_waived_at AS contact_signal_waived_at
     FROM conversations c
     INNER JOIN contacts ct
       ON ct.tenant_id = c.tenant_id AND ct.id = c.contact_id
     ${primaryAddressJoin()}
     WHERE c.tenant_id = ? AND c.id = ?`,
    tenantId,
    conversationId,
  )
  if (!row) return undefined
  return {
    ...mapConversation(row),
    contact: mapContactSummary({
      id: row.contact_id,
      channel: row.contact_channel,
      address: row.contact_address,
      display_name: row.contact_display_name,
      created_at: row.contact_created_at,
      blocked_at: row.contact_blocked_at,
      photo_id: row.contact_photo_id,
      preferred_name: row.contact_preferred_name,
      blocked_by_display_name: row.contact_blocked_by,
      blocked_reason: row.contact_blocked_reason,
      signal_waived: row.contact_signal_waived,
      signal_waive_reason: row.contact_signal_waive_reason,
      signal_waived_by_display_name: row.contact_signal_waived_by,
      signal_waived_at: row.contact_signal_waived_at,
    }),
    needsPerson: row.needs_person === 1,
    aiDrafting: row.ai_drafting === 1,
    ...reviewFieldsFromRow(row),
    ...lastOutboundAuthorFromRow(row),
  }
}

function reviewFieldsFromRow(row: {
  review_flagged_at: number | null
  review_flagged_source: string | null
  review_flag_reason: string | null
}): Pick<
  ConversationListItem,
  'forReview' | 'reviewFlaggedAt' | 'reviewFlaggedSource' | 'reviewFlagReason'
> {
  const at = row.review_flagged_at
  if (at == null) {
    return {
      forReview: false,
      reviewFlaggedAt: null,
      reviewFlaggedSource: null,
      reviewFlagReason: null,
    }
  }
  const source =
    row.review_flagged_source === 'client' ||
    row.review_flagged_source === 'staff' ||
    row.review_flagged_source === 'auto'
      ? row.review_flagged_source
      : null
  return {
    forReview: true,
    reviewFlaggedAt: at,
    reviewFlaggedSource: source,
    reviewFlagReason: row.review_flag_reason,
  }
}

export function loadContactSummary(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
): ContactSummary | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<{
    id: string
    channel: string | null
    address: string | null
    display_name: string | null
    created_at: number
    blocked_at: number | null
    blocked_by_display_name: string | null
    blocked_reason: string | null
    signal_waived: number | null
    signal_waive_reason: string | null
    signal_waived_by_display_name: string | null
    signal_waived_at: number | null
    photo_id: string | null
  }>(
    `SELECT ct.id, ca.channel, ca.address, ct.display_name, ct.created_at, ct.blocked_at,
            ct.blocked_by_display_name, ct.blocked_reason, ct.signal_waived, ct.signal_waive_reason,
            ct.signal_waived_by_display_name, ct.signal_waived_at, ct.photo_id
     FROM contacts ct
     ${primaryAddressJoin()}
     WHERE ct.tenant_id = ? AND ct.id = ?`,
    tenantId,
    contactId,
  )
  return row ? mapContactSummary(row) : undefined
}

// DEC-349: «Aniversariantes do mês» (`birthday_month`), o mês corrente no fuso da clínica.
// DEC-281 (M-121): filtros por etiqueta do perfil (`frequente`, `falta`, `sem_voltar`).
export const CONTACT_LABEL_FILTERS = ['frequente', 'falta', 'sem_voltar'] as const
export type ContactLabelFilter = (typeof CONTACT_LABEL_FILTERS)[number]
export const CONTACT_DIRECTORY_FILTERS = [
  'all',
  'blocked',
  'with_appointment',
  'concluded',
  'birthday_month',
  ...CONTACT_LABEL_FILTERS,
] as const
export type ContactDirectoryFilter = (typeof CONTACT_DIRECTORY_FILTERS)[number]

export function isContactLabelFilter(value: string): value is ContactLabelFilter {
  return (CONTACT_LABEL_FILTERS as readonly string[]).includes(value)
}

/** O que o filtro por etiqueta precisa de cada perfil (lido por `readProfilesByContact`). */
export type DirectoryProfile = {
  labelIds: readonly string[]
  attended: number
  lastAttendedAt: number | null
  /** Gasto em procedimentos realizados; a rota só o deixa sair para a responsável. */
  spentCents: number
}

export function isContactDirectoryFilter(value: string): value is ContactDirectoryFilter {
  return (CONTACT_DIRECTORY_FILTERS as readonly string[]).includes(value)
}

/**
 * Directório Clientes (fase 1): lista + busca por nome/telefone; filtros bloqueadas / com horário /
 * concluídos (algum ciclo em Concluído, mesmo fora da janela do quadro; DEC-251).
 * Ordenação alfabética por nome (ou endereço). Sem campos clínicos; o sexo fica no perfil da ficha (DEC-281).
 */
export function listContactsDirectory(
  db: ClinicDb,
  tenantId: string,
  input: {
    q?: string | null
    filter?: ContactDirectoryFilter
    limit?: number
    nowMs: number
    /** DEC-349: mês corrente (1–12) no fuso da clínica; obrigatório no filtro `birthday_month`. */
    currentMonth?: number
    /** DEC-281 (M-121): perfis por contato; obrigatório nos filtros por etiqueta. */
    profiles?: ReadonlyMap<string, DirectoryProfile>
  },
): { items: ContactDirectoryItem[]; nextBefore: null } {
  assertClinicSchemaReady(db)
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 100)
  const q = input.q?.trim()
  const filter = input.filter ?? 'all'
  const searchSql = q
    ? `AND (
        IFNULL(ct.display_name, '') LIKE ? OR
        IFNULL(ca.address, '') LIKE ?
      )`
    : ''
  const searchParams = q ? [`%${q}%`, `%${q}%`] : []

  let filterSql = ''
  const filterParams: number[] = []
  const birthdayMonth = filter === 'birthday_month'
  const labelFilter = isContactLabelFilter(filter) ? filter : null
  if (labelFilter && !input.profiles) throw new Error('profiles é obrigatório nos filtros por etiqueta')
  if (birthdayMonth) {
    if (input.currentMonth == null) throw new Error('currentMonth é obrigatório no filtro birthday_month')
    filterSql = `AND ct.birthday_month = ?`
    filterParams.push(input.currentMonth)
  } else if (filter === 'blocked') {
    filterSql = `AND ct.blocked_at IS NOT NULL`
  } else if (filter === 'with_appointment') {
    filterSql = `AND EXISTS (
      SELECT 1 FROM appointments a
      WHERE a.tenant_id = ct.tenant_id
        AND a.contact_id = ct.id
        AND a.status = 'confirmed'
        AND a.starts_at > ?
    )`
    filterParams.push(input.nowMs)
  } else if (filter === 'concluded') {
    // DEC-251: os ciclos concluídos que saem do quadro continuam aqui.
    filterSql = `AND EXISTS (
      SELECT 1 FROM opportunities o
      WHERE o.tenant_id = ct.tenant_id
        AND o.contact_id = ct.id
        AND o.stage = 'concluido'
    )`
  }

  const allRows = db.all<{
    id: string
    channel: string | null
    address: string | null
    display_name: string | null
    created_at: number
    blocked_at: number | null
    blocked_by_display_name: string | null
    blocked_reason: string | null
    photo_id: string | null
    birthday_day: number | null
    birthday_month: number | null
    offers_consent: number | null
  }>(
    `SELECT ct.id, ca.channel, ca.address, ct.display_name, ct.created_at,
            ct.blocked_at, ct.blocked_by_display_name, ct.blocked_reason, ct.photo_id,
            ct.birthday_day, ct.birthday_month, ct.offers_consent
     FROM contacts ct
     ${primaryAddressJoin()}
     WHERE ct.tenant_id = ?
       ${searchSql}
       ${filterSql}
     ORDER BY ${birthdayMonth ? 'ct.birthday_day, ' : ''}LOWER(IFNULL(ct.display_name, ca.address)), ct.id
     ${labelFilter ? '' : 'LIMIT ?'}`,
    tenantId,
    ...searchParams,
    ...filterParams,
    ...(labelFilter ? [] : [limit]),
  )
  // DEC-281 (M-121): a etiqueta vem da mesma regra da ficha; ordem: atendimento mais antigo primeiro.
  const labelId = labelFilter === 'sem_voltar' ? 'semVoltar' : labelFilter
  const rows = labelId
    ? allRows
        .filter((r) => input.profiles!.get(r.id)?.labelIds.includes(labelId))
        .sort(
          (a, b) =>
            (input.profiles!.get(a.id)?.lastAttendedAt ?? Infinity) -
            (input.profiles!.get(b.id)?.lastAttendedAt ?? Infinity),
        )
        .slice(0, limit)
    : allRows

  const { next, last } = contactVisitsByContact(
    db,
    tenantId,
    rows.map((r) => r.id),
    input.nowMs,
  )

  return {
    items: rows.map((row) => ({
      ...mapContactSummary(row),
      nextVisit: next.get(row.id) ?? null,
      lastVisit: last.get(row.id) ?? null,
      // DEC-349: o ano nunca sai na lista; só dia e mês e se aceitou ofertas.
      birthday:
        row.birthday_day != null && row.birthday_month != null
          ? { day: row.birthday_day, month: row.birthday_month }
          : null,
      offersAccepted: row.offers_consent === 1,
      ...(labelId
        ? {
            attended: input.profiles!.get(row.id)?.attended ?? 0,
            spentCents: input.profiles!.get(row.id)?.spentCents ?? 0,
          }
        : {}),
    })),
    nextBefore: null,
  }
}

/**
 * DEC-165 / DEC-349 (REQ-133): próximo horário e última visita por contato, para uma página da
 * lista (Clientes e Conversas). Só confirmados; a falta não é visita (`visitedAppointmentSql`).
 */
export function contactVisitsByContact(
  db: ClinicDb,
  tenantId: string,
  ids: string[],
  nowMs: number,
): { next: Map<string, ContactVisit>; last: Map<string, ContactVisit> } {
  // DEC-165: a linha da lista diz o próximo horário ou a última visita (só confirmados).
  // Falta marcada pela Agenda (DEC-205) continua confirmada e não é visita: `visitedAppointmentSql`.
  const visits = (order: 'next' | 'last') => {
    const map = new Map<string, ContactVisit>()
    if (ids.length === 0) return map
    const cond =
      order === 'next' ? 'a.starts_at > ?' : `a.ends_at <= ? AND ${visitedAppointmentSql('a')}`
    const pick = order === 'next' ? 'MIN' : 'MAX'
    // tenant + dois instantes = 3 parâmetros fixos; a lista vai em partes (teto do DO).
    const visitRows = allInChunks(ids, 3, (marks, chunk) =>
      db.all<{ contact_id: string; starts_at: number; service_name: string | null }>(
        `SELECT a.contact_id, a.starts_at, s.name AS service_name
         FROM appointments a
         LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
         WHERE a.tenant_id = ?
           AND a.status = 'confirmed'
           AND a.contact_id IN (${marks})
           AND ${cond}
           AND a.starts_at = (
             SELECT ${pick}(b.starts_at) FROM appointments b
             WHERE b.tenant_id = a.tenant_id AND b.contact_id = a.contact_id
               AND b.status = 'confirmed'
               AND ${cond.replaceAll('a.', 'b.')}
           )`,
        tenantId,
        ...chunk,
        nowMs,
        nowMs,
      ),
    )
    for (const v of visitRows) {
      if (!map.has(v.contact_id)) {
        map.set(v.contact_id, { startsAt: v.starts_at, serviceName: v.service_name ?? 'Serviço' })
      }
    }
    return map
  }
  return { next: visits('next'), last: visits('last') }
}

/** Etapa do ciclo mais recente por contato (aberto primeiro). Usado na busca e na lista de Conversas (DEC-271(b)). */
export function latestStageByContact(
  db: ClinicDb,
  tenantId: string,
  contactIds: string[],
): Map<string, PersonSearchStage> {
  const map = new Map<string, PersonSearchStage>()
  if (contactIds.length === 0) return map
  // A ordem só decide entre linhas do mesmo contato, que caem sempre na mesma parte.
  const rows = allInChunks(contactIds, 1, (marks, chunk) =>
    db.all<{ contact_id: string; stage: OpportunityStage; status: 'open' | 'closed' }>(
      `SELECT o.contact_id, o.stage, o.status
       FROM opportunities o
       WHERE o.tenant_id = ? AND o.contact_id IN (${marks})
       ORDER BY CASE WHEN o.status = 'open' THEN 0 ELSE 1 END, o.updated_at DESC, o.id`,
      tenantId,
      ...chunk,
    ),
  )
  for (const r of rows) {
    if (map.has(r.contact_id)) continue
    // DEC-228: «Horário proposto» lê-se como Em atendimento.
    const stage: OpportunityStage = r.stage === 'horario_proposto' ? 'em_atendimento' : r.stage
    map.set(r.contact_id, { stage, open: r.status === 'open' })
  }
  return map
}

/** O canal por onde a conversa corre (ADR-0024 §3.5, F4). */
export function conversationChannel(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): string | undefined {
  return db.get<{ channel: string }>(
    `SELECT channel FROM conversations WHERE tenant_id = ? AND id = ?`,
    tenantId,
    conversationId,
  )?.channel
}
