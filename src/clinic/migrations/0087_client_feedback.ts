/**
 * DEC-252 / REQ-122 — avaliação da cliente na página web.
 * - clinic_settings: pergunta ligada por defeito; a owner desliga.
 * - conversations.stop_requested_at: a cliente pediu para parar as automações (DEC-114);
 *   a pausa da IA não basta, porque partilha o motivo com «pedir pessoa» e é limpa pela DEC-225.
 * - client_feedback: uma linha por pergunta mostrada; escolha e comentário quando a cliente
 *   responde. Sem nome nem telefone. O texto do comentário some aos 90 dias.
 */
export const MIGRATION_ID = 87
export const MIGRATION_NAME = '0087_client_feedback'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE clinic_settings ADD COLUMN client_feedback_enabled INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE conversations ADD COLUMN stop_requested_at INTEGER`,
  `CREATE TABLE IF NOT EXISTS client_feedback (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    appointment_id TEXT,
    purpose TEXT NOT NULL CHECK (purpose IN ('book', 'reschedule', 'cancel')),
    service_id TEXT,
    service_name TEXT,
    had_signal INTEGER NOT NULL DEFAULT 0,
    page_version TEXT,
    page_version_at INTEGER,
    offered_at INTEGER NOT NULL,
    choice TEXT CHECK (choice IS NULL OR choice IN ('easy', 'medium', 'hard')),
    answered_at INTEGER,
    comment TEXT,
    commented_at INTEGER,
    FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_client_feedback_contact
    ON client_feedback (tenant_id, contact_id, offered_at)`,
  `CREATE INDEX IF NOT EXISTS idx_client_feedback_answered
    ON client_feedback (tenant_id, answered_at)`,
]
