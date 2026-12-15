import type { PanelRoute } from '../../routes'

/**
 * DEC-334: no celular a aba Clientes tem duas vistas — «Em andamento» (a lista por etapa do
 * Acompanhar, rota `/acompanhamento`) e «Todas» (a lista de Clientes, rota `/clientes`).
 * A aba volta à última vista usada nesta sessão; na primeira vez, «Em andamento».
 * Só memória: recarregar a página volta ao padrão.
 */
export type ClientesView = 'andamento' | 'todas'

const lastByTenant = new Map<string, ClientesView>()

export function lastClientesView(tenantId: string): ClientesView {
  return lastByTenant.get(tenantId) ?? 'andamento'
}

export function rememberClientesView(tenantId: string, view: ClientesView): void {
  lastByTenant.set(tenantId, view)
}

/** Só para testes. */
export function resetClientesViews(): void {
  lastByTenant.clear()
}

export function clientesViewRoute(tenantId: string, view: ClientesView): PanelRoute {
  return view === 'andamento'
    ? { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
    : { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
}

/** Para onde vai a aba Clientes da barra do celular. */
export function clientesTabRoute(tenantId: string): PanelRoute {
  return clientesViewRoute(tenantId, lastClientesView(tenantId))
}
