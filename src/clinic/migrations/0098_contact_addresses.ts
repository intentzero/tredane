/**
 * Migração 98 — endereços do contato e canal na conversa (ADR-0024 §3.5, F4, DEC-335).
 *
 * - `contact_addresses`: a identidade do contato passa a ser `(canal, endereço)`, única por
 *   clínica. Cada contato existente ganha o endereço WhatsApp que tinha em `contacts.wa_id`.
 * - `conversations.channel`: o canal por onde a conversa corre; as que já existem são WhatsApp.
 * - `contact_address_tombstones`: os tombstones da DEC-099 passam a `(canal, endereço)`; a tabela
 *   antiga, sem referências, sai.
 *
 * `contacts.wa_id` fica como espelho físico (Paulo, 15/12/2026: «Manter como espelho»): é UNIQUE
 * e `contacts` é referenciada por chaves estrangeiras que o Durable Object não deixa desligar.
 * Só `src/clinic/contacts.ts` o escreve, com `canal:endereço`, e nada o lê; sai numa migração
 * própria quando a tabela for reconstruída.
 */
export const MIGRATION_ID = 98
export const MIGRATION_NAME = '0098_contact_addresses'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS contact_addresses (
    tenant_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    address TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, channel, address),
    FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_contact_addresses_contact
    ON contact_addresses (tenant_id, contact_id, created_at)`,
  `INSERT OR IGNORE INTO contact_addresses (tenant_id, channel, address, contact_id, created_at)
   SELECT tenant_id, 'whatsapp', wa_id, id, created_at FROM contacts`,

  `ALTER TABLE conversations ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'`,

  `CREATE TABLE IF NOT EXISTS contact_address_tombstones (
    tenant_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    address TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,
    deleted_by_clerk_user_id TEXT,
    PRIMARY KEY (tenant_id, channel, address)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_contact_address_tombstones_contact
    ON contact_address_tombstones (tenant_id, contact_id)`,
  `INSERT OR IGNORE INTO contact_address_tombstones (
     tenant_id, channel, address, contact_id, deleted_at, deleted_by_clerk_user_id
   )
   SELECT tenant_id, 'whatsapp', wa_id, contact_id, deleted_at, deleted_by_clerk_user_id
   FROM contact_deletion_tombstones`,
  `DROP TABLE contact_deletion_tombstones`,
]
