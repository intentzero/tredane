import { useState, type MouseEvent } from 'react'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { attendancePending } from './AttendanceBar'
import { durationLabel, type AgendaProfessional } from './AgendaDayList'
import { attendanceSummary } from './AgendaWeekCards'
import { layoutDay, minutesOfDay } from './dayGrid'
import type { LaneRange } from './lanes'
import { PROFESSIONAL_TONES, shortName } from './dayList'
import { formatDayLabel, formatLongDate, formatSlotTime } from './format'
import { freeMsOfDay, isClosedDay } from './freeSlots'
import { PresenceDot, presenceMark } from './presence'
import { toneClass } from './tones'
import { NewPill, useAgendaNewIds } from './Novelties'

/** Mais alta que a grade do dia (64): na semana a coluna é estreita e o bloco leva nome e estado. */
export const WEEK_HOUR_HEIGHT = 72
/** O «+ Marcar» ao passar o rato salta de meia em meia hora. */
const SNAP_MIN = 30

type Props = {
  weekDays: string[]
  today: string
  timezone: string
  now: number
  /** Marcações não canceladas por dia, já com os filtros. */
  byDay: ReadonlyMap<string, AgendaAppointmentItem[]>
  availability: AgendaProfessionalAvailability[] | undefined
  professionals: AgendaProfessional[]
  /** Profissionais escolhidas; vazio = todas. */
  selected: readonly string[]
  range: LaneRange
  onOpen: (id: string) => void
  onOpenDay: (day: string) => void
  /** Ausente na vista só de leitura: a grade não oferece «+ Marcar». */
  onScheduleAt?: (day: string, time: string) => void
  /** DEC-249: tom de cada bloco (sala ou profissional); sem isto, o da profissional. */
  toneOfItem?: (item: AgendaAppointmentItem) => number | null
}

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

type Band = { top: number; height: number; label: string }

type Phase = 'past' | 'today' | 'future'
const PHASE_LABEL: Record<Phase, string> = { past: 'Já passou', today: 'Hoje', future: 'Próximos dias' }

/** DEC-260: dias seguidos com a mesma fase (passou, hoje, a seguir) para a faixa por cima das colunas. */
export function weekPhases(weekDays: readonly string[], today: string): Array<{ phase: Phase; span: number }> {
  const out: Array<{ phase: Phase; span: number }> = []
  for (const day of weekDays) {
    const phase: Phase = day < today ? 'past' : day === today ? 'today' : 'future'
    const last = out[out.length - 1]
    if (last && last.phase === phase) last.span += 1
    else out.push({ phase, span: 1 })
  }
  return out
}

/**
 * DEC-250 — semana em grade (tablet e desktop; revê `desktop/AgendaSemana`): uma coluna por dia,
 * blocos na cor da profissional, cabeçalho do dia com marcações, tempo livre e ocupação,
 * fora do expediente e bloqueio da clínica em hachura com rótulo, passado esbatido e
 * dia fechado numa coluna estreita. O cliente só desenha o que a API devolve.
 */
export function AgendaWeekGrid({
  weekDays,
  today,
  timezone,
  now,
  byDay,
  availability,
  professionals,
  selected,
  range,
  onOpen,
  onOpenDay,
  onScheduleAt,
  toneOfItem,
}: Props) {
  const [ghost, setGhost] = useState<{ day: string; min: number } | null>(null)
  const newIds = useAgendaNewIds()
  const { startHour, endHour } = range
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)
  const height = hours.length * WEEK_HOUR_HEIGHT
  const px = (min: number) => ((min - startHour * 60) / 60) * WEEK_HOUR_HEIGHT
  const clamp = (min: number) => Math.min(endHour * 60, Math.max(startHour * 60, min))
  const toneOf = (id: string) => Math.max(0, professionals.findIndex((p) => p.id === id)) % PROFESSIONAL_TONES
  const pros = (availability ?? []).filter((p) => selected.length === 0 || selected.includes(p.professionalId))
  const nowMin = minutesOfDay(now, timezone)

  const closed = (day: string) => (byDay.get(day)?.length ?? 0) === 0 && isClosedDay(availability, day, selected) === true

  /**
   * Hachura do dia: fora do expediente de todas as escolhidas e bloqueios da clínica.
   * DEC-260: só do que ainda vem — o passado fica liso e, hoje, a hachura começa em «agora».
   */
  const bandsOf = (day: string): Band[] => {
    if (day < today) return []
    const from = day === today ? px(clamp(nowMin)) : 0
    return rawBandsOf(day)
      .map((b) => {
        const top = Math.max(b.top, from)
        return { ...b, top, height: b.top + b.height - top }
      })
      .filter((b) => b.height > 0)
  }

  const rawBandsOf = (day: string): Band[] => {
    const days = pros.map((p) => p.days.find((d) => d.date === day)).filter((d) => d != null)
    if (days.length === 0) return []
    const open = days
      .flatMap((d) => (d.openMinutes > 0 ? d.windows : []))
      .map((w) => {
        const a = minutesOfDay(w.startsAt, timezone)
        let b = minutesOfDay(w.endsAt, timezone)
        if (b <= a) b = 24 * 60
        return [clamp(a), clamp(b)] as const
      })
      .sort((x, y) => x[0] - y[0])
    const out: Band[] = []
    let cursor = startHour * 60
    for (const [a, b] of open) {
      if (a > cursor) out.push({ top: px(cursor), height: px(a) - px(cursor), label: cursor === startHour * 60 ? '' : 'Fora do expediente' })
      cursor = Math.max(cursor, b)
    }
    if (cursor < endHour * 60) {
      out.push({
        top: px(cursor),
        height: px(endHour * 60) - px(cursor),
        label: open.length === 0 ? 'Fechado' : `Fecha às ${hhmm(cursor)}`,
      })
    }
    const seen = new Set<string>()
    for (const d of days) {
      for (const b of d.blocks) {
        if (b.scope !== 'clinic' || seen.has(b.id)) continue
        seen.add(b.id)
        const a = clamp(minutesOfDay(b.startsAt, timezone))
        let e = minutesOfDay(b.endsAt, timezone)
        if (e <= minutesOfDay(b.startsAt, timezone)) e = 24 * 60
        e = clamp(e)
        if (e > a) out.push({ top: px(a), height: px(e) - px(a), label: 'Bloqueado' })
      }
    }
    return out
  }

  /** Quem está livre nesse início (até 2 nomes), para o «+ Marcar». */
  const freeNames = (day: string, min: number): string => {
    const names: string[] = []
    for (const p of pros) {
      const free = p.days.find((d) => d.date === day)?.free ?? []
      if (free.some((f) => minutesOfDay(f.startsAt, timezone) <= min && (minutesOfDay(f.endsAt, timezone) || 24 * 60) > min)) {
        names.push(shortName(p.professionalName))
      }
    }
    if (names.length === 0) return ''
    if (names.length > 2) return `${names.length} livres`
    return `${names.join(' e ')} ${names.length === 1 ? 'livre' : 'livres'}`
  }

  const minAt = (e: MouseEvent<HTMLDivElement>) => {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top
    const raw = startHour * 60 + (y / WEEK_HOUR_HEIGHT) * 60
    return Math.min(endHour * 60 - SNAP_MIN, Math.max(startHour * 60, Math.floor(raw / SNAP_MIN) * SNAP_MIN))
  }
  const canSchedule = (day: string, min: number) =>
    !!onScheduleAt && (day > today || (day === today && min + SNAP_MIN > nowMin))

  const template = `var(--agenda-gutter) ${weekDays.map((d) => (closed(d) ? '44px' : 'minmax(0, 1fr)')).join(' ')}`
  const showNow = weekDays.includes(today) && nowMin >= startHour * 60 && nowMin <= endHour * 60
  const phases = weekPhases(weekDays, today)

  return (
    <div className="agenda-wgrid-scroll">
      <div className="agenda-wgrid">
        {/* DEC-260: o mesmo que as cores dizem, em palavras (a cor nunca é o único sinal). */}
        <div className="agenda-wgrid-phases" style={{ gridTemplateColumns: template }} aria-hidden>
          <span className="agenda-wgrid-phase agenda-wgrid-phase--gutter" />
          {phases.map((p, i) => (
            <span key={i} className={`agenda-wgrid-phase agenda-wgrid-phase--${p.phase}`} style={{ gridColumn: `span ${p.span}` }}>
              {p.phase === 'today' ? <span className="agenda-wgrid-phase-dot" /> : null}
              {PHASE_LABEL[p.phase]}
            </span>
          ))}
        </div>
        <div className="agenda-wgrid-heads" style={{ gridTemplateColumns: template }}>
          <span />
          {weekDays.map((day) => {
            const label = formatDayLabel(day, timezone)
            const items = byDay.get(day) ?? []
            const isToday = day === today
            if (closed(day)) {
              return (
                <span key={day} className="agenda-wgrid-head agenda-wgrid-head--closed" aria-label={`${formatLongDate(day, timezone)}, fechado`}>
                  {label.weekday}
                </span>
              )
            }
            const free = freeMsOfDay(availability, day, selected)
            const n = items.length
            const line1 = n === 0 ? 'Nenhum horário' : `${n} ${n === 1 ? 'horário' : 'horários'}`
            const line2 = day < today ? attendanceSummary(items) : free > 0 ? `${durationLabel(free)} livres` : 'Sem livres'
            const open = pros.reduce((sum, p) => sum + (p.days.find((d) => d.date === day)?.openMinutes ?? 0), 0)
            return (
              <button
                key={day}
                type="button"
                className={`agenda-wgrid-head${isToday ? ' agenda-wgrid-head--today' : ''}${day < today ? ' agenda-wgrid-head--past' : ''}`}
                aria-label={`${formatLongDate(day, timezone)}${isToday ? ', hoje' : ''}, ${line1}${line2 ? `, ${line2}` : ''}. Abrir o dia`}
                aria-current={isToday ? 'date' : undefined}
                onClick={() => onOpenDay(day)}
              >
                <span className="agenda-wgrid-head-day">
                  <span className="agenda-wgrid-head-wd">{label.weekday}</span>
                  <span className="agenda-wgrid-head-n">{label.day}</span>
                  {isToday ? <span className="agenda-wgrid-head-today">Hoje</span> : null}
                </span>
                <span className="agenda-wgrid-head-count">{line1}</span>
                <span className="agenda-wgrid-head-free">{line2 || ' '}</span>
                <span className="agenda-wgrid-occ" aria-hidden>
                  {open > 0
                    ? pros.map((p) => {
                        const busy = p.days.find((d) => d.date === day)?.busyMinutes ?? 0
                        return busy > 0 ? (
                          <span
                            key={p.professionalId}
                            className={`agenda-card--tone-${toneOf(p.professionalId)}`}
                            style={{ width: `${Math.min(100, (busy / open) * 100)}%` }}
                          />
                        ) : null
                      })
                    : null}
                </span>
              </button>
            )
          })}
        </div>

        <div className="agenda-wgrid-body" style={{ gridTemplateColumns: template, height, ['--wgrid-hour' as string]: `${WEEK_HOUR_HEIGHT}px` }}>
          <div className="agenda-wgrid-gutter" aria-hidden>
            {hours.map((h, i) => (
              <span key={h} className="agenda-wgrid-hour" style={{ top: i * WEEK_HOUR_HEIGHT }}>
                {String(h).padStart(2, '0')}:00
              </span>
            ))}
            {showNow ? (
              <span className="agenda-wgrid-now-pill" style={{ top: px(nowMin) }}>
                {formatSlotTime(now, timezone)}
              </span>
            ) : null}
          </div>
          {weekDays.map((day) => {
            if (closed(day)) {
              return (
                <div key={day} className="agenda-wgrid-col agenda-wgrid-col--closed" aria-hidden>
                  <span>Fechado</span>
                </div>
              )
            }
            const items = byDay.get(day) ?? []
            const placed = layoutDay(items, timezone, startHour, WEEK_HOUR_HEIGHT)
            const g = ghost?.day === day ? ghost : null
            return (
              <div
                key={day}
                role="list"
                aria-label={`Horários de ${formatLongDate(day, timezone)}`}
                className={`agenda-wgrid-col${day === today ? ' agenda-wgrid-col--today' : ''}${day < today ? ' agenda-wgrid-col--past' : ''}`}
                onMouseMove={(e) => {
                  if (e.target !== e.currentTarget) return setGhost(null)
                  const min = minAt(e)
                  setGhost(canSchedule(day, min) ? { day, min } : null)
                }}
                onMouseLeave={() => setGhost(null)}
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return
                  const min = minAt(e)
                  if (canSchedule(day, min)) onScheduleAt?.(day, hhmm(min))
                }}
              >
                {day === today && nowMin > startHour * 60 ? (
                  <span className="agenda-wgrid-elapsed" style={{ height: px(clamp(nowMin)) }} aria-hidden />
                ) : null}
                {bandsOf(day).map((b, k) => (
                  <span key={k} className="agenda-wgrid-band" style={{ top: b.top, height: b.height }}>
                    {b.height >= 24 ? b.label : ''}
                  </span>
                ))}
                {day === today && showNow ? <span className="agenda-wgrid-now" style={{ top: px(nowMin) }} aria-hidden /> : null}
                {g ? (
                  <span className="agenda-wgrid-ghost" style={{ top: px(g.min), height: WEEK_HOUR_HEIGHT - 2 }} aria-hidden>
                    <strong>+ Marcar {hhmm(g.min)}</strong>
                    <span>{freeNames(day, g.min)}</span>
                  </span>
                ) : null}
                {placed.map(({ item, top, height: h, lane, lanes }) => {
                  const pending = attendancePending(item, now)
                  const tag =
                    item.attendance === 'arrived'
                      ? { cls: 'yes', text: 'Chegou' }
                      : item.attendance === 'no_show'
                        ? { cls: 'no', text: 'Não veio' }
                        : pending
                          ? { cls: 'todo', text: 'Marcar presença' }
                          : null
                  const presence =
                    item.status === 'confirmed' && item.attendance == null
                      ? presenceMark(item.presence, { startsAt: item.startsAt, timezone, now })
                      : null
                  const start = formatSlotTime(item.startsAt, timezone)
                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      className="agenda-wblock-wrap"
                      style={{
                        top: top + 2,
                        height: h - 4,
                        left: `calc(${(lane / lanes) * 100}% + 4px)`,
                        width: `calc(${100 / lanes}% - 8px)`,
                      }}
                    >
                      <button
                        type="button"
                        className={`agenda-wblock ${toneOfItem ? toneClass(toneOfItem(item)) : `agenda-card--tone-${toneOf(item.professionalId)}`}${item.endsAt <= now ? ' agenda-wblock--past' : ''}`}
                        aria-label={`${start}, ${item.contactLabel ?? 'Sem nome'}, ${item.serviceName}${item.roomResourceName ? `, ${item.roomResourceName}` : ''}, com ${item.professionalName}${tag ? `, ${tag.text}` : ''}${newIds.has(item.id) ? ', novo' : ''}`}
                        onClick={() => onOpen(item.id)}
                      >
                        <span className="agenda-wblock-title">
                          <strong>{start}</strong>
                          <span>{item.contactLabel ?? 'Sem nome'}</span>
                          <NewPill id={item.id} />
                          {presence ? <PresenceDot mark={presence} /> : null}
                        </span>
                        {(tag ? h >= 96 : h >= 60) ? (
                          <span className="agenda-wblock-svc" aria-hidden>
                            {item.serviceName}
                          </span>
                        ) : null}
                        {tag ? <span className={`agenda-wblock-tag agenda-wblock-tag--${tag.cls}`}>{tag.text}</span> : null}
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
