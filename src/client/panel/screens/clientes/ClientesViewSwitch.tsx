import { useEffect } from 'react'
import { navigatePanel, panelHref } from '../../routes'
import { clientesViewRoute, rememberClientesView, type ClientesView } from './clientesView'

const VIEWS: { id: ClientesView; label: string }[] = [
  { id: 'andamento', label: 'Em andamento' },
  { id: 'todas', label: 'Todas' },
]

type Props = {
  tenantId: string
  current: ClientesView
}

/**
 * DEC-334: «Em andamento · Todas» no topo de Clientes, só no celular. Cada vista tem o seu
 * endereço, por isso são links e não abas: trocar de vista é navegar, e cada área guarda o
 * seu estado (KeptAreas).
 */
export function ClientesViewSwitch({ tenantId, current }: Props) {
  // Corre de novo quando a área volta a ficar visível (Activity), por isso guarda a vista à vista.
  useEffect(() => {
    rememberClientesView(tenantId, current)
  }, [tenantId, current])

  return (
    <nav className="clientes-view-switch" aria-label="Vista de Clientes">
      {VIEWS.map((v) => {
        const route = clientesViewRoute(tenantId, v.id)
        const selected = v.id === current
        return (
          <a
            key={v.id}
            href={panelHref(route)}
            aria-current={selected ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault()
              if (!selected) navigatePanel(route)
            }}
          >
            {v.label}
          </a>
        )
      })}
    </nav>
  )
}
