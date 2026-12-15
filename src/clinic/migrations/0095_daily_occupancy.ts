/**
 * DEC-326 (6)(iv) — histórico da ocupação para a tendência do cartão Ocupação no Início.
 * Uma linha por dia civil da clínica que já fechou: o expediente somado de todas as
 * profissionais e os minutos dele tomados por marcações ou bloqueios. Grava-se quando o dia
 * fecha (na primeira leitura do Início depois disso); não recupera dias anteriores à
 * primeira gravação. Sem dados de clientes.
 */
export const MIGRATION_ID = 95
export const MIGRATION_NAME = '0095_daily_occupancy'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS daily_occupancy (
    tenant_id TEXT NOT NULL,
    day TEXT NOT NULL,
    open_minutes INTEGER NOT NULL CHECK (open_minutes >= 0),
    busy_minutes INTEGER NOT NULL CHECK (busy_minutes >= 0),
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, day)
  )`,
]
