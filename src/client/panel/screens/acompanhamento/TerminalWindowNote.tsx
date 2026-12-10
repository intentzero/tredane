import { Archive } from 'lucide-react'
import type { OpportunityStage } from '../../api'
import { navigatePanel } from '../../routes'

/** DEC-251: janela do quadro para as etapas finais (espelha BOARD_TERMINAL_WINDOW_MS). */
export const TERMINAL_WINDOW_LABEL: Partial<Record<OpportunityStage, string>> = {
  concluido: 'Últimos 7 dias',
  perdido: 'Últimos 30 dias',
}

export function archivedText(count: number): string {
  return count === 1
    ? '1 mais antigo saiu do quadro e continua na ficha da cliente.'
    : `${count} mais antigos saíram do quadro e continuam na ficha da cliente.`
}

type Props = {
  tenantId: string
  stage: OpportunityStage
  archivedCount: number | undefined
}

/** Rodapé da coluna Concluído/Perdido: quantos já saíram da janela e onde estão. */
export function TerminalWindowNote({ tenantId, stage, archivedCount }: Props) {
  if (!TERMINAL_WINDOW_LABEL[stage] || !archivedCount) return null
  return (
    <div className="acomp-archive-note" data-stage={stage}>
      <Archive aria-hidden size={16} strokeWidth={2} />
      <p>
        {archivedText(archivedCount)}{' '}
        <button
          type="button"
          className="panel-link"
          onClick={() =>
            navigatePanel(
              stage === 'concluido'
                ? { kind: 'area', area: 'clientes', tenantId, section: 'lista', filter: 'concluded' }
                : { kind: 'area', area: 'clientes', tenantId, section: 'lista' },
            )
          }
        >
          Ver em Clientes
        </button>
      </p>
    </div>
  )
}
