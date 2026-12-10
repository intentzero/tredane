/**
 * DEC-248(2) / #1107 — novidades da agenda: o que a cliente marcou, remarcou ou
 * cancelou sem a equipe, e que este membro ainda não viu.
 *
 * Classe do defeito: a agenda muda sem a equipe e nada garante que a pessoa viu.
 * O push é efémero; a fonte de verdade de «já viu» é esta, por membro.
 *
 * - **O que é novidade** deriva de `appointment_events` (escrito em toda a
 *   operação de booking) cujo ator é da cliente: {@link isClientOriginActor}.
 *   Não há segunda lista de eventos para manter em paralelo.
 * - **O que o membro viu**: marca geral (`agenda_seen_marks`, «vi tudo até aqui»)
 *   e marca por compromisso (`agenda_seen_items`, «abri este»).
 * - Um compromisso é Novo para o membro se o último evento da cliente nele é
 *   posterior às duas marcas. Uma mudança da equipe depois não o limpa.
 * - Membro sem marca: a primeira leitura grava «agora»; conta daí para a frente.
 */
import type { Clock } from '../../db/clock'
import { AI_AUTOBOOK_ACTOR } from '../constants'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { ValidationError } from '../errors'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'

/** Página web da cliente (marcar, remarcar, cancelar). Mesmo valor que `WEB_BOOKING_ACTOR_ID` / `WEB_CANCEL_ACTOR`. */
export const CLIENT_WEB_ACTOR = 'contact:web'
/** Pagamento do sinal pela cliente confirma o horário (DEC-047). */
export const PIX_WEBHOOK_ACTOR = 'system:pix_webhook'

/**
 * Atores cujo efeito na agenda é ação da cliente, sem a equipe.
 * Um só lugar: quem acrescentar um canal da cliente acrescenta aqui.
 */
export const CLIENT_ORIGIN_ACTORS: readonly string[] = [
  CLIENT_WEB_ACTOR,
  PIX_WEBHOOK_ACTOR,
  AI_AUTOBOOK_ACTOR,
]

export function isClientOriginActor(actorId: string | null | undefined): boolean {
  return Boolean(actorId && CLIENT_ORIGIN_ACTORS.includes(actorId))
}

/** Só olha para mudanças recentes e para horários que ainda importam. */
export const NOVELTY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
export const NOVELTY_PAST_GRACE_MS = 24 * 60 * 60 * 1000

export type AgendaNoveltyKind = 'booked' | 'rescheduled' | 'cancelled'

export type AgendaNovelty = {
  appointmentId: string
  kind: AgendaNoveltyKind
  occurredAt: number
  startsAt: number
  /** Só em remarcação: início anterior. */
  previousStartsAt: number | null
  contactLabel: string | null
  serviceName: string | null
}

export type AgendaNoveltiesResult = {
  count: number
  items: AgendaNovelty[]
}

function memberId(caller: ClinicCaller): string {
  const id = caller.actorId?.trim()
  if (!id || id.startsWith('system:') || id.startsWith('contact:')) {
    throw new ValidationError('member_required', 'Só um membro da equipe tem novidades')
  }
  return id
}

function kindOf(operation: string): AgendaNoveltyKind {
  if (operation === 'cancelled') return 'cancelled'
  if (operation === 'rescheduled') return 'rescheduled'
  return 'booked'
}

function previousStart(json: string | null): number | null {
  if (!json) return null
  try {
    const v = (JSON.parse(json) as { startsAt?: unknown }).startsAt
    return typeof v === 'number' ? v : null
  } catch {
    return null
  }
}

/** Marca geral do membro; grava «agora» se ainda não existir. */
function ensureMark(db: ClinicDb, tenantId: string, userId: string, nowMs: number): number {
  const row = db.get<{ seen_at: number }>(
    `SELECT seen_at FROM agenda_seen_marks WHERE tenant_id = ? AND clerk_user_id = ?`,
    tenantId,
    userId,
  )
  if (row) return row.seen_at
  db.run(
    `INSERT OR IGNORE INTO agenda_seen_marks (tenant_id, clerk_user_id, seen_at) VALUES (?, ?, ?)`,
    tenantId,
    userId,
    nowMs,
  )
  return nowMs
}

export function listAgendaNoveltiesOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): AgendaNoveltiesResult {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const userId = memberId(caller)
  const now = clock.nowMs()

  return db.transactionSync(() => {
    const mark = ensureMark(db, meta.tenantId, userId, now)
    const placeholders = CLIENT_ORIGIN_ACTORS.map(() => '?').join(', ')
    const rows = db.all<{
      appointment_id: string
      operation: string
      occurred_at: number
      previous_json: string | null
      starts_at: number
      contact_label: string | null
      service_name: string | null
      item_seen_at: number | null
    }>(
      `SELECT e.appointment_id, e.operation, e.occurred_at, e.previous_json,
              a.starts_at, a.contact_label, s.name AS service_name,
              i.seen_at AS item_seen_at
       FROM appointment_events e
       JOIN appointments a ON a.tenant_id = e.tenant_id AND a.id = e.appointment_id
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
       LEFT JOIN agenda_seen_items i
         ON i.tenant_id = e.tenant_id AND i.clerk_user_id = ? AND i.appointment_id = e.appointment_id
       WHERE e.tenant_id = ?
         AND e.actor_id IN (${placeholders})
         AND e.occurred_at > ?
         AND e.occurred_at >= ?
         AND a.starts_at >= ?
       ORDER BY e.occurred_at DESC, e.id DESC`,
      userId,
      meta.tenantId,
      ...CLIENT_ORIGIN_ACTORS,
      mark,
      now - NOVELTY_WINDOW_MS,
      now - NOVELTY_PAST_GRACE_MS,
    )

    // Um item por compromisso: o evento mais recente da cliente.
    const seen = new Set<string>()
    const items: AgendaNovelty[] = []
    for (const r of rows) {
      if (seen.has(r.appointment_id)) continue
      seen.add(r.appointment_id)
      if (r.item_seen_at !== null && r.item_seen_at >= r.occurred_at) continue
      items.push({
        appointmentId: r.appointment_id,
        kind: kindOf(r.operation),
        occurredAt: r.occurred_at,
        startsAt: r.starts_at,
        previousStartsAt: r.operation === 'rescheduled' ? previousStart(r.previous_json) : null,
        contactLabel: r.contact_label,
        serviceName: r.service_name,
      })
    }
    return { count: items.length, items }
  })
}

export type MarkAgendaSeenInput = { all: true } | { appointmentId: string }

/**
 * «Vi»: tudo (marca geral = agora, limpa as marcas por compromisso que ficam
 * cobertas) ou um compromisso. Só afeta o próprio membro.
 */
export function markAgendaSeenOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: MarkAgendaSeenInput,
  clock: Clock,
): { ok: true } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const userId = memberId(caller)
  const now = clock.nowMs()

  db.transactionSync(() => {
    if ('all' in input && input.all === true) {
      db.run(
        `INSERT INTO agenda_seen_marks (tenant_id, clerk_user_id, seen_at) VALUES (?, ?, ?)
         ON CONFLICT (tenant_id, clerk_user_id) DO UPDATE SET seen_at = excluded.seen_at`,
        meta.tenantId,
        userId,
        now,
      )
      db.run(
        `DELETE FROM agenda_seen_items WHERE tenant_id = ? AND clerk_user_id = ? AND seen_at <= ?`,
        meta.tenantId,
        userId,
        now,
      )
      return
    }
    const appointmentId = 'appointmentId' in input ? input.appointmentId?.trim() : ''
    if (!appointmentId) {
      throw new ValidationError('appointment_required', 'Indique o compromisso')
    }
    ensureMark(db, meta.tenantId, userId, now)
    db.run(
      `INSERT INTO agenda_seen_items (tenant_id, clerk_user_id, appointment_id, seen_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (tenant_id, clerk_user_id, appointment_id) DO UPDATE SET seen_at = excluded.seen_at`,
      meta.tenantId,
      userId,
      appointmentId,
      now,
    )
  })
  return { ok: true }
}

/** Revogação de membership (applyUserFence): o membro sai sem deixar estado. */
export function forgetMemberAgendaSeen(db: ClinicDb, tenantId: string, clerkUserId: string): void {
  db.run(
    `DELETE FROM agenda_seen_marks WHERE tenant_id = ? AND clerk_user_id = ?`,
    tenantId,
    clerkUserId,
  )
  db.run(
    `DELETE FROM agenda_seen_items WHERE tenant_id = ? AND clerk_user_id = ?`,
    tenantId,
    clerkUserId,
  )
}
