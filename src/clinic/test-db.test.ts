import { describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { createControllableClock } from '../db/clock'
import { fromNodeSqlite } from './store'
import { runClinicMigrations } from './migrations'
import { bootClinicDb, openClinicMemoryDb } from './test-db'

/** Tudo o que distingue duas bases: objetos, colunas, índices, chaves estrangeiras e linhas. */
function describeDb(raw: DatabaseSync) {
  const q = (sql: string) => raw.prepare(sql).all() as Record<string, unknown>[]
  const objects = q(
    `SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`,
  )
  const tables = objects.filter((o) => o.type === 'table').map((o) => String(o.name))
  const perTable = Object.fromEntries(
    tables.map((t) => {
      const id = `"${t.replace(/"/g, '""')}"`
      return [
        t,
        {
          columns: q(`PRAGMA table_xinfo(${id})`),
          indexes: q(`PRAGMA index_list(${id})`).map((i) => ({
            ...i,
            columns: q(`PRAGMA index_xinfo("${String(i.name)}")`),
          })),
          foreignKeys: q(`PRAGMA foreign_key_list(${id})`),
          rows: q(`SELECT * FROM ${id} ORDER BY rowid`),
        },
      ]
    }),
  )
  return { objects, perTable, foreignKeys: q('PRAGMA foreign_keys') }
}

describe('bootClinicDb (cópia da base migrada)', () => {
  it('é igual a correr as migrações do zero', () => {
    const clock = createControllableClock(1_800_000_000_000)
    const fresh = openClinicMemoryDb()
    runClinicMigrations(fromNodeSqlite(fresh), clock)
    const copy = bootClinicDb({ clock })
    expect(describeDb(copy.raw)).toEqual(describeDb(fresh))
    copy.close()
    fresh.close()
  })

  it('cada base é independente e as chaves estrangeiras ficam ligadas', () => {
    const a = bootClinicDb()
    const b = bootClinicDb()
    a.raw.exec('CREATE TABLE só_em_a (x INTEGER)')
    expect(b.raw.prepare(`SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'só_em_a'`).get()).toEqual({ n: 0 })
    expect(a.raw.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    a.close()
    b.close()
  })

  it('migrate: false continua a dar uma base vazia', () => {
    const empty = bootClinicDb({ migrate: false })
    expect(empty.raw.prepare(`SELECT COUNT(*) AS n FROM sqlite_schema`).get()).toEqual({ n: 0 })
    empty.close()
  })
})
