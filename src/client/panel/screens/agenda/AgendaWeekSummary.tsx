import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { durationLabel } from './AgendaDayList'
import { formatDayLabel } from './format'
import { freeMsOfDay } from './freeSlots'

type Props = {
  weekDays: string[]
  today: string
  timezone: string
  now: number
  /** Marcações não canceladas por dia, já com os filtros. */
  byDay: ReadonlyMap<string, AgendaAppointmentItem[]>
  availability: AgendaProfessionalAvailability[] | undefined
  /** Profissionais escolhidas; vazio = todas. */
  selected: readonly string[]
  /** «Precisa de você»: presenças por marcar e Pix pendentes (DEC-235 / DEC-236). */
  needs: number
}

export type WeekLoad = {
  /** 0–100, arredondado. */
  percent: number
  busyMinutes: number
  openMinutes: number
  /** `ahead`: só o expediente que ainda não passou (DEC-260); `past`: os dias já passaram todos. */
  basis: 'ahead' | 'past'
  /** Profissionais com expediente na base contada. */
  professionals: string[]
}

/**
 * DEC-260 — ocupação nos 7 dias à vista: tempo ocupado sobre o expediente que **ainda não passou**,
 * o mesmo período do «Livre». Quando os 7 dias já passaram todos, conta o expediente inteiro deles.
 * `null` sem expediente.
 */
export function weekOccupancy(
  availability: AgendaProfessionalAvailability[] | undefined,
  weekDays: readonly string[],
  selected: readonly string[],
): WeekLoad | null {
  const sum = (ahead: boolean) => {
    let open = 0
    let busy = 0
    const names = new Set<string>()
    for (const pro of availability ?? []) {
      if (selected.length > 0 && !selected.includes(pro.professionalId)) continue
      for (const d of pro.days) {
        if (!weekDays.includes(d.date)) continue
        const o = ahead ? (d.openMinutesAhead ?? 0) : d.openMinutes
        if (o <= 0) continue
        open += o
        busy += Math.min(ahead ? (d.busyMinutesAhead ?? 0) : d.busyMinutes, o)
        names.add(pro.professionalName)
      }
    }
    return { open, busy, names: [...names] }
  }
  const ahead = sum(true)
  const base = ahead.open > 0 ? ahead : sum(false)
  if (base.open <= 0) return null
  return {
    percent: Math.round((base.busy / base.open) * 100),
    busyMinutes: base.busy,
    openMinutes: base.open,
    basis: ahead.open > 0 ? 'ahead' : 'past',
    professionals: base.names,
  }
}

const minutes = (min: number) => durationLabel(min * 60_000)

/**
 * DEC-249 / DEC-260 — resumo por cima da grade (tablet e desktop): marcações, ocupação, tempo livre e
 * «Precisa de você». Ocupação e Livre olham para o mesmo período: de agora até ao fim dos 7 dias à vista.
 * Cada número diz por baixo de quê, de quando e de quem. Só números que a API da Agenda já devolve.
 */
export function AgendaWeekSummary({ weekDays, today, timezone, now, byDay, availability, selected, needs }: Props) {
  const first = weekDays[0]!
  const last = weekDays[weekDays.length - 1]!
  const dayName = (d: string) => {
    const l = formatDayLabel(d, timezone)
    return `${l.weekday} ${l.day}`
  }
  const startsToday = first === today
  const allPast = last < today
  const period = allPast
    ? 'Estes dias já passaram'
    : first <= today
      ? `De agora até ${dayName(last)}`
      : `De ${dayName(first)} a ${dayName(last)}`
  const scope = startsToday ? 'nos próximos 7 dias' : 'nestes 7 dias'

  const items = weekDays.flatMap((d) => byDay.get(d) ?? [])
  const toCome = items.filter((a) => a.endsAt > now).length
  const gone = items.length - toCome
  const countDetail =
    items.length === 0
      ? period
      : gone === 0
        ? `Até ${dayName(last)}`
        : toCome === 0
          ? `${gone === 1 ? 'Já passou' : 'Já passaram todas'}`
          : `${gone} já ${gone === 1 ? 'passou' : 'passaram'} · ${toCome} por vir`

  const occ = weekOccupancy(availability, weekDays, selected)
  const occDetail = occ
    ? occ.busyMinutes === 0
      ? `Nada ocupado em ${minutes(occ.openMinutes)} de expediente`
      : `Ocupado: ${minutes(occ.busyMinutes)} de ${minutes(occ.openMinutes)} de expediente`
    : 'Sem expediente nestes dias'

  const occText = !occ
    ? occDetail
    : occ.basis === 'ahead'
      ? `${occDetail}, ${period.charAt(0).toLowerCase()}${period.slice(1)}`
      : `${occDetail}. ${period}`

  const free = weekDays.reduce((ms, d) => ms + freeMsOfDay(availability, d, selected), 0)
  const who = occ?.professionals ?? []
  const freeWho = who.length > 1 ? `somando ${who.length} profissionais` : who.length === 1 && selected.length > 0 ? `só ${who[0]}` : ''
  const freeDetail = allPast ? period : [period, freeWho].filter(Boolean).join(', ')

  return (
    <section className="agenda-wsum" aria-label={`Resumo ${scope}`}>
      <div className="agenda-wsum-tile">
        <span className="agenda-wsum-label">Marcações {scope}</span>
        <span className="agenda-wsum-value">{items.length}</span>
        <span className="agenda-wsum-detail">{countDetail}</span>
      </div>
      <div className="agenda-wsum-tile">
        <span className="agenda-wsum-label">Ocupação {scope}</span>
        <span className="agenda-wsum-value">{occ == null ? '—' : `${occ.percent}%`}</span>
        {occ != null ? (
          <span className="agenda-wsum-track" aria-hidden>
            <span style={{ width: `${occ.percent}%` }} />
          </span>
        ) : null}
        <span className="agenda-wsum-detail">{occText}</span>
      </div>
      <div className="agenda-wsum-tile">
        <span className="agenda-wsum-label">Livre {scope}</span>
        <span className="agenda-wsum-value">{allPast ? '—' : free > 0 ? durationLabel(free) : 'Sem livres'}</span>
        <span className="agenda-wsum-detail">{freeDetail}</span>
      </div>
      <div className={`agenda-wsum-tile${needs > 0 ? ' agenda-wsum-tile--warn' : ''}`}>
        <span className="agenda-wsum-label">Precisa de você</span>
        <span className="agenda-wsum-value">{needs > 0 ? needs : 'Tudo em dia'}</span>
        <span className="agenda-wsum-detail">
          {needs > 0 ? 'Presenças por marcar e Pix pendentes' : 'Nenhuma presença por marcar nem Pix pendente'}
        </span>
      </div>
    </section>
  )
}
