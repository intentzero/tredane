/**
 * DEC-349 — dados que a cliente ou a equipe acrescentam ao contato: aniversário (dia e mês,
 * ano opcional), consentimento de ofertas (separado da data), nome de tratamento e a foto
 * (uma por contato; o ficheiro vive no R2 privado, aqui só o id, a origem, quem e quando).
 * Nada disto entra no contexto da IA nem no perfil de comportamento (DEC-281).
 */
export const MIGRATION_ID = 100
export const MIGRATION_NAME = '0100_contact_details'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE contacts ADD COLUMN birthday_day INTEGER
    CHECK (birthday_day IS NULL OR (birthday_day BETWEEN 1 AND 31))`,
  `ALTER TABLE contacts ADD COLUMN birthday_month INTEGER
    CHECK (birthday_month IS NULL OR (birthday_month BETWEEN 1 AND 12))`,
  `ALTER TABLE contacts ADD COLUMN birthday_year INTEGER
    CHECK (birthday_year IS NULL OR (birthday_year BETWEEN 1900 AND 2200))`,
  `ALTER TABLE contacts ADD COLUMN birthday_source TEXT
    CHECK (birthday_source IS NULL OR birthday_source IN ('team', 'client'))`,
  `ALTER TABLE contacts ADD COLUMN birthday_set_at INTEGER`,
  `ALTER TABLE contacts ADD COLUMN offers_consent INTEGER
    CHECK (offers_consent IS NULL OR offers_consent IN (0, 1))`,
  `ALTER TABLE contacts ADD COLUMN offers_consent_at INTEGER`,
  `ALTER TABLE contacts ADD COLUMN preferred_name TEXT`,
  `ALTER TABLE contacts ADD COLUMN photo_id TEXT`,
  `ALTER TABLE contacts ADD COLUMN photo_source TEXT
    CHECK (photo_source IS NULL OR photo_source IN ('team', 'chat', 'client'))`,
  `ALTER TABLE contacts ADD COLUMN photo_set_by_display_name TEXT`,
  `ALTER TABLE contacts ADD COLUMN photo_set_at INTEGER`,
  `ALTER TABLE contacts ADD COLUMN data_deletion_requested_at INTEGER`,
]
