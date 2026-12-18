import { Check } from 'lucide-react'
import type { AgendaAppointmentItem, AgendaWait, PanelApi, ScheduleHold } from '../../api'
import { NeedsYouList } from './NeedsYouList'
import { AgendaDayList, durationLabel, type AgendaProfessional } from './AgendaDayList'
import { AgendaMiniMonth } from './AgendaMiniMonth'
import { PROFESSIONAL_TONES, shortName } from './dayList'
import { formatSlotTime } from './format'
import { toneClass } from './tones'
import { AvatarMark } from '../../ui/AvatarMark'
import { ContactAvatarMark } from '../../ui/ContactPhoto'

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
  /** Horários do dia em cada sala (antes dos filtros). */
  roomCountOf?: (roomId: string) => number
  /** Dias do mês visível com compromisso ou reserva por período. */
  monthMarks: ReadonlyMap<string, number>
  onViewMonth: (month: string) => void
  holds: ScheduleHold[]
  /** DEC-372 (1): «Precisa de você», a mesma lista que o Início conta. */
  waits?: readonly AgendaWait[]
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show') => void
  onOpenConversation?: (conversationId: string) => void
  onPickDate: (iso: string) => void
  /** DEC-260: na Semana, os sete dias à vista (o mês pequeno marca-os). */
  visibleDays?: readonly string[]
  onTogglePro: (id: string) => void
  onToggleRoom: (id: string) => void
  onClearFilters: () => void
  onOpen: (id: string) => void
  onOpenHold: (hold: ScheduleHold) => void
  /** DEC-250: na semana, os dias com mais tempo livre daqui para a frente. */
  freeDays?: { date: string; label: string; free: string }[]
  /** DEC-249: a próxima marcação de hoje, em destaque no topo da coluna. */
  next?: AgendaAppointmentItem | null
  /** DEC-349: para a foto do contato no «Próxima». Sem eles, só as iniciais. */
  api?: PanelApi | null
  tenantId?: string
  /** DEC-249: com a cor por sala, o tom de cada sala (a lista de salas vira legenda). */
  roomTone?: (roomId: string) => number | null
}

/**
 * Coluna de contexto da Agenda no desktop (≥ 1280 px, DEC-068; Agendar no cabeçalho, DEC-170): mês pequeno,
 * filtros por profissional e sala, «Precisa de você» (DEC-235) e as horas a definir. A grade fica na área de trabalho ao lado.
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
  roomCountOf,
  monthMarks,
  onViewMonth,
  holds,
  waits = [],
  onSetAttendance,
  onOpenConversation,
  onPickDate,
  visibleDays,
  onTogglePro,
  onToggleRoom,
  onClearFilters,
  onOpen,
  onOpenHold,
  freeDays = [],
  next = null,
  api = null,
  tenantId,
  roomTone,
}: Props) {
  const needsCount = waits.length
  return (
    <aside className="agenda-context" aria-label="Contexto da agenda">
      <AgendaMiniMonth
        date={date}
        today={today}
        timezone={timezone}
        marks={monthMarks}
        onPick={onPickDate}
        onViewMonth={onViewMonth}
        range={visibleDays}
      />

      {next ? (
        <AgendaNextCard
          next={next}
          now={now}
          timezone={timezone}
          api={api}
          tenantId={tenantId}
          onOpen={onOpen}
          onOpenConversation={onOpenConversation}
        />
      ) : null}

      <AgendaFilters
        professionals={professionals}
        rooms={rooms}
        selectedPros={selectedPros}
        selectedRooms={selectedRooms}
        countOf={countOf}
        roomCountOf={roomCountOf}
        roomTone={roomTone}
        onTogglePro={onTogglePro}
        onToggleRoom={onToggleRoom}
        onClearFilters={onClearFilters}
      />

      {needsCount > 0 ? (
        <section className="agenda-context-block agenda-needs" aria-labelledby="agenda-ctx-needs">
          <h2 id="agenda-ctx-needs" className="agenda-context-label" tabIndex={-1}>
            Precisa de você · {needsCount}
          </h2>
          <NeedsYouList
            timezone={timezone}
            now={now}
            professionals={professionals}
            waits={waits}
            onSetAttendance={onSetAttendance}
            onOpenConversation={onOpenConversation}
            onOpen={onOpen}
          />
        </section>
      ) : null}

      {freeDays.length > 0 ? (
        <section className="agenda-context-block" aria-labelledby="agenda-ctx-free">
          <h2 id="agenda-ctx-free" className="agenda-context-label">
            Onde há mais vaga
          </h2>
          <ul className="agenda-freedays">
            {freeDays.map((d) => (
              <li key={d.date}>
                <button type="button" className="agenda-freeday" onClick={() => onPickDate(d.date)}>
                  <span>{d.label}</span>
                  <strong>{d.free}</strong>
                </button>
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

/**
 * Filtros por profissional e por sala: na coluna da Semana e, no Dia do desktop (DEC-372 (1)),
 * no «Filtrar» do cabeçalho.
 */
export function AgendaFilters({
  professionals,
  rooms,
  selectedPros,
  selectedRooms,
  countOf,
  roomCountOf,
  roomTone,
  onTogglePro,
  onToggleRoom,
  onClearFilters,
}: Pick<
  Props,
  | 'professionals'
  | 'rooms'
  | 'selectedPros'
  | 'selectedRooms'
  | 'countOf'
  | 'roomCountOf'
  | 'roomTone'
  | 'onTogglePro'
  | 'onToggleRoom'
  | 'onClearFilters'
>) {
  const filtering = selectedPros.length > 0 || selectedRooms.length > 0
  return (
    <>
    {professionals.length > 1 ? (
      <section className="agenda-context-block" aria-labelledby="agenda-ctx-pros">
        <h2 id="agenda-ctx-pros" className="agenda-context-label">
          Profissionais
        </h2>
        <div className="agenda-filter-list" role="group" aria-label="Filtrar por profissional">
          {professionals.map((p, i) => {
            const on = selectedPros.includes(p.id)
            const n = countOf(p.id)
            return (
              <button
                key={p.id}
                type="button"
                className={`agenda-filter-row ${toneClass(i % PROFESSIONAL_TONES)}`}
                aria-pressed={on}
                aria-label={`${p.name}, ${horarios(n)}`}
                onClick={() => onTogglePro(p.id)}
              >
                <span className="agenda-filter-avatar" aria-hidden>
                  <AvatarMark label={p.name} />
                </span>
                <span className="agenda-filter-name">{shortName(p.name)}</span>
                <span className="agenda-filter-count" aria-hidden>
                  {n}
                </span>
                <Check className="agenda-filter-check" aria-hidden size={16} strokeWidth={2.5} />
              </button>
            )
          })}
        </div>
      </section>
    ) : null}

    {rooms.length > 1 ? (
      <section className="agenda-context-block" aria-labelledby="agenda-ctx-rooms">
        <h2 id="agenda-ctx-rooms" className="agenda-context-label">
          Salas
        </h2>
        <div className="agenda-filter-list" role="group" aria-label="Filtrar por sala">
          {rooms.map((r) => {
            const n = roomCountOf?.(r.id)
            return (
              <button
                key={r.id}
                type="button"
                className="agenda-filter-row"
                aria-pressed={selectedRooms.includes(r.id)}
                aria-label={n == null ? r.name : `${r.name}, ${horarios(n)}`}
                onClick={() => onToggleRoom(r.id)}
              >
                {roomTone ? <span className={`agenda-room-dot ${toneClass(roomTone(r.id))}`} aria-hidden /> : null}
                <span className="agenda-filter-name">{r.name}</span>
                {n == null ? null : (
                  <span className="agenda-filter-count" aria-hidden>
                    {n}
                  </span>
                )}
                <Check className="agenda-filter-check" aria-hidden size={16} strokeWidth={2.5} />
              </button>
            )
          })}
        </div>
      </section>
    ) : null}

    {filtering ? (
      <button type="button" className="agenda-context-clear" onClick={onClearFilters}>
        Limpar filtros
      </button>
    ) : null}
    </>
  )
}

/** DEC-249: a próxima marcação de hoje — no topo da coluna da Semana e, no Dia do desktop, no lugar do horário aberto. */
export function AgendaNextCard({
  next,
  now,
  timezone,
  api = null,
  tenantId,
  onOpen,
  onOpenConversation,
}: {
  next: AgendaAppointmentItem
  now: number
  timezone: string
  api?: PanelApi | null
  tenantId?: string
  onOpen: (id: string) => void
  onOpenConversation?: (conversationId: string) => void
}) {
  return (
    <section className="agenda-next" aria-labelledby="agenda-ctx-next">
      <h2 id="agenda-ctx-next" className="agenda-next-kicker">
        Próxima · em {durationLabel(Math.max(60_000, next.startsAt - now))}
      </h2>
      <button type="button" className="agenda-next-main" onClick={() => onOpen(next.id)}>
        <span className="agenda-next-avatar" aria-hidden>
          {next.contactId && tenantId ? (
            <ContactAvatarMark
              api={api}
              tenantId={tenantId}
              contactId={next.contactId}
              photoId={next.contactPhotoId}
              label={next.contactLabel ?? '?'}
            />
          ) : (
            <AvatarMark label={next.contactLabel ?? '?'} />
          )}
        </span>
        <span className="agenda-next-text">
          <span className="agenda-next-name">{next.contactLabel ?? 'Sem nome'}</span>
          <span className="agenda-next-when">
            {formatSlotTime(next.startsAt, timezone)} – {formatSlotTime(next.endsAt, timezone)}
            {next.roomResourceName ? ` · ${next.roomResourceName}` : ''}
          </span>
          <span className="agenda-next-svc">{next.serviceName}</span>
        </span>
      </button>
      {next.conversationId && onOpenConversation ? (
        <button
          type="button"
          className="panel-btn-secondary panel-btn-compact agenda-next-chat"
          onClick={() => onOpenConversation(next.conversationId!)}
        >
          Abrir conversa
        </button>
      ) : null}
    </section>
  )
}

const horarios = (n: number) => `${n} ${n === 1 ? 'horário' : 'horários'}`
