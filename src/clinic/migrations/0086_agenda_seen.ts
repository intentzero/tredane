/**
 * DEC-248(2) / #1107 — «Novo» na agenda com visto por membro.
 *
 * O que é novidade deriva de `appointment_events` (ator da cliente); aqui fica
 * só o que cada membro já viu: uma marca geral («vi tudo até aqui») e marcas por
 * compromisso («vi este»). Tempo em ms, não `rowid`, para não depender da
 * numeração física da tabela de eventos. Revogar o membership apaga as linhas
 * do membro (applyUserFence).
 */
export const MIGRATION_ID = 86
export const MIGRATION_NAME = '0086_agenda_seen'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS agenda_seen_marks (
     tenant_id TEXT NOT NULL,
     clerk_user_id TEXT NOT NULL,
     seen_at INTEGER NOT NULL,
     PRIMARY KEY (tenant_id, clerk_user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS agenda_seen_items (
     tenant_id TEXT NOT NULL,
     clerk_user_id TEXT NOT NULL,
     appointment_id TEXT NOT NULL,
     seen_at INTEGER NOT NULL,
     PRIMARY KEY (tenant_id, clerk_user_id, appointment_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_appointment_events_occurred
     ON appointment_events (tenant_id, occurred_at)`,
]
