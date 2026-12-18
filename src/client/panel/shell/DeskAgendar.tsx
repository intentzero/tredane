import { CalendarPlus } from 'lucide-react'
import { navigatePanel, panelHref } from '../routes'
import type { ShellAreaRoute } from './KeptAreas'
import { useAgendarRoute } from './agendarRoute'

/**
 * DEC-376 (Paulo, 18/12/2026): no desktop o «Agendar» lima fica no cabeçalho, à direita da busca.
 * Com o fluxo aberto fica marcado (DEC-372 (2)) e o toque repetido não faz nada (DEC-338 (3)).
 */
export function DeskAgendar({ tenantId, route }: { tenantId: string; route?: ShellAreaRoute }) {
  const agendarRoute = useAgendarRoute(tenantId)
  const open = route?.area === 'agenda' && route.section === 'agendar'
  return (
    <a
      className="panel-btn panel-btn-accent panel-shell-agendar"
      href={panelHref(agendarRoute)}
      aria-current={open ? 'page' : undefined}
      onClick={(e) => {
        e.preventDefault()
        if (open) return
        navigatePanel(agendarRoute)
      }}
    >
      <CalendarPlus aria-hidden="true" size={18} strokeWidth={2} />
      Agendar
    </a>
  )
}
