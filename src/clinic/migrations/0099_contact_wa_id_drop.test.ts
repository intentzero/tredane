/**
 * Migração 0099 (ADR-0024 §3.5, F4): `contacts.wa_id` sai. Como estava no UNIQUE, `contacts` e os
 * 12 descendentes por chave estrangeira são reconstruídos. Sobe um banco na versão 98 com uma linha
 * em cada tabela, aplica a 0099 e prova que nada se perdeu e que o esquema só perdeu o `wa_id`.
 */
import { describe, expect, it } from 'vitest'
import { CLINIC_SCHEMA_VERSION } from '../constants'
import { CLINIC_MIGRATIONS } from '../migrations'
import { fromNodeSqlite } from '../store'
import { openClinicMemoryDb } from '../test-db'
import { MIGRATION_ID, REBUILT_TABLES, STATEMENTS } from './0099_contact_wa_id_drop'

type Db = ReturnType<typeof fromNodeSqlite>

const ALL = ['contacts', ...REBUILT_TABLES]

function migrateThrough(db: Db, maxId: number) {
  for (const m of CLINIC_MIGRATIONS.filter((x) => x.id <= maxId)) {
    for (const st of m.statements) db.exec(st)
  }
}

/** Uma linha em cada tabela (com valores a mais nas colunas acrescentadas por migrações tardias). */
function seedVersion98(db: Db) {
  db.run(
    `INSERT INTO contacts (id, tenant_id, wa_id, display_name, created_at, blocked_at, signal_waived, sex)
     VALUES ('c1', 't', '5511999000111', 'Cliente Um', 10, 5, 1, 'feminino'),
            ('c2', 't', '5511999000222', NULL, 20, NULL, 0, NULL)`,
  )
  db.run(
    `INSERT INTO contact_addresses (tenant_id, channel, address, contact_id, created_at)
     VALUES ('t', 'whatsapp', '5511999000111', 'c1', 10), ('t', 'whatsapp', '5511999000222', 'c2', 20)`,
  )
  db.run(
    `INSERT INTO conversations (id, tenant_id, contact_id, status, assignment_version, unread_count, created_at, updated_at)
     VALUES ('cv1', 't', 'c1', 'open', 3, 2, 11, 12), ('cv2', 't', 'c2', 'new', 0, 0, 21, 22)`,
  )
  db.run(
    `INSERT INTO messages (id, tenant_id, conversation_id, direction, body, delivery_state, created_at)
     VALUES ('m1', 't', 'cv1', 'inbound', 'Olá', 'received', 11), ('m2', 't', 'cv1', 'outbound', 'Oi', 'delivered', 12)`,
  )
  db.run(
    `INSERT INTO attachments (id, tenant_id, conversation_id, message_id, r2_key, content_type, source, status, created_at, updated_at)
     VALUES ('a1', 't', 'cv1', 'm1', 'k/1', 'image/png', 'whatsapp_inbound', 'ready', 11, 11)`,
  )
  db.run(
    `INSERT INTO outbound_messages (id, tenant_id, conversation_id, message_id, client_request_id, kind, delivery_state, created_at, updated_at)
     VALUES ('o1', 't', 'cv1', 'm2', 'req-1', 'text', 'delivered', 12, 12)`,
  )
  db.run(
    `INSERT INTO ai_suggestions (id, tenant_id, conversation_id, kind, status, provider, model, requested_by_clerk_user_id, created_at, updated_at)
     VALUES ('s1', 't', 'cv1', 'reply', 'pending', 'p', 'm', 'user_1', 12, 12)`,
  )
  db.run(
    `INSERT INTO opportunities (id, tenant_id, contact_id, conversation_id, stage, status, created_at, updated_at)
     VALUES ('op1', 't', 'c1', 'cv1', 'novo_contato', 'open', 11, 12)`,
  )
  db.run(
    `INSERT INTO opportunity_stage_history (id, tenant_id, opportunity_id, to_stage, created_at)
     VALUES ('h1', 't', 'op1', 'novo_contato', 11)`,
  )
  db.run(`INSERT INTO schedule_sessions (tenant_id, conversation_id, updated_at) VALUES ('t', 'cv1', 12)`)
  db.run(
    `INSERT INTO active_catalog_subjects (tenant_id, conversation_id, service_id, source, updated_at)
     VALUES ('t', 'cv1', 'svc-1', 'price', 12)`,
  )
  db.run(
    `INSERT INTO catalog_pending_asks (tenant_id, conversation_id, ask, expects, question, asked_at)
     VALUES ('t', 'cv1', 'price', 'service', 'Qual serviço?', 12)`,
  )
  db.run(
    `INSERT INTO client_feedback (id, tenant_id, contact_id, conversation_id, purpose, offered_at)
     VALUES ('f1', 't', 'c1', 'cv1', 'book', 12)`,
  )
}

/** Conteúdo de cada tabela, ordenado de forma estável e com colunas pela ordem do esquema. */
function content(db: Db, table: string, skip: string[] = [], phase = 'antes'): string[] {
  // O `store` guarda os comandos preparados por texto: depois de reconstruir a tabela, o mesmo
  // `SELECT *` teria outro número de colunas. O comentário dá-lhe outro texto (num DO real não há cache).
  return db
    .all<Record<string, unknown>>(`SELECT * FROM ${table} /* ${phase} */`)
    .map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !skip.includes(k)))))
    .sort()
}

function schemaOf(db: Db) {
  const rows = db.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL`,
  )
  return {
    tables: Object.fromEntries(rows.filter((r) => r.type === 'table' && ALL.includes(r.name)).map((r) => [r.name, r.sql])),
    indexes: Object.fromEntries(rows.filter((r) => r.type === 'index' && ALL.includes(r.tbl_name)).map((r) => [r.name, r.sql])),
    all: rows,
  }
}

describe('migração 0099 — contacts sem wa_id', () => {
  it('está registada e é a versão do esquema', () => {
    expect(CLINIC_SCHEMA_VERSION).toBeGreaterThanOrEqual(MIGRATION_ID)
    expect(CLINIC_MIGRATIONS.some((m) => m.id === 99 && m.name === '0099_contact_wa_id_drop')).toBe(true)
  })

  it('REBUILT_TABLES é exatamente o conjunto de descendentes de contacts por chave estrangeira', () => {
    const db = fromNodeSqlite(openClinicMemoryDb())
    migrateThrough(db, 98)
    const tables = db.all<{ name: string; sql: string }>(`SELECT name, sql FROM sqlite_master WHERE type = 'table'`)
    const children = new Map<string, string[]>()
    for (const t of tables)
      for (const m of t.sql.matchAll(/REFERENCES\s+"?(\w+)"?/g)) children.set(m[1]!, [...(children.get(m[1]!) ?? []), t.name])
    const found = new Set<string>()
    const walk = (n: string) => {
      for (const c of children.get(n) ?? []) {
        if (found.has(c)) continue
        found.add(c)
        walk(c)
      }
    }
    walk('contacts')
    expect([...found].sort()).toEqual([...REBUILT_TABLES].sort())
  })

  it('não perde nenhuma linha de nenhuma das 13 tabelas e tira só a coluna wa_id', () => {
    const db = fromNodeSqlite(openClinicMemoryDb())
    migrateThrough(db, 98)
    seedVersion98(db)
    const before = Object.fromEntries(ALL.map((t) => [t, content(db, t, t === 'contacts' ? ['wa_id'] : [])]))
    for (const t of ALL) expect(before[t]!.length, `seed sem linhas em ${t}`).toBeGreaterThan(0)

    // O executor corre cada migração numa transação.
    db.transactionSync(() => {
      for (const st of STATEMENTS) db.exec(st)
    })

    for (const t of ALL) expect(content(db, t, [], 'depois'), t).toEqual(before[t])
    expect(db.all(`PRAGMA table_info(contacts)`).map((c) => (c as { name: string }).name)).not.toContain('wa_id')
    expect(db.all(`PRAGMA foreign_key_check`)).toEqual([])
  })

  it('o esquema fica igual ao de antes, sem o wa_id, com os mesmos índices e sem restos', () => {
    const db = fromNodeSqlite(openClinicMemoryDb())
    migrateThrough(db, 98)
    const before = schemaOf(db)
    db.transactionSync(() => {
      for (const st of STATEMENTS) db.exec(st)
    })
    const after = schemaOf(db)

    const contactsBefore = String(before.tables.contacts)
      .replace('    wa_id TEXT NOT NULL,\n', '')
      .replace(',\n    UNIQUE (tenant_id, wa_id)', '')
    // O SQLite escreve o nome entre aspas ao renomear `contacts__m99` para `contacts`.
    expect(String(after.tables.contacts).replace('CREATE TABLE "contacts"', 'CREATE TABLE contacts')).toBe(contactsBefore)
    for (const t of REBUILT_TABLES) expect(after.tables[t], t).toBe(before.tables[t])
    expect(after.indexes).toEqual(before.indexes)
    expect(after.all.filter((r) => /__stash99|__m99/.test(r.name))).toEqual([])
  })

  it('as chaves estrangeiras continuam a valer depois da reconstrução', () => {
    const db = fromNodeSqlite(openClinicMemoryDb())
    migrateThrough(db, 98)
    seedVersion98(db)
    db.transactionSync(() => {
      for (const st of STATEMENTS) db.exec(st)
    })
    expect(() =>
      db.run(
        `INSERT INTO conversations (id, tenant_id, contact_id, status, assignment_version, unread_count, created_at, updated_at)
         VALUES ('cvx', 't', 'nao-existe', 'open', 0, 0, 0, 0)`,
      ),
    ).toThrow(/FOREIGN KEY/i)
    expect(() => db.run(`DELETE FROM contacts WHERE tenant_id = 't' AND id = 'c1'`)).toThrow(/FOREIGN KEY/i)
    // Um contato novo já não precisa de wa_id.
    db.run(`INSERT INTO contacts (id, tenant_id, display_name, created_at) VALUES ('c3', 't', 'Nova', 30)`)
  })
})
