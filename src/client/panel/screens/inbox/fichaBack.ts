import type { PanelRoute } from '../../routes'

/** De onde a ficha do contato foi aberta; decide para onde o «Voltar» leva. */
export type FichaOrigin = {
  tenantId: string
  /** Conversas (conversa ou lista) ou Clientes (diretório). */
  origin: 'conversas' | 'clientes'
  conversationId?: string
  /** Aberta pela folha do contato em andamento (etapa): volta a essa folha. */
  fromOpportunityId?: string
}

/**
 * Único destino do «Voltar» da ficha (botão do cabeçalho e «Voltar» do erro): o sítio de onde se
 * veio (Paulo, 18/12/2026, «para onde vim»). A folha da etapa vem primeiro porque a ficha que ela
 * abre vive em Conversas, e sem isto o «Voltar» subia para a conversa.
 */
export function fichaBackRoute({
  tenantId,
  origin,
  conversationId,
  fromOpportunityId,
}: FichaOrigin): PanelRoute {
  if (fromOpportunityId) {
    return {
      kind: 'area',
      area: 'acompanhamento',
      tenantId,
      section: 'detalhe',
      opportunityId: fromOpportunityId,
    }
  }
  if (origin === 'clientes') return { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
  if (conversationId) {
    return { kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId }
  }
  return { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
}

/**
 * Depois de excluir o contato: a lista de onde se veio, nunca a conversa nem a folha da etapa,
 * que já não existem.
 */
export function fichaAfterDeleteRoute({ tenantId, origin, fromOpportunityId }: FichaOrigin): PanelRoute {
  if (fromOpportunityId) {
    return { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
  }
  if (origin === 'clientes') return { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
  return { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
}
