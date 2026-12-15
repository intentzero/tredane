import type { CSSProperties } from 'react'
import { Boneco } from '../../../ui/Boneco'
import { emptyDayMotif } from './emptyDayMotif'

/**
 * DEC-333: dia sem nenhum horário no Dia do celular. O texto é o de sempre; o boneco só ilustra
 * (aria-hidden, sem toques) e a pose e o lugar vêm da data (`emptyDayMotif`).
 */
export function AgendaEmptyDay({ day }: { day: string }) {
  const motif = emptyDayMotif(day)
  return (
    <div
      className="agenda-empty-day"
      data-gesto={motif.gesto}
      style={{ '--motif-x': motif.x, '--motif-y': motif.y } as CSSProperties}
    >
      <div className="agenda-empty-day-figure">
        <Boneco gesto={motif.gesto} size={112} className={motif.mirrored ? 'agenda-empty-day-mirror' : undefined} />
        <p className="agenda-pager-empty">Nenhum horário neste dia.</p>
        <p className="agenda-empty-day-line">{motif.line}</p>
      </div>
    </div>
  )
}

/** DEC-333: boneco pequeno numa coluna da Semana sem nenhum horário; `top` vem de `weekMotifTop`. */
export function WeekEmptyMotif({ day, top, size }: { day: string; top: number; size: number }) {
  const motif = emptyDayMotif(day)
  return (
    <span className="agenda-wgrid-motif" data-gesto={motif.gesto} style={{ top }} aria-hidden>
      <Boneco gesto={motif.gesto} size={size} className={motif.mirrored ? 'agenda-empty-day-mirror' : undefined} />
    </span>
  )
}
