/** Cliente HTTP da Platform Admin (#829): só rotas `/api/platform/*`, Bearer do utilizador atual. */
import { PanelApiError, type ApiErrorCode, type TokenGetter } from '../panel/api'

export type AdminTenantStatus = 'active' | 'suspended' | 'pending_deletion'
export type ChannelStatus = 'not_connected' | 'pending' | 'connected' | 'error' | 'not_configured'

export type AdminTenantRow = {
  id: string
  name: string
  timezone: string
  status: AdminTenantStatus
  createdAt: number
  updatedAt: number
  suspendedAt: number | null
  pendingDeletionAt: number | null
  ownerCount: number
  memberCount: number
  whatsapp: { status: ChannelStatus }
  /** Última mensagem recebida pelo WhatsApp (D1, DEC-247); opcional enquanto o servidor anterior responde. */
  lastInboundAt?: number | null
  /** Último evento da auditoria central desta clínica (D1). */
  lastAuditAt?: number | null
}

export type AdminTenant = Omit<AdminTenantRow, 'ownerCount' | 'memberCount' | 'whatsapp' | 'lastInboundAt' | 'lastAuditAt'>

export type AdminMembership = {
  tenantId: string
  clerkUserId: string
  role: 'owner' | 'attendant'
  status: 'active' | 'revoked'
  createdAt: number
  revokedAt: number | null
}

export type AdminInvitation = {
  id: string
  email: string
  role: 'owner' | 'attendant'
  status: 'pending' | 'accepted' | 'cancelled' | 'expired'
  issuedAt: number
  expiresAt: number
  lastResentAt: number | null
  /** Pendente com prazo vencido: o link já não serve; falta emitir um novo. */
  expired: boolean
}

export type AdminMember = AdminMembership & {
  /** Do Clerk; `null` se o Clerk não respondeu ou a conta não tem nome. */
  displayName: string | null
  email: string | null
}

export type HealthSituation = 'critical' | 'attention' | 'normal' | 'no_data' | 'inactive'

export type HealthAlert = {
  kind: string
  severity: 'info' | 'warning' | 'critical'
  reason: string
  value: number | null
  threshold: number | null
}

export type HealthCounts = {
  pendingOutbox: number | null
  failedOutbox: number | null
  uncertainOutbound: number | null
  llmJobsOpen: number | null
  llmJobsFailed1h: number | null
  contactCount: number | null
  messageCount: number | null
  appointmentCount: number | null
  attachmentCount: number | null
  schemaVersion: number | null
  schemaReady: boolean | null
}

/** Saúde de uma clínica lida do resumo gravado pelo cron (DEC-193): só contagens e estados. */
export type ClinicHealth = {
  tenantId: string
  name: string
  tenantStatus: AdminTenantStatus
  whatsapp: { status: ChannelStatus }
  situation: HealthSituation
  /** A última leitura falhou: os números são da última leitura boa. */
  stale: boolean
  alerts: HealthAlert[]
  readAt: number | null
  lastOkAt: number | null
  counts: HealthCounts | null
}

/** DEC-311: estado de um modelo de WhatsApp na conta Meta da clínica. Só estados e códigos. */
/** Resultado de «Sincronizar agora» (DEC-311): só estado, contagens e código. */
export type WhatsappTemplateSyncResult =
  | { status: 'synced'; templates: number; created: number; createFailed: number }
  | { status: 'skipped'; reason: 'synthetic' | 'no_binding' }
  | { status: 'failed'; errorCode: string }

export type AdminWhatsappTemplate = {
  name: string
  language: string
  status: 'approved' | 'pending' | 'rejected' | 'paused'
  /** `meta` = lido da conta; `synthetic` = catálogo do modo sintético; `catalog` = ainda sem leitura. */
  source: 'meta' | 'synthetic' | 'catalog'
  /** Código da Meta para a rejeição ou pausa (`INVALID_FORMAT`, …). */
  rejectedReason: string | null
  /** Código do último pedido de criação recusado (DEC-311(1)). */
  createError: string | null
  /** A última leitura encontrou o modelo na conta Meta. */
  metaPresent: boolean
  syncedAt: number | null
  submitToMeta: boolean
  /** Versão atual do texto e o seu nome na Meta (`nome` ou `nome_vN`, DEC-311). */
  version: number
  metaName: string
  /** Versão anterior que sai enquanto a atual não está aprovada; null = a atual. */
  sendVersion: number | null
  /** Estado da versão atual, quando sai uma anterior. */
  latestStatus: 'approved' | 'pending' | 'rejected' | 'paused' | null
}

export type HealthOverview = {
  summaryAt: number | null
  refreshIntervalMs: number
  totals: {
    activeClinics: number
    critical: number
    attention: number
    normal: number
    noData: number
    unreachable: number
    llmJobsOpen: number
  }
  clinics: ClinicHealth[]
}

export type SupportState =
  | 'awaiting_owner'
  | 'approved'
  | 'active'
  | 'session_expired'
  | 'ended'
  | 'revoked'
  | 'rejected'
  | 'request_expired'
  | 'cancelled'

export type SupportPerson = { clerkUserId: string; displayName: string | null; email: string | null }

/** Pedido de suporte com a sessão, se houve (PA-05/PA-10): só metadados, nunca token nem conteúdo. */
export type SupportItem = {
  requestId: string
  tenantId: string
  tenantName: string
  actor: SupportPerson | null
  subject: SupportPerson | null
  decider: SupportPerson | null
  revokedBy: SupportPerson | null
  reason: string
  scope: string
  state: SupportState
  createdAt: number
  decidedAt: number | null
  expiresAt: number
  sessionId: string | null
  activatedAt: number | null
  endedAt: number | null
  durationMs: number | null
  remainingMs: number | null
}

export type AuditCategory = 'clinic' | 'members' | 'support' | 'email'
export type AuditOutcome = 'success' | 'denied' | 'conflict' | 'error'

export type AuditPerson = { clerkUserId: string; displayName: string | null; email: string | null }

/** Evento de auditoria central: ator, alvo, ação e resultado. Nunca texto de conversa (a auditoria não o guarda). */
export type AuditEvent = {
  id: string
  occurredAt: number
  action: string
  objectType: string
  objectId: string | null
  outcome: AuditOutcome | string
  actor: AuditPerson | null
  subject: AuditPerson | null
  tenantId: string | null
  tenantName: string | null
  supportSessionId: string | null
  metadata: Record<string, string | number | boolean | null>
}

export type AuditPage = { events: AuditEvent[]; nextCursor: string | null }

export type AuditQuery = { category?: AuditCategory; days?: 7 | 30 | 90; cursor?: string | null; limit?: number }

/** Métricas de conversa (as mesmas do Review MCP): só agregados, sem texto. */
export type QualityMetrics = {
  bookingRate: { episodesWithIntent: number; confirmed: number; rate: number | null }
  falseConfirmations: { count: number; ids: string[] }
  attendantCalls: { episodesWithRequest: number; episodesTotal: number; rate: number | null }
  abandonedConversations: { count: number }
  messagesToBook: { median: number | null; samples: number; baseline: number }
  misunderstandingsPerConversation: { mean: number | null; totalTurns: number; episodes: number }
  attendance: { aiBooked: number; fulfilled: number; fulfillmentRate: number | null; note: string }
  blindSpots: string[]
}

export type ShadowVerdict = 'agree' | 'differ' | 'llm_only' | 'rule_only' | 'none'

/** TEMPORÁRIO como a sombra do interpretador (hipótese H1). */
export type ShadowReport = {
  temporary: true
  window: { sinceHours: number; requestedHours: number; clamped: boolean }
  truncated: boolean
  summary: { total: number; conversations: number; fields: Record<string, Record<ShadowVerdict, number>> }
}

export type SampleItem = {
  id: string
  tenantId: string
  tenantName: string | null
  conversationId: string
  contactDisplayName: string | null
  contactPhoneMasked: string | null
  flagSource: string
  flagReason: string | null
  clientComment: string | null
  clientComments: string[]
  flaggedAt: number
  expiresAt: number
  messageCount: number
  lastMessageAt: number | null
  lastMessagePreview: string | null
}

export type SampleMessage = {
  id: string
  seq: number
  direction: string
  body: string
  createdAt: number
  deliveryState: string | null
  authorDisplayName: string | null
}

export type SampleDetail = SampleItem & { messages: SampleMessage[] }

/** DEC-269 — valores da plataforma na tabela de preços (PA-25, PA-28). */
export type PlatformCostMetric =
  | 'fx_usd_brl'
  | 'remittance_tax'
  | 'invoice_tax'
  | 'internal_hour_brl'
  | 'onboarding_dilution_months'
  | 'cf_minimum_usd'
  | 'cf_workers_requests_usd'
  | 'cf_workers_cpu_usd'
  | 'cf_do_requests_usd'
  | 'cf_do_duration_usd'
  | 'cf_rows_read_usd'
  | 'cf_rows_written_usd'
/** DEC-285 — estado do interruptor do modelo (plataforma ou clínica). */
export type AiSwitchView = {
  level: 'on' | 'off'
  reason: string | null
  /** `system:spend-watch` quando foi o teto automático. */
  actorClerkUserId: string | null
  updatedAt: number | null
}

export type CfUsageMetric =
  | 'workers_requests'
  | 'workers_cpu_ms'
  | 'do_requests'
  | 'do_gb_s'
  | 'd1_rows_read'
  | 'd1_rows_written'
  | 'do_rows_read'
  | 'do_rows_written'

/** PA-31 «Custos agora» (DEC-285, fase 3). */
export type CostsNow = {
  generatedAt: number
  day: string
  appliesWithinMs: number
  platformSwitch: AiSwitchView
  ai: {
    todayUsd: number
    unpricedModels: string[]
    thresholds: {
      clinicWarnUsd: number
      clinicCutUsd: number
      clinicWarnCalls10m: number
      clinicCutCalls10m: number
      platformWarnUsd: number
    }
    clinics: Array<{
      tenantId: string
      name: string
      isTest: boolean
      todayUsd: number
      calls10m: number
      unpricedModels: string[]
      switch: AiSwitchView
    }>
  }
  cloudflare: {
    configured: boolean
    day: string
    readAt: number | null
    warnUsd: number
    todayOverQuotaUsd: number
    monthToDateUsd: number
    daysInMonth: number
    unpriced: CfUsageMetric[]
    metrics: Array<{ metric: CfUsageMetric; today: number | null; dailyQuota: number; overUsd: number }>
  }
  alerts: Array<{
    occurredAt: number
    source: 'ai' | 'cloudflare'
    tenantId: string | null
    tenantName: string | null
    level: 'warn' | 'cut'
    reasons: string[]
    cutApplied: boolean
    emailed: 'sent' | 'failed' | 'no_recipient'
  }>
}

export type ModelCostMetric = 'ai_input' | 'ai_output' | 'ai_cache_write' | 'ai_cache_read'
/** Mensalidade de um plano (passo 5); `model` é `plano:ciclo`. */
export type PlanCostMetric = 'plan_fee_brl'
/** Premissa do estudo (DEC-269); `model` é `plano:linha`. */
export type PremiseCostMetric = 'premise_brl'
export type CostMetric = PlatformCostMetric | ModelCostMetric | PlanCostMetric | PremiseCostMetric
export type PremiseLine = 'ai' | 'infra' | 'remittance' | 'support' | 'onboarding'
export type PlanId = 'estudio' | 'clinica' | 'casa'
export type BillingCycle = 'mensal' | 'anual'
export type ModelPriceField = 'input' | 'output' | 'cacheWrite' | 'cacheRead'

export type RateCell = { value: number; validFrom: string } | null

export type CostRates = {
  /** Dia de hoje no fuso de referência (`America/Sao_Paulo`), AAAA-MM-DD. */
  today: string
  timeZone: string
  models: Array<{ model: string; prices: Record<ModelPriceField, RateCell>; unpriced: boolean }>
  platform: Record<PlatformCostMetric, RateCell>
  plans: Array<{ plan: PlanId; cycle: BillingCycle; fee: RateCell }>
  /** Premissa do estudo em vigor hoje, por plano e linha. */
  premises: Array<{ plan: PlanId; lines: Record<PremiseLine, RateCell> }>
  /** Faturas da Cloudflare (PA-26), mais recente primeiro; a primeira de cada mês é a que vale. */
  invoices: CloudflareInvoice[]
  /** Mais recente primeiro. */
  history: Array<{
    id: string
    metric: CostMetric
    model: string | null
    value: number
    validFrom: string
    source: string | null
    createdAt: number
    actorClerkUserId: string
  }>
}

export type CloudflareInvoice = {
  id: string
  month: string
  amountUsd: number
  reference: string | null
  createdAt: number
  actorClerkUserId: string
}

/** Infra Cloudflare por clínica (DEC-269, passo 6; Q-PA-07): rateio da fatura pelas mensagens. */
export type InfraTenant = { tenantId: string; messages: number; usd: number; brl: number; remittanceBrl: number }

export type InfraMonth = {
  month: string
  timeZone: string
  closed: boolean
  /** `null` até a fatura do mês ser lançada: a infra fica «não medido». */
  invoice: CloudflareInvoice | null
  messagesTotal: number
  messages: Array<{ tenantId: string; messages: number }>
  minimumUsd: number | null
  fxUsdBrl: number | null
  remittanceTax: number | null
  sharedUsd: number
  /** O mínimo da conta, custo fixo da plataforma. */
  fixed: { usd: number; brl: number; remittanceBrl: number } | null
  /** Mês com fatura e sem mensagens: a fatura toda é custo fixo da plataforma. */
  noMessages: boolean
  /** Só as clínicas reais. */
  tenants: InfraTenant[]
  /** Clínicas marcadas como de teste (DEC-269): à parte na área Custos. */
  testTenantIds: string[]
  /** Parte das clínicas de teste na fatura: custo da plataforma. */
  test: { messages: number; usd: number; brl: number; remittanceBrl: number } | null
  missing: CostMissing[]
  complete: boolean
}

/** Premissa do estudo e volume do mês (DEC-269; Paulo, 12/12/2026). */
export type PremiseMonth = {
  month: string
  timeZone: string
  closed: boolean
  /** Dia cuja premissa vale: o último do mês, ou hoje no mês aberto. */
  refDay: string
  premises: Array<{ plan: PlanId; lines: Record<PremiseLine, number | null>; total: number | null }>
  /** Só as clínicas com conversas ou marcações no mês. */
  volume: Array<{ tenantId: string; conversations: number; bookings: number }>
}

export type AiCostModelLine = { model: string; calls: number; tokens: Record<ModelCostMetric, number>; usd: number }

export type AiCostTenant = {
  tenantId: string
  calls: number
  usd: number
  brl: number
  remittanceBrl: number
  complete: boolean
  models: AiCostModelLine[]
}

export type AiCostMonth = {
  month: string
  timeZone: string
  closed: boolean
  tenants: AiCostTenant[]
  totals: { calls: number; usd: number; brl: number; remittanceBrl: number }
  missing: CostMissing[]
  complete: boolean
}

export type CostMissing = { metric: CostMetric; model: string | null; firstDay: string }

/** Tempo de gente por clínica no mês (DEC-269, passo 4). */
export type PeopleCostTenant = {
  tenantId: string
  support: { minutes: number; brl: number; sessions: number; sessionMinutes: number; chatEntries: number; chatMinutes: number }
  onboarding: { brl: number; minutesInMonth: number; sources: Array<{ month: string; minutes: number; months: number }> }
  brl: number
  complete: boolean
}

export type PeopleCostMonth = {
  month: string
  timeZone: string
  closed: boolean
  tenants: PeopleCostTenant[]
  totals: { supportMinutes: number; onboardingMinutesInMonth: number; supportBrl: number; onboardingBrl: number; brl: number }
  missing: CostMissing[]
  complete: boolean
}

/** Mensalidade e imposto da nota por clínica (DEC-269, passo 5). */
export type RevenueTenant = {
  tenantId: string
  plan: PlanId
  cycle: BillingCycle
  planSince: string
  feeBrl: number | null
  invoiceTaxBrl: number | null
}

export type RevenueMonth = {
  month: string
  timeZone: string
  closed: boolean
  /** Dia que decide plano, preço e alíquota: o último do mês, ou hoje no mês aberto. */
  refDay: string
  tenants: RevenueTenant[]
  totals: { feeBrl: number; invoiceTaxBrl: number }
  missing: CostMissing[]
  complete: boolean
}

export type TenantPlanRow = {
  id: string
  tenantId: string
  plan: PlanId | 'none'
  cycle: BillingCycle | null
  validFrom: string
  createdAt: number
  actorClerkUserId: string
  feeBrl: number | null
}

export type TenantPlan = {
  today: string
  createdDay: string
  timeZone: string
  /** Clínica de teste (DEC-269): fora dos totais; a infra dela é custo da plataforma. */
  testClinic: boolean
  current: TenantPlanRow | null
  /** Mais recente primeiro (inclui mudanças marcadas para depois de hoje). */
  history: TenantPlanRow[]
}

export type TenantPlanInput = { plan: PlanId | 'none'; cycle: BillingCycle | null; validFrom: string }

export type TimeKind = 'onboarding' | 'support_chat'

export type TimeEntry = {
  id: string
  tenantId: string
  day: string
  kind: TimeKind
  minutes: number
  note: string | null
  createdAt: number
  actorClerkUserId: string
  updatedAt: number | null
  updatedByClerkUserId: string | null
}

export type SupportSessionTime = {
  id: string
  tenantId: string
  day: string
  minutes: number
  inProgress: boolean
  actorClerkUserId: string
}

export type RateStep = { validFrom: string; value: number | null }

export type TenantTime = {
  month: string
  timeZone: string
  today: string
  createdDay: string
  entries: TimeEntry[]
  sessions: SupportSessionTime[]
  rates: { internalHourBrl: RateStep[]; onboardingDilutionMonths: RateStep[] }
}

export type TimeEntryInput = { day: string; minutes: number; kind: TimeKind; note: string | null }

export type InviteResult = { invitation: AdminInvitation; emailSent: boolean }

export type AdminTenantDetail = {
  tenant: AdminTenant
  members: AdminMembership[]
  owners: AdminMembership[]
  integration: {
    whatsapp: { status: ChannelStatus; note: string }
    pix: { status: ChannelStatus; note: string }
  }
  deletionCommand: { id: string; status: string; requestedAt: number } | null
  invitations: AdminInvitation[]
  clinicalAccess: false
}

type FetchOpts = { signal?: AbortSignal }

/* DEC-252(11) / REQ-123 — PA-21 Avaliações dos clientes. */
export type FeedbackChoice = 'easy' | 'medium' | 'hard'
export type FeedbackPurpose = 'book' | 'reschedule' | 'cancel'
export type ClientFeedbackQuery = {
  tenantId?: string
  days: 7 | 30 | 90
  choice?: 'medium' | 'hard'
  q?: string
  page?: number
}
export type ClientFeedbackPage = {
  days: number
  summary: {
    total: number
    counts: Record<FeedbackChoice, number>
    withComment: number
    tenants: number
    disabledTenants: number
    byPurpose: Array<{ purpose: FeedbackPurpose; total: number } & Record<FeedbackChoice, number>>
    byVersion: Array<{ version: string | null; versionAt: number | null; total: number; easy: number }>
  }
  comments: Array<{
    id: string
    tenantId: string
    tenantName: string | null
    purpose: FeedbackPurpose
    serviceName: string | null
    hadSignal: boolean
    pageVersion: string | null
    pageVersionAt: number | null
    choice: FeedbackChoice
    comment: string
    commentedAt: number
  }>
  commentCounts: { all: number; medium: number; hard: number }
  total: number
  page: number
  pageSize: number
}

function clientFeedbackParams(q: ClientFeedbackQuery): string {
  const p = new URLSearchParams({ days: String(q.days) })
  if (q.tenantId) p.set('tenantId', q.tenantId)
  if (q.choice) p.set('choice', q.choice)
  if (q.q?.trim()) p.set('q', q.q.trim())
  if (q.page && q.page > 1) p.set('page', String(q.page))
  return p.toString()
}

export function createAdminApi(getToken: TokenGetter) {
  async function request<T>(path: string, init: RequestInit = {}, opts?: FetchOpts): Promise<T> {
    const token = await getToken()
    if (!token) throw new PanelApiError(401, 'unauthenticated')
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    headers.set('Accept', 'application/json')
    if (init.body) headers.set('Content-Type', 'application/json')
    let res: Response
    try {
      res = await fetch(path, { ...init, headers, signal: opts?.signal, credentials: 'same-origin' })
    } catch (err) {
      if (opts?.signal?.aborted) throw err
      throw new PanelApiError(0, 'network', err instanceof Error ? err.message : 'network')
    }
    if (!res.ok) {
      let code: ApiErrorCode = 'unknown'
      try {
        const body: unknown = await res.json()
        if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
          code = body.error as ApiErrorCode
        }
      } catch {
        /* corpo vazio */
      }
      if (res.status === 401 && code === 'unknown') code = 'unauthenticated'
      if (res.status === 403 && code === 'unknown') code = 'permission_denied'
      throw new PanelApiError(res.status, code)
    }
    return (await res.json()) as T
  }

  const tenantPath = (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}`
  const withReason = (reason: string) => ({ method: 'POST', body: JSON.stringify({ reason }) })

  return {
    /** DEC-252: avaliações dos clientes (cópia central, sem nome nem telefone). Abrir fica na auditoria. */
    getClientFeedback(q: ClientFeedbackQuery, opts?: FetchOpts): Promise<ClientFeedbackPage> {
      return request<ClientFeedbackPage>(`/api/platform/client-feedback?${clientFeedbackParams(q)}`, {}, opts)
    },
    /** CSV dos comentários com os filtros atuais; a exportação fica na auditoria. */
    async exportClientFeedbackCsv(q: ClientFeedbackQuery): Promise<Blob> {
      const token = await getToken()
      if (!token) throw new PanelApiError(401, 'unauthenticated')
      let res: Response
      try {
        res = await fetch(`/api/platform/client-feedback/export.csv?${clientFeedbackParams(q)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/csv' },
          credentials: 'same-origin',
        })
      } catch (err) {
        throw new PanelApiError(0, 'network', err instanceof Error ? err.message : 'network')
      }
      if (!res.ok) throw new PanelApiError(res.status, res.status === 403 ? 'permission_denied' : 'unknown')
      return res.blob()
    },
    async getAiCost(month: string, opts?: FetchOpts): Promise<AiCostMonth> {
      return request(`/api/platform/ai-cost?month=${encodeURIComponent(month)}`, {}, opts)
    },
    async getPeopleCost(month: string, opts?: FetchOpts): Promise<PeopleCostMonth> {
      return request(`/api/platform/people-cost?month=${encodeURIComponent(month)}`, {}, opts)
    },
    async getRevenue(month: string, opts?: FetchOpts): Promise<RevenueMonth> {
      return request(`/api/platform/revenue?month=${encodeURIComponent(month)}`, {}, opts)
    },
    async getInfraCost(month: string, opts?: FetchOpts): Promise<InfraMonth> {
      return request(`/api/platform/infra-cost?month=${encodeURIComponent(month)}`, {}, opts)
    },
    async getPremise(month: string, opts?: FetchOpts): Promise<PremiseMonth> {
      return request(`/api/platform/premise?month=${encodeURIComponent(month)}`, {}, opts)
    },
    async setPremise(input: {
      plan: PlanId
      values: Record<PremiseLine, number>
      validFrom: string
      source?: string
    }): Promise<{ ids: string[] }> {
      return request('/api/platform/cost-rates/premises', { method: 'POST', body: JSON.stringify(input) })
    },
    async setCloudflareInvoice(input: { month: string; amountUsd: number; reference?: string }): Promise<CloudflareInvoice> {
      return (
        await request<{ invoice: CloudflareInvoice }>('/api/platform/cloudflare-invoices', {
          method: 'POST',
          body: JSON.stringify(input),
        })
      ).invoice
    },
    async getCostsNow(opts?: FetchOpts): Promise<CostsNow> {
      return request<CostsNow>('/api/platform/costs-now', {}, opts)
    },
    /** DEC-285: destinatários dos avisos de custo (até `max`), definidos em «Custos agora». */
    async getCostAlertRecipients(opts?: FetchOpts): Promise<{ emails: string[]; max: number }> {
      return request('/api/platform/cost-alert-recipients', {}, opts)
    },
    async setCostAlertRecipients(emails: string[]): Promise<{ emails: string[]; max: number }> {
      return request('/api/platform/cost-alert-recipients', { method: 'PUT', body: JSON.stringify({ emails }) })
    },
    /** `tenantId` nulo = plataforma inteira (DEC-285). Desligar e religar pedem um motivo. */
    async setAiSwitch(tenantId: string | null, input: { level: 'on' | 'off'; reason: string }): Promise<void> {
      const path = tenantId == null ? '/api/platform/ai-switch' : `${tenantPath(tenantId)}/ai-switch`
      await request(path, { method: 'PUT', body: JSON.stringify(input) })
    },
    async getTenantPlan(tenantId: string, opts?: FetchOpts): Promise<TenantPlan> {
      return request(`${tenantPath(tenantId)}/plan`, {}, opts)
    },
    async setTenantPlan(tenantId: string, input: TenantPlanInput): Promise<void> {
      await request(`${tenantPath(tenantId)}/plan`, { method: 'POST', body: JSON.stringify(input) })
    },
    async setTestClinic(tenantId: string, isTest: boolean): Promise<void> {
      await request(`${tenantPath(tenantId)}/test-clinic`, { method: 'POST', body: JSON.stringify({ isTest }) })
    },
    async setPlanFee(input: {
      plan: PlanId
      cycle: BillingCycle
      value: number
      validFrom: string
      source?: string
    }): Promise<{ ids: string[] }> {
      return request('/api/platform/cost-rates/plans', { method: 'POST', body: JSON.stringify(input) })
    },
    async getTenantTime(tenantId: string, month: string, opts?: FetchOpts): Promise<TenantTime> {
      return request(`${tenantPath(tenantId)}/time?month=${encodeURIComponent(month)}`, {}, opts)
    },
    async createTimeEntry(tenantId: string, input: TimeEntryInput): Promise<TimeEntry> {
      return (await request<{ entry: TimeEntry }>(`${tenantPath(tenantId)}/time`, { method: 'POST', body: JSON.stringify(input) })).entry
    },
    async updateTimeEntry(tenantId: string, id: string, input: TimeEntryInput): Promise<TimeEntry> {
      return (
        await request<{ entry: TimeEntry }>(`${tenantPath(tenantId)}/time/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(input),
        })
      ).entry
    },
    async deleteTimeEntry(tenantId: string, id: string): Promise<void> {
      await request(`${tenantPath(tenantId)}/time/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    async getCostRates(opts?: FetchOpts): Promise<CostRates> {
      return request('/api/platform/cost-rates', {}, opts)
    },
    async setModelPrices(input: {
      model: string
      validFrom: string
      prices: Record<ModelPriceField, number>
      source?: string
    }): Promise<{ ids: string[] }> {
      return request('/api/platform/cost-rates/models', { method: 'POST', body: JSON.stringify(input) })
    },
    async setPlatformValue(input: {
      metric: PlatformCostMetric
      value: number
      validFrom: string
      source?: string
    }): Promise<{ ids: string[] }> {
      return request('/api/platform/cost-rates/values', { method: 'POST', body: JSON.stringify(input) })
    },
    async listTenants(opts?: FetchOpts): Promise<AdminTenantRow[]> {
      return (await request<{ tenants: AdminTenantRow[] }>('/api/platform/tenants', {}, opts)).tenants
    },
    getTenant(id: string, opts?: FetchOpts): Promise<AdminTenantDetail> {
      return request<AdminTenantDetail>(tenantPath(id), {}, opts)
    },
    async updateTenant(id: string, patch: { name?: string; timezone?: string }): Promise<AdminTenant> {
      return (
        await request<{ tenant: AdminTenant }>(tenantPath(id), { method: 'PATCH', body: JSON.stringify(patch) })
      ).tenant
    },
    /** DEC-194: cria a clínica sem owner ativa e convida a primeira owner por e-mail. */
    createTenantWithOwnerInvite(input: {
      name: string
      timezone: string
      ownerEmail: string
    }): Promise<{ tenant: AdminTenant } & InviteResult> {
      return request('/api/platform/tenants', { method: 'POST', body: JSON.stringify(input) })
    },
    getHealthOverview(opts?: FetchOpts): Promise<HealthOverview> {
      return request<HealthOverview>('/api/platform/health', {}, opts)
    },
    async getTenantHealth(tenantId: string, opts?: FetchOpts): Promise<ClinicHealth> {
      return (await request<{ health: ClinicHealth }>(`${tenantPath(tenantId)}/health`, {}, opts)).health
    },
    /** DEC-311: modelos de WhatsApp desta clínica, com o motivo da Meta (lê o DO). */
    async getTenantWhatsappTemplates(tenantId: string, opts?: FetchOpts): Promise<AdminWhatsappTemplate[]> {
      return (
        await request<{ templates: AdminWhatsappTemplate[] }>(`${tenantPath(tenantId)}/whatsapp-templates`, {}, opts)
      ).templates
    },
    /** DEC-311 «Sincronizar agora»: corre já a sincronização do cron diário (cria o que falta na Meta). */
    syncTenantWhatsappTemplates(tenantId: string): Promise<{ result: WhatsappTemplateSyncResult; templates: AdminWhatsappTemplate[] }> {
      return request<{ result: WhatsappTemplateSyncResult; templates: AdminWhatsappTemplate[] }>(
        `${tenantPath(tenantId)}/whatsapp-templates/sync`,
        { method: 'POST' },
      )
    },
    /** Relê o Durable Object desta clínica agora e grava o resumo. */
    async refreshTenantHealth(tenantId: string): Promise<ClinicHealth> {
      return (await request<{ health: ClinicHealth }>(`${tenantPath(tenantId)}/health/refresh`, { method: 'POST' })).health
    },
    /** `tenantId` ausente = atividade de toda a plataforma (visão geral). */
    listAudit(tenantId: string | null, query: AuditQuery = {}, opts?: FetchOpts): Promise<AuditPage> {
      const params = new URLSearchParams()
      if (query.category) params.set('category', query.category)
      if (query.days) params.set('days', String(query.days))
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const qs = params.toString()
      const base = tenantId ? `${tenantPath(tenantId)}/audit` : '/api/platform/audit'
      return request<AuditPage>(qs ? `${base}?${qs}` : base, {}, opts)
    },
    async getQualityMetrics(q: { sinceHours: number; tenantId?: string }, opts?: FetchOpts): Promise<QualityMetrics> {
      const params = new URLSearchParams({ sinceHours: String(q.sinceHours) })
      if (q.tenantId) params.set('tenantId', q.tenantId)
      return (await request<{ metrics: QualityMetrics }>(`/api/platform/quality/metrics?${params}`, {}, opts)).metrics
    },
    getShadowReport(q: { sinceHours: number; tenantId?: string }, opts?: FetchOpts): Promise<ShadowReport> {
      const params = new URLSearchParams({ sinceHours: String(q.sinceHours) })
      if (q.tenantId) params.set('tenantId', q.tenantId)
      return request<ShadowReport>(`/api/platform/quality/shadow?${params}`, {}, opts)
    },
    async listSamples(
      q: { tenantId?: string; before?: number | null; limit?: number } = {},
      opts?: FetchOpts,
    ): Promise<{ samples: SampleItem[]; nextBefore: number | null }> {
      const params = new URLSearchParams()
      if (q.tenantId) params.set('tenantId', q.tenantId)
      if (q.before) params.set('before', String(q.before))
      if (q.limit) params.set('limit', String(q.limit))
      const qs = params.toString()
      return request(`/api/platform/quality/samples${qs ? `?${qs}` : ''}`, {}, opts)
    },
    /** Ler o texto fica registrado na auditoria (DEC-193). */
    async getSample(sampleId: string): Promise<SampleDetail> {
      return (await request<{ sample: SampleDetail }>(`/api/platform/quality/samples/${encodeURIComponent(sampleId)}`)).sample
    },
    /** Owners ativas por clínica com nome do Clerk em lote (só a lista PA-02, DEC-247). */
    async listTenantOwners(opts?: FetchOpts): Promise<Record<string, SupportPerson[]>> {
      return (await request<{ owners: Record<string, SupportPerson[]> }>('/api/platform/tenant-owners', {}, opts)).owners
    },
    /** `people: false` não pede nomes ao Clerk (contadores do menu, DEC-247). */
    async listSupport(opts?: FetchOpts & { people?: boolean }): Promise<SupportItem[]> {
      const path = opts?.people === false ? '/api/platform/support?people=0' : '/api/platform/support'
      return (await request<{ items: SupportItem[] }>(path, {}, opts)).items
    },
    async listTenantSupport(tenantId: string, opts?: FetchOpts): Promise<SupportItem[]> {
      return (await request<{ items: SupportItem[] }>(`${tenantPath(tenantId)}/support`, {}, opts)).items
    },
    /** DEC-029: cria o pedido `pending`; sem aprovação de uma owner não há acesso. */
    async createSupportRequest(input: { tenantId: string; subjectClerkUserId: string; reason: string }) {
      return request<{ request: { id: string }; emailsSent: number; accessGranted: false }>(
        '/api/platform/support-requests',
        { method: 'POST', body: JSON.stringify({ ...input, scope: 'read_diagnostics' }) },
      )
    },
    /** Cancela um pedido ainda sem sessão (pendente ou aprovado): só quem o fez. */
    async cancelSupportRequest(requestId: string): Promise<void> {
      await request(`/api/platform/support-requests/${encodeURIComponent(requestId)}/cancel`, { method: 'POST' })
    },
    /** Ativa a sessão de um pedido aprovado: começam os 30 minutos e devolve o código de uso único. */
    async activateSupportSession(requestId: string): Promise<{ handoffCode: string; session: { id: string } }> {
      return request(`/api/platform/support-requests/${encodeURIComponent(requestId)}/activate`, { method: 'POST' })
    },
    /** Troca o código por o cookie HttpOnly da sessão (o token nunca passa pelo JavaScript). */
    async exchangeSupportHandoff(handoffCode: string): Promise<void> {
      await request('/api/support/handoff', { method: 'POST', body: JSON.stringify({ handoffCode }) })
    },
    async endSupportSession(sessionId: string): Promise<void> {
      await request(`/api/platform/support-sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST' })
    },
    async listMembers(tenantId: string, opts?: FetchOpts): Promise<AdminMember[]> {
      return (await request<{ members: AdminMember[] }>(`${tenantPath(tenantId)}/members`, {}, opts)).members
    },
    removeOwner(tenantId: string, clerkUserId: string): Promise<unknown> {
      return request(`${tenantPath(tenantId)}/owners/${encodeURIComponent(clerkUserId)}`, { method: 'DELETE' })
    },
    replaceOwner(tenantId: string, fromClerkUserId: string, toClerkUserId: string): Promise<unknown> {
      return request(`${tenantPath(tenantId)}/owners/replace`, {
        method: 'POST',
        body: JSON.stringify({ fromClerkUserId, toClerkUserId }),
      })
    },
    inviteOwner(tenantId: string, email: string): Promise<InviteResult> {
      return request(`${tenantPath(tenantId)}/invitations`, { method: 'POST', body: JSON.stringify({ email }) })
    },
    resendInvitation(tenantId: string, invitationId: string): Promise<InviteResult> {
      return request(`${tenantPath(tenantId)}/invitations/${encodeURIComponent(invitationId)}/resend`, {
        method: 'POST',
      })
    },
    async cancelInvitation(tenantId: string, invitationId: string): Promise<AdminInvitation> {
      return (
        await request<{ invitation: AdminInvitation }>(
          `${tenantPath(tenantId)}/invitations/${encodeURIComponent(invitationId)}/cancel`,
          { method: 'POST' },
        )
      ).invitation
    },
    async suspendTenant(id: string, reason: string): Promise<AdminTenant> {
      return (await request<{ tenant: AdminTenant }>(`${tenantPath(id)}/suspend`, withReason(reason))).tenant
    },
    async reactivateTenant(id: string, reason: string): Promise<AdminTenant> {
      return (await request<{ tenant: AdminTenant }>(`${tenantPath(id)}/reactivate`, withReason(reason))).tenant
    },
    async deleteTenant(id: string, reason: string): Promise<AdminTenant> {
      return (
        await request<{ tenant: AdminTenant }>(tenantPath(id), {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        })
      ).tenant
    },
  }
}

export type AdminApi = ReturnType<typeof createAdminApi>

/** Frases para o operador; o código técnico nunca é a mensagem (UX do painel, princípio de estado real). */
export function adminErrorMessage(err: unknown): string {
  const code = (err as { code?: string } | null)?.code
  switch (code) {
    case 'network':
      return 'Sem ligação com o servidor. Verifique a internet e tente de novo.'
    case 'tenant_status_conflict':
      return 'O estado da clínica mudou entretanto. Atualize a página e confira.'
    case 'tenant_not_found':
      return 'Esta clínica já não existe.'
    case 'review_sample_not_found':
      return 'Esta amostra já não existe (a retenção é de 30 dias).'
    case 'invalid_window':
      return 'O período escolhido não é válido.'
    case 'no_active_owner':
      return 'Esta clínica ainda não tem owner ativa: ninguém pode aprovar o acesso.'
    case 'subject_not_member':
      return 'Esta pessoa já não é membro ativo da clínica. Escolha outra.'
    case 'verified_email_reader_unavailable':
      return 'Não foi possível confirmar os e-mails das owners agora. Tente de novo em instantes.'
    case 'invalid_body':
      return 'Faltam dados no pedido. Confira a clínica, a pessoa e o motivo.'
    case 'tenant_not_active':
      return 'A clínica não está ativa: não há leituras novas.'
    case 'last_owner_protected':
      return 'Não é possível remover a última owner ativa. Adicione ou substitua por outra primeiro.'
    case 'owner_not_found':
      return 'Esta pessoa já não é owner ativa. Atualize a página.'
    case 'owner_email_invalid':
      return 'Escreva um e-mail completo, como nome@clinica.com.br.'
    case 'invitation_already_pending':
      return 'Já existe um convite pendente para este e-mail.'
    case 'invitation_resend_cooldown':
      return 'Aguarde 10 minutos para reenviar este convite.'
    case 'invitation_resend_quota':
      return 'Limite de reenvios atingido. Tente de novo mais tarde.'
    case 'invitation_expired':
      return 'O convite expirou. Emita um convite novo.'
    case 'invitation_not_pending':
      return 'Este convite já não está pendente. Atualize a página.'
    case 'reason_too_long':
      return 'O motivo tem mais de 300 caracteres.'
    case 'support_sessions_disabled':
      return 'As sessões de suporte estão desligadas neste ambiente.'
    case 'support_request_not_approved':
      return 'Este pedido já não está aprovado. Atualize a página.'
    case 'support_request_expired':
      return 'O pedido expirou. Faça um novo pedido.'
    case 'support_request_not_cancellable':
      return 'Este pedido já não pode ser cancelado. Atualize a página.'
    case 'not_request_actor':
    case 'not_session_actor':
    case 'support_actor_mismatch':
      return 'Só quem fez o pedido pode fazer isto.'
    case 'support_session_already_active':
      return 'Esta sessão já foi ativada. Atualize a página.'
    case 'support_session_not_active':
    case 'support_revoke_conflict':
      return 'Esta sessão já terminou. Atualize a página.'
    case 'handoff_invalid':
    case 'handoff_consume_conflict':
    case 'handoff_clerk_session_mismatch':
    case 'handoff_actor_mismatch':
      return 'Não foi possível abrir a sessão neste navegador. A sessão já começou: encerre-a e faça novo pedido.'
    case 'date_in_past':
      return 'Um valor novo começa hoje ou depois: os meses fechados não mudam.'
    case 'date_too_far':
      return 'A data de início fica a mais de um ano.'
    case 'invalid_date':
      return 'Escolha uma data válida.'
    case 'invalid_value':
      return 'O valor está fora do intervalo aceito.'
    case 'invalid_source':
      return 'A fonte pode ter no máximo 200 caracteres.'
    case 'invalid_month':
      return 'O mês escolhido não é válido.'
    case 'invalid_day':
      return 'Escolha um dia válido.'
    case 'day_in_future':
      return 'O dia não pode ser futuro.'
    case 'day_before_clinic':
      return 'O dia é anterior à criação da clínica.'
    case 'invalid_minutes':
      return 'Os minutos vão de 1 a 600.'
    case 'invalid_kind':
      return 'Escolha Onboarding ou Suporte por chat.'
    case 'invalid_note':
      return 'A nota tem uma linha e no máximo 120 caracteres.'
    case 'invalid_plan':
      return 'Escolha um plano.'
    case 'invalid_cycle':
      return 'Escolha mensal ou anual.'
    case 'month_open':
      return 'A fatura lança-se depois de o mês fechar.'
    case 'invalid_amount':
      return 'O valor da fatura fica entre US$ 0,01 e US$ 100 000.'
    case 'invalid_reference':
      return 'A referência tem uma linha e no máximo 120 caracteres.'
    case 'time_entry_not_found':
      return 'Este lançamento já não existe. Atualize a página.'
    case 'permission_denied':
    case 'superadmin_required':
      return 'Sem permissão para esta ação.'
    default:
      return 'Não foi possível concluir. Tente de novo.'
  }
}
