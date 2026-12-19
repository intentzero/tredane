import { isCentralAuditAction, type CentralAuditAction } from '../../db/admin/central-audit'
import type {
  AdminTenantRow,
  AdminTenantStatus,
  ChannelStatus,
  ClinicHealth,
  AuditCategory,
  AuditPerson,
  HealthSituation,
  SupportItem,
  SupportPerson,
  SupportState,
} from './api'
import { midSentence } from '../ui/midSentence'

/** Estado mostrado ao operador. «Em configuração» não existe no D1: é ativa sem nenhuma owner ativa. */
export type TenantDisplayState = 'active' | 'onboarding' | 'suspended' | 'pending_deletion'

export function tenantDisplayState(t: Pick<AdminTenantRow, 'status' | 'ownerCount'>): TenantDisplayState {
  if (t.status === 'suspended') return 'suspended'
  if (t.status === 'pending_deletion') return 'pending_deletion'
  return t.ownerCount === 0 ? 'onboarding' : 'active'
}

export const STATE_LABEL: Record<TenantDisplayState, string> = {
  active: 'Ativa',
  onboarding: 'Em configuração',
  suspended: 'Suspensa',
  pending_deletion: 'Exclusão pendente',
}

export const STATE_TONE: Record<TenantDisplayState, PillTone> = {
  active: 'ok',
  onboarding: 'info',
  suspended: 'warn',
  pending_deletion: 'bad',
}

export type PillTone = 'ok' | 'warn' | 'bad' | 'neutral' | 'info'

export const CHANNEL_LABEL: Record<ChannelStatus, string> = {
  connected: 'Ligado',
  pending: 'Pendente',
  error: 'Erro',
  not_connected: 'Não ligado',
  not_configured: 'Não configurado',
}

export const CHANNEL_TONE: Record<ChannelStatus, PillTone> = {
  connected: 'ok',
  pending: 'warn',
  error: 'bad',
  not_connected: 'neutral',
  not_configured: 'neutral',
}

const DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

export function formatDate(ms: number): string {
  return DATE.format(new Date(ms))
}

/** Sem acentos e em minúsculas, para a busca por nome. */
export function foldText(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

export type StateFilter = 'all' | TenantDisplayState

export const FILTERS: ReadonlyArray<{ id: StateFilter; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'active', label: 'Ativas' },
  { id: 'onboarding', label: 'Em configuração' },
  { id: 'suspended', label: 'Suspensas' },
  { id: 'pending_deletion', label: 'Exclusão pendente' },
]

export function isDeleted(status: AdminTenantStatus): boolean {
  return status === 'pending_deletion'
}

const DATE_TIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})
const TIME = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })

/** «14:12» se for hoje, senão «16/11 14:12» (fuso do operador). */
export function formatReading(ms: number, nowMs = Date.now()): string {
  const d = new Date(ms)
  return DAY.format(d) === DAY.format(new Date(nowMs)) ? TIME.format(d) : DATE_TIME.format(d).replace(',', '')
}

export const SITUATION_LABEL: Record<HealthSituation, string> = {
  critical: 'Crítico',
  attention: 'Atenção',
  normal: 'Normal',
  no_data: 'Sem dados',
  inactive: 'Inativa',
}

export const SITUATION_TONE: Record<HealthSituation, PillTone> = {
  critical: 'bad',
  attention: 'warn',
  normal: 'ok',
  no_data: 'neutral',
  inactive: 'neutral',
}

export const ALERT_LABEL: Record<string, string> = {
  'outbox.stale': 'Envios pendentes acima do limiar',
  'outbound.uncertain': 'Envios com estado incerto',
  'ai.failure': 'Jobs de IA falhados na última hora',
  'schema.mismatch': 'Schema fora de versão',
}

/** Motivos legíveis por que uma clínica precisa de atenção (alertas + sinais de falha). */
export function healthReasons(c: ClinicHealth): string[] {
  const out: string[] = []
  if (c.whatsapp.status === 'error') out.push('WhatsApp interrompido pela Meta')
  for (const a of c.alerts) out.push(`${ALERT_LABEL[a.kind] ?? a.kind}${a.value !== null ? ` (${a.value})` : ''}`)
  const n = c.counts
  if (n?.failedOutbox) out.push(`${n.failedOutbox} envio(s) falhado(s)`)
  if (n?.uncertainOutbound && !c.alerts.some((a) => a.kind === 'outbound.uncertain')) {
    out.push(`${n.uncertainOutbound} envio(s) com estado incerto`)
  }
  if (n?.llmJobsFailed1h && !c.alerts.some((a) => a.kind === 'ai.failure')) {
    out.push(`${n.llmJobsFailed1h} job(s) de IA falhado(s) na última hora`)
  }
  return out
}

export const SUPPORT_LABEL: Record<SupportState, string> = {
  awaiting_owner: 'Aguarda owner',
  approved: 'Aprovado',
  active: 'Ativa',
  session_expired: 'Expirou',
  ended: 'Encerrada',
  revoked: 'Revogada',
  rejected: 'Rejeitado',
  request_expired: 'Pedido expirou',
  cancelled: 'Cancelado',
}

export const SUPPORT_TONE: Record<SupportState, PillTone> = {
  awaiting_owner: 'warn',
  approved: 'ok',
  active: 'info',
  session_expired: 'neutral',
  ended: 'neutral',
  revoked: 'bad',
  rejected: 'bad',
  request_expired: 'neutral',
  cancelled: 'neutral',
}

/** Estados em que o pedido ainda anda (filtro «Abertos»). */
export const SUPPORT_OPEN: readonly SupportState[] = ['awaiting_owner', 'approved', 'active']

export const personLabel = (p: SupportPerson | null): string => p?.displayName || p?.email || p?.clerkUserId || '—'

/** «18 min», «2 h», «21 h» — arredonda para cima nos minutos e para baixo nas horas. */
export function formatSpan(ms: number): string {
  const min = Math.ceil(ms / 60_000)
  if (min < 60) return `${Math.max(1, min)} min`
  return `${Math.floor(ms / 3_600_000)} h`
}

/** Linha secundária do estado: quem decidiu ou quem encerrou, e quando. */
export function supportDetail(i: SupportItem): string | null {
  if (i.state === 'approved' || i.state === 'rejected') {
    return i.decider ? `por ${personLabel(i.decider)}${i.decidedAt ? `, ${formatReading(i.decidedAt)}` : ''}` : null
  }
  if (i.state === 'revoked') return i.revokedBy ? `por ${personLabel(i.revokedBy)}` : null
  if (i.state === 'ended') return 'pelo operador'
  return null
}

/** Prazo ou duração conforme o estado. */
export function supportTiming(i: SupportItem): string {
  if (i.state === 'awaiting_owner' && i.remainingMs !== null) return `expira em ${formatSpan(i.remainingMs)}`
  if (i.state === 'active' && i.remainingMs !== null) return `restam ${formatSpan(i.remainingMs)}`
  if (i.durationMs !== null) return formatSpan(i.durationMs)
  return '—'
}

/** Um texto por ação da lista fechada; uma ação nova sem texto não compila (`central-audit.ts`). */
export const AUDIT_ACTION_LABEL: Record<CentralAuditAction, string> = {
  'tenant.create': 'Criou a clínica',
  'tenant.update': 'Editou a clínica',
  'tenant.suspend': 'Suspendeu a clínica',
  'tenant.reactivate': 'Reativou a clínica',
  'tenant.pending_deletion': 'Iniciou a exclusão da clínica',
  'tenant.deletion_command.enqueue': 'Enfileirou a exclusão',
  'tenant.purge.step': 'Passo do expurgo',
  'tenant.purge.memberships_revoked': 'Revogou os acessos no expurgo',
  'tenant.purge.deadline_alert': 'Alerta de prazo do expurgo',
  'tenant.purged': 'Clínica expurgada',
  'owner.assign': 'Atribuiu owner',
  'owner.promote': 'Promoveu a owner',
  'owner.demote': 'Despromoveu owner',
  'owner.remove': 'Removeu owner',
  'owner.replace': 'Substituiu owner',
  'membership.activate': 'Ativou membro',
  'membership.revoke': 'Revogou membro',
  'membership.role': 'Mudou o papel do membro',
  'invitation.create': 'Enviou convite',
  'invitation.resend': 'Reenviou convite',
  'invitation.cancel': 'Cancelou convite',
  'invitation.accept': 'Aceitou convite',
  'support.request.create': 'Pediu sessão de suporte',
  'support.request.approve': 'Aprovou pedido de suporte',
  'support.request.reject': 'Rejeitou pedido de suporte',
  'support.request.cancel': 'Cancelou pedido de suporte',
  'support.request.expire': 'Pedido de suporte expirou',
  'support.session.activate': 'Ativou sessão de suporte',
  'support.session.expire': 'Sessão de suporte expirou',
  'support.session.revoke': 'Revogou sessão de suporte',
  'support.handoff.consume': 'Entrou na sessão de suporte',
  'support.termination.request': 'Pediu o fim da sessão de suporte',
  'support.termination.end': 'Encerrou a sessão a pedido',
  'support.termination.keep': 'Manteve a sessão de suporte',
  'support.termination.close_with_session': 'Fechou o pedido de fim com a sessão',
  'email.delivery.enqueue': 'E-mail enfileirado',
  'email.delivery.sent': 'E-mail enviado',
  'email.delivery.failed': 'Envio de e-mail falhou',
  'email.delivery.abandoned': 'Envio de e-mail abandonado',
  'review.sample.read': 'Leu uma amostra de revisão',
  'client_feedback.read': 'Abriu as avaliações dos clientes',
  'client_feedback.export': 'Exportou as avaliações dos clientes',
  'whatsapp.connected': 'WhatsApp ligado',
  'whatsapp.reconnected': 'WhatsApp religado',
  'whatsapp.disconnected': 'WhatsApp desligado',
  'whatsapp.interrupted': 'WhatsApp interrompido',
  'whatsapp.connect_rejected': 'Ligação do WhatsApp recusada',
  'whatsapp.dev_synced_existing_binding': 'WhatsApp sincronizado com a ligação existente',
  'whatsapp.templates_sync': 'Modelos do WhatsApp sincronizados com a Meta',
  'support.access': 'Leu dados na sessão de suporte',
  'support.access.denied': 'Leitura bloqueada na sessão de suporte',
  'support.retention.purge': 'Apagou registros de suporte antigos',
  'clinic.operational_reset': 'Limpou os dados operacionais (staging)',
  'clinic.appointments_cleared': 'Limpou a agenda (staging)',
  'cost_rate.set': 'Mudou um preço ou valor de custo',
  'cost_time.create': 'Lançou tempo de gente',
  'cost_time.update': 'Corrigiu tempo de gente',
  'cost_time.delete': 'Apagou tempo de gente',
  'tenant.plan_set': 'Mudou o plano da clínica',
  'cost_invoice.set': 'Lançou a fatura da Cloudflare',
  'tenant.test_clinic.set': 'Mudou a marca de clínica de teste',
  'ai_switch.set': 'Ligou ou desligou o modelo de IA',
  'cost_alert_recipients.set': 'Mudou os destinatários dos avisos de custo',
  'ai_spend.alert': 'Alerta de gasto de IA',
  'cf_spend.alert': 'Alerta de gasto da Cloudflare',
  'worker_errors.alert': 'Alerta de erros do Worker',
  'worker_errors.test': 'Enviou um aviso de teste de erros do Worker',
  'worker_errors.watch_failed': 'O vigia de erros do Worker falhou',
  'worker_errors.watch_alert': 'Alerta de falha do vigia de erros',
  'worker_errors.cron_stalled': 'Alerta de cron de saúde parado',
  'worker_errors.uptime_check_failed': 'A página de estado não respondeu ao vigia',
  'worker_errors.uptime_stalled': 'Alerta de vigia externo parado',
}

/** Linhas antigas podem trazer uma ação que já não existe: mostra o código em vez de falhar. */
export const auditActionLabel = (action: string): string =>
  isCentralAuditAction(action) ? AUDIT_ACTION_LABEL[action] : action

export const AUDIT_OUTCOME: Record<string, { label: string; tone: PillTone }> = {
  success: { label: 'Feito', tone: 'ok' },
  denied: { label: 'Negado', tone: 'warn' },
  conflict: { label: 'Conflito', tone: 'warn' },
  error: { label: 'Falhou', tone: 'bad' },
}

export const AUDIT_CATEGORIES: ReadonlyArray<{ id: AuditCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Tudo' },
  { id: 'clinic', label: 'Clínica' },
  { id: 'members', label: 'Owners e membros' },
  { id: 'support', label: 'Suporte' },
  { id: 'email', label: 'E-mail' },
]

/** Pessoa ou, quando é um processo interno, «Sistema». */
export function auditPerson(p: AuditPerson | null): string {
  if (!p) return '—'
  if (/^system/i.test(p.clerkUserId)) return 'Sistema'
  return p.displayName || p.email || p.clerkUserId
}

export const SHADOW_FIELD_LABEL: Record<string, string> = {
  service: 'Serviço',
  variants: 'Variantes',
  line: 'Linha',
  professional: 'Profissional',
  date: 'Data',
  period: 'Período',
  time: 'Hora',
  option: 'Opção',
}

/** 0,63 → «63 %»; sem dados → «—». */
export function formatRate(rate: number | null | undefined): string {
  return rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)} %`
}

export const SAMPLE_SOURCE_LABEL: Record<string, string> = {
  client: 'Cliente',
  staff: 'Equipe',
  auto: 'Automática',
}

export const REVIEW_DIRECTION_LABEL: Record<string, string> = {
  inbound: 'Cliente',
  outbound: 'Clínica',
  system: 'Sistema',
}

/** Gravidade de um item da fila «Precisa de ação» (PA-01): ordena a fila e dá a cor. */
export type ActionTone = 'bad' | 'ok' | 'info' | 'warn'
export type ActionKind = 'health' | 'support' | 'setup'

export type ActionItem = {
  key: string
  kind: ActionKind
  tone: ActionTone
  tenantId: string
  tenantName: string
  /** O que aconteceu, numa frase curta. */
  title: string
  detail: string
  /** Pedido de suporte quando a ação é sobre ele (entrar, voltar à sessão). */
  support?: SupportItem
}

export const ACTION_KIND_LABEL: Record<ActionKind, string> = {
  health: 'Saúde',
  support: 'Suporte',
  setup: 'Configuração',
}

/**
 * Junta numa só fila o que pede ação ao operador (PA-01 revisto, 09/12/2026): clínicas ativas com saúde
 * crítica ou em atenção, pedidos de suporte em aberto e clínicas ativas sem owner. Ordem: crítico,
 * suporte aprovado, sessão ativa, aguarda owner, sem owner, atenção. Só metadados (DEC-018).
 */
/**
 * Dias que uma clínica ativa, com owner, pode ficar sem WhatsApp ligado antes de entrar na fila
 * (DEC-258). Sem número ligado a clínica não recebe mensagens dos clientes.
 */
export const WHATSAPP_SETUP_GRACE_DAYS = 3
const DAY_MS = 24 * 60 * 60 * 1000

export function buildActionQueue(
  clinics: readonly ClinicHealth[],
  support: readonly SupportItem[],
  tenants: readonly (Pick<AdminTenantRow, 'id' | 'name' | 'status' | 'ownerCount'> &
    Partial<Pick<AdminTenantRow, 'whatsapp' | 'createdAt'>>)[],
  now: number = Date.now(),
): ActionItem[] {
  const ranked: Array<{ rank: number; item: ActionItem }> = []
  for (const c of clinics) {
    if (c.tenantStatus !== 'active') continue
    if (c.situation !== 'critical' && c.situation !== 'attention') continue
    const reasons = healthReasons(c)
    const critical = c.situation === 'critical'
    ranked.push({
      rank: critical ? 0 : 5,
      item: {
        key: `health:${c.tenantId}`,
        kind: 'health',
        tone: critical ? 'bad' : 'warn',
        tenantId: c.tenantId,
        tenantName: c.name,
        title: reasons[0] ?? SITUATION_LABEL[c.situation],
        detail: [SITUATION_LABEL[c.situation], ...reasons.slice(1)].join(' · '),
      },
    })
  }
  const SUPPORT_RANK: Partial<Record<SupportState, number>> = { approved: 1, active: 2, awaiting_owner: 3 }
  for (const s of support) {
    const rank = SUPPORT_RANK[s.state]
    if (rank === undefined) continue
    const title =
      s.state === 'approved' ? 'Suporte aprovado' : s.state === 'active' ? 'Sessão de suporte ativa' : 'Pedido de suporte aguarda a owner'
    const who = supportDetail(s)
    ranked.push({
      rank,
      item: {
        key: `support:${s.requestId}`,
        kind: 'support',
        tone: s.state === 'approved' ? 'ok' : s.state === 'active' ? 'info' : 'warn',
        tenantId: s.tenantId,
        tenantName: s.tenantName,
        title,
        detail: [who, supportTiming(s)].filter((x) => x && x !== '—').join(' · '),
        support: s,
      },
    })
  }
  for (const t of tenants) {
    if (tenantDisplayState(t) !== 'onboarding') continue
    ranked.push({
      rank: 4,
      item: {
        key: `setup:${t.id}`,
        kind: 'setup',
        tone: 'warn',
        tenantId: t.id,
        tenantName: t.name,
        title: 'Clínica sem owner ativa',
        detail: 'Em configuração · sem owner ativa não há aprovação de suporte',
      },
    })
  }
  // DEC-258: ativa, com owner, e o WhatsApp nunca ligado depois do prazo. Sem owner já entra acima
  // (quem liga o número é a owner); erro ou interrupção do canal é sinal de saúde, não configuração.
  for (const t of tenants) {
    if (tenantDisplayState(t) !== 'active' || t.whatsapp?.status !== 'not_connected' || t.createdAt === undefined) continue
    const days = Math.floor((now - t.createdAt) / DAY_MS)
    if (days < WHATSAPP_SETUP_GRACE_DAYS) continue
    ranked.push({
      rank: 6,
      item: {
        key: `whatsapp:${t.id}`,
        kind: 'setup',
        tone: 'warn',
        tenantId: t.id,
        tenantName: t.name,
        title: `WhatsApp por ligar há ${days} dias`,
        detail: 'Ativa sem número ligado · a clínica ainda não recebe mensagens',
      },
    })
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || a.item.tenantName.localeCompare(b.item.tenantName, 'pt-BR'))
    .map((r) => r.item)
}

/** Clínica com problemas de saúde (filtro «Com problemas» da lista, PA-02). */
export const hasHealthProblem = (c: Pick<ClinicHealth, 'situation' | 'tenantStatus'> | undefined): boolean =>
  !!c && c.tenantStatus === 'active' && (c.situation === 'critical' || c.situation === 'attention')

/** Ambiente pelo endereço: o selo do menu evita confundir staging com produção. */
export function environmentLabel(hostname: string): string | null {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost')) return 'Local'
  if (hostname.startsWith('staging.') || hostname.includes('.staging.') || hostname.endsWith('.workers.dev')) return 'Staging'
  return null
}

/**
 * «Última atividade» de uma clínica na lista (DEC-247): o mais recente entre a última mensagem
 * recebida pelo WhatsApp e o último evento da auditoria central. Só instantes do D1, nunca do DO.
 */
export function lastActivity(
  t: Pick<AdminTenantRow, 'lastInboundAt' | 'lastAuditAt'>,
): { at: number; source: 'inbound' | 'audit' } | null {
  const inbound = t.lastInboundAt ?? null
  const audit = t.lastAuditAt ?? null
  if (inbound === null && audit === null) return null
  if (audit === null || (inbound !== null && inbound >= audit)) return { at: inbound!, source: 'inbound' }
  return { at: audit, source: 'audit' }
}

export const ACTIVITY_SOURCE_LABEL: Record<'inbound' | 'audit', string> = {
  inbound: 'mensagem recebida',
  audit: 'evento na auditoria',
}

/** «agora», «há 12 min», «há 3 h», «há 4 dias». */
export function formatAgo(ms: number, nowMs = Date.now()): string {
  const diff = Math.max(0, nowMs - ms)
  const min = Math.floor(diff / 60_000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? 'há 1 dia' : `há ${d} dias`
}

/** Contadores do menu (DEC-247): saem da mesma fila da visão geral, para nunca divergirem. */
export type NavCounts = { 'visao-geral': number; suporte: number; saude: number }

export function navCounts(queue: readonly ActionItem[]): NavCounts {
  return {
    'visao-geral': queue.length,
    suporte: queue.filter((i) => i.kind === 'support').length,
    saude: queue.filter((i) => i.kind === 'health').length,
  }
}

/** Owner na lista (DEC-247): nome, senão e-mail; «+N» quando há mais de uma; `null` sem owner. */
export function ownerSummary(owners: readonly SupportPerson[] | undefined): string | null {
  if (!owners || owners.length === 0) return null
  const first = owners[0]!
  const label = first.displayName || first.email || first.clerkUserId
  return owners.length > 1 ? `${label} +${owners.length - 1}` : label
}

/** DEC-311: nome legível de cada modelo do catálogo, com o identificador do doc dos rascunhos. */
export const WHATSAPP_TEMPLATE_LABEL: Record<string, string> = {
  tredane_retomada_contato: 'Retomada de contato (TMPL-01)',
  tredane_confirmacao_horario: 'Confirmação de horário (TMPL-02)',
  tredane_cobranca_sinal_pix: 'Cobrança do sinal (TMPL-03)',
  tredane_confirmacao_presenca: 'Confirmação de presença (TMPL-06)',
  tredane_remarcar_horario: 'Aviso: precisamos remarcar (TMPL-07)',
  tredane_falar_sobre_horario: 'Aviso: precisamos falar (TMPL-08)',
  tredane_cancelamento_clinica: 'Aviso: a clínica cancelou (TMPL-09)',
  tredane_horario_alterado: 'Aviso: o horário mudou (TMPL-10)',
}

/** Motivos que a Meta dá a uma rejeição (`rejected_reason` / `reason`). */
const META_REJECTION_LABEL: Record<string, string> = {
  INVALID_FORMAT: 'Formato inválido (variáveis, exemplos ou botões)',
  PROMOTIONAL: 'Lido como promocional: a Meta quer a categoria Marketing',
  INCORRECT_CATEGORY: 'Categoria incorreta',
  TAG_CONTENT_MISMATCH: 'O texto não corresponde à categoria pedida',
  ABUSIVE_CONTENT: 'Conteúdo considerado abusivo',
  SCAM: 'Lido como tentativa de fraude',
}

type TemplateStateInput = {
  status: 'approved' | 'pending' | 'rejected' | 'paused'
  source: 'meta' | 'synthetic' | 'catalog'
  rejectedReason: string | null
  createError: string | null
  metaPresent: boolean
  submitToMeta: boolean
  /** DEC-311: versão atual e versão anterior que sai (null = a atual). */
  version?: number
  sendVersion?: number | null
  latestStatus?: 'approved' | 'pending' | 'rejected' | 'paused' | null
}

/** Estado de um modelo para a tela: aprovado, em análise, recusado, por criar, fora da submissão. */
export function whatsappTemplateState(t: TemplateStateInput): { label: string; tone: PillTone } {
  // DEC-311: o texto novo ainda não foi aprovado e continua a sair o anterior.
  if (t.status === 'approved' && t.sendVersion != null) return { label: `Aprovado (sai a v${t.sendVersion})`, tone: 'info' }
  if (t.status === 'approved') return { label: t.source === 'synthetic' ? 'Aprovado (sintético)' : 'Aprovado', tone: 'ok' }
  if (t.status === 'rejected') return { label: 'Rejeitado', tone: 'bad' }
  if (t.status === 'paused') return { label: 'Pausado', tone: 'warn' }
  if (t.source === 'catalog') return { label: 'Sem leitura da Meta', tone: 'neutral' }
  if (t.createError) return { label: 'Criação recusada', tone: 'bad' }
  if (t.metaPresent) return { label: 'Em análise na Meta', tone: 'warn' }
  return t.submitToMeta ? { label: 'Por criar', tone: 'neutral' } : { label: 'Fora da submissão', tone: 'neutral' }
}

/**
 * Porque o modelo não está aprovado, em português, e o código da Meta para quem for à conta.
 * Null quando não há motivo a mostrar.
 */
export function whatsappTemplateReason(t: TemplateStateInput): { text: string; code: string } | null {
  if (t.status === 'approved' && t.sendVersion != null) {
    // DEC-311: o motivo é o da versão atual, que ainda não sai.
    const v = `v${t.version ?? 1}`
    const latest = { ...t, status: t.latestStatus ?? 'pending', sendVersion: null }
    const inner = whatsappTemplateReason(latest)
    if (inner) return { text: `A ${v} não sai: ${midSentence(inner.text)}`, code: inner.code }
    if (latest.metaPresent) return { text: `A ${v} está em análise na Meta`, code: '—' }
    return { text: `A ${v} ainda não foi criada na Meta`, code: '—' }
  }
  if ((t.status === 'rejected' || t.status === 'paused') && t.rejectedReason) {
    const code = t.rejectedReason
    return { text: META_REJECTION_LABEL[code.toUpperCase()] ?? 'Motivo dado pela Meta', code }
  }
  if (t.status === 'rejected' || t.status === 'paused') {
    return { text: 'A Meta não deu motivo: ver na conta WhatsApp da clínica', code: '—' }
  }
  if (t.status === 'pending' && t.createError) {
    const code = t.createError
    if (code === 'meta_template_create_unreachable') return { text: 'A Meta não respondeu ao pedido de criação', code }
    const m = /^meta_template_create_http_(\d+)(?:_(\d+))?$/.exec(code)
    if (m) {
      return {
        text: `A Meta recusou o pedido de criação (HTTP ${m[1]}${m[2] ? `, código ${m[2]}` : ''})`,
        code,
      }
    }
    return { text: 'O pedido de criação falhou', code }
  }
  return null
}
