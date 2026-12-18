/**
 * Vigia dos erros do Worker de produção (DEC-355, **Confirmado**). Corre no cron de 10 minutos.
 *
 * Lê o Workers Observability da Cloudflare nos últimos minutos e avisa por e-mail, aos mesmos
 * endereços dos avisos de custo (alargados pela DEC-355). Só avisa: nada é desligado. Faz duas
 * leituras que não se sobrepõem:
 * - os eventos com `$metadata.error` (o que o Worker registou como erro);
 * - as invocações que acabaram em falha (`$workers.outcome` em `FAILED_OUTCOMES`) **sem**
 *   `$metadata.error`: exceção não apanhada, CPU ou memória excedida, script em falta. É o caso
 *   de um Clinic DO que rebenta sem deixar texto (DEC-355 (3), Confirmado, Paulo 18/12/2026).
 *   `canceled` e `responseStreamDisconnected` são o cliente a desligar e não contam.
 *
 * O texto do erro passa por `scrubLogDetail` e perde identificadores, e-mails e números longos
 * antes de entrar no e-mail, na auditoria ou no log. O mesmo erro repete no máximo uma vez por
 * hora. Um erro de esquema ou migração sai marcado à parte: é o que um Clinic DO que falha o
 * arranque deixa nos logs.
 *
 * O corpo do pedido segue a API de telemetria do Workers Observability, a mesma que a consulta
 * de logs do painel da Cloudflare usa. Não pude confirmar o formato exato da resposta REST sem o
 * token: uma resposta que não se reconhece vira erro explícito no log (`ops.error_watch`), nunca
 * um «zero erros» silencioso. O primeiro uso com o token confirma-o.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { EmailTransport } from '../email/types'
import { deliverToRecipients } from '../costs/alert-recipients'
import { defaultFetch } from '../worker/default-fetch'
import { emitOpsAlert } from './alerts'
import { scrubLogDetail } from './log'

export const ERROR_WATCH_ACTOR = 'system:error-watch'
/** Janela de leitura: um minuto a mais que o cron, para um erro na fronteira não escapar. */
export const ERROR_WINDOW_MS = 11 * 60 * 1000
export const ERROR_ALERT_REPEAT_MS = 60 * 60 * 1000
export const DEFAULT_ERROR_MIN = 1
const TOP_N = 3
/** O vigia falhou nesta quantidade de corridas seguidas (cron de 10 min): avisa. */
export const WATCH_FAIL_RUNS = 3
/** Janela que só cabe `WATCH_FAIL_RUNS` corridas: três falhas dentro dela são três seguidas. */
export const WATCH_FAIL_WINDOW_MS = 25 * 60 * 1000
export const WATCH_ALERT_REPEAT_MS = 6 * 60 * 60 * 1000
const MESSAGE_MAX = 160
const EVENTS_LIMIT = 100

export type WorkerErrorGroup = { message: string; count: number }
export type WorkerErrorsFetch =
  | { ok: true; total: number; groups: WorkerErrorGroup[] }
  | { ok: false; error: string }

const MIGRATION_RE = /schema|migra[cç]|foreign key|no such (table|column)|clinic_schema/i
export const isMigrationError = (message: string): boolean => MIGRATION_RE.test(message)

/** Tira o que identifica alguém ou algo (ids, e-mails, números longos) e limita o tamanho. */
export function normalizeErrorMessage(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : ''
  // A chave tem de ser uma que `scrubLogDetail` não apaga (`message` é proibida e dava texto vazio).
  const scrubbed = String(scrubLogDetail({ erro: text }).erro ?? '')
  return scrubbed
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b[a-z]{2,10}_[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b\d{6,}\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MESSAGE_MAX)
}

/**
 * Estados de invocação que são falha do Worker (documentação da Cloudflare, «Workers Trace
 * Events» e «Tail»). Fora: `ok`, `canceled` e `responseStreamDisconnected` (o cliente desligou) e
 * `unknown` (estado não definido, sem dizer que falhou).
 */
export const FAILED_OUTCOMES = ['exception', 'exceededCpu', 'exceededMemory', 'scriptNotFound'] as const

const telemetryQuery = (queryId: string, filters: unknown[], fromMs: number, toMs: number): Record<string, unknown> => ({
  queryId,
  view: 'events',
  limit: EVENTS_LIMIT,
  dry: false,
  parameters: { datasets: [], filters, calculations: [], groupBys: [] },
  timeframe: { from: fromMs, to: toMs },
})

/** Corpo do pedido à API de telemetria: eventos com erro, deste Worker, na janela. */
export function buildErrorQuery(service: string, fromMs: number, toMs: number): Record<string, unknown> {
  return telemetryQuery(
    'tredane-error-watch',
    [
      { key: '$metadata.service', operation: 'eq', type: 'string', value: service },
      { key: '$metadata.error', operation: 'exists', type: 'string' },
    ],
    fromMs,
    toMs,
  )
}

/** Invocações deste Worker que acabaram em falha sem texto de erro (complemento de `buildErrorQuery`). */
export function buildFailureQuery(service: string, fromMs: number, toMs: number): Record<string, unknown> {
  return telemetryQuery(
    'tredane-error-watch-failures',
    [
      { key: '$metadata.service', operation: 'eq', type: 'string', value: service },
      { key: '$workers.outcome', operation: 'regex', type: 'string', value: `^(${FAILED_OUTCOMES.join('|')})$` },
      { key: '$metadata.error', operation: 'is_null', type: 'string' },
    ],
    fromMs,
    toMs,
  )
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

type EventMessage = (ev: Record<string, unknown> | null) => string

const errorMessageOf: EventMessage = (ev) => {
  const meta = asRecord(ev?.['$metadata'])
  return normalizeErrorMessage(meta?.error ?? ev?.['$metadata.error'])
}

/** Texto do grupo de uma invocação em falha: o estado, quem a tratou e por que via. */
export const failureMessageOf: EventMessage = (ev) => {
  const w = asRecord(ev?.['$workers'])
  const pick = (k: string): string => {
    const v = w?.[k] ?? ev?.[`$workers.${k}`]
    return typeof v === 'string' && v.trim() ? v.trim() : ''
  }
  const outcome = pick('outcome') || 'falha'
  const where = [pick('entrypoint') || 'Worker', pick('eventType')].filter(Boolean).join(', ')
  return normalizeErrorMessage(`Invocação terminou em ${outcome} sem erro registado (${where})`)
}

/** Lê a resposta; se o formato não for reconhecido, diz-o em vez de contar zero. */
export function parseWorkerErrors(body: unknown, messageOf: EventMessage = errorMessageOf): WorkerErrorsFetch {
  const root = asRecord(body)
  if (!root) return { ok: false, error: 'Resposta que não é um objeto.' }
  if (root.success === false) {
    const first = asRecord((root.errors as unknown[] | undefined)?.[0])
    return { ok: false, error: `Cloudflare recusou o pedido: ${String(first?.message ?? 'sem detalhe').slice(0, 120)}` }
  }
  const result = asRecord(root.result)
  const events = asRecord(result?.events)
  const list = Array.isArray(events?.events) ? (events!.events as unknown[]) : Array.isArray(result?.events) ? (result!.events as unknown[]) : null
  if (!list) return { ok: false, error: 'Resposta sem a lista de eventos (formato da API mudou ou token sem permissão).' }
  const groups = new Map<string, number>()
  for (const item of list) {
    const message = messageOf(asRecord(item))
    if (!message) continue
    groups.set(message, (groups.get(message) ?? 0) + 1)
  }
  const reported = Number(events?.count)
  const counted = [...groups.values()].reduce((a, b) => a + b, 0)
  return {
    ok: true,
    total: Number.isFinite(reported) && reported >= counted ? reported : counted,
    groups: [...groups.entries()].map(([message, count]) => ({ message, count })).sort((a, b) => b.count - a.count),
  }
}

type FetchOpts = {
  accountId: string
  token: string
  service: string
  fromMs: number
  toMs: number
  fetchImpl?: typeof fetch
}

async function postQuery(opts: FetchOpts, query: Record<string, unknown>, messageOf: EventMessage): Promise<WorkerErrorsFetch> {
  const f = opts.fetchImpl ?? defaultFetch
  try {
    const res = await f(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(opts.accountId)}/workers/observability/telemetry/query`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(query),
      },
    )
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      const err = asRecord((asRecord(body)?.errors as unknown[] | undefined)?.[0])
      return { ok: false, error: `HTTP ${res.status}${err?.message ? `: ${String(err.message).slice(0, 120)}` : ''}` }
    }
    return parseWorkerErrors(body, messageOf)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 120) : 'falha de rede' }
  }
}

/** Junta duas leituras que não se sobrepõem; se uma falhar, o todo falha (nunca «zero erros»). */
export function mergeWorkerErrors(a: WorkerErrorsFetch, b: WorkerErrorsFetch): WorkerErrorsFetch {
  if (!a.ok) return a
  if (!b.ok) return { ok: false, error: `Invocações em falha: ${b.error}` }
  const groups = new Map<string, number>()
  for (const g of [...a.groups, ...b.groups]) groups.set(g.message, (groups.get(g.message) ?? 0) + g.count)
  return {
    ok: true,
    total: a.total + b.total,
    groups: [...groups.entries()].map(([message, count]) => ({ message, count })).sort((x, y) => y.count - x.count),
  }
}

export async function fetchWorkerErrors(opts: FetchOpts): Promise<WorkerErrorsFetch> {
  const [errors, failures] = await Promise.all([
    postQuery(opts, buildErrorQuery(opts.service, opts.fromMs, opts.toMs), errorMessageOf),
    postQuery(opts, buildFailureQuery(opts.service, opts.fromMs, opts.toMs), failureMessageOf),
  ])
  return mergeWorkerErrors(errors, failures)
}

export function errorMinFromEnv(raw: string | undefined): { min: number; invalid: boolean } {
  if (raw == null || raw.trim() === '') return { min: DEFAULT_ERROR_MIN, invalid: false }
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? { min: n, invalid: false } : { min: DEFAULT_ERROR_MIN, invalid: true }
}

/** Assinatura curta e estável do texto limpo (não é segredo: só serve para não repetir o aviso). */
export function errorSignature(message: string): string {
  let h = 5381
  for (let i = 0; i < message.length; i += 1) h = ((h * 33) ^ message.charCodeAt(i)) >>> 0
  return h.toString(16).padStart(8, '0')
}

export type ErrorWatchDeps = {
  db: AsyncAdminDb
  nowMs: number
  service: string
  min: number
  fetchErrors: (fromMs: number, toMs: number) => Promise<WorkerErrorsFetch>
  email: EmailTransport | null
  /** Destinatários (lista da Platform Admin, alargada pela DEC-355); vazia, só log e auditoria. */
  toEmails: string[]
  appBaseUrl: string
  newId: () => string
}

export type ErrorWatchOutcome =
  | { ok: false; error: string }
  | {
      ok: true
      total: number
      alerted: boolean
      migration: boolean
      emailed: 'sent' | 'failed' | 'no_recipient' | null
    }

async function alreadyAlerted(db: AsyncAdminDb, signature: string, sinceMs: number): Promise<boolean> {
  const row = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'worker_errors.alert' AND object_id = ? AND occurred_at > ?`,
    `worker_errors:${signature}`,
    sinceMs,
  )
  return Number(row?.n ?? 0) > 0
}

export async function runErrorWatch(deps: ErrorWatchDeps): Promise<ErrorWatchOutcome> {
  const { db, nowMs } = deps
  const fetched = await deps.fetchErrors(nowMs - ERROR_WINDOW_MS, nowMs)
  if (!fetched.ok) return fetched
  if (fetched.total < deps.min || fetched.groups.length === 0) {
    return { ok: true, total: fetched.total, alerted: false, migration: false, emailed: null }
  }

  const top = fetched.groups.slice(0, TOP_N)
  const fresh: WorkerErrorGroup[] = []
  for (const g of top) {
    if (!(await alreadyAlerted(db, errorSignature(g.message), nowMs - ERROR_ALERT_REPEAT_MS))) fresh.push(g)
  }
  const migration = fresh.some((g) => isMigrationError(g.message))
  if (fresh.length === 0) return { ok: true, total: fetched.total, alerted: false, migration: false, emailed: null }

  let emailed: 'sent' | 'failed' | 'no_recipient' = 'no_recipient'
  if (deps.email) {
    const email = deps.email
    emailed = await deliverToRecipients(deps.toEmails, (toEmail) =>
      email.sendErrorAlert({
        toEmail,
        service: deps.service,
        windowMinutes: Math.round(ERROR_WINDOW_MS / 60_000),
        total: fetched.total,
        top,
        migration,
        appBaseUrl: deps.appBaseUrl,
      }),
    )
  }

  for (const g of fresh) {
    const audit = centralAuditInsert({
      id: deps.newId(),
      occurredAt: nowMs,
      actorClerkUserId: ERROR_WATCH_ACTOR,
      tenantId: null,
      action: 'worker_errors.alert',
      objectType: 'platform',
      objectId: `worker_errors:${errorSignature(g.message)}`,
      outcome: emailed === 'failed' ? 'error' : 'success',
      metadataJson: JSON.stringify({
        service: deps.service,
        message: g.message,
        count: g.count,
        total: fetched.total,
        migration: isMigrationError(g.message),
        emailed,
      }),
    })
    await db.run(audit.sql, ...audit.params)
  }
  emitOpsAlert({
    kind: 'worker.errors',
    severity: migration ? 'critical' : 'warning',
    outcome: migration ? 'critical' : 'warn',
    fields: { service: deps.service, total: fetched.total, groups: top.length, migration, emailed },
  })
  return { ok: true, total: fetched.total, alerted: true, migration, emailed }
}

export type WatchFailureOutcome = {
  failedRuns: number
  alerted: boolean
  emailed: 'sent' | 'failed' | 'no_recipient' | null
}

/**
 * O vigia falhou (API, token, formato da resposta ou erro interno): sem isto o ponto cego seria
 * silencioso. Cada falha fica na auditoria; com `WATCH_FAIL_RUNS` seguidas (uma falha isolada da
 * rede não acorda ninguém) avisa por e-mail e repete no máximo de 6 em 6 horas enquanto durar.
 * A corrida boa seguinte não precisa de registo: a janela só cabe três corridas.
 */
export async function handleWatchFailure(deps: ErrorWatchDeps, rawError: string): Promise<WatchFailureOutcome> {
  const { db, nowMs } = deps
  const error = normalizeErrorMessage(rawError) || 'erro desconhecido'
  const failure = centralAuditInsert({
    id: deps.newId(),
    occurredAt: nowMs,
    actorClerkUserId: ERROR_WATCH_ACTOR,
    tenantId: null,
    action: 'worker_errors.watch_failed',
    objectType: 'platform',
    objectId: 'worker_errors:watch',
    outcome: 'error',
    metadataJson: JSON.stringify({ service: deps.service, error }),
  })
  await db.run(failure.sql, ...failure.params)

  const failed = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'worker_errors.watch_failed' AND occurred_at > ?`,
    nowMs - WATCH_FAIL_WINDOW_MS,
  )
  const failedRuns = Number(failed?.n ?? 0)
  if (failedRuns < WATCH_FAIL_RUNS) return { failedRuns, alerted: false, emailed: null }
  const recent = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM central_audit_events
      WHERE action = 'worker_errors.watch_alert' AND occurred_at > ?`,
    nowMs - WATCH_ALERT_REPEAT_MS,
  )
  if (Number(recent?.n ?? 0) > 0) return { failedRuns, alerted: false, emailed: null }

  let emailed: 'sent' | 'failed' | 'no_recipient' = 'no_recipient'
  if (deps.email) {
    const email = deps.email
    emailed = await deliverToRecipients(deps.toEmails, (toEmail) =>
      email.sendErrorAlert({
        toEmail,
        service: deps.service,
        windowMinutes: Math.round(WATCH_FAIL_WINDOW_MS / 60_000),
        total: 0,
        top: [],
        migration: false,
        appBaseUrl: deps.appBaseUrl,
        watchFailure: { error, failedRuns },
      }),
    )
  }
  const alert = centralAuditInsert({
    id: deps.newId(),
    occurredAt: nowMs,
    actorClerkUserId: ERROR_WATCH_ACTOR,
    tenantId: null,
    action: 'worker_errors.watch_alert',
    objectType: 'platform',
    objectId: 'worker_errors:watch',
    outcome: emailed === 'failed' ? 'error' : 'success',
    metadataJson: JSON.stringify({ service: deps.service, error, failedRuns, emailed }),
  })
  await db.run(alert.sql, ...alert.params)
  emitOpsAlert({
    kind: 'worker.errors',
    severity: 'warning',
    outcome: 'warn',
    fields: { service: deps.service, watcherFailed: true, failedRuns, emailed },
  })
  return { failedRuns, alerted: true, emailed }
}
