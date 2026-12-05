/**
 * DEC-233 / REQ-121 — confirmação de presença por WhatsApp.
 * - clinic_settings: ligado/desligado (nasce desligado) e tempo para responder.
 * - appointments: estado da pergunta, hora planeada de envio e prazo de cancelar.
 * `presence_for_starts_at` guarda o início para o qual o plano foi calculado;
 * se o horário mudar (remarcação), o plano é refeito.
 */
export const MIGRATION_ID = 82
export const MIGRATION_NAME = '0082_appointment_presence'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE clinic_settings ADD COLUMN presence_ask_enabled INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE clinic_settings ADD COLUMN presence_response_minutes INTEGER NOT NULL DEFAULT 1440`,
  `ALTER TABLE appointments ADD COLUMN presence_state TEXT
    CHECK (presence_state IS NULL OR presence_state IN
      ('scheduled', 'asked', 'confirmed', 'no_reply', 'skipped'))`,
  `ALTER TABLE appointments ADD COLUMN presence_skip_reason TEXT`,
  `ALTER TABLE appointments ADD COLUMN presence_for_starts_at INTEGER`,
  `ALTER TABLE appointments ADD COLUMN presence_booked_at INTEGER`,
  `ALTER TABLE appointments ADD COLUMN presence_ask_at INTEGER`,
  `ALTER TABLE appointments ADD COLUMN presence_deadline_at INTEGER`,
  `ALTER TABLE appointments ADD COLUMN presence_asked_at INTEGER`,
  `ALTER TABLE appointments ADD COLUMN presence_message_id TEXT`,
  `ALTER TABLE appointments ADD COLUMN presence_answered_at INTEGER`,
  `ALTER TABLE appointments ADD COLUMN presence_confirmed_by TEXT
    CHECK (presence_confirmed_by IS NULL OR presence_confirmed_by IN ('client', 'team'))`,
  `CREATE INDEX IF NOT EXISTS idx_appointments_presence
    ON appointments (tenant_id, presence_state, presence_ask_at)`,
]
