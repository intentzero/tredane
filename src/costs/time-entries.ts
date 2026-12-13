/**
 * Tempo de gente por clínica (DEC-269, passo 4; Q-PA-05 resolvida a 11/12/2026).
 *
 * Duas fontes: lançamentos à mão (onboarding e suporte por chat, PA-24) em
 * `tenant_time_entries`, e a sessão de suporte (ADR-0017), contada sozinha pela duração.
 * O custo calcula-se na leitura com a hora interna e a diluição do onboarding em vigor
 * no dia de cada lançamento (`cost_rates`), como o custo do modelo.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import { clinicCivilDateFromUtc } from '../clinic/scheduling/timezone'
import { CostRateError } from './rates'

export const TIME_KINDS = ['onboarding', 'support_chat'] as const
export type TimeKind = (typeof TIME_KINDS)[number]

export const TIME_MINUTES_MAX = 600
export const TIME_NOTE_MAX = 120

export type TimeEntryRow = {
  id: string
  tenantId: string
  day: string
  kind: TimeKind
  minutes: number
  note: string | null
  createdAt: number
  actorClerkUserId: string
  updatedAt: number | null
  updatedByClerkUserId: string | null
}

/** Sessão de suporte como tempo: início, minutos contados e se ainda corre. */
export type SupportSessionTime = {
  id: string
  tenantId: string
  day: string
  minutes: number
  inProgress: boolean
  actorClerkUserId: string
}

type DbEntry = {
  id: string
  tenant_id: string
  day: string
  kind: TimeKind
  minutes: number
  note: string | null
  created_at: number
  actor_clerk_user_id: string
  updated_at: number | null
  updated_by_clerk_user_id: string | null
}

const fromDb = (r: DbEntry): TimeEntryRow => ({
  id: r.id,
  tenantId: r.tenant_id,
  day: r.day,
  kind: r.kind,
  minutes: Number(r.minutes),
  note: r.note,
  createdAt: Number(r.created_at),
  actorClerkUserId: r.actor_clerk_user_id,
  updatedAt: r.updated_at == null ? null : Number(r.updated_at),
  updatedByClerkUserId: r.updated_by_clerk_user_id,
})

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

function isRealDay(day: string): boolean {
  if (!DAY_RE.test(day)) return false
  const d = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day
}

export type TimeEntryInput = { day: string; minutes: number; kind: TimeKind; note: string | null }

/**
 * Regras da PA-24: dia entre a criação da clínica e hoje (São Paulo), 1 a 600 minutos,
 * tipo fechado (a sessão de suporte não se lança) e nota até 120 caracteres numa linha.
 */
export function validateTimeEntry(body: unknown, bounds: { today: string; createdDay: string }): TimeEntryInput {
  const b = (body ?? {}) as Record<string, unknown>
  const day = typeof b.day === 'string' ? b.day.trim() : ''
  if (!isRealDay(day)) throw new CostRateError('invalid_day', 'Dia inválido.')
  if (day > bounds.today) throw new CostRateError('day_in_future', 'O dia não pode ser futuro.')
  if (day < bounds.createdDay) throw new CostRateError('day_before_clinic', 'O dia é anterior à criação da clínica.')
  const minutes = b.minutes
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > TIME_MINUTES_MAX) {
    throw new CostRateError('invalid_minutes', `Minutos entre 1 e ${TIME_MINUTES_MAX}.`)
  }
  const kind = b.kind
  if (typeof kind !== 'string' || !(TIME_KINDS as readonly string[]).includes(kind)) {
    throw new CostRateError('invalid_kind', 'Tipo inválido.')
  }
  let note: string | null = null
  if (b.note != null) {
    if (typeof b.note !== 'string') throw new CostRateError('invalid_note', 'Nota inválida.')
    const t = b.note.trim()
    // eslint-disable-next-line no-control-regex
    if (t.length > TIME_NOTE_MAX || /[\u0000-\u001f\u007f]/.test(t)) {
      throw new CostRateError('invalid_note', `Nota numa linha, até ${TIME_NOTE_MAX} caracteres.`)
    }
    note = t || null
  }
  return { day, minutes, kind: kind as TimeKind, note }
}

/** Dia de criação da clínica em São Paulo, ou `null` se a clínica não existe. */
export async function tenantCreatedDay(db: AsyncAdminDb, tenantId: string, timeZone: string): Promise<string | null> {
  const row = await db.get<{ created_at: number }>(`SELECT created_at FROM tenants WHERE id = ?`, tenantId)
  return row ? clinicCivilDateFromUtc(timeZone, Number(row.created_at)) : null
}

const auditMeta = (e: TimeEntryInput) => ({ day: e.day, kind: e.kind, minutes: e.minutes, hasNote: e.note != null })

export async function createTimeEntry(
  db: AsyncAdminDb,
  input: { tenantId: string; entry: TimeEntryInput; actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<TimeEntryRow> {
  const id = input.newId()
  const e = input.entry
  await db.run(
    `INSERT INTO tenant_time_entries (id, tenant_id, day, kind, minutes, note, created_at, actor_clerk_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.tenantId,
    e.day,
    e.kind,
    e.minutes,
    e.note,
    input.nowMs,
    input.actorClerkUserId,
  )
  await writeTimeAudit(db, input, 'cost_time.create', id, { after: auditMeta(e) })
  return {
    id,
    tenantId: input.tenantId,
    ...e,
    createdAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    updatedAt: null,
    updatedByClerkUserId: null,
  }
}

async function liveEntry(db: AsyncAdminDb, tenantId: string, id: string): Promise<TimeEntryRow | null> {
  const r = await db.get<DbEntry>(
    `SELECT id, tenant_id, day, kind, minutes, note, created_at, actor_clerk_user_id, updated_at, updated_by_clerk_user_id
       FROM tenant_time_entries WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    id,
    tenantId,
  )
  return r ? fromDb(r) : null
}

/** Corrige um lançamento; o mês antigo e o novo recalculam-se na leitura. */
export async function updateTimeEntry(
  db: AsyncAdminDb,
  input: { tenantId: string; id: string; entry: TimeEntryInput; actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<TimeEntryRow | null> {
  const before = await liveEntry(db, input.tenantId, input.id)
  if (!before) return null
  const e = input.entry
  await db.run(
    `UPDATE tenant_time_entries
        SET day = ?, kind = ?, minutes = ?, note = ?, updated_at = ?, updated_by_clerk_user_id = ?
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    e.day,
    e.kind,
    e.minutes,
    e.note,
    input.nowMs,
    input.actorClerkUserId,
    input.id,
    input.tenantId,
  )
  await writeTimeAudit(db, input, 'cost_time.update', input.id, { before: auditMeta(before), after: auditMeta(e) })
  return { ...before, ...e, updatedAt: input.nowMs, updatedByClerkUserId: input.actorClerkUserId }
}

/** Apaga (a linha fica marcada e deixa de contar). */
export async function deleteTimeEntry(
  db: AsyncAdminDb,
  input: { tenantId: string; id: string; actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<boolean> {
  const before = await liveEntry(db, input.tenantId, input.id)
  if (!before) return false
  await db.run(
    `UPDATE tenant_time_entries SET deleted_at = ?, deleted_by_clerk_user_id = ?
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    input.nowMs,
    input.actorClerkUserId,
    input.id,
    input.tenantId,
  )
  await writeTimeAudit(db, input, 'cost_time.delete', input.id, { before: auditMeta(before) })
  return true
}

async function writeTimeAudit(
  db: AsyncAdminDb,
  input: { tenantId: string; actorClerkUserId: string; nowMs: number; newId: () => string },
  action: 'cost_time.create' | 'cost_time.update' | 'cost_time.delete',
  objectId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  const audit = centralAuditInsert({
    id: input.newId(),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    tenantId: input.tenantId,
    action,
    objectType: 'cost_time',
    objectId,
    outcome: 'success',
    metadataJson: JSON.stringify(metadata),
  })
  await db.run(audit.sql, ...audit.params)
}

/** Lançamentos vivos com dia entre `fromDay` e `toDay` (inclusive), de uma clínica ou de todas. */
export async function listTimeEntries(
  db: AsyncAdminDb,
  range: { fromDay: string; toDay: string; tenantId?: string },
): Promise<TimeEntryRow[]> {
  const rows = await db.all<DbEntry>(
    `SELECT id, tenant_id, day, kind, minutes, note, created_at, actor_clerk_user_id, updated_at, updated_by_clerk_user_id
       FROM tenant_time_entries
      WHERE deleted_at IS NULL AND day >= ? AND day <= ?${range.tenantId ? ' AND tenant_id = ?' : ''}
      ORDER BY day DESC, created_at DESC`,
    ...[range.fromDay, range.toDay, ...(range.tenantId ? [range.tenantId] : [])],
  )
  return rows.map(fromDb)
}

const MINUTE_MS = 60_000

/**
 * Minutos de uma sessão de suporte (regra **proposta** nesta implementação, DEC-269):
 * do início ao fim, nunca além do prazo. Fim = `ended_at` quando a operadora termina,
 * `revoked_at` quando é revogada, o último uso quando expira (a expiração só se nota no
 * pedido seguinte, por isso `ended_at` aí chegaria tarde) e «agora» enquanto corre.
 */
export function supportSessionMinutes(
  s: {
    status: string
    activated_at: number
    expires_at: number
    ended_at: number | null
    revoked_at: number | null
    last_used_at: number | null
  },
  nowMs: number,
): { minutes: number; inProgress: boolean } {
  const start = Number(s.activated_at)
  const cap = Number(s.expires_at)
  let end: number
  let inProgress = false
  if (s.status === 'active') {
    end = nowMs
    inProgress = nowMs < cap
  } else if (s.status === 'revoked') {
    end = Number(s.revoked_at ?? s.ended_at ?? s.last_used_at ?? start)
  } else if (s.status === 'expired') {
    end = Number(s.last_used_at ?? start)
  } else {
    end = Number(s.ended_at ?? s.last_used_at ?? start)
  }
  end = Math.min(Math.max(end, start), cap)
  return { minutes: Math.round((end - start) / MINUTE_MS), inProgress }
}

/** Sessões de suporte ativadas entre `fromMs` e `toMs`, de uma clínica ou de todas. */
export async function listSupportSessionTime(
  db: AsyncAdminDb,
  window: { fromMs: number; toMs: number; nowMs: number; timeZone: string; tenantId?: string },
): Promise<SupportSessionTime[]> {
  const rows = await db.all<{
    id: string
    tenant_id: string
    status: string
    activated_at: number
    expires_at: number
    ended_at: number | null
    revoked_at: number | null
    last_used_at: number | null
    actor_clerk_user_id: string
  }>(
    `SELECT id, tenant_id, status, activated_at, expires_at, ended_at, revoked_at, last_used_at, actor_clerk_user_id
       FROM support_sessions
      WHERE activated_at >= ? AND activated_at < ?${window.tenantId ? ' AND tenant_id = ?' : ''}
      ORDER BY activated_at DESC`,
    ...[window.fromMs, window.toMs, ...(window.tenantId ? [window.tenantId] : [])],
  )
  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    day: clinicCivilDateFromUtc(window.timeZone, Number(r.activated_at)),
    actorClerkUserId: r.actor_clerk_user_id,
    ...supportSessionMinutes(r, window.nowMs),
  }))
}
