/**
 * DEC-156 — faixa persistente enquanto houver conversa «Precisa de alguém».
 * Some no Assumir (`clearedAwaitingTeam`) ou resume timeout/manual (DEC-155).
 */
import { Bell } from 'lucide-react'
import { Button } from 'react-aria-components'
import { navigatePanel } from '../../routes'

type Props = {
  tenantId: string
  count: number
  /** Conversa a abrir se count === 1. */
  conversationId?: string | null
}

export function NeedsPersonStrip({ tenantId, count, conversationId }: Props) {
  if (count <= 0) return null
  return (
    <div
      className="panel-strip panel-strip-needs-person"
      role="alert"
      aria-live="assertive"
      data-testid="needs-person-strip"
    >
      <Bell size={16} aria-hidden strokeWidth={2} />
      {/*
        DEC-308: no celular a faixa é um cartão de uma linha — o número grande, «precisam de
        alguém» e o botão; «conversas» e «Assuma para continuar» ficam só para o leitor de tela.
      */}
      <p>
        <span className="needs-person-count">{count}</span>{' '}
        <span className="needs-person-extra">{count === 1 ? 'conversa' : 'conversas'} </span>
        {count === 1 ? 'precisa' : 'precisam'} de alguém
        <span className="needs-person-extra">. Assuma para continuar.</span>
      </p>
      <Button
        className="panel-btn panel-btn-ghost panel-btn-sm"
        onPress={() => {
          if (count === 1 && conversationId) {
            navigatePanel({
              kind: 'area',
              area: 'conversas',
              tenantId,
              section: 'thread',
              conversationId,
            })
            return
          }
          navigatePanel({
            kind: 'area',
            area: 'conversas',
            tenantId,
            section: 'lista',
          })
        }}
      >
        {count === 1 ? 'Abrir' : 'Ver lista'}
      </Button>
    </div>
  )
}
