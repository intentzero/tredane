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
 * DEC-357: o título «Clientes» e um seletor de dois segmentos com 48 px, no trilho afundado
 * dos outros seletores do painel; é o único nível de escolha no topo da tela.
 */
export function ClientesViewSwitch({ tenantId, current }: Props) {
  // Corre de novo quando a área volta a ficar visível (Activity), por isso guarda a vista à vista.
  useEffect(() => {
    rememberClientesView(tenantId, current)
  }, [tenantId, current])

  return (
    <div className="clientes-view-head">
      <h1 className="clientes-view-title">Clientes</h1>
      <nav className="panel-segmented clientes-view-switch" aria-label="Vista de Clientes">
        {VIEWS.map((v) => {
        const route = clientesViewRoute(tenantId, v.id)
        const selected = v.id === current
        return (
          <a
            key={v.id}
            className="panel-segmented-item"
            data-selected={selected ? '' : undefined}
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
    </div>
  )
}
