import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import { formatLongDate } from './format'
import { agendaDayMarkLabel } from './monthMarks'

type Props = {
  /** Dia mostrado na grade (AAAA-MM-DD). */
  date: string
  today: string
  timezone: string
  /** Compromissos confirmados + reservas por período, já filtrados. */
  marks: ReadonlyMap<string, number>
  onPick: (iso: string) => void
  /** DEC-260: na Semana, os sete dias à vista ficam marcados numa faixa. */
  range?: readonly string[]
  /** Mês visível `AAAA-MM`, para carregar as marcações. */
  onViewMonth: (month: string) => void
}

const pad = (n: number) => String(n).padStart(2, '0')

function monthOf(iso: string): { y: number; m: number } {
  const [y, m] = iso.split('-').map(Number)
  return { y: y!, m: m! - 1 }
}

/** Mês pequeno da coluna de contexto da Agenda (desktop): escolhe o dia da grade. Segunda a domingo. */
export function AgendaMiniMonth({ date, today, timezone, marks, onPick, onViewMonth, range = [] }: Props) {
  const inRange = new Set(range)
  const [view, setView] = useState(() => monthOf(date))
  const dateMonth = date.slice(0, 7)
  const viewMonth = `${view.y}-${pad(view.m + 1)}`

  // Quando o dia muda por outro caminho (Hoje, setas da grade), o mês acompanha.
  useEffect(() => {
    setView(monthOf(date))
  }, [dateMonth])

  useEffect(() => {
    onViewMonth(viewMonth)
  }, [viewMonth, onViewMonth])

  const first = new Date(Date.UTC(view.y, view.m, 1))
  const lead = (first.getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate()
  const prevDays = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate()
  // Dias do mês anterior e do seguinte só completam a grade: esbatidos, sem botão nem marcação.
  const cells: Array<{ iso: string; n: number } | { out: number }> = []
  for (let i = lead - 1; i >= 0; i--) cells.push({ out: prevDays - i })
  for (let d = 1; d <= days; d++) cells.push({ iso: `${view.y}-${pad(view.m + 1)}-${pad(d)}`, n: d })
  for (let d = 1; cells.length % 7 !== 0; d++) cells.push({ out: d })

  const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(first)
  const shift = (delta: number) =>
    setView(({ y, m }) => {
      const next = new Date(Date.UTC(y, m + delta, 1))
      return { y: next.getUTCFullYear(), m: next.getUTCMonth() }
    })

  return (
    <div className="agenda-month" role="group" aria-label="Escolher o dia">
      <div className="agenda-month-head">
        <strong className="agenda-month-title">
          {monthName} <span className="agenda-month-year">{view.y}</span>
        </strong>
        <span className="agenda-month-nav">
          <Button className="panel-icon-btn" aria-label="Mês anterior" onPress={() => shift(-1)}>
            <ChevronLeft aria-hidden size={18} strokeWidth={2} />
          </Button>
          <Button className="panel-icon-btn" aria-label="Próximo mês" onPress={() => shift(1)}>
            <ChevronRight aria-hidden size={18} strokeWidth={2} />
          </Button>
        </span>
      </div>
      <div className="agenda-month-grid agenda-month-dow" aria-hidden>
        {['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div className="agenda-month-grid">
        {cells.map((c, i) => {
          if ('out' in c)
            return (
              <span key={`x${i}`} className="agenda-month-out" aria-hidden="true">
                {c.out}
              </span>
            )
          const count = marks.get(c.iso) ?? 0
          const shown = inRange.has(c.iso)
          // A faixa corta no início e no fim da linha (segunda e domingo) e nos limites dos sete dias.
          const prev = cells[i - 1]
          const next = cells[i + 1]
          const start = shown && (i % 7 === 0 || !prev || 'out' in prev || !inRange.has(prev.iso))
          const end = shown && (i % 7 === 6 || !next || 'out' in next || !inRange.has(next.iso))
          return (
            <span
              key={c.iso}
              className={`agenda-month-cell${shown ? ' agenda-month-cell--range' : ''}${start ? ' agenda-month-cell--start' : ''}${end ? ' agenda-month-cell--end' : ''}`}
            >
              <button
                type="button"
                className="agenda-month-day"
                aria-label={`${formatLongDate(c.iso, timezone)}, ${agendaDayMarkLabel(count)}${shown ? ', à vista' : ''}`}
                aria-pressed={c.iso === date}
                aria-current={c.iso === today ? 'date' : undefined}
                onClick={() => onPick(c.iso)}
              >
                {c.n}
                {count > 0 ? <span className="agenda-month-dot" aria-hidden="true" /> : null}
              </button>
            </span>
          )
        })}
      </div>
    </div>
  )
}
