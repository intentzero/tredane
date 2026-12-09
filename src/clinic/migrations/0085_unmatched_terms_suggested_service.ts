/**
 * Migração 85 — serviço que o classificador ligou a um termo não reconhecido (DEC-246(4)).
 * Só pré-seleção no cartão da owner; a interpretação nunca o lê. Sem conversa nem contato.
 */
export const MIGRATION_ID = 85
export const MIGRATION_NAME = '0085_unmatched_terms_suggested_service'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE unmatched_terms ADD COLUMN suggested_service_id TEXT`,
]
