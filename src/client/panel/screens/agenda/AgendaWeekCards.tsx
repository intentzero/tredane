import { ChevronDown, Plus } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { durationLabel, type AgendaProfessional } from './AgendaDayList'
import { LaneTrack } from './LaneTrack'
import { laneNameWidth, PROFESSIONAL_TONES, shortName } from './dayList'
import { formatDayLabel, formatLongDate, formatSlotTime } from './format'
import { freeMsOfDay, isClosedDay } from './freeSlots'
import { buildLane, type LaneRange } from './lanes'
import { PresenceChip, presenceMark } from './presence'
import { NewPill } from './Novelties'

type Props = {
  weekDays: string[]
  today: string
  timezone: string
  now: number
  /** Marcações não canceladas por dia, já com o filtro de profissional. */
  byDay: ReadonlyMap<string, AgendaAppointmentItem[]>
  availability: AgendaProfessionalAvailability[] | undefined
  professionals: AgendaProfessional[]
  /** Profissional escolhida (uma de cada vez, DEC-235); vazio = todas. */
  selected: readonly string[]
  range: LaneRange
  /** «2 precisam de você», só no cartão de hoje; vazio = sem selo. */
  needsLabel?: string
  onPickPro?: (id: string | null) => void
  onOpenDay: (day: string) => void
  onOpenAppointment: (id: string) => void
  /** Ausente na vista só de leitura. */
  onSchedule?: (day: string) => void
}

function countLabel(n: number): string {
  return n === 0 ? 'Nenhum horário' : `${n} ${n === 1 ? 'horário' : 'horários'}`
}

/** «4 chegaram · 1 não veio» de um dia que já passou. */
export function attendanceSummary(items: readonly AgendaAppointmentItem[]): string {
  const arrived = items.filter((a) => a.attendance === 'arrived').length
  const noShow = items.filter((a) => a.attendance === 'no_show').length
  const parts: string[] = []
  if (arrived > 0) parts.push(`${arrived} ${arrived === 1 ? 'chegou' : 'chegaram'}`)
  if (noShow > 0) parts.push(`${noShow} não ${noShow === 1 ? 'veio' : 'vieram'}`)
  return parts.join(' · ')
}

/**
 * DEC-250 — semana no celular (revê M-57): os dias que já passaram numa linha cada,
 * hoje aberto com a barra do expediente de cada profissional (a mesma do Dia, DEC-235),
 * os dias seguintes com tempo livre em horas e «+ Marcar», e o dia fechado numa linha.
 */
export function AgendaWeekCards({
  weekDays,
  today,
  timezone,
  now,
  byDay,
  availability,
  professionals,
  selected,
  range,
  needsLabel = '',
  onPickPro,
  onOpenDay,
  onOpenAppointment,
  onSchedule,
}: Props) {
  const [openDay, setOpenDay] = useState<string | null>(null)
  const shownPros = selected.length > 0 ? professionals.filter((p) => selected.includes(p.id)) : professionals
  const toneOf = (id: string) => Math.max(0, professionals.findIndex((p) => p.id === id)) % PROFESSIONAL_TONES
  const past = weekDays.filter((d) => d < today)
  const rest = weekDays.filter((d) => d >= today)

  const bars = (day: string, items: AgendaAppointmentItem[]) =>
    availability && shownPros.length > 0 ? (
      <ul
        className="agenda-wk-bars"
        aria-label="Expediente por profissional"
        style={{ '--lane-name-w': laneNameWidth(shownPros.map((p) => p.name)) } as CSSProperties}
      >
        {shownPros.map((p) => {
          const lane = buildLane(p.id, items, availability, day, timezone, range, now, day === today)
          const free = freeMsOfDay(availability, day, [p.id])
          const side = lane.status === 'fechado' ? 'folga' : free > 0 ? durationLabel(free) : 'sem livres'
          return (
            <li
              key={p.id}
              className={`agenda-wk-bar agenda-card--tone-${toneOf(p.id)}`}
              role="img"
              aria-label={`${shortName(p.name)}: ${lane.status === 'fechado' ? 'não atende' : free > 0 ? `${side} livres` : side}`}
            >
              <span className="agenda-wk-bar-name" aria-hidden>{shortName(p.name)}</span>
              <LaneTrack lane={lane} />
              <span className="agenda-wk-bar-free" aria-hidden>{side}</span>
            </li>
          )
        })}
      </ul>
    ) : null

  const list = (day: string, items: AgendaAppointmentItem[]) => (
    <ul className="agenda-wk-list">
      {items.map((apt) => {
        const live = day === today && apt.status === 'confirmed' && apt.startsAt <= now && apt.endsAt > now
        const presence =
          apt.status === 'confirmed' && apt.attendance == null
            ? presenceMark(apt.presence, { startsAt: apt.startsAt, timezone, now })
            : null
        return (
          <li key={apt.id}>
            <button type="button" className="agenda-wk-apt" onClick={() => onOpenAppointment(apt.id)}>
              <span className="agenda-wk-apt-time">{formatSlotTime(apt.startsAt, timezone)}</span>
              <span className={`agenda-wk-dot agenda-card--tone-${toneOf(apt.professionalId)}`} aria-hidden />
              <span className="agenda-wk-apt-main">
                <strong>{apt.contactLabel || 'Sem nome'}</strong>
                <NewPill id={apt.id} /> · {apt.serviceName}
                <span className="panel-sr-only"> · {apt.professionalName}</span>
                {presence ? <PresenceChip mark={presence} /> : null}
              </span>
              {live ? <span className="agenda-card-chip agenda-card-chip--now">Agora</span> : null}
              {apt.attendance === 'arrived' ? <span className="agenda-wk-att agenda-wk-att--yes">Chegou</span> : null}
              {apt.attendance === 'no_show' ? <span className="agenda-wk-att agenda-wk-att--no">Não veio</span> : null}
            </button>
          </li>
        )
      })}
    </ul>
  )

  return (
    <div className="agenda-wk">
      {onPickPro && professionals.length > 1 ? (
        <div className="agenda-wk-filter" role="group" aria-label="Filtrar por profissional">
          <button type="button" className="panel-chip" aria-pressed={selected.length === 0} onClick={() => onPickPro(null)}>
            Todas
          </button>
          {professionals.map((p) => (
            <button
              key={p.id}
              type="button"
              className="panel-chip"
              aria-pressed={selected.length === 1 && selected[0] === p.id}
              onClick={() => onPickPro(selected.length === 1 && selected[0] === p.id ? null : p.id)}
            >
              <span className={`agenda-wk-dot agenda-card--tone-${toneOf(p.id)}`} aria-hidden />
              {shortName(p.name)}
            </button>
          ))}
        </div>
      ) : null}

      {past.length > 0 ? (
        <ul className="agenda-wk-past" aria-label="Dias que já passaram">
          {past.map((day) => {
            const label = formatDayLabel(day, timezone)
            const items = byDay.get(day) ?? []
            const att = attendanceSummary(items)
            return (
              <li key={day}>
                <button
                  type="button"
                  className="agenda-wk-past-row"
                  aria-label={`${formatLongDate(day, timezone)}, ${countLabel(items.length)}${att ? `, ${att}` : ''}. Abrir o dia`}
                  onClick={() => onOpenDay(day)}
                >
                  <span className="agenda-wk-past-day">
                    {label.weekday} {label.day}
                  </span>
                  <span className="agenda-wk-past-n">{countLabel(items.length)}</span>
                  {att ? <span className="agenda-wk-past-att">{att}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}

      {rest.map((day) => {
        const label = formatDayLabel(day, timezone)
        const items = byDay.get(day) ?? []
        const n = items.length
        const isToday = day === today
        const free = freeMsOfDay(availability, day, selected)
        if (n === 0 && isClosedDay(availability, day, selected) === true) {
          return (
            <p key={day} className="agenda-wk-closed">
              <span className="agenda-wk-past-day">
                {label.weekday} {label.day}
              </span>
              {selected.length > 0 ? 'Não atende' : 'Clínica fechada'}
            </p>
          )
        }
        const open = isToday ? openDay !== '' : openDay === day
        const panelId = `agenda-week-${day}`
        const freeLine = free > 0 ? `${durationLabel(free)} livres${isToday ? ' a partir de agora' : ''}` : isToday ? 'Sem livres daqui para a frente' : 'Sem livres'
        return (
          <section key={day} className={`agenda-week-card${isToday ? ' agenda-week-card--today' : ''}`} aria-label={formatLongDate(day, timezone)}>
            <div className="agenda-wk-head">
              <button
                type="button"
                className="agenda-week-card-head"
                aria-expanded={n > 0 ? open : undefined}
                aria-controls={n > 0 ? panelId : undefined}
                disabled={n === 0}
                onClick={() => setOpenDay(open ? '' : day)}
              >
                <span className="agenda-week-card-date" aria-hidden>
                  <span className="agenda-week-card-wd">{label.weekday}</span>
                  <span className="agenda-week-card-n">{label.day}</span>
                </span>
                <span className="agenda-week-card-title">
                  {isToday ? 'Hoje · ' : ''}
                  {countLabel(n)}
                  <span className="agenda-wk-sub">{freeLine}</span>
                </span>
                {n > 0 ? <ChevronDown aria-hidden size={18} className="agenda-week-card-chev" /> : null}
              </button>
              {!isToday && onSchedule ? (
                <button
                  type="button"
                  className="agenda-wk-add"
                  aria-label={`Marcar em ${formatLongDate(day, timezone)}`}
                  onClick={() => onSchedule(day)}
                >
                  <Plus aria-hidden size={16} strokeWidth={2} />
                  Marcar
                </button>
              ) : null}
            </div>
            {isToday && needsLabel ? <p className="agenda-wk-needs">{needsLabel}</p> : null}
            {bars(day, items)}
            {open && n > 0 ? (
              <div id={panelId} className="agenda-week-card-body">
                {list(day, items)}
              </div>
            ) : null}
            {isToday || (open && n > 0) ? (
              <div className="agenda-wk-actions">
                <button type="button" className="agenda-week-card-open" onClick={() => onOpenDay(day)}>
                  Abrir o dia
                </button>
                {isToday && onSchedule ? (
                  <button type="button" className="agenda-wk-today-add" onClick={() => onSchedule(day)}>
                    <Plus aria-hidden size={18} strokeWidth={2} />
                    Agendar hoje
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
