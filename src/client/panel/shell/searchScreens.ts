import type { PanelRoute } from '../routes'

/**
 * Telas que a busca única oferece em «Ir para» (DEC-269(f), Paulo 11/12/2026): só ir a
 * telas, nunca ações (agendar, enviar link, bloquear). A lista segue o que o papel já
 * vê no menu: a Clínica e as suas telas só para a responsável (DEC-042); a profissional
 * não tem busca (DEC-204).
 */
export type SearchScreen = {
  id: string
  label: string
  /** Onde fica, para distinguir «Equipe» da Clínica de uma área. */
  where?: string
  /** Outros nomes por que a pessoa procura a tela. */
  aliases?: readonly string[]
  route: PanelRoute
}

export function searchScreens(tenantId: string, isOwner: boolean): SearchScreen[] {
  const areas: SearchScreen[] = [
    { id: 'inicio', label: 'Início', route: { kind: 'area', area: 'inicio', tenantId } },
    {
      id: 'conversas',
      label: 'Conversas',
      aliases: ['mensagens', 'whatsapp', 'chat'],
      route: { kind: 'area', area: 'conversas', tenantId, section: 'lista' },
    },
    {
      id: 'acompanhar',
      label: 'Acompanhar',
      aliases: ['quadro', 'pipeline', 'etapas', 'funil'],
      route: { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' },
    },
    {
      id: 'agenda',
      label: 'Agenda',
      aliases: ['dia', 'horários', 'marcações'],
      route: { kind: 'area', area: 'agenda', tenantId, section: 'dia' },
    },
    {
      id: 'semana',
      label: 'Agenda da semana',
      aliases: ['semana'],
      route: { kind: 'area', area: 'agenda', tenantId, section: 'semana' },
    },
    {
      id: 'clientes',
      label: 'Clientes',
      aliases: ['contatos', 'fichas'],
      route: { kind: 'area', area: 'clientes', tenantId, section: 'lista' },
    },
    {
      id: 'avisos',
      label: 'Avisos',
      aliases: ['notificações', 'sino', 'push'],
      route: { kind: 'area', area: 'avisos', tenantId },
    },
  ]
  if (!isOwner) return areas
  const clinic = (
    id: string,
    label: string,
    section: Extract<PanelRoute, { area: 'clinica' }>['section'],
    aliases: string[] = [],
    entityId?: string,
  ): SearchScreen => ({
    id: `clinica-${id}`,
    label,
    where: 'Clínica',
    aliases,
    route: { kind: 'area', area: 'clinica', tenantId, section, ...(entityId ? { entityId } : {}) },
  })
  return [
    ...areas,
    {
      id: 'clinica',
      label: 'Clínica',
      aliases: ['configurar', 'configurações', 'ajustes'],
      route: { kind: 'area', area: 'clinica', tenantId, section: 'hub' },
    },
    clinic('horarios', 'Horário da clínica', 'horarios', ['expediente', 'abertura', 'feriados']),
    clinic('servicos', 'Serviços', 'servicos', ['catálogo', 'preços', 'procedimentos']),
    clinic('profissionais', 'Profissionais', 'recursos', ['equipe de atendimento']),
    clinic('salas', 'Salas e equipamentos', 'recursos', ['sala', 'equipamento'], 'salas'),
    clinic('whatsapp', 'WhatsApp', 'whatsapp', ['número', 'conectar']),
    clinic('recebimento', 'Recebimento de sinais', 'recebimento', ['pix', 'sinal', 'pagamento']),
    clinic('assistente', 'Assistente', 'assistente', ['ia', 'inteligência artificial', 'robô']),
    clinic('equipe', 'Equipe', 'equipe', ['convites', 'membros', 'acessos']),
  ]
}

/** Minúsculas e sem acentos: «agenda» acha «Agenda», «inicio» acha «Início». */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
}

/**
 * Telas cujo nome (ou outro nome) tem uma palavra que começa pelo texto escrito.
 * Uma letra basta: são poucas telas e o nome é conhecido. Nome primeiro, depois outros nomes.
 */
export function matchScreens(screens: SearchScreen[], raw: string, limit = 4): SearchScreen[] {
  const q = normalizeSearch(raw)
  if (!q || /^[\d\s()+.-]+$/.test(q)) return []
  const starts = (text: string) => {
    const n = normalizeSearch(text)
    return n.startsWith(q) || n.split(/\s+/).some((w) => w.startsWith(q))
  }
  const byName = screens.filter((s) => starts(s.label))
  const byAlias = screens.filter((s) => !byName.includes(s) && (s.aliases ?? []).some(starts))
  return [...byName, ...byAlias].slice(0, limit)
}
