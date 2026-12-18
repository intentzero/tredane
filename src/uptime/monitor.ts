/**
 * Página de estado pública e vigia de fora do Worker principal (DEC-355, **Confirmado**; padrões
 * aceites por Paulo a 17/12/2026: `status.tredane.com`, verificação de minuto a minuto, histórico de
 * 24 h, aviso por e-mail à lista «Quem recebe os avisos» depois de 3 falhas seguidas).
 *
 * Corre no Worker `tredane-uptime`, separado de `tredane-dev-production`: se o principal cair, este
 * continua a verificar e a avisar. Se a própria Cloudflare cair, caem os dois (limite assumido).
 *
 * A lógica vive aqui, sobre `ClinicDb` (SQLite do Durable Object em produção, node:sqlite nos
 * testes); `worker.ts` só liga o cron, o Durable Object, o e-mail e as rotas.
 */
import type { ClinicDb } from '../clinic/store'

/** Três falhas seguidas (3 minutos) contam como queda: uma falha isolada da rede não avisa. */
export const FAIL_THRESHOLD = 3
export const CHECK_TIMEOUT_MS = 10_000
export const WINDOW_MS = 24 * 60 * 60 * 1000
/** Guarda 48 h para a janela de 24 h estar sempre cheia. */
export const KEEP_MS = 48 * 60 * 60 * 1000
export const BUCKETS = 24

export type CheckResult = { ok: boolean; status: number; ms: number }

/** Pede `/api/health` e só aceita `200` com `status: "ok"` no corpo. Nunca lança. */
export async function probeHealth(
  url: string,
  fetchImpl: typeof fetch,
  nowMs: () => number = Date.now,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<CheckResult> {
  const started = nowMs()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      headers: { 'cache-control': 'no-cache', 'user-agent': 'tredane-uptime' },
      signal: controller.signal,
    })
    const body: unknown = await res.json().catch(() => null)
    const ok =
      res.status === 200 && !!body && typeof body === 'object' && (body as { status?: unknown }).status === 'ok'
    return { ok, status: res.status, ms: nowMs() - started }
  } catch {
    return { ok: false, status: 0, ms: nowMs() - started }
  } finally {
    clearTimeout(timer)
  }
}

export function ensureSchema(db: ClinicDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS checks (
      at INTEGER NOT NULL PRIMARY KEY,
      ok INTEGER NOT NULL,
      status INTEGER NOT NULL,
      ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS monitor_state (
      id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      first_failure_at INTEGER,
      down_since INTEGER,
      down_notified INTEGER NOT NULL DEFAULT 0,
      up_pending INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO monitor_state (id) VALUES (1);
  `)
}

type StateRow = {
  consecutive_failures: number
  first_failure_at: number | null
  down_since: number | null
  down_notified: number
  up_pending: number
}

function readState(db: ClinicDb): StateRow {
  return db.get<StateRow>(
    'SELECT consecutive_failures, first_failure_at, down_since, down_notified, up_pending FROM monitor_state WHERE id = 1',
  )!
}

/** O e-mail a enviar nesta volta, se algum. Repete até ser confirmado com `ackNotice`. */
/** `downMinutes` é 0 quando se repete um «voltou» cujo e-mail falhou (a duração já não se sabe). */
export type Notice = { kind: 'down'; since: number } | { kind: 'up'; downMinutes: number } | null

export function recordCheck(db: ClinicDb, at: number, r: CheckResult): Notice {
  return db.transactionSync(() => {
    db.run('INSERT OR REPLACE INTO checks (at, ok, status, ms) VALUES (?, ?, ?, ?)', at, r.ok ? 1 : 0, r.status, r.ms)
    db.run('DELETE FROM checks WHERE at < ?', at - KEEP_MS)
    const s = readState(db)
    if (r.ok) {
      if (s.down_since != null) {
        // Só se manda «voltou» a quem recebeu «caiu».
        const upPending = s.down_notified === 1 ? 1 : 0
        db.run(
          `UPDATE monitor_state SET consecutive_failures = 0, first_failure_at = NULL, down_since = NULL,
             down_notified = 0, up_pending = ? WHERE id = 1`,
          upPending,
        )
        if (upPending) return { kind: 'up', downMinutes: Math.max(1, Math.round((at - s.down_since) / 60_000)) }
        return null
      }
      db.run('UPDATE monitor_state SET consecutive_failures = 0, first_failure_at = NULL WHERE id = 1')
      return s.up_pending === 1 ? { kind: 'up', downMinutes: 0 } : null
    }
    const failures = s.consecutive_failures + 1
    const firstFailure = s.first_failure_at ?? at
    let downSince = s.down_since
    if (downSince == null && failures >= FAIL_THRESHOLD) downSince = firstFailure
    db.run(
      'UPDATE monitor_state SET consecutive_failures = ?, first_failure_at = ?, down_since = ?, up_pending = 0 WHERE id = 1',
      failures,
      firstFailure,
      downSince,
    )
    if (downSince != null && s.down_notified === 0) return { kind: 'down', since: downSince }
    return null
  })
}

/** O e-mail saiu para pelo menos um destinatário: não repetir. */
export function ackNotice(db: ClinicDb, kind: 'down' | 'up'): void {
  if (kind === 'down') db.run('UPDATE monitor_state SET down_notified = 1 WHERE id = 1 AND down_since IS NOT NULL')
  else db.run('UPDATE monitor_state SET up_pending = 0 WHERE id = 1')
}

export type StatusSummary = {
  state: 'up' | 'down' | 'unknown'
  lastCheckAt: number | null
  downSince: number | null
  /** Percentagem de verificações boas nas últimas 24 h; `null` sem verificações. */
  uptimePct: number | null
  /** 24 blocos de uma hora, do mais antigo ao mais recente. */
  buckets: Array<{ from: number; total: number; failed: number }>
}

export function summarize(db: ClinicDb, nowMs: number): StatusSummary {
  const s = readState(db)
  const from = nowMs - WINDOW_MS
  const last = db.get<{ at: number | null }>('SELECT MAX(at) AS at FROM checks')
  const lastCheckAt = last?.at == null ? null : Number(last.at)
  const rows = db.all<{ at: number; ok: number }>('SELECT at, ok FROM checks WHERE at > ? ORDER BY at', from)
  const bucketMs = WINDOW_MS / BUCKETS
  const buckets = Array.from({ length: BUCKETS }, (_, i) => ({ from: from + i * bucketMs, total: 0, failed: 0 }))
  let good = 0
  for (const r of rows) {
    const i = Math.min(BUCKETS - 1, Math.floor((Number(r.at) - from) / bucketMs))
    const b = buckets[i]!
    b.total += 1
    if (Number(r.ok) === 1) good += 1
    else b.failed += 1
  }
  // Sem verificação há mais de 5 minutos, a página não afirma que está no ar.
  const stale = lastCheckAt == null || nowMs - lastCheckAt > 5 * 60_000
  return {
    state: s.down_since != null ? 'down' : stale ? 'unknown' : 'up',
    lastCheckAt,
    downSince: s.down_since == null ? null : Number(s.down_since),
    uptimePct: rows.length === 0 ? null : Math.floor((good / rows.length) * 10_000) / 100,
    buckets,
  }
}
