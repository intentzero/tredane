/**
 * O dia à vista (DEC-326 (2)): o anel «feitos/total de hoje», a faixa do expediente com um ponto
 * por marcação e o «agora», e a próxima cliente. Só lê a agenda de hoje que o Início já carrega;
 * nada vai à API.
 */
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { spokenHour } from '../../format/hour'

export type DayDotState = 'done' | 'noshow' | 'now' | 'later'

export type DayDot = {
  id: string
  /** Posição na faixa, de 0 (abertura) a 1 (fecho). */
  at: number
  state: DayDotState
}

export type DayProgress = {
  /** Atendimentos feitos: «Compareceu» ou horário já terminado sem «Não veio». */
  done: number
  /** Marcações confirmadas de hoje (as faltas contam no total, não nos feitos). */
  total: number
  /** Ainda por fazer: as que não terminaram nem têm presença registrada. */
  left: number
  noShows: number
  /** Abertura e fecho da faixa (ms): o expediente do dia, alargado às marcações fora dele. */
  opensAt: number
  closesAt: number
  /** Posição do «agora» na faixa; `null` antes da abertura ou depois do fecho. */
  nowAt: number | null
  dots: DayDot[]
  /** A próxima a começar, ou a que está a decorrer. */
  next: AgendaAppointmentItem | null
}

/** «Feito» (Proposto na DEC-326 (2)): comparência registrada ou horário que já terminou. */
export function isDone(a: AgendaAppointmentItem, now: number): boolean {
  if (a.attendance === 'arrived') return true
  if (a.attendance === 'no_show') return false
  return a.endsAt <= now
}

export function dayProgress(
  appointments: AgendaAppointmentItem[],
  availability: AgendaProfessionalAvailability[] | undefined,
  today: string,
  now: number,
): DayProgress | null {
  const appts = appointments
    .filter((a) => a.status === 'confirmed')
    .sort((a, b) => a.startsAt - b.startsAt)
  const windows = (availability ?? []).flatMap((p) => p.days.find((d) => d.date === today)?.windows ?? [])
  const starts = [...windows.map((w) => w.startsAt), ...appts.map((a) => a.startsAt)]
  const ends = [...windows.map((w) => w.endsAt), ...appts.map((a) => a.endsAt)]
  // Dia fechado e sem marcações: não há faixa para desenhar.
  if (starts.length === 0) return null
  const opensAt = Math.min(...starts)
  const closesAt = Math.max(...ends)
  const span = Math.max(1, closesAt - opensAt)
  const pos = (t: number) => Math.min(1, Math.max(0, (t - opensAt) / span))

  let done = 0
  let noShows = 0
  const dots: DayDot[] = appts.map((a) => {
    let state: DayDotState
    if (a.attendance === 'no_show') {
      noShows += 1
      state = 'noshow'
    } else if (isDone(a, now)) {
      done += 1
      state = 'done'
    } else if (a.startsAt <= now) {
      state = 'now'
    } else {
      state = 'later'
    }
    return { id: a.id, at: pos(a.startsAt), state }
  })
  const next =
    appts.find((a) => a.attendance == null && a.startsAt <= now && a.endsAt > now) ??
    appts.find((a) => a.attendance == null && a.startsAt > now) ??
    null
  return {
    done,
    total: appts.length,
    left: appts.length - done - noShows,
    noShows,
    opensAt,
    closesAt,
    nowAt: now >= opensAt && now <= closesAt ? pos(now) : null,
    dots,
    next,
  }
}

/** «20h», «19h30»: a hora redonda do canvas (DEC-331). */
export function hourLabel(clock: string): string {
  const [h, m] = clock.split(':')
  return spokenHour(Number(h) * 60 + Number(m))
}

/** A frase do anel, como no canvas (DEC-331): «Faltam 5 atendimentos. Fecha às 20h.» */
export function daySentence(p: DayProgress, closes: string, now: number): string {
  const at = hourLabel(closes)
  if (p.total === 0) return now < p.closesAt ? `Nenhuma marcação hoje. Fecha às ${at}.` : 'Nenhuma marcação hoje.'
  if (p.left === 0) return p.noShows > 0 ? 'Dia feito, com faltas registradas.' : 'Dia feito: todos atendidos.'
  const left = p.left === 1 ? 'Falta 1 atendimento' : `Faltam ${p.left} atendimentos`
  return now < p.closesAt ? `${left}. Fecha às ${at}.` : `${left}.`
}

/**
 * DEC-331: a linha verde por baixo da frase, «2 horários livres à tarde». Conta os livres de pelo
 * menos 30 min que ainda não passaram; o período só aparece quando todos caem no mesmo.
 */
export function freeLine(
  slots: ReadonlyArray<{ startsAt: number; endsAt: number }>,
  now: number,
  hourOf: (ms: number) => number,
): string | null {
  const ahead = slots
    .map((s) => ({ startsAt: Math.max(s.startsAt, now), endsAt: s.endsAt }))
    .filter((s) => s.endsAt - s.startsAt >= 30 * 60_000)
  if (ahead.length === 0) return null
  const period = (ms: number) => {
    const h = hourOf(ms)
    return h < 12 ? 'de manhã' : h < 18 ? 'à tarde' : 'à noite'
  }
  const periods = new Set(ahead.map((s) => period(s.startsAt)))
  const when = periods.size === 1 ? [...periods][0] : 'hoje'
  return `${ahead.length} ${ahead.length === 1 ? 'horário livre' : 'horários livres'} ${when}`
}
