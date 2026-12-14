/**
 * DEC-323 (3) — pedidos da página da cliente à equipe, guardados no DO da clínica.
 * `kind`: `book` = marcação de serviço com sinal combinado pela equipe (DEC-287); `cancel` =
 * cancelamento de uma marcação com sinal pago (DEC-232 (3)). `state`: `open` até a equipe marcar,
 * cancelar ou fechar, a cliente desistir, ou a hora pedida passar.
 * Um só pedido `book` aberto por contacto; um só pedido `cancel` aberto por marcação.
 */
export const MIGRATION_ID = 94
export const MIGRATION_NAME = '0094_client_web_requests'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS client_web_requests (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('book', 'cancel')),
    state TEXT NOT NULL CHECK (state IN ('open', 'withdrawn', 'booked', 'cancelled', 'closed', 'expired')),
    service_id TEXT NOT NULL,
    service_name TEXT NOT NULL,
    zone_ids_json TEXT NOT NULL DEFAULT '[]',
    zone_names_json TEXT NOT NULL DEFAULT '[]',
    line TEXT,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    professional_id TEXT,
    professional_name TEXT,
    appointment_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER,
    closed_by TEXT,
    PRIMARY KEY (tenant_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_client_web_requests_contact
    ON client_web_requests (tenant_id, contact_id, state, created_at DESC)`,
]
