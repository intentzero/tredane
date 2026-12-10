/**
 * DEC-254 — fim de atendimento = conversa encerrada, com motivo.
 *
 * Todo caminho que diz à cliente «encerramos» (fecho por inatividade DEC-208, Terminar,
 * despedida DEC-228) chama isto **depois** de enviar a despedida: o envio de saída reabre
 * uma conversa encerrada (`reopenIfClosed`), por isso fechar antes não teria efeito.
 * A mensagem seguinte da cliente reabre a conversa e limpa o motivo.
 *
 * Com uma pessoa da equipe como responsável, o Terminar ou a despedida da cliente não
 * encerram (regra de 17/11/2026: quem atende decide com «Encerrar»); o fecho por
 * inatividade encerra sempre (DEC-208).
 */
import type { Clock } from '../../db/clock'
import type { ConversationClosedReason } from '../constants'
import { insertOutboxEvent, type OutboxRow } from '../outbox'
import type { ClinicDb } from '../store'
import { getConversation, setConversationStatus } from './conversations'
import { isHumanStaffAuthor } from './human-prefix'

export function closeAttendance(
  db: ClinicDb,
  input: {
    tenantId: string
    conversationId: string
    reason: Extract<ConversationClosedReason, 'idle' | 'client'>
  },
  clock: Clock,
): OutboxRow[] {
  const conv = getConversation(db, input.tenantId, input.conversationId)
  if (!conv || conv.status === 'closed') return []
  if (input.reason === 'client' && isHumanStaffAuthor(conv.assigneeClerkUserId)) return []
  const now = clock.nowMs()
  setConversationStatus(db, {
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    status: 'closed',
    closedReason: input.reason,
    updatedAt: now,
  })
  return [
    insertOutboxEvent(
      db,
      {
        tenantId: input.tenantId,
        type: 'conversation.closed',
        aggregateType: 'conversation',
        aggregateId: input.conversationId,
        idempotencyKey: `conversation.closed:${input.conversationId}:${now}:${input.reason}`,
        payload: { conversationId: input.conversationId, reason: input.reason },
      },
      clock,
    ),
  ]
}
