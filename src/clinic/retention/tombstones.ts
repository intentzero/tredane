import type { ContactAddress } from '../contacts'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'

/**
 * Tombstone de um contato excluído (DEC-099), por endereço (ADR-0024 §3.5, F4): enquanto
 * existir, o upsert directo não recria o contato naquele `(canal, endereço)`.
 */
export type ContactTombstoneRow = ContactAddress & {
  tenantId: string
  contactId: string
  deletedAt: number
  deletedByClerkUserId: string | null
}

type TombstoneDbRow = {
  tenant_id: string
  channel: string
  address: string
  contact_id: string
  deleted_at: number
  deleted_by_clerk_user_id: string | null
}

export function findContactTombstone(
  db: ClinicDb,
  tenantId: string,
  at: ContactAddress,
): ContactTombstoneRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<TombstoneDbRow>(
    `SELECT tenant_id, channel, address, contact_id, deleted_at, deleted_by_clerk_user_id
     FROM contact_address_tombstones
     WHERE tenant_id = ? AND channel = ? AND address = ?`,
    tenantId,
    at.channel,
    at.address,
  )
  if (!row) return undefined
  return {
    tenantId: row.tenant_id,
    channel: row.channel,
    address: row.address,
    contactId: row.contact_id,
    deletedAt: row.deleted_at,
    deletedByClerkUserId: row.deleted_by_clerk_user_id,
  }
}

export function insertContactTombstone(
  db: ClinicDb,
  input: ContactAddress & {
    tenantId: string
    contactId: string
    deletedByClerkUserId?: string | null
  },
  deletedAt: number,
): ContactTombstoneRow {
  assertClinicSchemaReady(db)
  db.run(
    `INSERT OR REPLACE INTO contact_address_tombstones (
      tenant_id, channel, address, contact_id, deleted_at, deleted_by_clerk_user_id
    ) VALUES (?, ?, ?, ?, ?, ?)`,
    input.tenantId,
    input.channel,
    input.address,
    input.contactId,
    deletedAt,
    input.deletedByClerkUserId ?? null,
  )
  return {
    tenantId: input.tenantId,
    channel: input.channel,
    address: input.address,
    contactId: input.contactId,
    deletedAt,
    deletedByClerkUserId: input.deletedByClerkUserId ?? null,
  }
}

/** DEC-099: uma mensagem nova do mesmo endereço limpa o tombstone. */
export function deleteContactTombstone(db: ClinicDb, tenantId: string, at: ContactAddress): void {
  assertClinicSchemaReady(db)
  db.run(
    `DELETE FROM contact_address_tombstones WHERE tenant_id = ? AND channel = ? AND address = ?`,
    tenantId,
    at.channel,
    at.address,
  )
}
