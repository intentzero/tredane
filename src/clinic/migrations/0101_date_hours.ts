/**
 * DEC-369 — horário diferente numa data. As janelas de uma data substituem, só nesse dia, as do
 * horário semanal do recurso (`__clinic__` ou uma profissional com horário próprio); os bloqueios
 * continuam a tirar tempo por cima. Fechar o dia inteiro continua a ser um bloqueio. Lê-se só por
 * `src/clinic/config/working-hours.ts`.
 */
export const MIGRATION_ID = 101
export const MIGRATION_NAME = '0101_date_hours'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS date_hours (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    civil_date TEXT NOT NULL CHECK (length(civil_date) = 10),
    start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
    end_minute INTEGER NOT NULL CHECK (end_minute BETWEEN 1 AND 1440 AND end_minute > start_minute),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_date_hours_date
    ON date_hours (tenant_id, civil_date, resource_id)`,
]
