/**
 * DEC-304 — avisos da clínica à cliente sobre um horário já marcado.
 * Uma linha por aviso enviado (pedido de remarcar, pedido para falar, cancelamento e
 * remarcação feitos pela equipe). Serve para três coisas: o estado do aviso no horário,
 * o limite de insistência e saber a quem passa a conversa quando a cliente responde.
 * Sem nome nem telefone da cliente; quem avisou fica pelo id e nome da pessoa da equipe.
 */
export const MIGRATION_ID = 90
export const MIGRATION_NAME = '0090_appointment_notices'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS appointment_notices (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    appointment_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('reschedule_request', 'talk', 'cancelled', 'moved')),
    channel TEXT NOT NULL CHECK (channel IN ('text', 'template')),
    message_id TEXT NOT NULL,
    author_clerk_user_id TEXT NOT NULL,
    author_display_name TEXT,
    sent_at INTEGER NOT NULL,
    answered_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_appointment_notices_appointment
    ON appointment_notices (tenant_id, appointment_id, sent_at)`,
  `CREATE INDEX IF NOT EXISTS idx_appointment_notices_open
    ON appointment_notices (tenant_id, conversation_id, answered_at)`,
]
