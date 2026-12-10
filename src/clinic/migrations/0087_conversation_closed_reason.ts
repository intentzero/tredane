/**
 * Migração 87 — motivo do encerramento da conversa (DEC-254).
 * `idle` (30 min sem actividade, DEC-208), `client` (Terminar ou despedida),
 * `staff` (Encerrar no painel), `blocked` (contato bloqueado). NULL enquanto aberta
 * e em conversas encerradas antes desta migração.
 */
export const MIGRATION_ID = 87
export const MIGRATION_NAME = '0087_conversation_closed_reason'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE conversations ADD COLUMN closed_reason TEXT`,
]
