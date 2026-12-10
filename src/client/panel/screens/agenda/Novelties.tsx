/**
 * DEC-248(2) / #1107 — «Novo» nos cartões e faixa «Novidades» da agenda.
 * O ecrã põe os ids novos no contexto; cada cartão pergunta só pelo seu.
 */
import { createContext, useContext } from 'react'
import { Button } from 'react-aria-components'
import type { AgendaNoveltyItem } from '../../api'
import { formatBookedWhenAt } from '../../../../clinic/scheduling/format-booked-when'

export const AgendaNewIdsContext = createContext<ReadonlySet<string>>(new Set())

/** Ids dos horários Novo para este membro (vazio fora da agenda). */
export function useAgendaNewIds(): ReadonlySet<string> {
  return useContext(AgendaNewIdsContext)
}

/** «Novo» ao lado do nome, quando a cliente mudou este horário e o membro ainda não viu. */
export function NewPill({ id }: { id: string }) {
  const ids = useContext(AgendaNewIdsContext)
  if (!ids.has(id)) return null
  return <span className="agenda-new-pill">Novo</span>
}

function what(item: AgendaNoveltyItem): string {
  const who = item.contactLabel?.trim() || 'Uma cliente'
  const service = item.serviceName ? ` ${item.serviceName}` : ''
  if (item.kind === 'cancelled') return `${who} cancelou${service}`
  if (item.kind === 'rescheduled') return `${who} remarcou${service}`
  return `${who} marcou${service}`
}

function when(item: AgendaNoveltyItem, timezone: string): string {
  const at = formatBookedWhenAt(timezone, item.startsAt)
  if (item.kind === 'rescheduled' && item.previousStartsAt != null) {
    return `${formatBookedWhenAt(timezone, item.previousStartsAt)} → ${at}`
  }
  return item.kind === 'cancelled' ? `era ${at}` : at
}

/** Lista curta no topo da agenda: o que mudou sem a equipe. Tocar abre o horário. */
export function AgendaNoveltiesStrip({
  items,
  timezone,
  onOpen,
  onSeenAll,
}: {
  items: AgendaNoveltyItem[]
  timezone: string
  onOpen: (item: AgendaNoveltyItem) => void
  onSeenAll: () => void
}) {
  if (items.length === 0) return null
  const shown = items.slice(0, 5)
  const rest = items.length - shown.length
  return (
    <section className="agenda-novelties" aria-labelledby="agenda-novelties-t">
      <div className="agenda-novelties-head">
        <h2 id="agenda-novelties-t" className="agenda-novelties-title">
          {items.length === 1 ? '1 novidade' : `${items.length} novidades`}
        </h2>
        <Button className="panel-btn-ghost panel-btn-compact" onPress={onSeenAll}>
          Marcar como vistas
        </Button>
      </div>
      <ul className="agenda-novelties-list">
        {shown.map((item) => (
          <li key={item.appointmentId}>
            <button type="button" className="agenda-novelty" onClick={() => onOpen(item)}>
              <span className="agenda-novelty-what">{what(item)}</span>
              <span className="agenda-novelty-when">{when(item, timezone)}</span>
            </button>
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <p className="agenda-novelty-when">
          {rest === 1 ? 'e mais 1' : `e mais ${rest}`}
        </p>
      ) : null}
    </section>
  )
}
