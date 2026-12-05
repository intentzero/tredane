import type { AgendaAppointmentItem, AgendaPendingPix, ScheduleHold } from '../../api'
import { durationLabel } from './AgendaDayList'
import { formatSlotTime } from './format'
import { AgendaDayList, type AgendaProfessional } from './AgendaDayList'
import { AgendaMiniMonth } from './AgendaMiniMonth'
import { initialsOf, shortName } from './dayList'

export type AgendaRoom = { id: string; name: string }

type Props = {
  date: string
  today: string
  timezone: string
  now: number
  professionals: AgendaProfessional[]
  rooms: AgendaRoom[]
  selectedPros: string[]
  selectedRooms: string[]
  countOf: (professionalId: string) => number
  /** Dias do mês visível com compromisso ou reserva por período. */
  monthMarks: ReadonlyMap<string, number>
  onViewMonth: (month: string) => void
  holds: ScheduleHold[]
  /** DEC-233 (3): horários de hoje já começados com presença por marcar. */
  needsYou?: AgendaAppointmentItem[]
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show') => void
  /** DEC-234: Pix de sinal por pagar com horário no dia; não reserva. */
  pendingPix?: AgendaPendingPix[]
  onOpenConversation?: (conversationId: string) => void
  onPickDate: (iso: string) => void
  onTogglePro: (id: string) => void
  onToggleRoom: (id: string) => void
  onClearFilters: () => void
  onOpen: (id: string) => void
  onOpenHold: (hold: ScheduleHold) => void
}

/**
 * Coluna de contexto da Agenda no desktop (≥ 1280 px, DEC-068; Agendar no cabeçalho, DEC-170): mês pequeno,
 * filtros por profissional e sala, «Precisa de você» (DEC-233) e as horas a definir. A grade fica na área de trabalho ao lado.
 */
export function AgendaContext({
  date,
  today,
  timezone,
  now,
  professionals,
  rooms,
  selectedPros,
  selectedRooms,
  countOf,
  monthMarks,
  onViewMonth,
  holds,
  needsYou = [],
  onSetAttendance,
  pendingPix = [],
  onOpenConversation,
  onPickDate,
  onTogglePro,
  onToggleRoom,
  onClearFilters,
  onOpen,
  onOpenHold,
}: Props) {
  const filtering = selectedPros.length > 0 || selectedRooms.length > 0
  const attendance = onSetAttendance ? needsYou : []
  const needsCount = attendance.length + pendingPix.length
  const proName = (id: string) => shortName(professionals.find((p) => p.id === id)?.name ?? '')
  return (
    <aside className="agenda-context" aria-label="Contexto da agenda">
      <AgendaMiniMonth
        date={date}
        today={today}
        timezone={timezone}
        marks={monthMarks}
        onPick={onPickDate}
        onViewMonth={onViewMonth}
      />

      {professionals.length > 1 ? (
        <section className="agenda-context-block" aria-labelledby="agenda-ctx-pros">
          <h2 id="agenda-ctx-pros" className="panel-legend">
            Profissionais
          </h2>
          <div className="agenda-context-chips" role="group" aria-label="Filtrar por profissional">
            {professionals.map((p) => {
              const on = selectedPros.includes(p.id)
              const n = countOf(p.id)
              return (
                <button
                  key={p.id}
                  type="button"
                  className="panel-chip"
                  aria-pressed={on}
                  aria-label={`${p.name}, ${n} ${n === 1 ? 'horário' : 'horários'}`}
                  onClick={() => onTogglePro(p.id)}
                >
                  <span className="agenda-context-initials" aria-hidden>
                    {initialsOf(p.name)}
                  </span>
                  {shortName(p.name)}
                  <span className="panel-chip-count">{n}</span>
                </button>
              )
            })}
          </div>
        </section>
      ) : null}

      {rooms.length > 1 ? (
        <section className="agenda-context-block" aria-labelledby="agenda-ctx-rooms">
          <h2 id="agenda-ctx-rooms" className="panel-legend">
            Salas
          </h2>
          <div className="agenda-context-chips" role="group" aria-label="Filtrar por sala">
            {rooms.map((r) => (
              <button
                key={r.id}
                type="button"
                className="panel-chip"
                aria-pressed={selectedRooms.includes(r.id)}
                onClick={() => onToggleRoom(r.id)}
              >
                {r.name}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {filtering ? (
        <button type="button" className="agenda-context-clear" onClick={onClearFilters}>
          Limpar filtros
        </button>
      ) : null}

      {needsCount > 0 ? (
        <section className="agenda-context-block agenda-needs" aria-labelledby="agenda-ctx-needs">
          <h2 id="agenda-ctx-needs" className="panel-legend">
            Precisa de você · {needsCount}
          </h2>
          <ul className="agenda-needs-list">
            {pendingPix.map((p) => {
              const at = formatSlotTime(p.startsAt, timezone)
              const pro = proName(p.professionalId)
              return (
                <li key={p.id} className="agenda-needs-item agenda-needs-item--pix">
                  <span className="agenda-needs-who agenda-needs-who--static">
                    <strong>{p.contactLabel}</strong> · aguarda Pix
                  </span>
                  <span className="agenda-needs-meta">
                    {at}
                    {pro ? ` com ${pro}` : ''}
                    {p.expiresAt != null ? ` · vence às ${formatSlotTime(p.expiresAt, timezone)}` : ''}
                  </span>
                  {p.conversationId && onOpenConversation ? (
                    <span className="agenda-needs-actions">
                      <button
                        type="button"
                        className="agenda-needs-open"
                        aria-label={`Abrir conversa: ${p.contactLabel}, Pix pendente às ${at}`}
                        onClick={() => onOpenConversation(p.conversationId!)}
                      >
                        Abrir conversa
                      </button>
                    </span>
                  ) : null}
                </li>
              )
            })}
            {attendance.map((a) => (
              <li key={a.id} className="agenda-needs-item">
                <button type="button" className="agenda-needs-who" onClick={() => onOpen(a.id)}>
                  <strong>{a.contactLabel || 'Sem nome'}</strong> · presença por marcar
                </button>
                <span className="agenda-needs-meta">
                  {formatSlotTime(a.startsAt, timezone)} com {shortName(a.professionalName)} · começou há{' '}
                  {durationLabel(Math.max(0, now - a.startsAt))}
                </span>
                <span className="agenda-needs-actions">
                  <button
                    type="button"
                    className="agenda-needs-yes"
                    aria-label={`Chegou: ${a.contactLabel || 'Sem nome'}, ${formatSlotTime(a.startsAt, timezone)}`}
                    onClick={() => onSetAttendance?.(a.id, 'arrived')}
                  >
                    Chegou
                  </button>
                  <button
                    type="button"
                    className="agenda-needs-no"
                    aria-label={`Não veio: ${a.contactLabel || 'Sem nome'}, ${formatSlotTime(a.startsAt, timezone)}`}
                    onClick={() => onSetAttendance?.(a.id, 'no_show')}
                  >
                    Não veio
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* A lista do dia saiu daqui (repetia a grade); ficam só as horas a definir, que a grade não mostra. */}
      {holds.length > 0 ? (
        <section className="agenda-context-day">
          <AgendaDayList
            entries={[]}
            holds={holds}
            professionals={professionals}
            timezone={timezone}
            now={now}
            onOpen={onOpen}
            onOpenHold={onOpenHold}
          />
        </section>
      ) : null}
    </aside>
  )
}
