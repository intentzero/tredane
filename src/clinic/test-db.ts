import { DatabaseSync } from 'node:sqlite'
import { systemClock, type Clock } from '../db/clock'
import { CLINIC_SCHEMA_VERSION } from './constants'
import { fromNodeSqlite, type ClinicDb } from './store'
import { runClinicMigrations } from './migrations'

export function openClinicMemoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON;')
  return db
}

type Snapshot = { version: number; schema: string[]; rows: { table: string; columns: string[]; values: unknown[][] }[] }

let snapshot: Snapshot | null = null

const quoteId = (name: string): string => `"${name.replace(/"/g, '""')}"`

/**
 * Esquema e linhas de uma base de clínica acabada de migrar, lidos de uma base modelo.
 *
 * Correr as 88 migrações custava ~120 ms por base, e quase todos os testes de clínica criam
 * uma ou mais (a matriz de catálogo, uma por caso). As migrações são SQL estático: o
 * resultado só depende da versão do esquema, por isso corre-se uma vez por processo e
 * cada base nova recebe o esquema final (`sqlite_schema`, pela ordem de criação) e as
 * linhas. `test-db.test.ts` prova que a cópia é igual a migrar do zero; se uma migração
 * criar algo que a cópia não reproduz, esse teste falha.
 */
export function migratedClinicSnapshot(): Snapshot {
  if (snapshot?.version === CLINIC_SCHEMA_VERSION) return snapshot
  const raw = openClinicMemoryDb()
  try {
    runClinicMigrations(fromNodeSqlite(raw), systemClock)
    const objects = raw
      .prepare(
        `SELECT type, name, sql FROM sqlite_schema
         WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
         ORDER BY rowid`,
      )
      .all() as { type: string; name: string; sql: string }[]
    const unsupported = objects.filter((o) => o.type !== 'table' && o.type !== 'index')
    if (unsupported.length > 0) {
      throw new Error(
        `test-db: a cópia da base migrada só conhece tabelas e índices; ver ${unsupported
          .map((o) => `${o.type} ${o.name}`)
          .join(', ')}`,
      )
    }
    const rows: Snapshot['rows'] = []
    for (const o of objects) {
      if (o.type !== 'table') continue
      const columns = (raw.prepare(`PRAGMA table_info(${quoteId(o.name)})`).all() as { name: string }[]).map(
        (c) => c.name,
      )
      const values = (raw.prepare(`SELECT * FROM ${quoteId(o.name)} ORDER BY rowid`).all() as Record<
        string,
        unknown
      >[]).map((r) => columns.map((c) => r[c]))
      if (values.length > 0) rows.push({ table: o.name, columns, values })
    }
    snapshot = { version: CLINIC_SCHEMA_VERSION, schema: objects.map((o) => o.sql), rows }
    return snapshot
  } finally {
    raw.close()
  }
}

/** Base de clínica migrada a partir da cópia; as datas de registo das migrações são as do `clock`. */
function restoreMigrated(raw: DatabaseSync, db: ClinicDb, clock: Clock): void {
  const snap = migratedClinicSnapshot()
  raw.exec('PRAGMA foreign_keys = OFF;')
  db.transactionSync(() => {
    for (const sql of snap.schema) raw.exec(sql)
    for (const t of snap.rows) {
      const stmt = raw.prepare(
        `INSERT INTO ${quoteId(t.table)} (${t.columns.map(quoteId).join(', ')}) VALUES (${t.columns
          .map(() => '?')
          .join(', ')})`,
      )
      for (const v of t.values) stmt.run(...(v as never[]))
    }
    const now = clock.nowMs()
    raw.prepare('UPDATE clinic_schema_migrations SET applied_at = ?').run(now)
    raw.prepare('UPDATE clinic_schema_state SET updated_at = ?').run(now)
  })
  raw.exec('PRAGMA foreign_keys = ON;')
}

export function bootClinicDb(opts: { clock?: Clock; migrate?: boolean } = {}): {
  raw: DatabaseSync
  db: ClinicDb
  clock: Clock
  close: () => void
} {
  const raw = openClinicMemoryDb()
  const db = fromNodeSqlite(raw)
  const clock = opts.clock ?? systemClock
  if (opts.migrate !== false) {
    restoreMigrated(raw, db, clock)
  }
  return {
    raw,
    db,
    clock,
    close: () => raw.close(),
  }
}
