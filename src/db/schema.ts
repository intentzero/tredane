import { integer, primaryKey, real, sqliteTable, text, index, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { CLINIC_ACCENTS } from '../clinic-brand/accents'

/**
 * Schema D1 central (DEC-038 / ADR-0012).
 *
 * - Tabelas administrativas: tenants (ciclo de vida), memberships, convites,
 *   suporte e auditoria central — fonte de verdade neste D1.
 * - `services` / `professionals`: legado sintético da F0. NÃO são fonte operacional;
 *   o domínio operativo vive no SQLite do DO por clínica (#20). Mantidos sem
 *   alterar 0001; ver docs/implementation/f1-admin-d1.md.
 */

/** Ciclo de vida do tenant na Platform Admin (REQ-006). */
export const TENANT_STATUSES = [
  'active',
  'suspended',
  'pending_deletion',
  'purged',
] as const
export type TenantStatus = (typeof TENANT_STATUSES)[number]

export const MEMBERSHIP_ROLES = ['owner', 'attendant', 'professional'] as const
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number]

export const MEMBERSHIP_STATUSES = ['active', 'revoked'] as const
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number]

export const INVITATION_STATUSES = ['pending', 'accepted', 'cancelled', 'expired'] as const
export type InvitationStatus = (typeof INVITATION_STATUSES)[number]

export const SUPPORT_REQUEST_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
  'cancelled',
] as const
export type SupportRequestStatus = (typeof SUPPORT_REQUEST_STATUSES)[number]

export const SUPPORT_SESSION_STATUSES = [
  'active',
  'expired',
  'revoked',
  'ended',
] as const
export type SupportSessionStatus = (typeof SUPPORT_SESSION_STATUSES)[number]

export const SUPPORT_TERMINATION_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'closed_with_session',
] as const
export type SupportTerminationStatus = (typeof SUPPORT_TERMINATION_STATUSES)[number]

export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  status: text('status', { enum: TENANT_STATUSES }).notNull().default('active'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  suspendedAt: integer('suspended_at'),
  pendingDeletionAt: integer('pending_deletion_at'),
  /** Clínica de teste (DEC-269): fora dos totais de custo; a infra dela é custo da plataforma. */
  isTest: integer('is_test', { mode: 'boolean' }).notNull().default(false),
  /** Acento da página da cliente (DEC-340): só a família `primary`; o painel continua violeta. */
  accent: text('accent', { enum: CLINIC_ACCENTS }).notNull().default('violeta'),
  /** Logotipo recodificado no R2 (DEC-340); identificador opaco da rota pública `/marca/<id>.png`. */
  logoId: text('logo_id'),
  logoUpdatedAt: integer('logo_updated_at'),
}, (table) => [
  index('tenants_status_idx').on(table.status),
])

/**
 * Legado F0 — fixtures sintéticas. Não usar como catálogo operacional (DEC-038).
 * @deprecated domínio operacional no SQLite do Clinic DO
 */
export const services = sqliteTable('services', {
  id: text('id').notNull(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  index('services_tenant_idx').on(table.tenantId),
])

/**
 * Legado F0 — fixtures sintéticas. Não usar como recurso de agenda (DEC-038).
 * @deprecated domínio operacional no SQLite do Clinic DO
 */
export const professionals = sqliteTable('professionals', {
  id: text('id').notNull(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  displayName: text('display_name').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  index('professionals_tenant_idx').on(table.tenantId),
])

/** Memberships N:N no D1 central (Confirmado, DEC-038). Sem Clerk Organizations. */
export const tenantMemberships = sqliteTable('tenant_memberships', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  clerkUserId: text('clerk_user_id').notNull(),
  role: text('role', { enum: MEMBERSHIP_ROLES }).notNull(),
  status: text('status', { enum: MEMBERSHIP_STATUSES }).notNull().default('active'),
  createdAt: integer('created_at').notNull(),
  revokedAt: integer('revoked_at'),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.clerkUserId] }),
  index('tenant_memberships_user_idx').on(table.clerkUserId),
  index('tenant_memberships_tenant_status_idx').on(table.tenantId, table.status),
])

/**
 * Convites de equipe (DEC-021–025 / ADR-0008; papel owner em DEC-103).
 * Apenas `token_hash` é persistido — nunca o token em claro.
 */
export const tenantInvitations = sqliteTable('tenant_invitations', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  normalizedEmail: text('normalized_email').notNull(),
  role: text('role', { enum: ['owner', 'attendant', 'professional'] }).notNull().default('attendant'),
  issuedByClerkUserId: text('issued_by_clerk_user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  status: text('status', { enum: INVITATION_STATUSES }).notNull().default('pending'),
  issuedAt: integer('issued_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  acceptedAt: integer('accepted_at'),
  acceptedByClerkUserId: text('accepted_by_clerk_user_id'),
  cancelledAt: integer('cancelled_at'),
  cancelledByClerkUserId: text('cancelled_by_clerk_user_id'),
  lastResentAt: integer('last_resent_at'),
}, (table) => [
  index('tenant_invitations_tenant_email_idx').on(table.tenantId, table.normalizedEmail),
  index('tenant_invitations_tenant_status_idx').on(table.tenantId, table.status),
  uniqueIndex('tenant_invitations_token_hash_uidx').on(table.tokenHash),
])

/** Histórico de reenvios para quota DEC-024 (janela móvel 24h / cooldown 10min). */
export const tenantInvitationResends = sqliteTable('tenant_invitation_resends', {
  id: text('id').primaryKey(),
  invitationId: text('invitation_id').notNull().references(() => tenantInvitations.id, { onDelete: 'cascade' }),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  normalizedEmail: text('normalized_email').notNull(),
  resentByClerkUserId: text('resent_by_clerk_user_id').notNull(),
  resentAt: integer('resent_at').notNull(),
}, (table) => [
  index('tenant_invitation_resends_quota_idx').on(
    table.tenantId,
    table.normalizedEmail,
    table.resentAt,
  ),
])

/** Pedidos de suporte pendentes de aprovação do owner (DEC-029–031). */
export const supportAccessRequests = sqliteTable('support_access_requests', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
  subjectClerkUserId: text('subject_clerk_user_id').notNull(),
  reason: text('reason').notNull(),
  scope: text('scope').notNull(),
  status: text('status', { enum: SUPPORT_REQUEST_STATUSES }).notNull().default('pending'),
  decidedByOwnerClerkUserId: text('decided_by_owner_clerk_user_id'),
  decidedAt: integer('decided_at'),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  cancelledAt: integer('cancelled_at'),
}, (table) => [
  index('support_access_requests_tenant_status_idx').on(table.tenantId, table.status),
  index('support_access_requests_actor_idx').on(table.actorClerkUserId),
])

/**
 * Sessões próprias de suporte (ADR-0007 / DEC-032–034).
 * Apenas `token_hash` / handoff hash — nunca o segredo em claro.
 */
export const supportSessions = sqliteTable('support_sessions', {
  id: text('id').primaryKey(),
  supportAccessRequestId: text('support_access_request_id').notNull()
    .references(() => supportAccessRequests.id, { onDelete: 'cascade' }),
  approvedByOwnerClerkUserId: text('approved_by_owner_clerk_user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  handoffHash: text('handoff_hash'),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
  actorClerkSessionId: text('actor_clerk_session_id').notNull(),
  subjectClerkUserId: text('subject_clerk_user_id').notNull(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  scope: text('scope').notNull(),
  status: text('status', { enum: SUPPORT_SESSION_STATUSES }).notNull().default('active'),
  createdAt: integer('created_at').notNull(),
  activatedAt: integer('activated_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  revokedAt: integer('revoked_at'),
  revokedByClerkUserId: text('revoked_by_clerk_user_id'),
  endedAt: integer('ended_at'),
  lastUsedAt: integer('last_used_at'),
}, (table) => [
  index('support_sessions_tenant_status_idx').on(table.tenantId, table.status),
  index('support_sessions_actor_idx').on(table.actorClerkUserId),
  index('support_sessions_subject_idx').on(table.subjectClerkUserId),
  uniqueIndex('support_sessions_token_hash_uidx').on(table.tokenHash),
  uniqueIndex('support_sessions_request_uidx').on(table.supportAccessRequestId),
])

/** Pedido de encerramento pelo subject (DEC-037). */
export const supportTerminationRequests = sqliteTable('support_termination_requests', {
  id: text('id').primaryKey(),
  supportSessionId: text('support_session_id').notNull()
    .references(() => supportSessions.id, { onDelete: 'cascade' }),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  requestedBySubjectClerkUserId: text('requested_by_subject_clerk_user_id').notNull(),
  requestedAt: integer('requested_at').notNull(),
  status: text('status', { enum: SUPPORT_TERMINATION_STATUSES }).notNull().default('pending'),
  decidedByOwnerClerkUserId: text('decided_by_owner_clerk_user_id'),
  decidedAt: integer('decided_at'),
}, (table) => [
  index('support_termination_session_status_idx').on(table.supportSessionId, table.status),
])

/**
 * Auditoria administrativa/de suporte central (sem conteúdo clínico).
 * Cobre platform_admin_events + support_audit_events dos ADRs.
 */
export const centralAuditEvents = sqliteTable('central_audit_events', {
  id: text('id').primaryKey(),
  occurredAt: integer('occurred_at').notNull(),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
  subjectClerkUserId: text('subject_clerk_user_id'),
  tenantId: text('tenant_id'),
  action: text('action').notNull(),
  objectType: text('object_type').notNull(),
  objectId: text('object_id'),
  outcome: text('outcome').notNull(),
  supportSessionId: text('support_session_id'),
  /** Metadados não clínicos (JSON). Nunca tokens, PHI ou corpos de mensagem. */
  metadataJson: text('metadata_json'),
}, (table) => [
  index('central_audit_tenant_occurred_idx').on(table.tenantId, table.occurredAt),
  index('central_audit_actor_occurred_idx').on(table.actorClerkUserId, table.occurredAt),
  index('central_audit_action_occurred_idx').on(table.action, table.occurredAt),
])

/** Versão de schema administrativo exigida pelos repositórios (impede uso parcial). */
export const adminSchemaState = sqliteTable('admin_schema_state', {
  id: integer('id').primaryKey(),
  version: integer('version').notNull(),
  appliedAt: integer('applied_at').notNull(),
})

/**
 * Comando durável de exclusão lógica (#24 / REQ-006).
 * A tarefa de retenção/expurgo consome `queued`; não é destruição imediata.
 */
export const DELETION_COMMAND_STATUSES = [
  'queued',
  'in_progress',
  'completed',
  'cancelled',
] as const
export type DeletionCommandStatus = (typeof DELETION_COMMAND_STATUSES)[number]

export const tenantDeletionCommands = sqliteTable('tenant_deletion_commands', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  status: text('status', { enum: DELETION_COMMAND_STATUSES }).notNull().default('queued'),
  requestedByClerkUserId: text('requested_by_clerk_user_id').notNull(),
  requestedAt: integer('requested_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  /** Metadados não clínicos (JSON). Sem PHI/tokens. */
  payloadJson: text('payload_json'),
  /** REQ-071: pending_deletion_at + 30 dias (#43). */
  deadlineAt: integer('deadline_at'),
  startedAt: integer('started_at'),
  completedAt: integer('completed_at'),
  lastStep: text('last_step'),
  lastError: text('last_error'),
  alertSentAt: integer('alert_sent_at'),
}, (table) => [
  index('tenant_deletion_commands_tenant_idx').on(table.tenantId),
  index('tenant_deletion_commands_status_idx').on(table.status),
])

/**
 * Tombstone pós-expurgo físico (#43). Impede rebind/restore de autoridade
 * mesmo se a linha `tenants` for recriada por engano.
 */
export const purgedTenants = sqliteTable('purged_tenants', {
  tenantId: text('tenant_id').primaryKey(),
  purgedAt: integer('purged_at').notNull(),
  deletionCommandId: text('deletion_command_id').notNull(),
  pendingDeletionAt: integer('pending_deletion_at'),
  deadlineAt: integer('deadline_at'),
}, (table) => [
  index('purged_tenants_purged_at_idx').on(table.purgedAt),
])

/**
 * Assinaturas Web Push (#42 / DEC-040).
 * Uma linha por endpoint; escopo tenant + utilizador; sem PII de conversa.
 */
export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  clerkUserId: text('clerk_user_id').notNull(),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  expirationTime: integer('expiration_time'),
  userAgent: text('user_agent'),
  notifyNewConversation: integer('notify_new_conversation', { mode: 'boolean' })
    .notNull()
    .default(true),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
}, (table) => [
  uniqueIndex('push_subscriptions_endpoint_uidx').on(table.endpoint),
  index('push_subscriptions_tenant_user_idx').on(table.tenantId, table.clerkUserId),
  index('push_subscriptions_tenant_notify_idx').on(
    table.tenantId,
    table.notifyNewConversation,
  ),
])

/**
 * Preferências da pessoa nesta clínica (DEC-264): chave fechada e valor curto.
 * Escopo tenant + utilizador; apagada ao revogar o membro e na purga da clínica.
 */
/**
 * Uso do modelo por clínica (DEC-269, passo 1): um evento por chamada ao provedor,
 * só quantidades. Na purga, os totais por mês passam a `cost_archive` sem tenant_id (Q-PA-06).
 */
export const tenantAiUsage = sqliteTable('tenant_ai_usage', {
  callId: text('call_id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  occurredAt: integer('occurred_at').notNull(),
  source: text('source').notNull(),
  model: text('model').notNull(),
  purpose: text('purpose').notNull(),
  /** ADR-0021 / DEC-271 revista: papel da chamada; NULL nas linhas antigas. */
  role: text('role'),
  ok: integer('ok').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
}, (table) => [
  index('tenant_ai_usage_occurred_idx').on(table.occurredAt, table.tenantId),
  index('tenant_ai_usage_tenant_idx').on(table.tenantId, table.occurredAt),
])

/**
 * Interruptor de emergência do modelo (DEC-285, Proposto, fase 1). `scope` = `platform` ou o id
 * da clínica; sem linha = ligado. Lido antes de cada chamada ao provedor (`src/ai/switch.ts`).
 */
export const aiSwitches = sqliteTable('ai_switches', {
  scope: text('scope').primaryKey(),
  level: text('level').notNull(),
  reason: text('reason'),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/**
 * Uso da conta Cloudflare por dia UTC (DEC-285, fase 3), lido da API de Analytics pelo cron de
 * 10 min (`src/costs/cf-usage.ts`). Só quantidades da conta inteira.
 */
export const platformUsageDaily = sqliteTable(
  'platform_usage_daily',
  {
    day: text('day').notNull(),
    metric: text('metric').notNull(),
    quantity: real('quantity').notNull(),
    readAt: integer('read_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric] })],
)

/**
 * Destinatários dos avisos de custo (DEC-285, Paulo 13/12/2026): até 10 endereços definidos na
 * Platform Admin; o vigia do gasto de IA e o da Cloudflare leem-nos em cada volta do cron.
 */
export const costAlertRecipients = sqliteTable('cost_alert_recipients', {
  email: text('email').primaryKey(),
  addedAt: integer('added_at').notNull(),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
})

/**
 * Mensagens da clínica por mês (DEC-269, passo 6): divisor do rateio da fatura da Cloudflare.
 * O cron do resumo de saúde regrava o mês corrente e o anterior com a contagem do DO.
 */
export const tenantUsageMonthly = sqliteTable('tenant_usage_monthly', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  month: text('month').notNull(),
  metric: text('metric', { enum: ['messages', 'conversations', 'bookings'] }).notNull(),
  quantity: integer('quantity').notNull(),
  readAt: integer('read_at').notNull(),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.month, table.metric] }),
  index('tenant_usage_monthly_month_idx').on(table.month, table.metric),
])

/**
 * Arquivo de custo de clínicas purgadas (DEC-269, Q-PA-06): plano e quantidades por mês, sem tenant_id.
 * `archiveId` é aleatório e só junta os meses da mesma clínica.
 */
export const costArchive = sqliteTable('cost_archive', {
  archiveId: text('archive_id').notNull(),
  month: text('month').notNull(),
  plan: text('plan', { enum: ['estudio', 'clinica', 'casa', 'none'] }).notNull(),
  cycle: text('cycle', { enum: ['mensal', 'anual'] }),
  isTest: integer('is_test', { mode: 'boolean' }).notNull().default(false),
  metric: text('metric', {
    enum: [
      'ai_input',
      'ai_output',
      'ai_cache_write',
      'ai_cache_read',
      'ai_calls',
      'support_session_minutes',
      'support_chat_minutes',
      'onboarding_minutes',
      'messages',
      'conversations',
      'bookings',
    ],
  }).notNull(),
  model: text('model').notNull().default(''),
  quantity: integer('quantity').notNull(),
  archivedAt: integer('archived_at').notNull(),
}, (table) => [
  primaryKey({ columns: [table.archiveId, table.month, table.metric, table.model] }),
  index('cost_archive_month_idx').on(table.month, table.metric),
])

/** Fatura da Cloudflare por mês fechado (PA-26). Lançar de novo acrescenta uma linha; vale a última. */
export const cloudflareInvoices = sqliteTable('cloudflare_invoices', {
  id: text('id').primaryKey(),
  month: text('month').notNull(),
  amountUsdMicros: integer('amount_usd_micros').notNull(),
  reference: text('reference'),
  createdAt: integer('created_at').notNull(),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
}, (table) => [
  index('cloudflare_invoices_month_idx').on(table.month, table.createdAt),
])

/**
 * Plano da clínica com vigência (DEC-269, passo 5). `plan = 'none'`: sem mensalidade a partir
 * dessa data. Só se acrescentam linhas; vale a de maior `valid_from` (e, no mesmo dia, a última).
 */
export const tenantPlans = sqliteTable('tenant_plans', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  plan: text('plan', { enum: ['estudio', 'clinica', 'casa', 'none'] }).notNull(),
  cycle: text('cycle', { enum: ['mensal', 'anual'] }),
  validFrom: text('valid_from').notNull(),
  createdAt: integer('created_at').notNull(),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
}, (table) => [
  index('tenant_plans_lookup_idx').on(table.tenantId, table.validFrom, table.createdAt),
])

/**
 * Tempo de gente lançado à mão por clínica (DEC-269, passo 4): onboarding e suporte por chat.
 * A sessão de suporte não se lança. Apagar grava `deleted_at`; a linha deixa de contar.
 */
export const tenantTimeEntries = sqliteTable('tenant_time_entries', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  day: text('day').notNull(),
  kind: text('kind', { enum: ['onboarding', 'support_chat'] }).notNull(),
  minutes: integer('minutes').notNull(),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
  updatedAt: integer('updated_at'),
  updatedByClerkUserId: text('updated_by_clerk_user_id'),
  deletedAt: integer('deleted_at'),
  deletedByClerkUserId: text('deleted_by_clerk_user_id'),
}, (table) => [
  index('tenant_time_entries_tenant_day_idx').on(table.tenantId, table.day),
  index('tenant_time_entries_day_idx').on(table.day),
])

/**
 * Tabela de preços com vigência (DEC-269, passo 2). Da plataforma, sem tenant_id;
 * só se acrescentam linhas. `value_micros` = valor × 1 000 000; `valid_from` = AAAA-MM-DD.
 */
export const costRates = sqliteTable('cost_rates', {
  id: text('id').primaryKey(),
  metric: text('metric').notNull(),
  model: text('model').notNull().default(''),
  valueMicros: integer('value_micros').notNull(),
  validFrom: text('valid_from').notNull(),
  source: text('source'),
  createdAt: integer('created_at').notNull(),
  actorClerkUserId: text('actor_clerk_user_id').notNull(),
}, (table) => [
  index('cost_rates_lookup_idx').on(table.metric, table.model, table.validFrom, table.createdAt),
])

export const memberPreferences = sqliteTable('member_preferences', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  clerkUserId: text('clerk_user_id').notNull(),
  key: text('key').notNull(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (table) => [primaryKey({ columns: [table.tenantId, table.clerkUserId, table.key] })])

/** Fila de entrega de e-mail (#25/#26). Sem token/handoff em claro. */
export const EMAIL_DELIVERY_STATUSES = [
  'pending',
  'sent',
  'failed',
  'abandoned',
] as const
export type EmailDeliveryStatus = (typeof EMAIL_DELIVERY_STATUSES)[number]

export const EMAIL_TEMPLATES = [
  'tenant_invitation',
  'support_access_request',
] as const
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number]

export const emailDeliveryJobs = sqliteTable('email_delivery_jobs', {
  id: text('id').primaryKey(),
  idempotencyKey: text('idempotency_key').notNull(),
  template: text('template', { enum: EMAIL_TEMPLATES }).notNull(),
  toEmail: text('to_email').notNull(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  invitationId: text('invitation_id').references(() => tenantInvitations.id, {
    onDelete: 'cascade',
  }),
  supportRequestId: text('support_request_id').references(() => supportAccessRequests.id, {
    onDelete: 'cascade',
  }),
  status: text('status', { enum: EMAIL_DELIVERY_STATUSES }).notNull().default('pending'),
  attemptCount: integer('attempt_count').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  nextAttemptAt: integer('next_attempt_at').notNull(),
  lastError: text('last_error'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  sentAt: integer('sent_at'),
}, (table) => [
  uniqueIndex('email_delivery_jobs_idempotency_uidx').on(table.idempotencyKey),
  index('email_delivery_jobs_status_next_idx').on(table.status, table.nextAttemptAt),
  index('email_delivery_jobs_invitation_idx').on(table.invitationId),
  index('email_delivery_jobs_support_request_idx').on(table.supportRequestId),
])

/** DEC-159 — amostras de revisão cross-tenant (snapshot no flag; TTL 30 dias). */
export const REVIEW_FLAG_SOURCES_CENTRAL = ['client', 'staff', 'auto'] as const
export type ReviewFlagSourceCentral = (typeof REVIEW_FLAG_SOURCES_CENTRAL)[number]

export const reviewSamples = sqliteTable('review_samples', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  tenantName: text('tenant_name'),
  conversationId: text('conversation_id').notNull(),
  contactId: text('contact_id'),
  contactWaId: text('contact_wa_id'),
  contactDisplayName: text('contact_display_name'),
  flagSource: text('flag_source').notNull(),
  flagReason: text('flag_reason'),
  /** DEC-166 — 1.º comentário livre; null se ainda não houve texto. */
  clientComment: text('client_comment'),
  /** DEC-167 — JSON array com todos os comentários Avaliar/feedback (ordem de chegada). */
  clientComments: text('client_comments'),
  flaggedAt: integer('flagged_at').notNull(),
  copiedAt: integer('copied_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  messageCount: integer('message_count').notNull().default(0),
  lastMessageAt: integer('last_message_at'),
  lastMessagePreview: text('last_message_preview'),
}, (table) => [
  uniqueIndex('review_samples_tenant_conversation_uidx').on(
    table.tenantId,
    table.conversationId,
  ),
  index('review_samples_flagged_at_idx').on(table.flaggedAt),
  index('review_samples_tenant_flagged_idx').on(table.tenantId, table.flaggedAt),
  index('review_samples_expires_at_idx').on(table.expiresAt),
  index('review_samples_source_flagged_idx').on(table.flagSource, table.flaggedAt),
])

export const reviewSampleMessages = sqliteTable('review_sample_messages', {
  id: text('id').primaryKey(),
  sampleId: text('sample_id')
    .notNull()
    .references(() => reviewSamples.id, { onDelete: 'cascade' }),
  messageId: text('message_id').notNull(),
  seq: integer('seq').notNull(),
  direction: text('direction').notNull(),
  body: text('body').notNull(),
  createdAt: integer('created_at').notNull(),
  deliveryState: text('delivery_state'),
  authorClerkUserId: text('author_clerk_user_id'),
  authorDisplayName: text('author_display_name'),
}, (table) => [
  index('review_sample_messages_sample_seq_idx').on(table.sampleId, table.seq),
])
