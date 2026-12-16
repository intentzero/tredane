/**
 * Migração 0098 (ADR-0024 §3.5, F4): o contato passa a ter endereços por canal e a conversa o
 * seu canal. Sobe um banco na versão 97 com dados e aplica a 0098 por cima.
 */
import { describe, expect, it } from 'vitest'
import { CLINIC_SCHEMA_VERSION } from '../constants'
import { CLINIC_MIGRATIONS } from '../migrations'
import { fromNodeSqlite } from '../store'
import { openClinicMemoryDb } from '../test-db'
import { MIGRATION_ID, STATEMENTS } from './0098_contact_addresses'

type Db = ReturnType<typeof fromNodeSqlite>

function migrateThrough(db: Db, maxId: number) {
  for (const m of CLINIC_MIGRATIONS.filter((x) => x.id <= maxId)) {
    for (const st of m.statements) db.exec(st)
  }
}

function seedVersion97(db: Db) {
  db.run(
    `INSERT INTO contacts (id, tenant_id, wa_id, display_name, created_at)
     VALUES ('c1', 't', '5511999000111', 'Cliente Um', 10),
            ('c2', 't', '5511999000222', NULL, 20)`,
  )
  db.run(
    `INSERT INTO conversations (
       id, tenant_id, contact_id, status, assignment_version, unread_count, created_at, updated_at
     ) VALUES ('cv1', 't', 'c1', 'open', 0, 0, 0, 0)`,
  )
  db.run(
    `INSERT INTO contact_deletion_tombstones (
       tenant_id, wa_id, contact_id, deleted_at, deleted_by_clerk_user_id
     ) VALUES ('t', '5511999000999', 'c-apagado', 30, 'user_synth_owner')`,
  )
}

describe('migração 0098 — endereços do contato e canal da conversa', () => {
  it('está registada e é a versão do esquema', () => {
    expect(CLINIC_SCHEMA_VERSION).toBeGreaterThanOrEqual(MIGRATION_ID)
    expect(CLINIC_MIGRATIONS.some((m) => m.id === 98 && m.name === '0098_contact_addresses')).toBe(true)
  })

  it('copia cada wa_id para um endereço WhatsApp, a lápide para (canal, endereço) e dá o canal às conversas', () => {
    const db = fromNodeSqlite(openClinicMemoryDb())
    migrateThrough(db, 97)
    seedVersion97(db)

    for (const st of STATEMENTS) db.exec(st)

    expect(
      db.all(
        `SELECT channel, address, contact_id, created_at FROM contact_addresses
          WHERE tenant_id = 't' ORDER BY contact_id`,
      ),
    ).toEqual([
      { channel: 'whatsapp', address: '5511999000111', contact_id: 'c1', created_at: 10 },
      { channel: 'whatsapp', address: '5511999000222', contact_id: 'c2', created_at: 20 },
    ])
    expect(db.get(`SELECT channel FROM conversations WHERE id = 'cv1'`)).toEqual({ channel: 'whatsapp' })
    expect(
      db.all(
        `SELECT channel, address, contact_id, deleted_at, deleted_by_clerk_user_id
           FROM contact_address_tombstones WHERE tenant_id = 't'`,
      ),
    ).toEqual([
      {
        channel: 'whatsapp',
        address: '5511999000999',
        contact_id: 'c-apagado',
        deleted_at: 30,
        deleted_by_clerk_user_id: 'user_synth_owner',
      },
    ])
    expect(
      db.get(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'contact_deletion_tombstones'`),
    ).toEqual({ n: 0 })
  })

  it('o endereço é único por clínica e canal', () => {
    const db = fromNodeSqlite(openClinicMemoryDb())
    migrateThrough(db, 98)
    db.run(
      `INSERT INTO contacts (id, tenant_id, wa_id, display_name, created_at)
       VALUES ('c1', 't', 'whatsapp:1', NULL, 0), ('c2', 't', 'lab:1', NULL, 0)`,
    )
    db.run(`INSERT INTO contact_addresses VALUES ('t', 'whatsapp', '1', 'c1', 0)`)
    db.run(`INSERT INTO contact_addresses VALUES ('t', 'lab', '1', 'c2', 0)`)
    expect(() => db.run(`INSERT INTO contact_addresses VALUES ('t', 'whatsapp', '1', 'c2', 0)`)).toThrow()
  })
})
