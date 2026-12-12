export type SqlValue = string | number | bigint | null | Uint8Array

/**
 * Adaptador síncrono sobre SQLite do Clinic DO ou node:sqlite nos testes.
 * Separado do AdminDb (D1 central) — DEC-038 / ADR-0012.
 */
export type ClinicDb = {
  run(sql: string, ...params: SqlValue[]): { changes: number }
  get<T extends Record<string, unknown>>(sql: string, ...params: SqlValue[]): T | undefined
  all<T extends Record<string, unknown>>(sql: string, ...params: SqlValue[]): T[]
  exec(sql: string): void
  /**
   * Transação síncrona. No DO usa `storage.transactionSync`;
   * em node:sqlite usa BEGIN IMMEDIATE.
   * Nunca executar I/O externo (HTTP/Queues/R2) dentro do callback.
   */
  transactionSync<T>(fn: () => T): T
}

/**
 * Teto de parâmetros ligados por consulta no SQLite do Durable Object.
 * O node:sqlite dos testes aceita milhares; `fromNodeSqlite` aplica o mesmo teto
 * para que uma consulta que falha em produção falhe também nos testes.
 * Listas feitas de dados: `allInChunks` em `./sql-in`.
 */
export const MAX_BOUND_PARAMS = 100

export function assertBoundParams(sql: string, params: readonly SqlValue[]): void {
  if (params.length > MAX_BOUND_PARAMS) {
    const head = sql.replace(/\s+/g, ' ').trim().slice(0, 160)
    throw new Error(
      `too many SQL variables: ${params.length} > ${MAX_BOUND_PARAMS} (teto do SQLite do DO): ${head}`,
    )
  }
}

type NodeStatement = {
  run(...params: SqlValue[]): { changes: number | bigint }
  get(...params: SqlValue[]): unknown
  all(...params: SqlValue[]): unknown[]
}

/**
 * Consultas compiladas guardadas por texto de SQL. Compilar a mesma consulta em cada
 * chamada era ~20% da CPU dos testes de diálogo; o SQLite do DO já guarda as suas.
 * `run`/`get`/`all` não deixam cursores abertos, por isso reutilizar é seguro, e o
 * SQLite recompila sozinho uma consulta cujo esquema mudou. O teto evita crescer sem fim
 * com SQL gerado (listas `IN (?, ?, …)` de tamanhos diferentes).
 */
const STATEMENT_CACHE_MAX = 512

/** node:sqlite DatabaseSync → ClinicDb (testes unitários), com o teto do DO. */
export function fromNodeSqlite(db: {
  prepare(sql: string): NodeStatement
  exec(sql: string): void
}): ClinicDb {
  const statements = new Map<string, NodeStatement>()
  const prepare = (sql: string): NodeStatement => {
    let stmt = statements.get(sql)
    if (!stmt) {
      if (statements.size >= STATEMENT_CACHE_MAX) statements.clear()
      stmt = db.prepare(sql)
      statements.set(sql, stmt)
    }
    return stmt
  }
  return {
    run(sql, ...params) {
      assertBoundParams(sql, params)
      const result = prepare(sql).run(...params)
      return { changes: Number(result.changes) }
    },
    get<T extends Record<string, unknown>>(sql: string, ...params: SqlValue[]) {
      assertBoundParams(sql, params)
      return prepare(sql).get(...params) as T | undefined
    },
    all<T extends Record<string, unknown>>(sql: string, ...params: SqlValue[]) {
      assertBoundParams(sql, params)
      return prepare(sql).all(...params) as T[]
    },
    exec(sql: string) {
      db.exec(sql)
    },
    transactionSync<T>(fn: () => T): T {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = fn()
        db.exec('COMMIT')
        return result
      } catch (err) {
        try {
          db.exec('ROLLBACK')
        } catch {
          /* ignore */
        }
        throw err
      }
    },
  }
}

type DoSqlCursor = {
  toArray(): Record<string, SqlValue>[]
  one(): Record<string, SqlValue>
  /** Cloudflare DO SQLite (quando exposto pelo runtime). */
  rowsWritten?: number
}

export type SqlInvocationStats = {
  exec: number
  rowsWritten: number
}

type DoSqlStorage = {
  sql: {
    exec(query: string, ...bindings: SqlValue[]): DoSqlCursor
  }
  transactionSync<T>(fn: () => T): T
}

/**
 * Adaptador sobre `ctx.storage.sql` + `transactionSync` do Durable Object.
 * `SqlStorage` não expõe `changes` de forma uniforme — contamos via SELECT quando preciso.
 */
export function fromDurableObjectSql(
  storage: DoSqlStorage,
  stats?: SqlInvocationStats,
): ClinicDb {
  const track = (cursor: DoSqlCursor) => {
    if (!stats) return
    stats.exec += 1
    const written = cursor.rowsWritten
    if (typeof written === 'number' && written > 0) stats.rowsWritten += written
  }
  return {
    run(sql: string, ...params: SqlValue[]) {
      track(storage.sql.exec(sql, ...params))
      return { changes: -1 }
    },
    get<T extends Record<string, unknown>>(sql: string, ...params: SqlValue[]) {
      const cursor = storage.sql.exec(sql, ...params)
      track(cursor)
      const rows = cursor.toArray()
      return rows[0] as T | undefined
    },
    all<T extends Record<string, unknown>>(sql: string, ...params: SqlValue[]) {
      const cursor = storage.sql.exec(sql, ...params)
      track(cursor)
      return cursor.toArray() as T[]
    },
    exec(sql: string) {
      track(storage.sql.exec(sql))
    },
    transactionSync<T>(fn: () => T): T {
      return storage.transactionSync(fn)
    },
  }
}
