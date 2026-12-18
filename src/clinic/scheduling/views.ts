/**
 * Visões dia/semana da agenda (#36 / REQ-034 / TEL-04 / DEC-040).
 */
import type { Clock } from '../../db/clock'
import { AI_AUTOBOOK_ACTOR } from '../constants'
import { getResource } from '../config/resources'
import { getService } from '../config/services'
import { readZoneSnapshots, zoneLabel } from '../config/zones'
import { ensureClinicSettings } from '../config/settings'
import { occupiedMinutes } from '../config/validation'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { ValidationError } from '../errors'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import type {
  AgendaPendingPix,
  AgendaViewInput,
  AgendaViewResult,
  AppointmentListItem,
} from './booking-types'
import { buildAgendaAvailability } from './agenda-availability'
import { listAgendaWaits } from './waits'
import { PRESENCE_COLUMNS, presenceViewFromRow, type PresenceSql } from './presence-plan'
import { HOLD_SELECT, mapHold, type HoldSql, type ScheduleHoldView } from './hold-rows'
import {
  clinicDayBounds,
  clinicDayOfWeek,
  formatCivilDate,
  parseCivilDate,
} from './timezone'

type AptSql = {
  id: string
  service_id: string
  professional_id: string
  room_resource_id: string | null
  starts_at: number
  ends_at: number
  status: string
  contact_label: string | null
  contact_id: string | null
  contact_photo_id: string | null
  conversation_id: string | null
  opportunity_id: string | null
  version: number
  change_reason: string | null
  occupies_until: number | null
  default_duration_minutes: number | null
  applied_duration_minutes: number | null
  confirmed_by: string | null
  attendance: string | null
  charged_cents: number | null
} & PresenceSql

function addCivilDays(date: string, days: number): string {
  const { year, month, day } = parseCivilDate(date)
  const utc = Date.UTC(year, month - 1, day + days)
  const d = new Date(utc)
  return formatCivilDate({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  })
}

/** Segunda-feira civil da semana que contém `date` (DEC-040). */
export function weekStartCivil(timezone: string, date: string): string {
  const { dayStartsAt } = clinicDayBounds(timezone, date)
  const dow = clinicDayOfWeek(timezone, dayStartsAt) // 1=seg … 7=dom
  const offset = 1 - dow
  return addCivilDays(date, offset)
}

export function queryAgendaViewOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: AgendaViewInput,
  clock: Clock,
): AgendaViewResult {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const settings = ensureClinicSettings(db, meta.tenantId, clock)
  const timezone = settings.timezone

  if (input.view !== 'day' && input.view !== 'week' && input.view !== 'month') {
    throw new ValidationError('invalid_view', 'view deve ser day, week ou month')
  }
  parseCivilDate(input.date)

  let rangeStartsAt: number
  let rangeEndsAt: number
  let civilDates: string[]
  if (input.view === 'day') {
    const bounds = clinicDayBounds(timezone, input.date)
    rangeStartsAt = bounds.dayStartsAt
    rangeEndsAt = bounds.dayEndsAt
    civilDates = [input.date]
  } else if (input.view === 'week') {
    const weekStart = input.weekStart === 'date' ? input.date : weekStartCivil(timezone, input.date)
    const weekEnd = addCivilDays(weekStart, 7)
    rangeStartsAt = clinicDayBounds(timezone, weekStart).dayStartsAt
    rangeEndsAt = clinicDayBounds(timezone, weekEnd).dayStartsAt
    civilDates = Array.from({ length: 7 }, (_, i) => addCivilDays(weekStart, i))
  } else {
    // Mês civil da data âncora. O mês pequeno da Agenda só precisa dos
    // compromissos e das reservas por período; folgas e livres não marcam o dia.
    const { year, month } = parseCivilDate(input.date)
    const start = formatCivilDate({ year, month, day: 1 })
    const next = formatCivilDate(
      month === 12 ? { year: year + 1, month: 1, day: 1 } : { year, month: month + 1, day: 1 },
    )
    rangeStartsAt = clinicDayBounds(timezone, start).dayStartsAt
    rangeEndsAt = clinicDayBounds(timezone, next).dayStartsAt
    civilDates = []
  }

  const includeCancelled = input.includeCancelled === true
  const rows = db.all<AptSql>(
    `SELECT id, service_id, professional_id, room_resource_id,
            starts_at, ends_at, status, contact_label,
            contact_id, conversation_id, opportunity_id,
            version, change_reason, occupies_until,
            default_duration_minutes, applied_duration_minutes, confirmed_by,
            attendance, charged_cents, ${PRESENCE_COLUMNS},
            (SELECT ct.photo_id FROM contacts ct
              WHERE ct.tenant_id = appointments.tenant_id AND ct.id = appointments.contact_id) AS contact_photo_id
     FROM appointments
     WHERE tenant_id = ?
       AND starts_at < ?
       AND ends_at > ?
       AND (? = 1 OR status = 'confirmed')
     ORDER BY starts_at, id`,
    meta.tenantId,
    rangeEndsAt,
    rangeStartsAt,
    includeCancelled ? 1 : 0,
  )

  const appointments: AppointmentListItem[] = []
  for (const row of rows) {
    if (
      input.professionalId
      && input.professionalId !== 'any'
      && row.professional_id !== input.professionalId
    ) {
      continue
    }
    if (
      input.roomResourceId
      && row.room_resource_id !== input.roomResourceId
    ) {
      continue
    }
    const svc = getService(db, meta.tenantId, row.service_id)
    const pro = getResource(db, meta.tenantId, row.professional_id, clock)
    const room = row.room_resource_id
      ? getResource(db, meta.tenantId, row.room_resource_id, clock)
      : null
    const occupiesUntil =
      row.occupies_until
      ?? (svc
        ? row.starts_at
          + occupiedMinutes(svc.durationMinutes, svc.bufferMinutes) * 60_000
        : row.ends_at)
    appointments.push({
      id: row.id,
      serviceId: row.service_id,
      serviceName: zoneLabel(
        svc?.name ?? row.service_id,
        readZoneSnapshots(db, meta.tenantId, 'appointment', row.id),
      ),
      professionalId: row.professional_id,
      professionalName: pro?.name ?? row.professional_id,
      roomResourceId: row.room_resource_id,
      roomResourceName: room?.name ?? null,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      occupiesUntil,
      status: row.status as 'confirmed' | 'cancelled',
      contactLabel: row.contact_label,
      contactId: row.contact_id,
      contactPhotoId: row.contact_photo_id ?? null,
      conversationId: row.conversation_id,
      opportunityId: row.opportunity_id,
      version: row.version ?? 1,
      changeReason: row.change_reason,
      durationAdjusted:
        row.applied_duration_minutes != null
        && row.default_duration_minutes != null
        && row.applied_duration_minutes !== row.default_duration_minutes,
      bookedByAi: row.confirmed_by === AI_AUTOBOOK_ACTOR,
      attendance:
        row.attendance === 'arrived' || row.attendance === 'no_show' ? row.attendance : null,
      chargedCents:
        row.attendance === 'arrived' && row.charged_cents != null ? Number(row.charged_cents) : null,
      presence: row.status === 'confirmed' ? presenceViewFromRow(db, meta.tenantId, row) : null,
    })
  }

  return {
    tenantId: meta.tenantId,
    timezone,
    view: input.view,
    date: input.date,
    rangeStartsAt,
    rangeEndsAt,
    asOf: clock.nowMs(),
    appointments,
    holds: listAgendaHolds(db, meta.tenantId, rangeStartsAt, rangeEndsAt, input.professionalId ?? null),
    pendingPix: listAgendaPendingPix(
      db,
      meta.tenantId,
      rangeStartsAt,
      rangeEndsAt,
      input.professionalId ?? null,
      clock.nowMs(),
    ),
    waits: input.view === 'month' ? [] : listAgendaWaits(db, meta.tenantId, timezone, clock.nowMs()),
    availability:
      input.view === 'month'
        ? []
        : buildAgendaAvailability(
            db,
            meta.tenantId,
            timezone,
            civilDates,
            input.professionalId,
            clock.nowMs(),
            clock,
          ),
  }
}

function listAgendaHolds(
  db: ClinicDb,
  tenantId: string,
  rangeStartsAt: number,
  rangeEndsAt: number,
  professionalId: string | null,
): ScheduleHoldView[] {
  const rows = db.all<HoldSql>(
    `${HOLD_SELECT}
     WHERE h.tenant_id = ? AND h.status = 'active'
       AND h.window_starts_at < ? AND h.window_ends_at > ?
     ORDER BY h.window_starts_at, h.id`,
    tenantId,
    rangeEndsAt,
    rangeStartsAt,
  )
  return rows
    .map(mapHold)
    .filter((h) => !professionalId || professionalId === 'any' || h.professionalId === professionalId)
}

type PendingPixSql = {
  id: string
  contact_label: string | null
  /** 1 se o contato ainda existe (excluído = linha apagada ou contact_id NULL). */
  contact_exists: number
  conversation_id: string | null
  professional_id: string
  room_resource_id: string | null
  starts_at: number
  ends_at: number | null
  expires_at: number | null
}

/**
 * DEC-236: cobranças de sinal por pagar com horário no intervalo, para a Agenda
 * avisar («aguarda Pix», «Pix pendente às HH:MM» no livre e no Agendar). O horário
 * continua livre (DEC-047): isto não entra no cálculo de livres nem de conflito.
 */
function listAgendaPendingPix(
  db: ClinicDb,
  tenantId: string,
  rangeStartsAt: number,
  rangeEndsAt: number,
  professionalId: string | null,
  nowMs: number,
): AgendaPendingPix[] {
  const rows = db.all<PendingPixSql>(
    `SELECT p.id, c.display_name AS contact_label, (c.id IS NOT NULL) AS contact_exists,
            cv.id AS conversation_id, p.professional_id,
            p.room_resource_id, p.starts_at, p.ends_at, p.expires_at
       FROM pix_charges p
       LEFT JOIN contacts c ON c.tenant_id = p.tenant_id AND c.id = p.contact_id
       LEFT JOIN conversations cv ON cv.tenant_id = p.tenant_id AND cv.id = p.conversation_id
      WHERE p.tenant_id = ? AND p.status = 'awaiting_payment'
        AND (p.expires_at IS NULL OR p.expires_at > ?)
        AND p.starts_at IS NOT NULL AND p.professional_id IS NOT NULL
        AND p.starts_at < ? AND COALESCE(p.ends_at, p.starts_at) >= ?
      ORDER BY p.starts_at, p.id`,
    tenantId,
    nowMs,
    rangeEndsAt,
    rangeStartsAt,
  )
  return rows
    .filter((r) => !professionalId || professionalId === 'any' || r.professional_id === professionalId)
    .map((r) => ({
      id: r.id,
      // DEC-236 (4): cliente excluída fica na lista, sem nome nem «Abrir conversa».
      contactLabel: r.contact_exists ? r.contact_label?.trim() || 'Cliente' : 'Cliente excluída',
      conversationId: r.conversation_id,
      professionalId: r.professional_id,
      roomResourceId: r.room_resource_id,
      startsAt: r.starts_at,
      endsAt: r.ends_at ?? r.starts_at,
      expiresAt: r.expires_at,
    }))
}
