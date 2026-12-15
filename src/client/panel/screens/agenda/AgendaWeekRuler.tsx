import type { CSSProperties } from 'react'
import { formatDayLabel, formatLongDate } from './format'
import { chunkStartOf, civilDiff, shiftCivil } from './weekStrip'

/**
 * DEC-329 — dias da régua: `length` dias seguidos, a começar no bloco de sete (alinhado a hoje)
 * que contém o primeiro dia à vista; se a janela à vista passaria do fim, a régua anda com ela.
 */
export function rulerDays(first: string, today: string, length: number, visible: number): string[] {
  let start = chunkStartOf(first, today)
  const win = Math.min(visible, length)
  if (civilDiff(start, first) + win > length) start = shiftCivil(first, win - length)
  return Array.from({ length }, (_, i) => shiftCivil(start, i))
}

type Props = {
  /** Primeiro dia à vista na grade. */
  first: string
  /** Quantos dias cabem à vista (3 no celular, 7 no desktop). */
  visible: number
  /** Dias na régua: 7 no celular, 14 no tablet e no desktop. */
  length: number
  today: string
  timezone: string
  onPick: (day: string) => void
  /** Celular: só o número do dia em cada casa. */
  compact?: boolean
}

/**
 * DEC-329 — régua dos dias: mostra que dias estão à vista na Semana (a janela branca acompanha o
 * deslize) e leva a grade até ao dia tocado. Substitui as setas das bordas e a etiqueta
 * «Role para os lados» (DEC-261/266) e a barrinha de posição do celular (DEC-316).
 */
export function AgendaWeekRuler({ first, visible, length, today, timezone, onPick, compact = false }: Props) {
  const days = rulerDays(first, today, length, visible)
  const offset = Math.max(0, civilDiff(days[0]!, first))
  const win = Math.max(1, Math.min(visible, length - offset))
  const style = {
    ['--ruler-len' as string]: String(length),
    ['--ruler-from' as string]: String(offset),
    ['--ruler-win' as string]: String(win),
  } as CSSProperties
  return (
    <div className={`agenda-ruler${compact ? ' agenda-ruler--compact' : ''}`} role="group" aria-label="Ir para o dia" style={style}>
      <span className="agenda-ruler-window" aria-hidden />
      {days.map((day, i) => {
        const label = formatDayLabel(day, timezone)
        const on = i >= offset && i < offset + win
        return (
          <button
            key={day}
            type="button"
            className={`agenda-ruler-day${on ? ' agenda-ruler-day--on' : ''}${day === today ? ' agenda-ruler-day--today' : ''}`}
            aria-label={`${formatLongDate(day, timezone)}${day === today ? ', hoje' : ''}`}
            aria-current={day === today ? 'date' : undefined}
            onClick={() => onPick(day)}
          >
            {compact ? null : <span className="agenda-ruler-wd">{label.weekday.charAt(0)}</span>}
            <span className="agenda-ruler-n">{label.day}</span>
          </button>
        )
      })}
    </div>
  )
}
