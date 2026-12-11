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
  /** Fora do expediente da profissional (folga, antes de abrir, depois de fechar) em %. */
  off: LaneSegment[]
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

  // Fora do expediente: o complemento das janelas do dia dentro da faixa de horas.
  const off: LaneSegment[] = []
  if (day) {
    const open = day.openMinutes <= 0 ? [] : day.windows
      .map((w) => segment(w.startsAt, w.endsAt, timezone, range))
      .filter((s): s is LaneSegment => s != null)
      .sort((x, y) => x.left - y.left)
    let cursor = 0
    for (const w of open) {
      if (w.left - cursor > 0.5) off.push({ left: cursor, width: w.left - cursor })
      cursor = Math.max(cursor, w.left + w.width)
    }
    if (100 - cursor > 0.5) off.push({ left: cursor, width: 100 - cursor })
  }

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

  return { professionalId, busy, off, pastPct, nowPct, status, freeNow }
}

/**
 * DEC-270: linha de uma sala («Ver por · Salas»). Ocupado = as marcações da sala, de
 * qualquer profissional; sem expediente (o expediente e o livre são da profissional).
 */
export function buildRoomLane(
  appointments: readonly AgendaAppointmentItem[],
  timezone: string,
  range: LaneRange,
  now: number,
  isToday: boolean,
): Lane {
  const busy: LaneSegment[] = []
  for (const apt of appointments) {
    if (apt.status === 'cancelled') continue
    const s = segment(apt.startsAt, apt.endsAt, timezone, range)
    if (s) busy.push(s)
  }
  busy.sort((x, y) => x.left - y.left)
  const nowMin = isToday ? minutesOfDay(now, timezone) : null
  const inRange = nowMin != null && nowMin >= range.startHour * 60 && nowMin <= range.endHour * 60
  return {
    professionalId: '',
    busy,
    off: [],
    pastPct: nowMin != null ? pct(nowMin, range) : null,
    nowPct: inRange ? pct(nowMin!, range) : null,
    status: null,
    freeNow: false,
  }
}

export type LaneTick = { hour: number; pct: number }

/**
 * Régua da barra: início, fim e as horas cheias de dentro (de 2 em 2, 4 em 4 ou 6 em 6),
 * cada uma na sua posição real — 12 e 16 numa faixa 08–19 ficam a 36 % e 73 %, não a terços.
 */
export function laneTicks(range: LaneRange): LaneTick[] {
  const span = range.endHour - range.startHour
  const step = span <= 6 ? 2 : span <= 12 ? 4 : 6
  const out: LaneTick[] = [{ hour: range.startHour, pct: 0 }]
  for (let h = Math.ceil((range.startHour + 1) / step) * step; h < range.endHour; h += step) {
    // Uma hora colada à ponta sobrepõe o rótulo da ponta.
    if (h - range.startHour < 2 || range.endHour - h < 2) continue
    out.push({ hour: h, pct: pct(h * 60, range) })
  }
  out.push({ hour: range.endHour, pct: 100 })
  return out
}
