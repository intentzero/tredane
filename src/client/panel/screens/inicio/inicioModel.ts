/** Formatação do Início (TEL-14), sempre no fuso da clínica (DEC-008). */
import type { AgendaAppointmentItem } from '../../api'

function parts(timeZone: string, ms: number) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const out: Record<string, string> = {}
  for (const p of fmt.formatToParts(new Date(ms))) out[p.type] = p.value
  return out
}

/** Data civil de hoje (AAAA-MM-DD). */
export function civilToday(timeZone: string, now: number): string {
  const p = parts(timeZone, now)
  return `${p.year}-${p.month}-${p.day}`
}

/** «9:00», «14:20». */
export function formatClock(ms: number, timeZone: string): string {
  const p = parts(timeZone, ms)
  return `${Number(p.hour)}:${p.minute}`
}

/** «Bom dia», «Boa tarde» ou «Boa noite» pela hora da clínica. */
export function greeting(timeZone: string, now: number): string {
  const h = Number(parts(timeZone, now).hour)
  if (h >= 5 && h < 12) return 'Bom dia'
  if (h >= 12 && h < 18) return 'Boa tarde'
  return 'Boa noite'
}

/** «Quinta, 10 de dezembro» (DEC-331: sem a hora, como no canvas). */
export function formatToday(timeZone: string, now: number): string {
  const weekday = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'long' })
    .format(new Date(now))
    .replace(/-feira$/, '')
  const day = new Intl.DateTimeFormat('pt-BR', { timeZone, day: 'numeric', month: 'long' }).format(
    new Date(now),
  )
  const cap = weekday.charAt(0).toUpperCase() + weekday.slice(1)
  return `${cap}, ${day}`
}

/** DEC-331, no celular: «Ter., 15 dez» (a hora fica no «agora» de «Seu dia»). */
export function formatTodayShort(timeZone: string, now: number): string {
  const weekday = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short' }).format(new Date(now))
  const day = new Intl.DateTimeFormat('pt-BR', { timeZone, day: 'numeric' }).format(new Date(now))
  const month = new Intl.DateTimeFormat('pt-BR', { timeZone, month: 'short' })
    .format(new Date(now))
    .replace(/\.$/, '')
  const w = weekday.endsWith('.') ? weekday : `${weekday}.`
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}, ${day} ${month}`
}

export function formatBrl(cents: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100)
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

/** «hoje 15:00», «amanhã 9:00», «sexta 10:00», «12/12 10:00». */
export function dayAndTime(ms: number, timeZone: string, now: number): string {
  const day = civilToday(timeZone, ms)
  const today = civilToday(timeZone, now)
  const diff = Math.round(
    (Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) -
      Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))) /
      86_400_000,
  )
  const time = formatClock(ms, timeZone)
  if (diff === 0) return `hoje ${time}`
  if (diff === 1) return `amanhã ${time}`
  if (diff > 1 && diff < 7) {
    const wd = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'long' })
      .format(new Date(ms))
      .replace(/-feira$/, '')
    return `${wd} ${time}`
  }
  return `${day.slice(8, 10)}/${day.slice(5, 7)} ${time}`
}

/** Prazo curto: «vence em 18 min» até 1 h, depois «vence 18:00». */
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
