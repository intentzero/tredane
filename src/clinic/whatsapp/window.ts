/**
 * Janela de 24 h WhatsApp (DEC-040 / Q-UX-06).
 * Aberta se a última mensagem inbound do contacto for < 24 h.
 *
 * Regra do adaptador (ADR-0024 §3.4, F3): o domínio não lê a janela; pergunta
 * `canSpeak` pelo propósito e recebe `free`, `pre_approved_only` ou `none`.
 */
import type { DeliveryVerdict } from '../channel/port'
import type { OutboundPurpose } from '../channel/intent'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { whatsappPreApprovedReady } from './render'

/** Janela de atendimento WhatsApp (DEC-040) — ms desde a última inbound do contacto. */
export const WHATSAPP_MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000

export type MessagingWindow = {
  open: boolean
  lastInboundAt: number | null
  closesAt: number | null
  remainingMs: number | null
}

export function lastInboundAtForConversation(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): number | null {
  assertClinicSchemaReady(db)
  const row = db.get<{ created_at: number }>(
    `SELECT created_at FROM messages
     WHERE tenant_id = ? AND conversation_id = ? AND direction = 'inbound'
     ORDER BY created_at DESC
     LIMIT 1`,
    tenantId,
    conversationId,
  )
  return row?.created_at ?? null
}

export function computeMessagingWindow(
  lastInboundAt: number | null,
  nowMs: number,
  windowMs = WHATSAPP_MESSAGING_WINDOW_MS,
): MessagingWindow {
  if (lastInboundAt == null) {
    return { open: false, lastInboundAt: null, closesAt: null, remainingMs: null }
  }
  const closesAt = lastInboundAt + windowMs
  const remainingMs = closesAt - nowMs
  return {
    open: remainingMs > 0,
    lastInboundAt,
    closesAt,
    remainingMs: remainingMs > 0 ? remainingMs : 0,
  }
}

export function messagingWindowForConversation(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  nowMs: number,
): MessagingWindow {
  const lastInboundAt = lastInboundAtForConversation(db, tenantId, conversationId)
  return computeMessagingWindow(lastInboundAt, nowMs)
}

/**
 * Posso falar com este contato, com este propósito, agora? (ADR-0024 §3.4)
 *
 * - janela aberta → `free` (texto, respostas e link), com o fim da janela em `freeUntil`;
 * - janela fechada e mensagem pré-aprovada pronta para o propósito → `pre_approved_only`;
 * - senão → `none`, motivo `no_pre_approved`.
 */
export function whatsappCanSpeak(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  purpose: OutboundPurpose,
  nowMs: number,
): DeliveryVerdict {
  const window = messagingWindowForConversation(db, tenantId, conversationId, nowMs)
  if (window.open) return { mode: 'free', reason: null, freeUntil: window.closesAt }
  if (whatsappPreApprovedReady(db, tenantId, purpose)) {
    return { mode: 'pre_approved_only', reason: null, freeUntil: null }
  }
  return { mode: 'none', reason: 'no_pre_approved', freeUntil: null }
}
