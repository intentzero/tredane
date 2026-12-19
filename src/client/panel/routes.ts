import { parseClock, type ClockText } from './format/hour'
/** Rotas produtivas do painel (#22/#28/#29/#30). Sem React Router — pathname + history. */
import { commitPanelHref } from './leaveGuard'

function isCivilDateParam(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/** O detalhe aberto a partir da Semana volta à Semana, não ao Dia (`?from=semana`). */
function agendaFromWeek(search: string | undefined): true | undefined {
  if (!search) return undefined
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  return q.get('from') === 'semana' ? true : undefined
}

function agendaDateQuery(search: string | undefined): string | undefined {
  if (!search) return undefined
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const date = q.get('date')
  return isCivilDateParam(date) ? date : undefined
}

export type PanelArea =
  | 'inicio'
  | 'conversas'
  | 'acompanhamento'
  | 'agenda'
  | 'clientes'
  | 'clinica'
  | 'avisos'

/** Sub-rotas de Clientes (Opção C Confirmada): lista → ficha. */
export type ClientesSection = 'lista' | 'ficha'
/** Filtros da lista Clientes que se podem abrir por link (o resto fica no estado da tela). */
export type ClientesListFilter = 'concluded'

/** DEC-275(d): parte da ficha do serviço a abrir em foco. */
export type ClinicaFichaPart = 'quem'

export type ClinicaSection =
  | 'hub'
  | 'conferir'
  /** Fecho da configuração: a clínica pronta para atender (DEC-366). */
  | 'pronta'
  | 'servicos'
  | 'servico'
  | 'palavras'
  | 'recursos'
  | 'profissional'
  | 'sala'
  | 'horarios'
  | 'whatsapp'
  | 'whatsapp-trocar'
  | 'whatsapp-historico'
  | 'whatsapp-desconectar'
  | 'whatsapp-dev-sync'
  | 'recebimento'
  | 'identidade'
  | 'conhecimento'
  | 'assistente'
  | 'assistente-protecoes'
  | 'assistente-avaliacoes'
  | 'equipe'

/** Sub-rotas de Conversas (#29): lista → thread → contato. */
export type ConversasSection = 'lista' | 'thread' | 'contato'

/** Sub-rotas de Acompanhamento (#30): quadro por etapa → detalhe. */
export type AcompanhamentoSection = 'quadro' | 'detalhe'

/** Sub-rotas da Agenda (#35/#36): dia/semana → detalhe → Agendar. */
export type AgendaSection = 'dia' | 'semana' | 'agendar' | 'compromisso'

export type PanelRoute =
  | { kind: 'entrar' }
  /** Cadastro Clerk para convidada sem conta (DEC-021). */
  | { kind: 'cadastro' }
  | { kind: 'clinicas' }
  /** Aceite de convite (S3). Token fica na query/sessão — nunca no objeto da rota. */
  | { kind: 'invite-accept' }
  /** Início (TEL-14 / DEC-240): tela inicial da responsável e da atendente. */
  | { kind: 'area'; area: 'inicio'; tenantId: string }
  | {
      kind: 'area'
      area: 'conversas'
      tenantId: string
      section: ConversasSection
      conversationId?: string
      contactId?: string
      /** DEC-271(a): «N conversas com você» do Início abre a lista já em «Minhas» (`?filtro=minhas`). */
      filter?: 'mine'
      /**
       * Ficha aberta a partir do contato em andamento (folha da etapa, `?etapa=<id>`): o «Voltar»
       * da ficha devolve a essa folha e não à conversa (Paulo, 18/12/2026, «para onde vim»).
       */
      fromOpportunityId?: string
    }
  | {
      kind: 'area'
      area: 'acompanhamento'
      tenantId: string
      section: AcompanhamentoSection
      opportunityId?: string
    }
  | {
      kind: 'area'
      area: 'agenda'
      tenantId: string
      section: AgendaSection
      appointmentId?: string
      /** `compromisso` e `agendar` abertos a partir da Semana: o fundo e o «Voltar» são a Semana. */
      fromWeek?: boolean
      /** Contexto para sinal Pix (#38/#40) — query string em /agendar. */
      conversationId?: string
      contactId?: string
      opportunityId?: string
      /** Alerta «pago sem horário» — confirma com sinal já pago (#40). */
      alertId?: string
      /** Dia civil (AAAA-MM-DD) já escolhido na Agenda — abre o Agendar nesse dia. */
      date?: string
      /** Hora (HH:MM, fuso da clínica) e profissional escolhidos num horário livre da Agenda. */
      time?: ClockText
      professionalId?: string
      /** DEC-096: move o mesmo compromisso, com o formulário já preenchido. */
      rescheduleAppointmentId?: string
    }
  | {
      kind: 'area'
      area: 'clientes'
      tenantId: string
      section: ClientesSection
      contactId?: string
      /** DEC-251: «Ver em Clientes» do quadro abre a lista já em «Concluídos» (`?filtro=concluidos`). */
      filter?: ClientesListFilter
    }
  | {
      kind: 'area'
      area: 'clinica'
      tenantId: string
      section: ClinicaSection
      entityId?: string
      /** DEC-275(d): «Resolver na ficha» abre a ficha do serviço já em «Quem faz» (`?parte=quem`). */
      part?: ClinicaFichaPart
    }
  | {
      kind: 'area'
      area: 'avisos'
      tenantId: string
    }

const AREA_PATH: Record<PanelArea, string> = {
  inicio: 'inicio',
  conversas: 'conversas',
  acompanhamento: 'acompanhamento',
  agenda: 'agenda',
  clientes: 'clientes',
  clinica: 'clinica',
  avisos: 'avisos',
}

const PATH_AREA: Record<string, PanelArea> = {
  inicio: 'inicio',
  conversas: 'conversas',
  acompanhamento: 'acompanhamento',
  agenda: 'agenda',
  clientes: 'clientes',
  clinica: 'clinica',
  avisos: 'avisos',
}

function parseClinicaRest(rest: string | undefined): {
  section: ClinicaSection
  entityId?: string
} {
  if (!rest) return { section: 'hub' }
  const parts = rest.split('/').filter(Boolean)
  const head = parts[0]
  if (head === 'servicos') {
    if (parts[1] === 'novo') return { section: 'servico', entityId: 'novo' }
    if (parts[1] === 'palavras') return { section: 'palavras' }
    if (parts[1]) return { section: 'servico', entityId: decodeURIComponent(parts[1]) }
    return { section: 'servicos' }
  }
  if (head === 'recursos') {
    if (parts[1] === 'profissional') {
      const id = parts[2] === 'novo' ? 'novo' : parts[2]
      return {
        section: 'profissional',
        entityId: id ? decodeURIComponent(id) : 'novo',
      }
    }
    if (parts[1] === 'sala') {
      const id = parts[2] === 'novo' ? 'novo' : parts[2]
      return {
        section: 'sala',
        entityId: id ? decodeURIComponent(id) : 'novo',
      }
    }
    if (parts[1] === 'salas') return { section: 'recursos', entityId: 'salas' }
    return { section: 'recursos' }
  }
  if (head === 'horarios') return { section: 'horarios' }
  if (head === 'conferir') return { section: 'conferir' }
  if (head === 'pronta') return { section: 'pronta' }
  if (head === 'whatsapp') {
    if (parts[1] === 'trocar') return { section: 'whatsapp-trocar' }
    if (parts[1] === 'historico') return { section: 'whatsapp-historico' }
    if (parts[1] === 'desconectar') return { section: 'whatsapp-desconectar' }
    if (parts[1] === 'dev-sync') return { section: 'whatsapp-dev-sync' }
    return { section: 'whatsapp' }
  }
  if (head === 'recebimento') return { section: 'recebimento' }
  if (head === 'identidade') return { section: 'identidade' }
  if (head === 'conhecimento') return { section: 'conhecimento' }
  if (head === 'assistente') {
    // `/assistente/persona` legado (DEC-089 revista) → índice do assistente
    if (parts[1] === 'protecoes') return { section: 'assistente-protecoes' }
    if (parts[1] === 'avaliacoes') return { section: 'assistente-avaliacoes' }
    return { section: 'assistente' }
  }
  if (head === 'equipe') return { section: 'equipe' }
  return { section: 'hub' }
}

function parseConversasRest(rest: string | undefined): {
  section: ConversasSection
  conversationId?: string
  contactId?: string
} {
  if (!rest) return { section: 'lista' }
  const parts = rest.split('/').filter(Boolean)
  if (parts[0] === 'contato' && parts[1]) {
    return { section: 'contato', contactId: decodeURIComponent(parts[1]) }
  }
  const conversationId = decodeURIComponent(parts[0]!)
  if (parts[1] === 'contato') {
    return { section: 'contato', conversationId, contactId: undefined }
  }
  return { section: 'thread', conversationId }
}

/**
 * Para onde leva «Ir para o painel» quando o endereço não leva a nenhuma tela: o Início da
 * clínica que está no endereço (`/c/:clínica/…` ou `/t/:clínica/…`), se houver; senão a
 * escolha da clínica, ou a entrada sem sessão. O acesso à clínica é revalidado ao abrir (DEC-017).
 */
export function fallbackPanelRoute(pathname: string, signedIn: boolean): PanelRoute {
  if (!signedIn) return { kind: 'entrar' }
  const m = /^\/[ct]\/([^/]+)/.exec(pathname)
  let tenantId = ''
  try {
    tenantId = m ? decodeURIComponent(m[1]!).trim() : ''
  } catch {
    tenantId = ''
  }
  return tenantId ? { kind: 'area', area: 'inicio', tenantId } : { kind: 'clinicas' }
}

export function resolvePanelRoute(pathname: string, search = ''): PanelRoute | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  // Prefixo: links antigos do Clerk SignIn (/entrar/factor-one etc.) caem no formulário próprio.
  if (path === '/entrar' || path.startsWith('/entrar/')) return { kind: 'entrar' }
  // Prefixo: Clerk SignUp usa /cadastro/verify-email-address etc.
  if (path === '/cadastro' || path.startsWith('/cadastro/')) return { kind: 'cadastro' }
  if (path === '/clinicas') return { kind: 'clinicas' }
  // Link do e-mail (#25 / S3): `/invite/accept?token=…` — token não entra na rota.
  if (path === '/invite/accept') return { kind: 'invite-accept' }

  // Link do e-mail de suporte (#897, DEC-030): `/t/:clínica/support-requests/:id` abre o pedido em Equipe.
  const support = /^\/t\/([^/]+)\/support-requests\/([^/]+)$/.exec(path)
  if (support) {
    const tenantId = decodeURIComponent(support[1] ?? '')
    const entityId = decodeURIComponent(support[2] ?? '')
    if (tenantId && entityId) {
      return { kind: 'area', area: 'clinica', tenantId, section: 'equipe', entityId }
    }
  }

  const match = /^\/c\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(path)
  if (!match) return null
  const tenantId = decodeURIComponent(match[1] ?? '')
  const areaSeg = match[2] ?? ''
  const area = PATH_AREA[areaSeg]
  if (!tenantId || !area) return null
  if (area === 'avisos' || area === 'inicio') {
    return { kind: 'area', area, tenantId }
  }
  if (area === 'clinica') {
    const { section, entityId } = parseClinicaRest(match[3])
    const parte = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('parte')
    return {
      kind: 'area',
      area: 'clinica',
      tenantId,
      section,
      entityId,
      ...(section === 'servico' && parte === 'quem' ? { part: 'quem' as const } : {}),
    }
  }
  if (area === 'conversas') {
    const parsed = parseConversasRest(match[3])
    const query = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
    const filtro = query.get('filtro')
    const etapa = query.get('etapa')?.trim()
    return {
      kind: 'area',
      area: 'conversas',
      tenantId,
      section: parsed.section,
      conversationId: parsed.conversationId,
      contactId: parsed.contactId,
      ...(parsed.section === 'lista' && filtro === 'minhas' ? { filter: 'mine' as const } : {}),
      ...(parsed.section === 'contato' && etapa ? { fromOpportunityId: etapa } : {}),
    }
  }
  if (area === 'acompanhamento') {
    const rest = match[3]
    if (rest) {
      const opportunityId = decodeURIComponent(rest.split('/')[0]!)
      return {
        kind: 'area',
        area: 'acompanhamento',
        tenantId,
        section: 'detalhe',
        opportunityId,
      }
    }
    return {
      kind: 'area',
      area: 'acompanhamento',
      tenantId,
      section: 'quadro',
    }
  }
  if (area === 'agenda') {
    const parts = (match[3] ?? '').split('/').filter(Boolean)
    const head = parts[0]
    const date = agendaDateQuery(search)
    if (head === 'agendar') {
      const q = new URLSearchParams(search?.startsWith('?') ? search.slice(1) : (search ?? ''))
      const pick = (key: string) => q.get(key) || undefined
      return {
        kind: 'area',
        area: 'agenda',
        tenantId,
        section: 'agendar',
        date,
        conversationId: pick('conversationId'),
        contactId: pick('contactId'),
        opportunityId: pick('opportunityId'),
        alertId: pick('alertId'),
        rescheduleAppointmentId: pick('rescheduleAppointmentId'),
        time: parseClock(q.get('time')),
        professionalId: pick('professionalId'),
        fromWeek: agendaFromWeek(search),
      }
    }
    if (head === 'semana') {
      return { kind: 'area', area: 'agenda', tenantId, section: 'semana' }
    }
    if (head === 'compromisso' && parts[1]) {
      return {
        kind: 'area',
        area: 'agenda',
        tenantId,
        section: 'compromisso',
        appointmentId: decodeURIComponent(parts[1]),
        date,
        fromWeek: agendaFromWeek(search),
      }
    }
    return { kind: 'area', area: 'agenda', tenantId, section: 'dia', date }
  }
  if (area === 'clientes') {
    const rest = match[3]
    if (rest) {
      const contactId = decodeURIComponent(rest.split('/')[0]!)
      return {
        kind: 'area',
        area: 'clientes',
        tenantId,
        section: 'ficha',
        contactId,
      }
    }
    const filtro = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('filtro')
    return filtro === 'concluidos'
      ? { kind: 'area', area: 'clientes', tenantId, section: 'lista', filter: 'concluded' }
      : { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
  }
  return null
}

export function panelHref(route: PanelRoute): string {
  switch (route.kind) {
    case 'entrar':
      return '/entrar'
    case 'cadastro':
      return '/cadastro'
    case 'clinicas':
      return '/clinicas'
    case 'invite-accept':
      return '/invite/accept'
    case 'area': {
      const base = `/c/${encodeURIComponent(route.tenantId)}/${AREA_PATH[route.area]}`
      if (route.area === 'avisos' || route.area === 'inicio') return base
      if (route.area === 'conversas') {
        if (route.section === 'lista') return route.filter === 'mine' ? `${base}?filtro=minhas` : base
        const from = route.fromOpportunityId
          ? `?etapa=${encodeURIComponent(route.fromOpportunityId)}`
          : ''
        if (route.section === 'contato' && route.contactId && !route.conversationId) {
          return `${base}/contato/${encodeURIComponent(route.contactId)}${from}`
        }
        if (route.section === 'contato' && route.conversationId) {
          return `${base}/${encodeURIComponent(route.conversationId)}/contato${from}`
        }
        if (route.conversationId) {
          return `${base}/${encodeURIComponent(route.conversationId)}`
        }
        return base
      }
      if (route.area === 'acompanhamento') {
        if (route.section === 'detalhe' && route.opportunityId) {
          return `${base}/${encodeURIComponent(route.opportunityId)}`
        }
        return base
      }
      if (route.area === 'agenda') {
        if (route.section === 'agendar') {
          const q = new URLSearchParams()
          if (route.conversationId) q.set('conversationId', route.conversationId)
          if (route.contactId) q.set('contactId', route.contactId)
          if (route.opportunityId) q.set('opportunityId', route.opportunityId)
          if (route.alertId) q.set('alertId', route.alertId)
          if (route.rescheduleAppointmentId) q.set('rescheduleAppointmentId', route.rescheduleAppointmentId)
          if (isCivilDateParam(route.date)) q.set('date', route.date)
          if (route.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(route.time)) q.set('time', route.time)
          if (route.professionalId) q.set('professionalId', route.professionalId)
          if (route.fromWeek) q.set('from', 'semana')
          const qs = q.toString()
          return qs ? `${base}/agendar?${qs}` : `${base}/agendar`
        }
        if (route.section === 'semana') return `${base}/semana`
        if (route.section === 'compromisso' && route.appointmentId) {
          const path = `${base}/compromisso/${encodeURIComponent(route.appointmentId)}`
          const q = new URLSearchParams()
          if (isCivilDateParam(route.date)) q.set('date', route.date)
          if (route.fromWeek) q.set('from', 'semana')
          const qs = q.toString()
          return qs ? `${path}?${qs}` : path
        }
        if (route.section === 'dia' && isCivilDateParam(route.date)) {
          return `${base}?date=${route.date}`
        }
        return base
      }
      if (route.area === 'clientes') {
        if (route.section === 'ficha' && route.contactId) {
          return `${base}/${encodeURIComponent(route.contactId)}`
        }
        if (route.filter === 'concluded') return `${base}?filtro=concluidos`
        return base
      }
      if (route.area !== 'clinica') return base
      switch (route.section) {
        case 'hub':
          return base
        case 'conferir':
          return `${base}/conferir`
        case 'pronta':
          return `${base}/pronta`
        case 'servicos':
          return `${base}/servicos`
        case 'servico':
          return `${base}/servicos/${encodeURIComponent(route.entityId ?? 'novo')}${route.part === 'quem' ? '?parte=quem' : ''}`
        case 'palavras':
          return `${base}/servicos/palavras`
        case 'recursos':
          return route.entityId === 'salas' ? `${base}/recursos/salas` : `${base}/recursos`
        case 'profissional':
          return `${base}/recursos/profissional/${encodeURIComponent(route.entityId ?? 'novo')}`
        case 'sala':
          return `${base}/recursos/sala/${encodeURIComponent(route.entityId ?? 'novo')}`
        case 'horarios':
          return `${base}/horarios`
        case 'whatsapp':
          return `${base}/whatsapp`
        case 'whatsapp-trocar':
          return `${base}/whatsapp/trocar`
        case 'whatsapp-historico':
          return `${base}/whatsapp/historico`
        case 'whatsapp-desconectar':
          return `${base}/whatsapp/desconectar`
        case 'whatsapp-dev-sync':
          return `${base}/whatsapp/dev-sync`
        case 'recebimento':
          return `${base}/recebimento`
        case 'identidade':
          return `${base}/identidade`
        case 'conhecimento':
          return `${base}/conhecimento`
        case 'assistente':
          return `${base}/assistente`
        case 'assistente-protecoes':
          return `${base}/assistente/protecoes`
        case 'assistente-avaliacoes':
          return `${base}/assistente/avaliacoes`
        case 'equipe':
          return `${base}/equipe`
      }
    }
  }
}

export function areaTitle(area: PanelArea): string {
  switch (area) {
    case 'inicio':
      return 'Início'
    case 'conversas':
      return 'Conversas'
    case 'acompanhamento':
      return 'Acompanhar'
    case 'agenda':
      return 'Agenda'
    case 'clientes':
      return 'Clientes'
    case 'clinica':
      return 'Clínica'
    case 'avisos':
      return 'Avisos no celular'
  }
}

/** Rótulo curto na barra inferior em 360 px (DEC-045). */
export function areaNavLabel(area: PanelArea): string {
  if (area === 'acompanhamento') return 'Acompanhar'
  return areaTitle(area)
}

export function navigatePanel(route: PanelRoute, replace = false): void {
  commitPanelHref(panelHref(route), replace)
}

/** Rota de área do shell — Clínica hub (#28); Conversas (#29); Acompanhamento (#30). */
export function areaRoute(tenantId: string, area: PanelArea): PanelRoute {
  if (area === 'clinica') {
    return { kind: 'area', area: 'clinica', tenantId, section: 'hub' }
  }
  if (area === 'avisos' || area === 'inicio') {
    return { kind: 'area', area, tenantId }
  }
  if (area === 'conversas') {
    return { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
  }
  if (area === 'acompanhamento') {
    return { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
  }
  if (area === 'clientes') {
    return { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
  }
  return { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
}

/**
 * Tela inicial depois de entrar ou de escolher a clínica (DEC-240): o Início
 * para a responsável e a atendente; a profissional abre na Agenda (DEC-204).
 */
export function homeRoute(tenantId: string, role: string | null | undefined): PanelRoute {
  if (role === 'professional') {
    return { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
  }
  return { kind: 'area', area: 'inicio', tenantId }
}

/** Raiz do painel: o antigo placeholder F0 foi removido; `/` envia para o login. */
export function resolveRootRedirect(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  return path === '/' ? '/entrar' : null
}
