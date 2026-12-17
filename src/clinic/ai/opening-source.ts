/**
 * Expediente que o handoff, a resposta determinística e o contexto da IA leem.
 * União das janelas dos profissionais (salas não contam) e fechamento `__clinic__`.
 * O que decide se uma data está aberta lê `onDate` (DEC-361); `weekly` só descreve a semana.
 */
import type { Clock } from '../../db/clock'
import { listBlocks } from '../config/blocks'
import { listResources } from '../config/resources'
import { CLINIC_SCOPE_ID } from '../config/types'
import { loadWorkingHours, workingHoursFromWeekly, type DayWindow, type WorkingHours } from '../config/working-hours'
import { clinicDayBounds, zonedCivilToUtc } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import { addCivilDays } from './slot-offer'

export type OpeningWindow = {
  dayOfWeek: number
  startMinute: number
  endMinute: number
}

/** Expediente da clínica para quem fala dele: a semana para descrever e cada data para decidir. */
export type ClinicOpening = {
  /** Padrão semanal (união das profissionais). Só para descrever («seg a sex, 9h às 18h»). */
  readonly weekly: OpeningWindow[]
  /** Janelas das profissionais nesta data civil, antes dos fechamentos (DEC-361). */
  onDate(civilDate: string): DayWindow[]
}

function openingOf(hours: WorkingHours, professionalIds: readonly string[]): ClinicOpening {
  const weekly = professionalIds.flatMap((id) =>
    hours
      .weeklyPattern(id)
      .map((w) => ({ dayOfWeek: w.dayOfWeek, startMinute: w.startMinute, endMinute: w.endMinute })),
  )
  return {
    weekly,
    onDate: (civilDate) => professionalIds.flatMap((id) => hours.dayWindows(id, civilDate)),
  }
}

/** Expediente a partir de janelas semanais soltas (testes e funções puras). */
export function openingFromWeekly(weekly: readonly OpeningWindow[]): ClinicOpening {
  const hours = workingHoursFromWeekly(
    weekly.map((w, i) => ({ ...w, id: `w${i}`, tenantId: '', resourceId: 'clinic' })),
  )
  return openingOf(hours, ['clinic'])
}

export function loadClinicOpening(db: ClinicDb, tenantId: string, clock: Clock): ClinicOpening {
  const hours = loadWorkingHours(db, tenantId)
  const pros = new Set(
    listResources(db, tenantId, clock)
      .filter((r) => r.kind === 'professional')
      .map((r) => r.id),
  )
  return openingOf(hours, hours.resourceIds().filter((id) => pros.has(id)))
}

/** Padrão semanal da clínica, só para descrever. Para decidir uma data: `loadClinicOpening`. */
export function listProfessionalOpeningWindows(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): OpeningWindow[] {
  return loadClinicOpening(db, tenantId, clock).weekly
}

/** Instante coberto por bloqueio da clínica inteira (feriado, recesso). */
export function clinicClosureCoversInstant(
  db: ClinicDb,
  tenantId: string,
  instantMs: number,
): boolean {
  return listBlocks(db, tenantId, CLINIC_SCOPE_ID).some(
    (b) => b.startsAt <= instantMs && instantMs < b.endsAt,
  )
}

/**
 * Fechamento da clínica inteira no dia civil: feriado/all-day, ou todas as
 * faixas do expediente cobertas por bloqueio `__clinic__`.
 */
export function clinicWideClosureOnCivilDay(
  db: ClinicDb,
  tenantId: string,
  date: string,
  tz: string,
  opening: ClinicOpening,
): { closed: boolean; note: string | null } {
  const { dayStartsAt, dayEndsAt } = clinicDayBounds(tz, date)
  const blocks = listBlocks(db, tenantId, CLINIC_SCOPE_ID).filter(
    (b) => b.startsAt < dayEndsAt && b.endsAt > dayStartsAt,
  )
  if (blocks.length === 0) return { closed: false, note: null }

  const fullDay = blocks.find((b) => b.startsAt <= dayStartsAt && b.endsAt >= dayEndsAt)
  if (fullDay) return { closed: true, note: fullDay.note?.trim() || null }

  const dayWindows = opening.onDate(date)
  if (dayWindows.length === 0) return { closed: false, note: null }

  const [y, mo, d] = date.split('-').map(Number) as [number, number, number]
  const allBlocked = dayWindows.every((w) => {
    const hh = Math.floor(w.startMinute / 60)
    const mm = w.startMinute % 60
    const startsAt = zonedCivilToUtc(tz, y, mo, d, hh, mm)
    return blocks.some((b) => b.startsAt <= startsAt && startsAt < b.endsAt)
  })
  if (!allBlocked) return { closed: false, note: null }
  const note = blocks.find((b) => b.note?.trim())?.note?.trim() ?? null
  return { closed: true, note }
}

/**
 * Linhas de fechamento dos próximos 8 dias civis, para o mesmo expediente
 * que a resposta determinística. Prevalecem sobre o dia da semana habitual.
 */
export function clinicClosureLinesForAi(
  db: ClinicDb,
  tenantId: string,
  today: string,
  tz: string,
  opening: ClinicOpening,
): string[] {
  const lines: string[] = []
  for (let i = 0; i < 8; i++) {
    const date = addCivilDays(today, i)
    const closure = clinicWideClosureOnCivilDay(db, tenantId, date, tz, opening)
    if (!closure.closed) continue
    const [, m, d] = date.split('-')
    const when = i === 0 ? 'hoje ' : i === 1 ? 'amanhã ' : ''
    const note = closure.note ? ` (${closure.note})` : ''
    lines.push(`Fechamento ${when}${d}/${m}: fechado${note}`)
  }
  return lines
}
