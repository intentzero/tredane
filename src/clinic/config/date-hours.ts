/**
 * Horário diferente numa data (DEC-369). As janelas de uma data substituem, só nesse dia, as do
 * dia da semana; sem janelas a data volta ao horário semanal. Fechar o dia inteiro continua a ser
 * um bloqueio (`blocks.ts`). Vale para a clínica (`__clinic__`, herdado por quem segue o horário
 * da clínica) e para a profissional com horário próprio (DEC-369 (a)).
 *
 * Gravar nunca desmarca: devolve os horários marcados que ficam fora das novas horas (DEC-369 (4))
 * e, para a clínica, se ninguém da equipe atende nesse dia (DEC-369 (b)); `dryRun` só pré-visualiza.
 */
import type { Clock } from '../../db/clock'
import { NotFoundError, ValidationError } from '../errors'
import { newId } from '../ids'
import { allInChunks } from '../sql-in'
import { clinicCivilDateFromUtc, clinicDayBounds, clinicMinuteOfDay, formatCivilDate } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import { toAppointment, type AppointmentSql } from './appointments'
import { getResource, listResources } from './resources'
import { ensureClinicSettings } from './settings'
import { CLINIC_SCOPE_ID, type AppointmentRow } from './types'
import { assertWindowRange } from './validation'
import { civilWeekday, loadWorkingHours, windowsCover, type DayWindow } from './working-hours'

export type DateHoursRow = {
  id: string
  tenantId: string
  resourceId: string
  civilDate: string
  startMinute: number
  endMinute: number
}

export type SetDateHoursInput = {
  resourceId: string
  /** AAAA-MM-DD no fuso da clínica; hoje ou depois. */
  civilDate: string
  /** Janelas da data; vazio tira o horário da data e volta ao semanal. */
  windows: DayWindow[]
  dryRun?: boolean
}

export type SetDateHoursResult = {
  saved: boolean
  windows: DateHoursRow[]
  /** Horários marcados nessa data que ficam fora das novas horas. Não são desmarcados. */
  appointmentsOutside: AppointmentRow[]
  /** Só para a clínica: ninguém da equipe ativa atende nessa data com as novas horas. */
  nobodyAttends: boolean
}

type DateHoursSql = {
  id: string
  tenant_id: string
  resource_id: string
  civil_date: string
  start_minute: number
  end_minute: number
}

function toRow(r: DateHoursSql): DateHoursRow {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    resourceId: r.resource_id,
    civilDate: r.civil_date,
    startMinute: r.start_minute,
    endMinute: r.end_minute,
  }
}

/** Datas com horário próprio a partir de `fromDate` (inclusive), por data e início. */
export function listDateHours(db: ClinicDb, tenantId: string, fromDate: string): DateHoursRow[] {
  return db
    .all<DateHoursSql>(
      `SELECT * FROM date_hours WHERE tenant_id = ? AND civil_date >= ?
       ORDER BY civil_date, resource_id, start_minute`,
      tenantId,
      fromDate,
    )
    .map(toRow)
}

function assertDayWindows(windows: readonly DayWindow[]): void {
  for (const w of windows) assertWindowRange(w.startMinute, w.endMinute)
  const sorted = [...windows].sort((a, b) => a.startMinute - b.startMinute)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.startMinute < sorted[i - 1]!.endMinute) {
      throw new ValidationError('overlapping_windows', 'faixas sobrepostas na data')
    }
  }
}

export function setDateHours(
  db: ClinicDb,
  tenantId: string,
  input: SetDateHoursInput,
  clock: Clock,
): SetDateHoursResult {
  const resourceId = input.resourceId
  if (resourceId !== CLINIC_SCOPE_ID) {
    const resource = getResource(db, tenantId, resourceId, clock)
    if (!resource) {
      throw new NotFoundError('resource_not_found', `recurso ${resourceId} não encontrado`)
    }
    if (resource.kind !== 'professional') {
      throw new ValidationError(
        'date_hours_not_for_resource',
        'Só a clínica e as profissionais têm horário por data',
      )
    }
    if (resource.hoursMode === 'clinic') {
      throw new ValidationError(
        'date_hours_follows_clinic',
        'Esta profissional segue o horário da clínica; mude o horário da clínica nessa data',
      )
    }
  }

  const tz = ensureClinicSettings(db, tenantId, clock).timezone
  const civilDate = formatCivilDate(clinicDayBounds(tz, input.civilDate).civil)
  if (civilDate < clinicCivilDateFromUtc(tz, clock.nowMs())) {
    throw new ValidationError('date_in_past', 'Não se muda o horário de um dia que já passou')
  }
  const windows = [...input.windows]
    .map((w) => ({ startMinute: w.startMinute, endMinute: w.endMinute }))
    .sort((a, b) => a.startMinute - b.startMinute)
  assertDayWindows(windows)

  // Quem passa a atender pelas novas horas nessa data: a profissional, ou quem segue a clínica.
  const hours = loadWorkingHours(db, tenantId)
  const resources = listResources(db, tenantId, clock)
  const affected = resources.filter(
    (r) =>
      r.kind === 'professional'
      && (resourceId === CLINIC_SCOPE_ID ? r.hoursMode === 'clinic' : r.id === resourceId),
  )
  // Sem janelas a data volta ao semanal: o que vale é o padrão do seu dia da semana.
  const weekday = civilWeekday(civilDate)
  const dayFor = (proId: string): DayWindow[] =>
    windows.length > 0
      ? windows
      : hours
          .weeklyPattern(proId)
          .filter((w) => w.dayOfWeek === weekday)
          .map((w) => ({ startMinute: w.startMinute, endMinute: w.endMinute }))

  const { dayStartsAt, dayEndsAt } = clinicDayBounds(tz, civilDate)
  const appointmentsOutside =
    affected.length === 0
      ? []
      : allInChunks(
          affected.map((r) => r.id),
          3,
          (marks, ids) =>
            db.all<AppointmentSql>(
              `SELECT * FROM appointments
               WHERE tenant_id = ? AND status = 'confirmed' AND starts_at >= ? AND starts_at < ?
                 AND professional_id IN (${marks})`,
              tenantId,
              dayStartsAt,
              dayEndsAt,
              ...ids,
            ),
        )
          .map(toAppointment)
          .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id))
          .filter((a) => {
            const start = clinicMinuteOfDay(tz, a.startsAt)
            const end = a.occupiesUntil ?? a.endsAt
            const minutes = Math.min(Math.round((end - a.startsAt) / 60_000), 24 * 60 - start)
            return !windowsCover(dayFor(a.professionalId), start, minutes)
          })

  // DEC-369 (b): a clínica abre e ninguém da equipe ativa atende nesse dia.
  const nobodyAttends =
    resourceId === CLINIC_SCOPE_ID
    && windows.length > 0
    && !resources.some(
      (r) =>
        r.kind === 'professional'
        && r.active
        && (r.hoursMode === 'clinic' || hours.dayWindows(r.id, civilDate).length > 0),
    )

  if (!input.dryRun) {
    db.run(
      `DELETE FROM date_hours WHERE tenant_id = ? AND resource_id = ? AND civil_date = ?`,
      tenantId,
      resourceId,
      civilDate,
    )
    const now = clock.nowMs()
    for (const w of windows) {
      db.run(
        `INSERT INTO date_hours (
          id, tenant_id, resource_id, civil_date, start_minute, end_minute, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        newId('dth'),
        tenantId,
        resourceId,
        civilDate,
        w.startMinute,
        w.endMinute,
        now,
      )
    }
  }

  const saved = db
    .all<DateHoursSql>(
      `SELECT * FROM date_hours WHERE tenant_id = ? AND resource_id = ? AND civil_date = ?
       ORDER BY start_minute`,
      tenantId,
      resourceId,
      civilDate,
    )
    .map(toRow)
  return {
    saved: !input.dryRun,
    windows: input.dryRun
      ? windows.map((w, i) => ({ id: `preview:${i}`, tenantId, resourceId, civilDate, ...w }))
      : saved,
    appointmentsOutside,
    nobodyAttends,
  }
}
