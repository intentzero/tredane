import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { durationLabel } from './AgendaDayList'
import { freeMsOfDay } from './freeSlots'

type Props = {
  weekDays: string[]
  /** Marcações não canceladas por dia, já com os filtros. */
  byDay: ReadonlyMap<string, AgendaAppointmentItem[]>
  availability: AgendaProfessionalAvailability[] | undefined
  /** Profissionais escolhidas; vazio = todas. */
  selected: readonly string[]
  /** «Precisa de você»: presenças por marcar e Pix pendentes (DEC-235 / DEC-236). */
  needs: number
}

/** Ocupação da semana: minutos ocupados sobre o expediente aberto das escolhidas. */
export function weekOccupancy(
  availability: AgendaProfessionalAvailability[] | undefined,
  weekDays: readonly string[],
  selected: readonly string[],
): number | null {
  let open = 0
  let busy = 0
  for (const pro of availability ?? []) {
    if (selected.length > 0 && !selected.includes(pro.professionalId)) continue
    for (const d of pro.days) {
      if (!weekDays.includes(d.date) || d.openMinutes <= 0) continue
      open += d.openMinutes
      busy += Math.min(d.busyMinutes, d.openMinutes)
    }
  }
  return open > 0 ? Math.round((busy / open) * 100) : null
}

/**
 * DEC-249 — resumo da semana por cima da grade (tablet e desktop): marcações,
 * ocupação do expediente, tempo livre daqui para a frente e «Precisa de você».
 * Só números que a API da Agenda já devolve.
 */
export function AgendaWeekSummary({ weekDays, byDay, availability, selected, needs }: Props) {
  const total = weekDays.reduce((n, d) => n + (byDay.get(d)?.length ?? 0), 0)
  const occ = weekOccupancy(availability, weekDays, selected)
  const free = weekDays.reduce((ms, d) => ms + freeMsOfDay(availability, d, selected), 0)
  return (
    <section className="agenda-wsum" aria-label="Resumo da semana">
      <div className="agenda-wsum-tile">
        <span className="agenda-wsum-label">Marcações</span>
        <span className="agenda-wsum-value">{total}</span>
      </div>
      <div className="agenda-wsum-tile">
        <span className="agenda-wsum-label">Ocupação</span>
        <span className="agenda-wsum-value">{occ == null ? '—' : `${occ}%`}</span>
        {occ != null ? (
          <span className="agenda-wsum-track" aria-hidden>
            <span style={{ width: `${occ}%` }} />
          </span>
        ) : null}
      </div>
      <div className="agenda-wsum-tile">
        <span className="agenda-wsum-label">Livre daqui para a frente</span>
        <span className="agenda-wsum-value">{free > 0 ? durationLabel(free) : 'Sem livres'}</span>
      </div>
      <div className={`agenda-wsum-tile${needs > 0 ? ' agenda-wsum-tile--warn' : ''}`}>
        <span className="agenda-wsum-label">Precisa de você</span>
        <span className="agenda-wsum-value">{needs > 0 ? needs : 'Tudo em dia'}</span>
      </div>
    </section>
  )
}
