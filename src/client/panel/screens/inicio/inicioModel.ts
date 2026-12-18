/** Formatação do Início (TEL-14), sempre no fuso da clínica (DEC-008). */
import type { AgendaAppointmentItem } from '../../api'
import {
  civilDateKey,
  formatDayMonthShort,
  formatLongDate,
  formatTime,
  formatWeekdayShort,
  formatWhenInSentence,
  zonedParts,
} from '../../format/dates'
import { formatMoney } from '../../format/money'

/** Data civil de hoje (AAAA-MM-DD). */
export function civilToday(timeZone: string, now: number): string {
  return civilDateKey(now, timeZone)
}

/** «09:00», «14:20». */
export function formatClock(ms: number, timeZone: string): string {
  return formatTime(ms, timeZone)
}

/** «Bom dia», «Boa tarde» ou «Boa noite» pela hora da clínica. */
export function greeting(timeZone: string, now: number): string {
  const h = zonedParts(now, timeZone).hour
  if (h >= 5 && h < 12) return 'Bom dia'
  if (h >= 12 && h < 18) return 'Boa tarde'
  return 'Boa noite'
}

/** «Quinta, 10 de dezembro» (DEC-331: sem a hora, como no canvas). */
export function formatToday(timeZone: string, now: number): string {
  return formatLongDate(now, timeZone)
}

/** DEC-331, no celular: «Ter., 15 dez» (a hora fica no «agora» de «Seu dia»). */
export function formatTodayShort(timeZone: string, now: number): string {
  const w = formatWeekdayShort(now, timeZone)
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}, ${formatDayMonthShort(now, timeZone)}`
}

/** «R$ 180,00»: o valor de sempre (`format/money.ts`). */
export function formatBrl(cents: number): string {
  return formatMoney(cents)
}

/** «42 min», «1 h 10», «2 dias». */
export function waitLabel(ms: number): string {
  const min = Math.max(1, Math.floor(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) {
    const m = min % 60
    return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`
  }
  const d = Math.floor(h / 24)
  return d === 1 ? '1 dia' : `${d} dias`
}

/** «João e Maria», «João, Maria e mais 3». */
export function joinNames(names: string[], total: number): string | undefined {
  if (names.length === 0) return undefined
  const shown = names.slice(0, 2)
  const rest = total - shown.length
  if (rest > 0) return `${shown.join(', ')} e mais ${rest}`
  return shown.length === 2 ? `${shown[0]} e ${shown[1]}` : shown[0]
}

/** «6 marcações · 2 já atendidas · a próxima às 15:00». */
export function agendaHeadline(
  appts: AgendaAppointmentItem[],
  now: number,
  timeZone: string,
): string {
  const out = [appts.length === 1 ? '1 marcação' : `${appts.length} marcações`]
  const arrived = appts.filter((a) => a.attendance === 'arrived').length
  if (arrived > 0) out.push(arrived === 1 ? '1 já atendida' : `${arrived} já atendidas`)
  const next = appts.filter((a) => a.startsAt > now).sort((a, b) => a.startsAt - b.startsAt)[0]
  if (next) {
    const first = appts.every((a) => a.startsAt >= next.startsAt)
    out.push(`${first ? 'a primeira' : 'a próxima'} às ${formatClock(next.startsAt, timeZone)}`)
  }
  return out.join(' · ')
}

export type AppointmentTag = { label: string; tone: 'ok' | 'soon' | 'wait' | 'bad' }

/** Etiqueta da linha da agenda, pela ordem do que mais importa agora. */
export function appointmentTag(a: AgendaAppointmentItem, now: number): AppointmentTag | null {
  if (a.attendance === 'arrived') return { label: 'Atendido', tone: 'ok' }
  if (a.attendance === 'no_show') return { label: 'Não veio', tone: 'bad' }
  if (a.startsAt <= now && a.endsAt > now) return { label: 'Agora', tone: 'soon' }
  const inMin = Math.round((a.startsAt - now) / 60_000)
  if (inMin > 0 && inMin <= 60) return { label: `em ${inMin} min`, tone: 'soon' }
  if (a.presence?.state === 'confirmed') return { label: 'Confirmou', tone: 'ok' }
  if (a.presence?.state === 'asked' || a.presence?.state === 'no_reply') {
    return { label: 'Sem resposta', tone: 'wait' }
  }
  return null
}

/** «hoje · 15:00», «amanhã · 09:00», «sex. 18/12 · 10:00» (para o meio da frase). */
export function dayAndTime(ms: number, timeZone: string, now: number): string {
  return formatWhenInSentence(ms, timeZone, now)
}

/** Prazo curto: «vence em 18 min» até 1 h, depois «vence 18:00» ou «vence amanhã · 09:00». */
export function dueLabel(prefix: string, at: number, timeZone: string, now: number): string {
  const min = Math.ceil((at - now) / 60_000)
  if (min <= 60) return `${prefix} em ${Math.max(1, min)} min`
  const sameDay = civilToday(timeZone, at) === civilToday(timeZone, now)
  return `${prefix} ${sameDay ? formatClock(at, timeZone) : dayAndTime(at, timeZone, now)}`
}

export type NextFree = {
  professionalId: string
  professionalName: string
  /** Primeiro minuto livre, já arredondado ao quarto de hora seguinte. */
  startsAt: number
  endsAt: number
}

const QUARTER = 15 * 60_000

/** O próximo livre do dia com pelo menos 30 min, a partir de agora. */
export function nextFreeSlot(
  slots: ReadonlyArray<{ professionalId: string; professionalName: string; startsAt: number; endsAt: number }>,
  now: number,
): NextFree | null {
  const from = Math.ceil(now / QUARTER) * QUARTER
  let best: NextFree | null = null
  for (const s of slots) {
    const start = Math.max(s.startsAt, from)
    if (s.endsAt - start < 30 * 60_000) continue
    if (!best || start < best.startsAt) {
      best = { professionalId: s.professionalId, professionalName: s.professionalName, startsAt: start, endsAt: s.endsAt }
    }
  }
  return best
}
