import { useState, type ReactNode, type Ref } from 'react'
import type { AgendaWait, ScheduleHold } from '../../api'
import { AgendaDayList, type AgendaProfessional } from './AgendaDayList'
import { NeedsYouList } from './NeedsYouList'
import { EmptyState } from '../../states/StatusScreens'

/** Linhas de «Precisa de você» à vista antes de «Ver todas (N)». */
export const DAY_FOOT_LIMIT = 5

type Props = {
  timezone: string
  now: number
  professionals: AgendaProfessional[]
  /** DEC-372 (1): a mesma lista que o Início conta, já filtrada por quem pode marcar presença. */
  waits: readonly AgendaWait[]
  holds: ScheduleHold[]
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show') => void
  onOpenConversation?: (conversationId: string) => void
  onOpen: (id: string) => void
  onOpenHold: (hold: ScheduleHold) => void
  /** O horário aberto (ou, sem nenhum, a próxima marcação de hoje). */
  detail: ReactNode
  detailRef: Ref<HTMLElement>
  /** Há um horário aberto: a coluna da direita é um painel que fecha com Esc. */
  detailOpen: boolean
}

/**
 * DEC-372 (1), Dia do desktop (quadro 4): por baixo da linha do tempo, à esquerda «Precisa de
 * você · N» com «Chegou» e «Não veio» em cada presença e «Ver todas (N)»; à direita o horário
 * aberto, sem tapar o dia.
 */
export function AgendaDayFoot({
  timezone,
  now,
  professionals,
  waits,
  holds,
  onSetAttendance,
  onOpenConversation,
  onOpen,
  onOpenHold,
  detail,
  detailRef,
  detailOpen,
}: Props) {
  const [expanded, setExpanded] = useState(false)
  const folded = !expanded && waits.length > DAY_FOOT_LIMIT
  const shown = folded ? waits.slice(0, DAY_FOOT_LIMIT) : waits
  return (
    <div className="agenda-dayfoot">
      <section className="agenda-dayfoot-needs agenda-needs" aria-labelledby="agenda-dayfoot-needs-title">
        <h2 id="agenda-dayfoot-needs-title" className="agenda-context-label" tabIndex={-1}>
          {waits.length > 0 ? `Precisa de você · ${waits.length}` : 'Precisa de você'}
        </h2>
        {waits.length > 0 ? (
          <NeedsYouList
            timezone={timezone}
            now={now}
            professionals={professionals}
            waits={shown}
            onSetAttendance={onSetAttendance}
            onOpenConversation={onOpenConversation}
            onOpen={onOpen}
          />
        ) : (
          <EmptyState compact description="Ninguém espera por você." />
        )}
        {folded ? (
          <button type="button" className="agenda-dayfoot-more" onClick={() => setExpanded(true)}>
            Ver todas ({waits.length})
          </button>
        ) : null}
        {holds.length > 0 ? (
          <div className="agenda-dayfoot-holds">
            <AgendaDayList
              entries={[]}
              holds={holds}
              professionals={professionals}
              timezone={timezone}
              now={now}
              onOpen={onOpen}
              onOpenHold={onOpenHold}
            />
          </div>
        ) : null}
      </section>
      <section
        ref={detailRef}
        id="agenda-panel"
        tabIndex={-1}
        className={`agenda-dayfoot-detail${detailOpen ? ' is-open' : ''}`}
        aria-label={detailOpen ? 'Horário' : 'Próxima marcação'}
      >
        {detail}
      </section>
    </div>
  )
}
