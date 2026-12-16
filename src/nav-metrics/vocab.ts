/**
 * DEC-338 (4) — vocabulário fechado do ponto de navegação (uso das abas).
 *
 * Partilhado pelo painel (quem envia) e pelo Worker (quem valida e grava). Um ponto diz só
 * área, vista, origem e largura; o papel vem da membership no servidor. Nada de id de pessoa,
 * de contato nem texto livre: um valor fora destas listas é recusado.
 */

export const NAV_AREAS = [
  'inicio',
  'conversas',
  'acompanhamento',
  'agenda',
  'clientes',
  'clinica',
  'avisos',
] as const
export type NavArea = (typeof NAV_AREAS)[number]

/** Vistas: as secções das rotas do painel; `-` quando a área não tem secção. */
export const NAV_VIEWS = [
  '-',
  // Conversas
  'lista',
  'thread',
  'contato',
  // Acompanhar
  'quadro',
  'detalhe',
  // Agenda
  'dia',
  'semana',
  'agendar',
  'compromisso',
  // Clientes
  'ficha',
  // Clínica
  'hub',
  'conferir',
  'servicos',
  'servico',
  'palavras',
  'recursos',
  'profissional',
  'sala',
  'horarios',
  'whatsapp',
  'whatsapp-trocar',
  'whatsapp-historico',
  'whatsapp-desconectar',
  'whatsapp-dev-sync',
  'recebimento',
  'conhecimento',
  'assistente',
  'assistente-protecoes',
  'assistente-avaliacoes',
  'equipe',
] as const
export type NavView = (typeof NAV_VIEWS)[number]

/**
 * Origem da abertura: a aba da barra ou do menu lateral, o toque repetido na aba ativa, o
 * «Agendar» do centro da barra do celular, ou qualquer outro caminho (cartão, link, entrada,
 * voltar do navegador), que conta como `link`.
 */
export const NAV_ORIGINS = ['aba', 'link', 'toque_repetido', 'agendar_centro'] as const
export type NavOrigin = (typeof NAV_ORIGINS)[number]

/** Pontos de quebra do painel: celular < 768, tablet < 1280, desktop a partir daí. */
export const NAV_WIDTHS = ['celular', 'tablet', 'desktop'] as const
export type NavWidth = (typeof NAV_WIDTHS)[number]

export type NavPoint = { area: NavArea; view: NavView; origin: NavOrigin; width: NavWidth }

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

/** Lê o corpo de um pedido; devolve `null` se algum campo estiver fora do vocabulário. */
export function parseNavPoint(body: unknown): NavPoint | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (Object.keys(b).some((k) => !['area', 'view', 'origin', 'width'].includes(k))) return null
  if (!oneOf(NAV_AREAS, b.area)) return null
  if (!oneOf(NAV_VIEWS, b.view)) return null
  if (!oneOf(NAV_ORIGINS, b.origin)) return null
  if (!oneOf(NAV_WIDTHS, b.width)) return null
  return { area: b.area, view: b.view, origin: b.origin, width: b.width }
}
