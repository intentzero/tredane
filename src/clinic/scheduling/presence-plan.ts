/**
 * DEC-234 / REQ-121 — confirmação de presença: regra de envio e vista para a agenda.
 *
 * Regra (toda em instantes UTC; a janela 8h–20h usa o fuso da clínica):
 *   prazo   = início − prazo de cancelar (janela de crédito do sinal; sem sinal, 24 h)
 *   envio   = max(prazo − tempo para responder, marcação + 24 h)
 *   se não sobrarem 4 h entre o envio e o prazo → não pergunta («marcou há pouco»).
 */
import type { ClinicDb } from '../store'
import {
  clinicCivilDateFromUtc,
  clinicMinuteOfDay,
  parseCivilDate,
  zonedCivilToUtc,
} from './timezone'

const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000

/** Depois de marcar, espera-se este tempo antes de perguntar. */
export const PRESENCE_REST_AFTER_BOOKING_MS = 24 * HOUR_MS
/** Tempo mínimo que a cliente tem para responder antes do prazo. */
export const PRESENCE_MIN_RESPONSE_MS = 4 * HOUR_MS
/** Só se envia entre 8h e 20h, no fuso da clínica. */
export const PRESENCE_SEND_FROM_MINUTE = 8 * 60
export const PRESENCE_SEND_UNTIL_MINUTE = 20 * 60
/** Prazo de cancelar quando a clínica não usa sinal com crédito. */
export const PRESENCE_DEFAULT_CANCEL_WINDOW_MINUTES = 24 * 60
export const PRESENCE_DEFAULT_RESPONSE_MINUTES = 24 * 60
export const PRESENCE_RESPONSE_MINUTES_OPTIONS = [12 * 60, 24 * 60, 48 * 60] as const

export type PresenceSkipReason =
  /** Marcou há pouco: a marcação já é a confirmação. */
  | 'recent'
  /** A clínica não tem a função ligada. */
  | 'disabled'
  /** Compromisso sem conversa de WhatsApp. */
  | 'no_conversation'
  /** Contato bloqueado. */
  | 'blocked'
  /** DEC-114: a cliente pediu para parar as automações nesta conversa. */
  | 'stop_requested'
  /** A hora de envio passou sem o envio ter corrido a tempo. */
  | 'late'
  /** Fora da janela de 24 h e sem modelo aprovado. */
  | 'no_template'
  /** O envio foi recusado. */
  | 'send_failed'

export type PresencePlanInput = {
  startsAt: number
  /** Quando foi marcado (ou remarcado). */
  bookedAt: number
  cancelWindowMinutes: number
  responseMinutes: number
  timezone: string
}

export type PresencePlan = {
  deadlineAt: number
  askAt: number | null
  skipReason: 'recent' | null
}

function civilAt(timezone: string, utcMs: number, addDays: number, minuteOfDay: number): number {
  const { year, month, day } = parseCivilDate(clinicCivilDateFromUtc(timezone, utcMs))
  const shifted = new Date(Date.UTC(year, month - 1, day + addDays))
  return zonedCivilToUtc(
    timezone,
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
    0,
  )
}

/** Primeiro instante ≥ `utcMs` dentro de 8h–20h. */
export function nextAllowedSendTime(timezone: string, utcMs: number): number {
  const minute = clinicMinuteOfDay(timezone, utcMs)
  if (minute < PRESENCE_SEND_FROM_MINUTE) return civilAt(timezone, utcMs, 0, PRESENCE_SEND_FROM_MINUTE)
  if (minute >= PRESENCE_SEND_UNTIL_MINUTE) return civilAt(timezone, utcMs, 1, PRESENCE_SEND_FROM_MINUTE)
  return utcMs
}

/** Último instante ≤ `utcMs` dentro de 8h–20h. */
export function previousAllowedSendTime(timezone: string, utcMs: number): number {
  const minute = clinicMinuteOfDay(timezone, utcMs)
  const lastMinute = PRESENCE_SEND_UNTIL_MINUTE - 1
  if (minute < PRESENCE_SEND_FROM_MINUTE) return civilAt(timezone, utcMs, -1, lastMinute)
  if (minute >= PRESENCE_SEND_UNTIL_MINUTE) return civilAt(timezone, utcMs, 0, lastMinute)
  return utcMs
}

export function planPresenceAsk(input: PresencePlanInput): PresencePlan {
  const deadlineAt = input.startsAt - input.cancelWindowMinutes * MINUTE_MS
  const latest = deadlineAt - PRESENCE_MIN_RESPONSE_MS
  const earliest = input.bookedAt + PRESENCE_REST_AFTER_BOOKING_MS
  const wanted = Math.max(deadlineAt - input.responseMinutes * MINUTE_MS, earliest)
  if (wanted > latest) return { deadlineAt, askAt: null, skipReason: 'recent' }

  const forward = nextAllowedSendTime(input.timezone, wanted)
  if (forward <= latest) return { deadlineAt, askAt: forward, skipReason: null }
  // A noite empurrou o envio para lá do limite: antecipa para o fim do dia anterior,
  // desde que o descanso depois da marcação continue respeitado.
  const backward = previousAllowedSendTime(input.timezone, Math.min(wanted, latest))
  if (backward >= earliest) return { deadlineAt, askAt: backward, skipReason: null }
  return { deadlineAt, askAt: null, skipReason: 'recent' }
}

/** Estado mostrado na agenda. `undelivered` deriva do recibo do WhatsApp. */
export type PresenceViewState =
  | 'scheduled'
  | 'asked'
  | 'confirmed'
  | 'no_reply'
  | 'undelivered'
  | 'skipped'

export type PresenceView = {
  state: PresenceViewState
  skipReason: PresenceSkipReason | null
  bookedAt: number | null
  askAt: number | null
  deadlineAt: number | null
  askedAt: number | null
  answeredAt: number | null
  confirmedBy: 'client' | 'team' | null
  /** Recibo da pergunta: enviada, entregue, lida ou falhou. */
  delivery: 'sent' | 'delivered' | 'read' | 'failed' | null
}

export const PRESENCE_COLUMNS = `presence_state, presence_skip_reason, presence_for_starts_at,
  presence_booked_at, presence_ask_at, presence_deadline_at, presence_asked_at,
  presence_message_id, presence_answered_at, presence_confirmed_by`

export type PresenceSql = {
  starts_at: number
  presence_state: string | null
  presence_skip_reason: string | null
  presence_for_starts_at: number | null
  presence_booked_at: number | null
  presence_ask_at: number | null
  presence_deadline_at: number | null
  presence_asked_at: number | null
  presence_message_id: string | null
  presence_answered_at: number | null
  presence_confirmed_by: string | null
}

const STATES = new Set(['scheduled', 'asked', 'confirmed', 'no_reply', 'skipped'])

function deliveryOf(
  db: ClinicDb,
  tenantId: string,
  messageId: string | null,
): PresenceView['delivery'] {
  if (!messageId) return null
  const row = db.get<{ delivery_state: string }>(
    `SELECT delivery_state FROM messages WHERE tenant_id = ? AND id = ?`,
    tenantId,
    messageId,
  )
  switch (row?.delivery_state) {
    case 'delivered':
      return 'delivered'
    case 'read':
      return 'read'
    case 'failed':
      return 'failed'
    case undefined:
      return null
    default:
      return 'sent'
  }
}

/**
 * Vista para a agenda. `null` enquanto o plano não foi calculado para o horário atual
 * (acabou de ser marcado ou remarcado e a sincronização ainda não correu).
 */
export function presenceViewFromRow(
  db: ClinicDb,
  tenantId: string,
  row: PresenceSql,
): PresenceView | null {
  if (!row.presence_state || !STATES.has(row.presence_state)) return null
  if (row.presence_for_starts_at !== row.starts_at) return null
  const delivery = deliveryOf(db, tenantId, row.presence_message_id)
  const state: PresenceViewState =
    row.presence_state === 'asked' && delivery === 'failed'
      ? 'undelivered'
      : (row.presence_state as PresenceViewState)
  return {
    state,
    skipReason: (row.presence_skip_reason as PresenceSkipReason | null) ?? null,
    bookedAt: row.presence_booked_at,
    askAt: row.presence_ask_at,
    deadlineAt: row.presence_deadline_at,
    askedAt: row.presence_asked_at,
    answeredAt: row.presence_answered_at,
    confirmedBy:
      row.presence_confirmed_by === 'client' || row.presence_confirmed_by === 'team'
        ? row.presence_confirmed_by
        : null,
    delivery,
  }
}

export function loadPresenceView(
  db: ClinicDb,
  tenantId: string,
  appointmentId: string,
): PresenceView | null {
  const row = db.get<PresenceSql>(
    `SELECT starts_at, ${PRESENCE_COLUMNS} FROM appointments WHERE tenant_id = ? AND id = ?`,
    tenantId,
    appointmentId,
  )
  return row ? presenceViewFromRow(db, tenantId, row) : null
}
