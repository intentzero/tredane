import { clockKey, spokenClock, type ClockText } from '../panel/format/hour'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Catalog, Slot, SlotsResult } from './api'
import { addDays, civilDayLabel } from './booking-model'

type Props = {
  catalog: Catalog
  /** Dia civil escolhido agora. */
  selected: string | null
  /** Primeira hora de cada dia do horizonte (`daysOnly`). */
  loadDays: (from: string, to: string) => Promise<SlotsResult>
  /** «Que horas lhe dá jeito?»: Qualquer, Manhã, Tarde ou Hora certa (HH:MM), uma só escolha (DEC-227). Só «Ver horários» confirma. */
  onPick: (date: string, wish: { requestedTime: ClockText | null; dayPart: 'manha' | 'tarde' | null }) => void
  onClose: () => void
  onSessionLost: () => void
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
type Mode = 'any' | 'manha' | 'tarde' | 'exact'
const MODES: ReadonlyArray<{ id: Mode; label: string; sub: string }> = [
  { id: 'any', label: 'Qualquer', sub: 'hora' },
  { id: 'manha', label: 'Manhã', sub: 'até 12h' },
  { id: 'tarde', label: 'Tarde', sub: '12h–18h' },
  { id: 'exact', label: 'Hora', sub: 'certa' },
]
const HOURS = Array.from({ length: 14 }, (_, i) => i + 7)
const MINUTES = [0, 15, 30, 45]
const pad2 = (n: number) => String(n).padStart(2, '0')
const WEEK_HEAD = [
  ['D', 'domingo'],
  ['S', 'segunda'],
  ['T', 'terça'],
  ['Q', 'quarta'],
  ['Q', 'quinta'],
  ['S', 'sexta'],
  ['S', 'sábado'],
] as const

function monthOf(date: string): string {
  return date.slice(0, 7)
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number]
  return `${MONTHS[m - 1]} ${y}`
}

function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}

/** Dias civis do mês em linhas de 7 (domingo primeiro); `null` = célula vazia. */
export function monthGrid(ym: string): Array<Array<string | null>> {
  const [y, m] = ym.split('-').map(Number) as [number, number]
  const first = new Date(Date.UTC(y, m - 1, 1))
  const lead = first.getUTCDay()
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const cells: Array<string | null> = [...Array(lead).fill(null)]
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`)
  while (cells.length % 7 !== 0) cells.push(null)
  const rows: Array<Array<string | null>> = []
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7))
  return rows
}

/** Calendário do mês em folha inferior (C-12): pontos nos dias com horas livres, resto apagado. */
export function CalendarSheet({ catalog, selected, loadDays, onPick, onClose, onSessionLost }: Props) {
  const last = addDays(catalog.today, catalog.horizonDays - 1)
  const firstMonth = monthOf(catalog.today)
  const lastMonth = monthOf(last)
  const [month, setMonth] = useState(selected && selected >= catalog.today && selected <= last ? monthOf(selected) : firstMonth)
  const [days, setDays] = useState<Set<string> | 'loading' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [mode, setMode] = useState<Mode>('any')
  const [hour, setHour] = useState<number | null>(null)
  const [minute, setMinute] = useState(0)
  const [day, setDay] = useState<string | null>(selected)
  const requestedTime = mode === 'exact' && hour != null ? clockKey(hour * 60 + minute) : null
  const dayPart = mode === 'manha' || mode === 'tarde' ? mode : null
  const hint =
    mode === 'any'
      ? 'Mostramos as horas que melhor encaixam no dia.'
      : mode === 'manha'
        ? 'Mostramos só horas da manhã.'
        : mode === 'tarde'
          ? 'Mostramos só horas da tarde.'
          : requestedTime
            ? `Se ${spokenClock(requestedTime)} estiver livre, aparece primeiro; senão, as mais próximas.`
            : 'Escolha a hora e os minutos.'
  const dayLabel = day ? civilDayLabel(day) : null
  const wishLabel = mode === 'any' ? 'qualquer hora' : mode === 'manha' ? 'de manhã' : mode === 'tarde' ? 'à tarde' : requestedTime ? `às ${spokenClock(requestedTime)}` : 'escolha a hora'
  const canConfirm = !!day && (mode !== 'exact' || hour != null)

  useEffect(() => {
    let cancelled = false
    setDays('loading')
    void loadDays(catalog.today, last).then((res) => {
      if (cancelled) return
      if (res.kind === 'unauthorized') return onSessionLost()
      if (res.kind === 'error') return setDays('error')
      setDays(new Set((res.slots as Slot[]).map((s) => s.date)))
    })
    return () => {
      cancelled = true
    }
  }, [catalog.today, last, loadDays, onSessionLost, retry])

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows = useMemo(() => monthGrid(month), [month])
  const first = days instanceof Set ? [...days].sort()[0] : undefined
  const firstLabel = first ? civilDayLabel(first) : null

  return (
    <div className="cw-sheet-backdrop" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="cw-cal-title"
        className="cw-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <span aria-hidden="true" className="cw-sheet-grip" />
        <div className="cw-sheet-head">
          <h2 id="cw-cal-title" className="cw-title">
            Escolher data
          </h2>
          <button ref={closeRef} type="button" className="cw-icon-btn" aria-label="Fechar" onClick={onClose}>
            <X aria-hidden="true" className="cw-i" />
          </button>
        </div>
        <fieldset className="cw-wish">
          <legend className="cw-pref-label">Que horas lhe dá jeito?</legend>
          <div className="cw-wish-modes">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={mode === m.id}
                className={`cw-wish-mode${mode === m.id ? ' is-on' : ''}`}
                onClick={() => {
                  setMode(m.id)
                  if (m.id === 'exact' && hour == null) setHour(14)
                }}
              >
                <span>{m.label}</span>
                <span className="cw-wish-sub">{m.sub}</span>
              </button>
            ))}
          </div>
          {mode === 'exact' && (
            <div className="cw-wish-exact">
              <div className="cw-wish-readout">
                <span className="cw-muted">Hora</span>
                <span aria-live="polite" className="cw-wish-time">
                  {requestedTime ?? '--:--'}
                </span>
              </div>
              <div role="group" aria-label="Hora" className="cw-wish-row">
                {HOURS.map((h) => (
                  <button key={h} type="button" aria-pressed={hour === h} className={`cw-wish-small${hour === h ? ' is-on' : ''}`} onClick={() => setHour(h)}>
                    {h}h
                  </button>
                ))}
              </div>
              <div role="group" aria-label="Minutos" className="cw-wish-minutes">
                {MINUTES.map((m) => (
                  <button key={m} type="button" aria-pressed={minute === m} className={`cw-wish-small${minute === m ? ' is-on' : ''}`} onClick={() => setMinute(m)}>
                    :{pad2(m)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="cw-caption">{hint}</p>
        </fieldset>
        <div className="cw-sheet-month">
          <button type="button" className="cw-icon-btn" aria-label="Mês anterior" disabled={month <= firstMonth} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft aria-hidden="true" className="cw-i" />
          </button>
          <span aria-live="polite" className="cw-month">
            {monthLabel(month)}
          </span>
          <button type="button" className="cw-icon-btn" aria-label="Próximo mês" disabled={month >= lastMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight aria-hidden="true" className="cw-i" />
          </button>
        </div>
        <table className="cw-cal" aria-label={monthLabel(month)}>
          <thead>
            <tr>
              {WEEK_HEAD.map(([letter, name], i) => (
                <th key={i} scope="col" abbr={name} aria-label={name}>
                  {letter}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri}>
                {row.map((date, ci) => {
                  if (!date) return <td key={ci} />
                  const inRange = date >= catalog.today && date <= last
                  const free = days instanceof Set && inRange && days.has(date)
                  const l = civilDayLabel(date)
                  const num = Number(date.slice(8))
                  return (
                    <td key={ci}>
                      {free ? (
                        <button
                          type="button"
                          className={`cw-cal-day is-free${date === day ? ' is-on' : ''}${date === catalog.today ? ' is-today' : ''}`}
                          aria-label={`${l.weekday} ${l.dayMonth}, com horários`}
                          aria-pressed={date === day}
                          onClick={() => setDay(date)}
                        >
                          {num}
                          <span aria-hidden="true" className="cw-cal-dot" />
                        </button>
                      ) : (
                        <span className={`cw-cal-day is-off${date === catalog.today ? ' is-today' : ''}`} aria-label={`${l.weekday} ${l.dayMonth}, sem horários`}>
                          {num}
                        </span>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {days === 'loading' && (
          <p role="status" className="cw-muted">
            Procurando datas…
          </p>
        )}
        {days === 'error' && (
          <div>
            <p role="alert" className="cw-alert">
              Não foi possível carregar as datas.
            </p>
            <button type="button" className="cw-btn cw-btn-secondary" onClick={() => setRetry((n) => n + 1)}>
              Tentar outra vez
            </button>
          </div>
        )}
        {days instanceof Set && days.size === 0 && (
          <p role="status" className="cw-note">
            Sem horários livres nos próximos {catalog.horizonDays} dias. Fale com a equipe pelo WhatsApp.
          </p>
        )}
        {days instanceof Set && days.size > 0 && (
          <p className="cw-muted">
            <span aria-hidden="true" className="cw-cal-dot cw-cal-dot-inline" /> Dias com vaga. Os outros estão cheios ou fechados.
          </p>
        )}
        <div className="cw-cal-foot">
          {firstLabel && first && (
            <button type="button" className="cw-link" onClick={() => { setDay(first); setMonth(monthOf(first)) }}>
              Primeira livre: {firstLabel.weekday} {firstLabel.dayMonth}
            </button>
          )}
        </div>
        <button type="button" className="cw-btn cw-btn-primary cw-wish-cta" disabled={!canConfirm} onClick={() => day && onPick(day, { requestedTime, dayPart })}>
          <span>Ver horários</span>
          <span className="cw-wish-cta-sub">{dayLabel ? `${dayLabel.weekday} ${dayLabel.dayMonth} · ${wishLabel}` : 'Toque num dia com vaga'}</span>
        </button>
        <p className="cw-caption cw-center-text">Pode marcar até {catalog.horizonDays} dias à frente.</p>
      </section>
    </div>
  )
}
