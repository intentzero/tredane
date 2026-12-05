/**
 * DEC-235 (1): faixa de cada profissional no topo da Agenda do celular.
 * Puro, sem React: a barra do expediente do dia (ocupado, passado, agora) e
 * a frase «livre agora» / «livre às HH:MM», a partir do que a API devolve.
 * O cliente não decide conflito; só desenha os intervalos que recebe.
 */
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { minutesOfDay } from './dayGrid'
import { formatSlotTime } from './format'

/** Um livre que começa até 15 min depois de agora conta como «livre agora» (grade de 15 min). */
const NOW_SLACK = 15 * 60_000

export type LaneSegment = { left: number; width: number }

export type Lane = {
  professionalId: string
  /** Ocupado (compromissos e bloqueios) em % da faixa de horas. */
  busy: LaneSegment[]
  /** Fim do passado em % (só hoje); null nos outros dias. */
  pastPct: number | null
  /** Posição de «agora» em % (só hoje, dentro da faixa). */
  nowPct: number | null
  /** «livre agora», «livre às 11:00», «sem livres» ou «fechado»; null sem dados. */
  status: string | null
  /** O status é «livre agora» (mostrado em verde). */
  freeNow: boolean
}

export type LaneRange = { startHour: number; endHour: number }

function pct(min: number, range: LaneRange): number {
  const span = (range.endHour - range.startHour) * 60
  return Math.min(100, Math.max(0, ((min - range.startHour * 60) / span) * 100))
}

function segment(
  startsAt: number,
  endsAt: number,
  timezone: string,
  range: LaneRange,
): LaneSegment | null {
  const a = minutesOfDay(startsAt, timezone)
  let b = minutesOfDay(endsAt, timezone)
  if (b <= a) b = 24 * 60
  const left = pct(a, range)
  const right = pct(b, range)
  return right > left ? { left, width: right - left } : null
}

export function buildLane(
  professionalId: string,
  appointments: readonly AgendaAppointmentItem[],
  availability: readonly AgendaProfessionalAvailability[] | undefined,
  date: string,
  timezone: string,
  range: LaneRange,
  now: number,
  isToday: boolean,
): Lane {
  const day = availability?.find((a) => a.professionalId === professionalId)?.days.find((d) => d.date === date)
  const busy: LaneSegment[] = []
  for (const apt of appointments) {
    if (apt.professionalId !== professionalId || apt.status === 'cancelled') continue
    const s = segment(apt.startsAt, apt.endsAt, timezone, range)
    if (s) busy.push(s)
  }
  for (const b of day?.blocks ?? []) {
    const s = segment(b.startsAt, b.endsAt, timezone, range)
    if (s) busy.push(s)
  }
  busy.sort((x, y) => x.left - y.left)

  const nowMin = isToday ? minutesOfDay(now, timezone) : null
  const inRange = nowMin != null && nowMin >= range.startHour * 60 && nowMin <= range.endHour * 60
  const nowPct = inRange ? pct(nowMin!, range) : null
  const pastPct = nowMin != null ? pct(nowMin, range) : null

  let status: string | null = null
  let freeNow = false
  if (day) {
    const free = [...day.free].filter((f) => f.endsAt > now).sort((a, b) => a.startsAt - b.startsAt)
    if (day.openMinutes <= 0) status = 'fechado'
    else if (free.length === 0) status = 'sem livres'
    else if (isToday && free[0]!.startsAt <= now + NOW_SLACK) {
      status = 'livre agora'
      freeNow = true
    } else status = `livre às ${formatSlotTime(free[0]!.startsAt, timezone)}`
  }

  return { professionalId, busy, pastPct, nowPct, status, freeNow }
}
