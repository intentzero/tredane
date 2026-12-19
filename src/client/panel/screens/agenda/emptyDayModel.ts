/**
 * DEC-379: o dia sem nenhum horário no Dia do celular diz o que a agenda sabe dele — se a
 * clínica abre, quanto tempo há livre e quem atende — em vez de uma ilustração.
 * Puro, sem React; lê só o que a API da Agenda já devolve (`availability`).
 */
import type { AgendaProfessionalAvailability } from '../../api'

export type EmptyDaySegment = {
  /** Início e fim na régua do dia, de 0 a 1. */
  from: number
  to: number
  kind: 'free' | 'past'
}

export type EmptyDayRow = {
  professionalId: string
  professionalName: string
  /** Primeiro início e último fim do expediente; `null` se não atende neste dia. */
  opensAt: number | null
  closesAt: number | null
  freeMs: number
  segments: EmptyDaySegment[]
}

export type EmptyDayModel =
  /** Sem dados de expediente (resposta antiga ou vista da profissional). */
  | { state: 'unknown' }
  /** Dia que já passou: só a frase. */
  | { state: 'past' }
  /** Ninguém das profissionais à vista tem expediente neste dia. */
  | { state: 'closed' }
  | {
      state: 'open'
      /** Tempo livre que ainda serve, somando as profissionais (hoje, de agora para a frente). */
      freeMs: number
      closesAt: number
      rows: EmptyDayRow[]
      /** «Agora» na régua, de 0 a 1; `null` fora de hoje ou fora do expediente. */
      nowAt: number | null
    }

export function emptyDayModel(
  availability: readonly AgendaProfessionalAvailability[] | undefined,
  day: string,
  today: string,
  now: number,
  professionalIds: readonly string[] = [],
): EmptyDayModel {
  const pros = (availability ?? [])
    .filter((p) => professionalIds.length === 0 || professionalIds.includes(p.professionalId))
    .map((p) => ({ pro: p, day: p.days.find((d) => d.date === day) }))
    .filter((x) => x.day != null)
  if (pros.length === 0) return { state: 'unknown' }
  if (day < today) return { state: 'past' }
  const open = pros.filter((x) => x.day!.openMinutes > 0 && x.day!.windows.length > 0)
  if (open.length === 0) return { state: 'closed' }

  const isToday = day === today
  const start = Math.min(...open.flatMap((x) => x.day!.windows.map((w) => w.startsAt)))
  const end = Math.max(...open.flatMap((x) => x.day!.windows.map((w) => w.endsAt)))
  const span = Math.max(1, end - start)
  const at = (ms: number) => Math.min(1, Math.max(0, (ms - start) / span))

  const rows: EmptyDayRow[] = pros.map(({ pro, day: d }) => {
    const works = d!.openMinutes > 0 && d!.windows.length > 0
    const segments: EmptyDaySegment[] = []
    let freeMs = 0
    if (works) {
      if (isToday) {
        for (const w of d!.windows) {
          const to = Math.min(w.endsAt, now)
          if (to > w.startsAt) segments.push({ from: at(w.startsAt), to: at(to), kind: 'past' })
        }
      }
      for (const f of d!.free) {
        const from = isToday ? Math.max(f.startsAt, now) : f.startsAt
        if (f.endsAt <= from) continue
        freeMs += f.endsAt - from
        segments.push({ from: at(from), to: at(f.endsAt), kind: 'free' })
      }
    }
    return {
      professionalId: pro.professionalId,
      professionalName: pro.professionalName,
      opensAt: works ? Math.min(...d!.windows.map((w) => w.startsAt)) : null,
      closesAt: works ? Math.max(...d!.windows.map((w) => w.endsAt)) : null,
      freeMs,
      segments,
    }
  })

  return {
    state: 'open',
    freeMs: rows.reduce((sum, r) => sum + r.freeMs, 0),
    closesAt: end,
    rows,
    nowAt: isToday && now > start && now < end ? at(now) : null,
  }
}
