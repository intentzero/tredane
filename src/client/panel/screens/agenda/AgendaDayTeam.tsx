import type { CSSProperties } from 'react'
import type { AgendaAppointmentItem, AgendaPendingPix, AgendaProfessionalAvailability } from '../../api'
import { attendancePending } from './AttendanceBar'
import { durationLabel, type AgendaProfessional } from './AgendaDayList'
import { layoutDay, minutesOfDay, visibleHours } from './dayGrid'
import { PROFESSIONAL_TONES, shortName } from './dayList'
import { formatSlotTime } from './format'
import { freeSlotsOfDay } from './freeSlots'
import { buildLane } from './lanes'
import { NewPill, useAgendaNewIds } from './Novelties'
import { PresenceDot, presenceMark } from './presence'

/** Largura de uma hora na linha do tempo; abaixo disso a grade rola para os lados. */
const HOUR_WIDTH = 80
/** Um bloco mais estreito que isto (≈ 30 min) mostra só a hora; o nome fica no rótulo. */
const NARROW_PCT = 4.2
const QUARTER = 15 * 60_000

type Props = {
  /** Linhas: as profissionais à vista (todas, ou as escolhidas). */
  professionals: AgendaProfessional[]
  /** Todas as ativas, para a cor de cada uma ser a mesma em qualquer vista. */
  allProfessionals: AgendaProfessional[]
  /** Marcações não canceladas do dia, já com os filtros. */
  items: AgendaAppointmentItem[]
  availability: AgendaProfessionalAvailability[] | undefined
  pendingPix: readonly AgendaPendingPix[] | undefined
  date: string
  timezone: string
  now: number
  isToday: boolean
  onOpen: (id: string) => void
  /** Tocar no nome mostra só essa profissional (a grade de horas dela). */
  onPickPro: (id: string) => void
  /** Ausente na vista só de leitura: sem «+». */
  onScheduleAt?: (startsAt: number, professionalId: string) => void
  highlightProfessionalId?: string | null
}

type Mark = { cls: 'todo' | 'yes' | 'no'; text: string }

function markOf(item: AgendaAppointmentItem, now: number): Mark | null {
  if (item.attendance === 'arrived') return { cls: 'yes', text: 'Chegou' }
  if (item.attendance === 'no_show') return { cls: 'no', text: 'Não veio' }
  if (attendancePending(item, now)) return { cls: 'todo', text: 'Marcar presença' }
  return null
}

/**
 * DEC-262 — Dia com uma linha por profissional (tablet e desktop, «Todas»): as horas correm
 * na horizontal, cada marcação é um bloco com a hora e o primeiro nome, o livre que ainda
 * serve leva um «+», e fora do expediente e bloqueios ficam em cinza liso com rótulo.
 * Escala com a equipa: cada profissional é uma linha, não uma coluna. O cliente só desenha
 * o que a API devolve; o conflito continua no servidor.
 */
export function AgendaDayTeam({
  professionals,
  allProfessionals,
  items,
  availability,
  pendingPix,
  date,
  timezone,
  now,
  isToday,
  onOpen,
  onPickPro,
  onScheduleAt,
  highlightProfessionalId = null,
}: Props) {
  const newIds = useAgendaNewIds()
  const ids = professionals.map((p) => p.id)
  const windows = (availability ?? [])
    .filter((p) => ids.includes(p.professionalId))
    .flatMap((p) =>
      p.days
        .filter((d) => d.date === date && d.openMinutes > 0)
        .flatMap((d) => d.windows.map((w, i) => ({ id: `${p.professionalId}:${i}`, ...w }))),
    )
  const range = visibleHours([...items, ...windows], timezone)
  const span = (range.endHour - range.startHour) * 60
  const hours = Array.from({ length: range.endHour - range.startHour }, (_, i) => range.startHour + i)
  const pct = (min: number) => Math.min(100, Math.max(0, ((min - range.startHour * 60) / span) * 100))
  const endMin = (startsAt: number, endsAt: number) => {
    const b = minutesOfDay(endsAt, timezone)
    return b <= minutesOfDay(startsAt, timezone) ? 24 * 60 : b
  }
  const place = (startsAt: number, endsAt: number) => {
    const left = pct(minutesOfDay(startsAt, timezone))
    return { left, width: pct(endMin(startsAt, endsAt)) - left }
  }
  const nowMin = minutesOfDay(now, timezone)
  const nowPct = isToday && nowMin >= range.startHour * 60 && nowMin <= range.endHour * 60 ? pct(nowMin) : null
  const toneOf = (id: string) => Math.max(0, allProfessionals.findIndex((p) => p.id === id)) % PROFESSIONAL_TONES
  // Hoje, o livre começa no próximo quarto de hora: o «+» nunca marca no passado.
  const from = isToday ? Math.ceil(now / QUARTER) * QUARTER : 0
  const free = onScheduleAt
    ? freeSlotsOfDay(availability, date, ids, pendingPix)
        .map((f) => (f.startsAt < from ? { ...f, startsAt: from } : f))
        .filter((f) => f.endsAt - f.startsAt >= QUARTER)
    : []
  const style = {
    ['--dteam-min' as string]: `${hours.length * HOUR_WIDTH}px`,
    ['--dteam-hours' as string]: String(hours.length),
  } as CSSProperties

  return (
    <div className="agenda-dteam" style={style} role="region" aria-label="Agenda do dia, uma linha por profissional" tabIndex={0}>
      <div className="agenda-dteam-inner">
        <div className="agenda-dteam-ruler" aria-hidden>
          <span className="agenda-dteam-corner" />
          <span className="agenda-dteam-scale">
            {hours.map((h) => (
              <span key={h} className="agenda-dteam-hour" style={{ left: `${pct(h * 60)}%` }}>
                {String(h).padStart(2, '0')}:00
              </span>
            ))}
            {nowPct != null ? (
              <span className="agenda-dteam-now-pill" style={{ left: `${nowPct}%` }}>
                {formatSlotTime(now, timezone)}
              </span>
            ) : null}
          </span>
        </div>

        {professionals.map((p) => {
          const own = items.filter((a) => a.professionalId === p.id)
          const lane = buildLane(p.id, own, availability, date, timezone, range, now, isToday)
          const day = availability?.find((a) => a.professionalId === p.id)?.days.find((d) => d.date === date)
          const blocks = (day?.blocks ?? []).map((b) => ({ id: b.id, ...place(b.startsAt, b.endsAt) }))
          const placed = layoutDay(own, timezone, range.startHour)
          const mine = free.filter((f) => f.professionalId === p.id)
          const freeMs = mine.reduce((sum, f) => sum + (f.endsAt - f.startsAt), 0)
          const status =
            day && day.openMinutes <= 0 && own.length === 0
              ? 'Folga'
              : !onScheduleAt
                ? `${own.length} ${own.length === 1 ? 'horário' : 'horários'}`
                : freeMs > 0
                  ? `${durationLabel(freeMs)} livres`
                  : 'Sem livres'
          return (
            <section
              key={p.id}
              className={`agenda-dteam-row agenda-card--tone-${toneOf(p.id)}${p.id === highlightProfessionalId ? ' is-self' : ''}`}
              aria-label={`${p.name}, ${own.length} ${own.length === 1 ? 'horário' : 'horários'}, ${status}`}
            >
              <button type="button" className="agenda-dteam-name" aria-label={`Ver só ${p.name}`} onClick={() => onPickPro(p.id)}>
                <span className="agenda-dteam-name-line">
                  <span className="agenda-dteam-dot" aria-hidden />
                  {shortName(p.name)}
                </span>
                <span className="agenda-dteam-status">{status}</span>
              </button>
              <div className="agenda-dteam-track" role="list" aria-label={`Horários de ${p.name}`}>
                {/* DEC-260: o que já passou de hoje fica em cinza liso até «agora». */}
                {nowPct != null ? <span className="agenda-dteam-past" style={{ width: `${nowPct}%` }} aria-hidden /> : null}
                {lane.off.map((s, k) => (
                  <span key={`o${k}`} className="agenda-dteam-off" style={{ left: `${s.left}%`, width: `${s.width}%` }} aria-hidden>
                    {s.width >= 8 ? (day && day.openMinutes <= 0 ? 'Folga' : s.left === 0 ? '' : 'Fora do expediente') : ''}
                  </span>
                ))}
                {blocks.map((b) =>
                  b.width > 0 ? (
                    <span key={b.id} className="agenda-dteam-off" style={{ left: `${b.left}%`, width: `${b.width}%` }} aria-hidden>
                      {b.width >= 8 ? 'Bloqueado' : ''}
                    </span>
                  ) : null,
                )}
                {mine.map((f) => {
                  const at = place(f.startsAt, f.endsAt)
                  const time = formatSlotTime(f.startsAt, timezone)
                  const pix = f.pendingPixAt != null ? `, Pix pendente às ${formatSlotTime(f.pendingPixAt, timezone)}` : ''
                  return (
                    <button
                      key={f.key}
                      type="button"
                      role="listitem"
                      className={`agenda-dteam-free${pix ? ' agenda-dteam-free--pix' : ''}`}
                      style={{ left: `${at.left}%`, width: `${at.width}%` }}
                      aria-label={`Livre ${time}–${formatSlotTime(f.endsAt, timezone)}, ${durationLabel(f.endsAt - f.startsAt)}, ${p.name}${pix}. Marcar nesse horário`}
                      onClick={() => onScheduleAt?.(f.startsAt, p.id)}
                    >
                      + {time}
                    </button>
                  )
                })}
                {placed.map(({ item, lane: row, lanes }) => {
                  const at = place(item.startsAt, item.endsAt)
                  const mark = markOf(item, now)
                  const presence =
                    item.status === 'confirmed' && item.attendance == null
                      ? presenceMark(item.presence, { startsAt: item.startsAt, timezone, now })
                      : null
                  const start = formatSlotTime(item.startsAt, timezone)
                  const name = item.contactLabel ?? 'Sem nome'
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      className={`agenda-dteam-block${item.endsAt <= now ? ' agenda-dteam-block--past' : ''}${at.width < NARROW_PCT ? ' agenda-dteam-block--narrow' : ''}`}
                      style={{
                        left: `${at.left}%`,
                        width: `${at.width}%`,
                        top: `calc(var(--space-1) + (100% - 2 * var(--space-1)) * ${row / lanes})`,
                        height: `calc((100% - 2 * var(--space-1)) / ${lanes})`,
                      }}
                      aria-label={`${start}, ${name}, ${item.serviceName}${item.roomResourceName ? `, ${item.roomResourceName}` : ''}, com ${item.professionalName}${mark ? `, ${mark.text}` : ''}${newIds.has(item.id) ? ', novo' : ''}`}
                      onClick={() => onOpen(item.id)}
                    >
                      <strong>{start}</strong>
                      <span className="agenda-dteam-block-name">{shortName(name)}</span>
                      <NewPill id={item.id} />
                      {presence ? <PresenceDot mark={presence} /> : null}
                      {mark ? <span className={`agenda-dteam-mark agenda-dteam-mark--${mark.cls}`} aria-hidden /> : null}
                    </button>
                  )
                })}
                {nowPct != null ? <span className="agenda-dteam-now" style={{ left: `${nowPct}%` }} aria-hidden /> : null}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
