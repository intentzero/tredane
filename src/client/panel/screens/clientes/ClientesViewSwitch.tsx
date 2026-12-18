import { useEffect } from 'react'
import { navigatePanel } from '../../routes'
import { Segmented, type SegmentedOption } from '../../ui/Segmented'
import { clientesViewRoute, rememberClientesView, type ClientesView } from './clientesView'

const VIEWS: ReadonlyArray<SegmentedOption<ClientesView>> = [
  { id: 'andamento', label: 'Em andamento' },
  { id: 'todas', label: 'Todas' },
]

type Props = {
  tenantId: string
  current: ClientesView
}

/**
 * DEC-334: «Em andamento · Todas» no topo de Clientes, só no celular. Cada vista tem o seu
 * endereço: escolher uma navega, e cada área guarda o seu estado (KeptAreas).
 * DEC-357: o título «Clientes» e um seletor de dois segmentos com 48 px; é o único nível de
 * escolha no topo da tela. DEC-377 (2): o seletor é o `Segmented` partilhado.
 */
export function ClientesViewSwitch({ tenantId, current }: Props) {
  // Corre de novo quando a área volta a ficar visível (Activity), por isso guarda a vista à vista.
  useEffect(() => {
    rememberClientesView(tenantId, current)
  }, [tenantId, current])

  return (
    <div className="clientes-view-head">
      <h1 className="clientes-view-title">Clientes</h1>
      <Segmented
        aria-label="Vista de Clientes"
        options={VIEWS}
        value={current}
        onChange={(next) => {
          if (next && next !== current) navigatePanel(clientesViewRoute(tenantId, next))
        }}
      />
    </div>
  )
}
