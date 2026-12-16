import type { PanelRoute } from '../../routes'

/**
 * DEC-338 (3): a aba Agenda volta à vista em que se estava (Dia ou Semana), como a aba
 * Clientes volta à última vista (DEC-334). Só memória da sessão: recarregar volta ao Dia.
 */
export type AgendaView = 'day' | 'week'

let last: AgendaView = 'day'

export function lastAgendaView(): AgendaView {
  return last
}

export function rememberAgendaView(view: AgendaView): void {
  last = view
}

/** Só para testes. */
export function resetAgendaView(): void {
  last = 'day'
}

/** Para onde vai a aba Agenda: hoje, na vista lembrada. */
export function agendaTabRoute(tenantId: string): PanelRoute {
  return { kind: 'area', area: 'agenda', tenantId, section: last === 'week' ? 'semana' : 'dia' }
}
