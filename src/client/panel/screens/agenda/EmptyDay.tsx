import { ChevronRight } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { durationLabel } from './AgendaDayList'
import { emptyDayModel, type EmptyDayRow } from './emptyDayModel'
import { spokenTime, spokenTimeRange } from '../../format/dates'
import { civilDateInZone, formatShortDate } from './format'

type Props = {
  day: string
  today: string
  now: number
  timezone: string
  availability: readonly AgendaProfessionalAvailability[] | undefined
  /** Profissionais escolhidas no filtro (vazio = todas). */
  professionalIds?: readonly string[]
  /** O próximo horário marcado depois deste dia, entre os dias já carregados. */
  next?: AgendaAppointmentItem | null
  onOpenDay?: (day: string) => void
}

/**
 * DEC-383: dia sem nenhum horário no Dia do celular. Sem boneco (revê a DEC-333 nesta parte):
 * a frase de sempre no topo, o que há de expediente e de tempo livre, quem atende e o próximo
 * horário, com a hora lida (DEC-379). Não tem «Agendar»: no celular o único é o do centro da barra (DEC-341).
 */
export function AgendaEmptyDay({ day, today, now, timezone, availability, professionalIds, next, onOpenDay }: Props) {
  const model = emptyDayModel(availability, day, today, now, professionalIds)
  const isToday = day === today
  const detail =
    model.state === 'closed'
      ? 'Sem expediente neste dia.'
      : model.state === 'open'
        ? model.freeMs > 0
          ? `${durationLabel(model.freeMs)} livres até às ${spokenTime(model.closesAt, timezone)}.`
          : isToday
            ? 'O expediente de hoje já acabou.'
            : 'Sem livres neste dia.'
        : null
  const nextDay = next ? civilDateInZone(next.startsAt, timezone) : null
  return (
    <div className="agenda-empty-day">
      <div className="agenda-empty-day-head">
        <p className="agenda-pager-empty">Nenhum horário neste dia.</p>
        {detail ? <p className="agenda-empty-day-line">{detail}</p> : null}
      </div>
      {model.state === 'open' ? (
        <section className="agenda-empty-day-card" aria-label="Quem atende">
          <h3 className="agenda-empty-day-label" aria-hidden>
            Quem atende
          </h3>
          <ul className="agenda-empty-day-rows">
            {model.rows.map((row) => (
              <li key={row.professionalId}>
                <span className="agenda-empty-day-row">
                  <span className="agenda-empty-day-name">{row.professionalName}</span>
                  <span className="agenda-empty-day-hours">{rowLabel(row, timezone)}</span>
                </span>
                <span className="agenda-empty-day-track" aria-hidden>
                  {row.segments.map((s, i) => (
                    <span
                      key={i}
                      className={`agenda-empty-day-seg agenda-empty-day-seg--${s.kind}`}
                      style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }}
                    />
                  ))}
                  {model.nowAt != null ? (
                    <span className="agenda-empty-day-now" style={{ '--now-at': model.nowAt } as CSSProperties} />
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {next && nextDay && onOpenDay ? (
        <button type="button" className="agenda-empty-day-card agenda-empty-day-next" onClick={() => onOpenDay(nextDay)}>
          <span className="agenda-empty-day-next-text">
            <span className="agenda-empty-day-label">Próximo horário</span>
            <span className="agenda-empty-day-next-when">
              {formatShortDate(nextDay, timezone)} · {spokenTime(next.startsAt, timezone)}
            </span>
            <span className="agenda-empty-day-line">
              {[next.contactLabel, next.serviceName, `com ${next.professionalName}`].filter(Boolean).join(' · ')}
            </span>
          </span>
          <ChevronRight aria-hidden size={20} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  )
}

function rowLabel(row: EmptyDayRow, timezone: string): string {
  if (row.opensAt == null || row.closesAt == null) return 'Não atende neste dia'
  const hours = spokenTimeRange(row.opensAt, row.closesAt, timezone)
  return row.freeMs > 0 ? `${hours} · ${durationLabel(row.freeMs)} livres` : `${hours} · sem livres`
}
