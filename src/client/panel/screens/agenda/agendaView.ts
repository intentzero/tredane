import type { PanelRoute } from '../../routes'

/**
 * DEC-338 (3): a aba Agenda volta à última vista usada (Dia ou Semana) nesta sessão, como a aba
 * Clientes volta à última vista (`clientesView.ts`). Também diz ao Agendar ao lado (DEC-320) de
 * que vista veio, porque a rota do Agendar não a diz. Só memória: recarregar volta ao Dia.
 */
export type AgendaView = 'day' | 'week'

const lastByTenant = new Map<string, AgendaView>()

export function lastAgendaView(tenantId: string): AgendaView {
  return lastByTenant.get(tenantId) ?? 'day'
}

export function rememberAgendaView(tenantId: string, view: AgendaView): void {
  lastByTenant.set(tenantId, view)
}

/** Só para testes. */
export function resetAgendaViews(): void {
  lastByTenant.clear()
}

/** Para onde vai a aba Agenda: o Dia ou a Semana, como ficou. */
export function agendaTabRoute(tenantId: string): PanelRoute {
  return lastAgendaView(tenantId) === 'week'
    ? { kind: 'area', area: 'agenda', tenantId, section: 'semana' }
    : { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
}
