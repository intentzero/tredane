import type { Clock } from '../db/clock'
import { assertClinicSchemaReady } from './migrations'
import { findContactTombstone } from './retention/tombstones'
import type { ClinicDb } from './store'
import { newId } from './ids'
import { ValidationError } from './errors'

/**
 * Onde se fala com o contato (ADR-0024 §3.5, F4): o canal e o endereço nesse canal, únicos por
 * clínica. O domínio não conhece a forma do endereço; quem a conhece é o adaptador do canal.
 */
export type ContactAddress = {
  channel: string
  address: string
}

/** O contato e o seu endereço principal (o primeiro que ganhou). */
export type ContactRow = ContactAddress & {
  id: string
  tenantId: string
  displayName: string | null
  createdAt: number
}

export class ContactTombstonedError extends ValidationError {
  constructor(at: ContactAddress) {
    super(
      'contact_tombstoned',
      `Contacto excluído; upsert directo recusado até mensagem nova do contato (${at.address.slice(0, 4)}…)`,
    )
  }
}

/**
 * Junta o endereço principal ao contato `ct` como `ca` (o primeiro endereço, por data).
 * Para consultas de outros módulos (lista, busca, Início) que precisam do endereço.
 */
export function primaryAddressJoin(ct = 'ct', ca = 'ca'): string {
  return `LEFT JOIN contact_addresses ${ca} ON ${ca}.rowid = (
      SELECT x.rowid FROM contact_addresses x
      WHERE x.tenant_id = ${ct}.tenant_id AND x.contact_id = ${ct}.id
      ORDER BY x.created_at, x.rowid LIMIT 1
    )`
}

type ContactDbRow = {
  id: string
  tenant_id: string
  display_name: string | null
  created_at: number
  channel: string | null
  address: string | null
}

const CONTACT_SELECT = `SELECT ct.id, ct.tenant_id, ct.display_name, ct.created_at, ca.channel, ca.address
  FROM contacts ct ${primaryAddressJoin()}`

function toContactRow(row: ContactDbRow): ContactRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    channel: row.channel ?? '',
    address: row.address ?? '',
    displayName: row.display_name,
    createdAt: row.created_at,
  }
}

/** O contato que tem este endereço nesta clínica. */
export function findContactByAddress(
  db: ClinicDb,
  tenantId: string,
  at: ContactAddress,
): ContactRow | undefined {
  assertClinicSchemaReady(db)
  const owner = db.get<{ contact_id: string }>(
    `SELECT contact_id FROM contact_addresses WHERE tenant_id = ? AND channel = ? AND address = ?`,
    tenantId,
    at.channel,
    at.address,
  )
  return owner ? getContact(db, tenantId, owner.contact_id) : undefined
}

/**
 * Cria o contato do endereço, ou devolve o que já existe (e atualiza o nome se veio outro).
 *
 * `contacts.wa_id` é só espelho físico (Paulo, 15/12/2026, migração 0098): recebe
 * `canal:endereço` para manter o UNIQUE e nunca é lido.
 */
export function upsertContact(
  db: ClinicDb,
  input: ContactAddress & {
    tenantId: string
    displayName?: string | null
    id?: string
  },
  clock: Clock,
): ContactRow {
  assertClinicSchemaReady(db)
  const at: ContactAddress = { channel: input.channel, address: input.address }
  if (findContactTombstone(db, input.tenantId, at)) {
    throw new ContactTombstonedError(at)
  }
  const existing = findContactByAddress(db, input.tenantId, at)
  if (existing) {
    if (input.displayName != null && input.displayName !== existing.displayName) {
      db.run(
        `UPDATE contacts SET display_name = ? WHERE tenant_id = ? AND id = ?`,
        input.displayName,
        input.tenantId,
        existing.id,
      )
      return { ...existing, displayName: input.displayName }
    }
    return existing
  }

  const id = input.id ?? newId('ctc')
  const createdAt = clock.nowMs()
  db.run(
    `INSERT INTO contacts (id, tenant_id, wa_id, display_name, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    id,
    input.tenantId,
    `${at.channel}:${at.address}`,
    input.displayName ?? null,
    createdAt,
  )
  db.run(
    `INSERT INTO contact_addresses (tenant_id, channel, address, contact_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    input.tenantId,
    at.channel,
    at.address,
    id,
    createdAt,
  )
  return {
    id,
    tenantId: input.tenantId,
    channel: at.channel,
    address: at.address,
    displayName: input.displayName ?? null,
    createdAt,
  }
}

/** Apaga os endereços do contato (antes de apagar o contato, pela chave estrangeira). */
export function deleteContactAddresses(db: ClinicDb, tenantId: string, contactId: string): void {
  db.run(`DELETE FROM contact_addresses WHERE tenant_id = ? AND contact_id = ?`, tenantId, contactId)
}

export function getContact(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
): ContactRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<ContactDbRow>(
    `${CONTACT_SELECT} WHERE ct.tenant_id = ? AND ct.id = ?`,
    tenantId,
    contactId,
  )
  return row ? toContactRow(row) : undefined
}

export function listContacts(db: ClinicDb, tenantId: string): ContactRow[] {
  assertClinicSchemaReady(db)
  return db
    .all<ContactDbRow>(`${CONTACT_SELECT} WHERE ct.tenant_id = ? ORDER BY ct.created_at`, tenantId)
    .map(toContactRow)
}
