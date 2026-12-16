import type {
  ConversationClosedReason,
  ConversationStatus,
  MessageDeliveryState,
  MessageDirection,
} from '../constants'
import type { ContactSummary, ConversationRow, MessageRow } from './types'

export function mapConversation(row: {
  id: string
  tenant_id: string
  contact_id: string
  status: string
  closed_reason?: string | null
  assignee_clerk_user_id: string | null
  assignee_display_name: string | null
  assignment_version: number
  last_message_at: number | null
  last_message_preview: string | null
  last_message_direction: string | null
  unread_count: number
  created_at: number
  updated_at: number
  review_flagged_at?: number | null
  review_flagged_source?: string | null
  review_flag_reason?: string | null
}): ConversationRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    contactId: row.contact_id,
    status: row.status as ConversationStatus,
    closedReason:
      row.status === 'closed' ? ((row.closed_reason ?? null) as ConversationClosedReason | null) : null,
    assigneeClerkUserId: row.assignee_clerk_user_id,
    assigneeDisplayName: row.assignee_display_name,
    assignmentVersion: row.assignment_version,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    lastMessageDirection: row.last_message_direction as MessageDirection | null,
    unreadCount: row.unread_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function mapMessage(row: {
  id: string
  tenant_id: string
  conversation_id: string
  direction: string
  body: string
  external_message_id: string | null
  delivery_state: string
  author_clerk_user_id: string | null
  author_display_name: string | null
  read_by_display_name?: string | null
  read_at?: number | null
  created_at: number
}): MessageRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    conversationId: row.conversation_id,
    direction: row.direction as MessageDirection,
    body: row.body,
    externalMessageId: row.external_message_id,
    deliveryState: row.delivery_state as MessageDeliveryState,
    authorClerkUserId: row.author_clerk_user_id,
    authorDisplayName: row.author_display_name,
    readByDisplayName: row.read_by_display_name ?? null,
    readAt: row.read_at ?? null,
    createdAt: row.created_at,
  }
}

export function mapContactSummary(row: {
  id: string
  channel: string | null
  address: string | null
  display_name: string | null
  created_at: number
  blocked_at?: number | null
  blocked_by_display_name?: string | null
  blocked_reason?: string | null
  signal_waived?: number | null
  signal_waive_reason?: string | null
  signal_waived_by_display_name?: string | null
  signal_waived_at?: number | null
  photo_id?: string | null
  preferred_name?: string | null
}): ContactSummary {
  return {
    id: row.id,
    channel: row.channel ?? '',
    address: row.address ?? '',
    displayName: row.display_name,
    createdAt: row.created_at,
    blockedAt: row.blocked_at ?? null,
    blockedByDisplayName: row.blocked_by_display_name ?? null,
    blockedReason: row.blocked_reason ?? null,
    signalWaived: (row.signal_waived ?? 0) === 1,
    signalWaiveReason: row.signal_waive_reason ?? null,
    signalWaivedByDisplayName: row.signal_waived_by_display_name ?? null,
    signalWaivedAt: row.signal_waived_at ?? null,
    photoId: row.photo_id ?? null,
    // DEC-349 (ii): só o cabeçalho da conversa e a ficha o leem; a lista não o traz.
    ...(row.preferred_name !== undefined ? { preferredName: row.preferred_name } : {}),
  }
}

export function previewBody(body: string, max = 120): string {
  const trimmed = body.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max - 1)}…`
}
