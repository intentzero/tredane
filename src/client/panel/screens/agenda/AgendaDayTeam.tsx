import { isAgendarGhost } from './agendarGhost'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { AgendaAppointmentItem, AgendaPendingPix, AgendaProfessionalAvailability } from '../../api'
import { arrivedLabel, attendancePending } from './AttendanceBar'
import { durationLabel } from './AgendaDayList'
import { layoutDay, minutesOfDay, visibleHours } from './dayGrid'
import { shortName } from './dayList'
import { freeSlotsOfDay } from './freeSlots'
import { buildLane, buildRoomLane } from './lanes'
import { fitHourWidth, hourWidthFor, itemsOfRow, openingScrollLeft, timeBlockPx, type LineRow } from './lineRows'
import { toneClass } from './tones'
import { NewPill, useAgendaNewIds } from './Novelties'
import { DAY_TEAM_RULER, hoursUnderNowPill } from './nowPill'
import { PresenceDot, presenceMark } from './presence'
import { clockTime } from '../../format/dates'

const QUARTER = 15 * 60_000
/** Largura aproximada de um carácter na legenda (12 px) e o recheio do bloco. */
const CHAR_PX = 7
const PAD_PX = 16
/** «Fora do expediente» só se escreve numa faixa com pelo menos isto de largura. */
const OFF_LABEL_PX = 140
/** A coluna dos nomes (`--dteam-name` em panel.css) e as duas bordas da caixa. */
const NAME_PX = 148
const BOX_BORDER_PX = 2
/** Abaixo disto o bloco perde o recheio de 8 px e fica com 4 px (`--tight`): a hora continua inteira. */
const TIGHT_PX = 52

/** O texto cabe no bloco sem cortar? (estimativa; o CSS nunca põe reticências). */
const fits = (text: string, px: number) => text.length * CHAR_PX + PAD_PX <= px

type Props = {
  /** DEC-270: as linhas, todas de profissionais ou todas de salas. */
  rows: LineRow[]
  /** DEC-249: com uma só profissional ativa, a cor do cartão é a da sala. */
  toneOfItem?: (item: AgendaAppointmentItem) => number | null
  /** Marcações não canceladas do dia, já com os filtros. */
  items: AgendaAppointmentItem[]
  availability: AgendaProfessionalAvailability[] | undefined
  pendingPix: readonly AgendaPendingPix[] | undefined
  date: string
  timezone: string
  now: number
  isToday: boolean
  onOpen: (id: string) => void
  /** Tocar no nome mostra só essa profissional ou essa sala. */
  onPickRow: (row: LineRow) => void
  /** Ausente na vista só de leitura: sem «+». */
  onScheduleAt?: (startsAt: number, professionalId: string) => void
  highlightProfessionalId?: string | null
  /**
   * DEC-372 (1), desktop: a linha do tempo ocupa a largura da caixa e só alarga a hora quando a
   * hora de início de uma marcação não caberia; sem isto (tablet), a hora mede como antes.
   */
  fit?: boolean
}

/** Largura útil da caixa (para a linha do tempo caber); 0 até haver layout. */
/**
 * A largura da caixa e o tamanho da legenda nela (DEC-380: no desktop a legenda tem 14 px e a
 * hora do bloco fica mais larga). Lidos juntos: o tamanho muda com a largura da janela.
 */
function useBoxWidth(ref: RefObject<HTMLElement | null>, on: boolean): { width: number; captionPx: number } {
  const [box, setBox] = useState({ width: 0, captionPx: 12 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!on || !el) return
    const read = () => {
      const caption = parseFloat(getComputedStyle(el).getPropertyValue('--font-size-caption'))
      const next = { width: el.clientWidth, captionPx: Number.isFinite(caption) ? caption : 12 }
      setBox((prev) => (prev.width === next.width && prev.captionPx === next.captionPx ? prev : next))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, on])
  return box
}

type Mark = { cls: 'todo' | 'yes' | 'no'; text: string }

function markOf(item: AgendaAppointmentItem, now: number): Mark | null {
  if (item.attendance === 'arrived') return { cls: 'yes', text: arrivedLabel(item) }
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
  rows,
  toneOfItem,
  items,
  availability,
  pendingPix,
  date,
  timezone,
  now,
  isToday,
  onOpen,
  onPickRow,
  onScheduleAt,
  highlightProfessionalId = null,
  fit = false,
}: Props) {
  const newIds = useAgendaNewIds()
  const boxRef = useRef<HTMLDivElement | null>(null)
  const { width: boxWidth, captionPx } = useBoxWidth(boxRef, fit)
  const byRoom = rows.some((r) => r.kind === 'room')
  // Por sala, a faixa de horas cobre o expediente de quem atende no dia.
  const ids = byRoom
    ? [...new Set(items.map((a) => a.professionalId))]
    : rows.flatMap((r) => (r.id ? [r.id] : []))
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
  // Hoje, o livre começa no próximo quarto de hora: o «+» nunca marca no passado.
  const from = isToday ? Math.ceil(now / QUARTER) * QUARTER : 0
  const free = onScheduleAt && !byRoom
    ? freeSlotsOfDay(availability, date, ids, pendingPix)
        .map((f) => (f.startsAt < from ? { ...f, startsAt: from } : f))
        .filter((f) => f.endsAt - f.startsAt >= QUARTER)
    : []
  // DEC-270: a hora alarga até a marcação mais curta ter espaço para a hora e o nome.
  // DEC-372 (1): no desktop a hora é a largura que há a dividir pelas horas, e só alarga
  // quando a hora de início de uma marcação não caberia.
  const available = boxWidth - NAME_PX - BOX_BORDER_PX
  const fitted = fit && available > 0 ? fitHourWidth(available, hours.length, items, timeBlockPx(captionPx)) : null
  const hourWidth = fitted ? fitted.hourWidth : hourWidthFor(items)
  const trackPx = fitted ? fitted.trackPx : hours.length * hourWidth
  const pxOf = (widthPct: number) => (widthPct / 100) * trackPx
  const underNow = hoursUnderNowPill(hours, nowPct != null ? nowMin : null, { ...DAY_TEAM_RULER, pxPerMin: hourWidth / 60 })
  // DEC-372 (1): quando a faixa rola, abre na hora atual (uma vez por dia aberto), e não às 08:00.
  const opened = useRef<string | null>(null)
  const openKey = `${date}:${fitted ? 'fit' : 'base'}`
  useEffect(() => {
    const el = boxRef.current
    // No desktop espera pela largura medida: a primeira pintura ainda usa a hora de antes.
    if (!el || opened.current === openKey || (fit && !fitted)) return
    if (el.scrollWidth <= el.clientWidth + 1) return
    opened.current = openKey
    if (!isToday) return
    el.scrollLeft = openingScrollLeft(nowMin, range.startHour, hourWidth)
  })
  const style = {
    ['--dteam-min' as string]: `${trackPx}px`,
    ['--dteam-hours' as string]: String(hours.length),
  } as CSSProperties

  return (
    <div ref={boxRef} className={`agenda-dteam${fitted && !fitted.scrolls ? ' agenda-dteam--fit' : ''}`} style={style} role="region" aria-label={`Agenda do dia, uma linha por ${byRoom ? 'sala' : 'profissional'}`} tabIndex={0}>
      <div className="agenda-dteam-inner">
        <div className="agenda-dteam-ruler" aria-hidden>
          <span className="agenda-dteam-corner" />
          <span className="agenda-dteam-scale">
            {hours.map((h) => (
              <span key={h} className="agenda-dteam-hour" style={{ left: `${pct(h * 60)}%` }}>
                {underNow.has(h) ? null : `${String(h).padStart(2, '0')}:00`}
              </span>
            ))}
            {nowPct != null ? (
              <span className="agenda-dteam-now-pill" style={{ left: `${nowPct}%` }}>
                {clockTime(now, timezone)}
              </span>
            ) : null}
          </span>
        </div>

        {rows.map((row, rowIndex) => {
          const isRoom = row.kind === 'room'
          const own = itemsOfRow(row, items)
          const lane =
            isRoom || !row.id
              ? buildRoomLane(own, timezone, range, now, isToday)
              : buildLane(row.id, own, availability, date, timezone, range, now, isToday)
          const day = isRoom
            ? undefined
            : availability?.find((a) => a.professionalId === row.id)?.days.find((d) => d.date === date)
          const blocks = (day?.blocks ?? []).map((b) => ({ id: b.id, ...place(b.startsAt, b.endsAt) }))
          // Sobreposição pelos minutos reais (1 px = 1 min, sem altura mínima): na linha
          // horizontal, uma marcação curta não empurra a seguinte para outra sub-linha.
          const placed = layoutDay(own, timezone, range.startHour, 60, 0)
          const mine = isRoom ? [] : free.filter((f) => f.professionalId === row.id)
          const freeMs = mine.reduce((sum, f) => sum + (f.endsAt - f.startsAt), 0)
          const count = `${own.length} ${own.length === 1 ? 'horário' : 'horários'}`
          const status =
            day && day.openMinutes <= 0 && own.length === 0
              ? 'Folga'
              : isRoom || !onScheduleAt
                ? count
                : freeMs > 0
                  ? `${durationLabel(freeMs)} livres`
                  : 'Sem livres'
          const label = isRoom ? row.name : shortName(row.name)
          return (
            <section
              key={row.key}
              className={`agenda-dteam-row ${toneClass(row.tone)}${!isRoom && row.id === highlightProfessionalId ? ' is-self' : ''}`}
              aria-label={`${row.name}, ${count}${status === count ? '' : `, ${status}`}`}
            >
              <button type="button" className="agenda-dteam-name" aria-label={`Ver só ${row.name}`} onClick={() => onPickRow(row)}>
                <span className="agenda-dteam-name-line">
                  <span className="agenda-dteam-dot" aria-hidden />
                  {label}
                </span>
                <span className="agenda-dteam-status">{status}</span>
              </button>
              <div className="agenda-dteam-track" role="list" aria-label={`Horários de ${row.name}`}>
                {/* DEC-260: o que já passou de hoje fica em cinza liso até «agora». */}
                {nowPct != null ? <span className="agenda-dteam-past" style={{ width: `${nowPct}%` }} aria-hidden /> : null}
                {lane.off.map((s, k) => (
                  <span key={`o${k}`} className="agenda-dteam-off" style={{ left: `${s.left}%`, width: `${s.width}%` }} aria-hidden>
                    {/* DEC-270: o rótulo sai uma vez (primeira linha) e só onde cabe inteiro. */}
                    {rowIndex === 0 && pxOf(s.width) >= OFF_LABEL_PX
                      ? day && day.openMinutes <= 0
                        ? 'Folga'
                        : s.left === 0
                          ? ''
                          : 'Fora do expediente'
                      : ''}
                  </span>
                ))}
                {blocks.map((b) =>
                  b.width > 0 ? (
                    <span key={b.id} className="agenda-dteam-off" style={{ left: `${b.left}%`, width: `${b.width}%` }} aria-hidden>
                      {pxOf(b.width) >= 90 ? 'Bloqueado' : ''}
                    </span>
                  ) : null,
                )}
                {mine.map((f) => {
                  const at = place(f.startsAt, f.endsAt)
                  const time = clockTime(f.startsAt, timezone)
                  const pix = f.pendingPixAt != null ? `, Pix pendente às ${clockTime(f.pendingPixAt, timezone)}` : ''
                  return (
                    <button
                      key={f.key}
                      type="button"
                      role="listitem"
                      className={`agenda-dteam-free${pix ? ' agenda-dteam-free--pix' : ''}`}
                      style={{ left: `${at.left}%`, width: `${at.width}%` }}
                      aria-label={`Livre ${time}–${clockTime(f.endsAt, timezone)}, ${durationLabel(f.endsAt - f.startsAt)}, ${row.name}${pix}. Marcar nesse horário`}
                      onClick={() => onScheduleAt?.(f.startsAt, f.professionalId)}
                    >
                      {/* DEC-270: nada cortado — sem lugar para a hora, fica o «+» (a hora vai no rótulo). */}
                      {fits(`+ ${time}`, pxOf(at.width)) ? `+ ${time}` : '+'}
                    </button>
                  )
                })}
                {placed.map(({ item, lane: row, lanes }) => {
                  const at = place(item.startsAt, item.endsAt)
                  if (isAgendarGhost(item)) {
                    return (
                      <span
                        key={item.id}
                        role="listitem"
                        className="agenda-ghost agenda-ghost--line"
                        style={{
                          left: `${at.left}%`,
                          width: `${at.width}%`,
                          top: `calc(var(--space-1) + (100% - 2 * var(--space-1)) * ${row / lanes})`,
                          height: `calc((100% - 2 * var(--space-1)) / ${lanes})`,
                        }}
                        aria-label={`Horário escolhido, ainda não marcado: ${clockTime(item.startsAt, timezone)}, ${item.serviceName}, com ${item.professionalName}`}
                      >
                        <strong>{clockTime(item.startsAt, timezone)}</strong>
                      </span>
                    )
                  }
                  const mark = markOf(item, now)
                  const presence =
                    item.status === 'confirmed' && item.attendance == null
                      ? presenceMark(item.presence, { startsAt: item.startsAt, timezone, now })
                      : null
                  const start = clockTime(item.startsAt, timezone)
                  const name = item.contactLabel ?? 'Sem nome'
                  const px = pxOf(at.width)
                  // DEC-270: hora e primeiro nome; por sala, também quem atende. Nada cortado:
                  // o que não cabe inteiro fica de fora do bloco e vai no rótulo.
                  const who = isRoom ? shortName(item.professionalName) : null
                  const head = who && fits(`${start} · ${who}`, px) ? `${start} · ${who}` : start
                  const first = shortName(name)
                  const showName = fits(first, px)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      data-appointment-id={item.id}
                      className={`agenda-dteam-block${toneOfItem && !isRoom ? ` ${toneClass(toneOfItem(item))}` : ''}${item.endsAt <= now ? ' agenda-dteam-block--past' : ''}${fitted && px < TIGHT_PX ? ' agenda-dteam-block--tight' : ''}`}
                      style={{
                        left: `${at.left}%`,
                        width: `${at.width}%`,
                        top: `calc(var(--space-1) + (100% - 2 * var(--space-1)) * ${row / lanes})`,
                        height: `calc((100% - 2 * var(--space-1)) / ${lanes})`,
                      }}
                      aria-label={`${start}, ${name}, ${item.serviceName}${item.roomResourceName ? `, ${item.roomResourceName}` : ''}, com ${item.professionalName}${mark ? `, ${mark.text}` : ''}${newIds.has(item.id) ? ', novo' : ''}`}
                      onClick={() => onOpen(item.id)}
                    >
                      <strong>{head}</strong>
                      {showName ? <span className="agenda-dteam-block-name">{first}</span> : null}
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
