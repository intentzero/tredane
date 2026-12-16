/**
 * Estado ligado a uma conversa que sai quando a conversa é apagada.
 *
 * Usado pela exclusão de contacto (AC-52) e pelo `lab_reset` (DEC-186). As duas listas eram
 * cópias fixas e ficavam para trás a cada migração nova: em staging (05/12/2026)
 * `active_catalog_subjects` (DEC-223, migração 0081) partia as duas com FOREIGN KEY; antes
 * disso foi `schedule_sessions`. O teste `conversation-state.test.ts` lê o esquema real e
 * falha se uma tabela com chave estrangeira para `conversations` ou `contacts` não estiver
 * tratada aqui nem em `CONVERSATION_CHILDREN_WITH_OWN_CHILDREN`.
 */
import type { ClinicDb } from '../store'

/**
 * Tabelas apagadas por `(tenant_id, conversation_id)` sem filhas próprias. Inclui as que não
 * têm FK declarada (jobs e sessões) para os dois caminhos apagarem o mesmo.
 */
export const CONVERSATION_STATE_TABLES = [
  'llm_jobs',
  'ai_autodraft_jobs',
  'ai_suggestions',
  'ai_commands',
  'booking_sessions',
  'schedule_sessions',
  'active_catalog_subjects',
  'catalog_pending_asks',
  'client_feedback',
] as const

/**
 * Filhas de `conversations` (ou de `contacts`) com filhas próprias: cada caminho apaga-as
 * explicitamente, pela ordem certa (anexos e envios antes das mensagens; histórico de etapas
 * antes da oportunidade; conversas antes do contacto).
 */
export const CONVERSATION_CHILDREN_WITH_OWN_CHILDREN = [
  'messages',
  'attachments',
  'outbound_messages',
  'opportunities',
  'conversations',
] as const

/**
 * Filhas só de `contacts`, apagadas por contacto antes dele (`deleteContactAddresses`): os
 * endereços do contato (ADR-0024 §3.5, migração 0098).
 */
export const CONTACT_CHILD_TABLES = ['contact_addresses'] as const

function tableExists(db: ClinicDb, name: string): boolean {
  const row = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?`,
    name,
  )
  return Number(row?.n ?? 0) > 0
}

/** Apaga o estado de `CONVERSATION_STATE_TABLES` desta conversa (tabela em falta é ignorada). */
export function deleteConversationState(db: ClinicDb, tenantId: string, conversationId: string): void {
  for (const table of CONVERSATION_STATE_TABLES) {
    if (!tableExists(db, table)) continue
    db.run(`DELETE FROM ${table} WHERE tenant_id = ? AND conversation_id = ?`, tenantId, conversationId)
  }
}
