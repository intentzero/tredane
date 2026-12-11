/**
 * Cabeçalhos do Cloudflare AI Gateway comuns a todos os adaptadores (ADR-0021 §4.3).
 *
 * - `cf-aig-collect-log-payload: false`: o gateway não guarda o conteúdo (DEC-011; evidência GATE-06).
 * - `cf-aig-skip-cache: true`: respostas personalizadas nunca são reutilizadas entre pedidos (S8 #179).
 *   A cache de prompt do fornecedor é outra coisa e não depende deste cabeçalho.
 */
export const GATEWAY_PRIVACY_HEADERS = {
  'cf-aig-collect-log-payload': 'false',
  'cf-aig-skip-cache': 'true',
} as const

export type GatewayAuth = {
  gatewayToken: string
  /** Alias da chave do fornecedor guardada no gateway (BYOK). */
  byokAlias?: string
}

/** Autenticação no gateway e privacidade, sem nada do fornecedor. */
export function gatewayHeaders(auth: GatewayAuth): Record<string, string> {
  return {
    'content-type': 'application/json',
    'cf-aig-authorization': `Bearer ${auth.gatewayToken}`,
    ...GATEWAY_PRIVACY_HEADERS,
  }
}
