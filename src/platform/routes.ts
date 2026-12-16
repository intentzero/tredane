/**
 * Rotas Platform Admin (#24 / DEC-018/020 / REQ-004/006).
 * Sem UI de biblioteca de componentes (#22); API + testes sintéticos.
 * Superadmin verificado no backend; sem acesso clínico implícito.
 */
import { Hono } from 'hono'
import { systemClock, type Clock } from '../db/clock'
import {
  assignOwner,
  createTenantWithOwner,
  listPendingInvitationsForTenant,
  getOpenDeletionCommand,
  getTenant,
  listAuditForTenant,
  listMembersForTenant,
  removeOwner,
  replaceOwner,
  updateTenant,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../db/admin'
import { requirePlatformPermission } from '../auth/authorize'
import {
  authErrorResponse,
  requireSuperadmin,
  type AuthEnv,
} from '../auth/middleware'
import { isAuthError } from '../auth/errors'
import {
  createDoInvalidator,
  type ClinicAccessInvalidator,
  markPendingDeletionAndPropagate,
  reactivateTenantAndPropagate,
  suspendTenantAndPropagate,
} from '../realtime'
import type { FenceSource } from '../realtime/protocol'
import type { AdminDb } from '../db/admin/store'
import type { WorkerBindings } from '../worker/bindings'
import type { MembershipRow } from '../db/admin/memberships'
import { asyncFromSync, fromD1 } from '../db/admin/async-store'
import { workerCaller } from '../clinic'
import type { WhatsappTemplateAdminState } from '../clinic/whatsapp/templates'
import { syncClinicTemplatesFromMeta, type TemplateSyncResult } from '../whatsapp/template-sync'
import { centralAuditInsert } from '../db/admin/central-audit'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import {
  AUDIT_CATEGORIES,
  AUDIT_PERIOD_DAYS,
  auditClerkIds,
  listAuditPage,
  parseCursor,
  type AuditCategory,
} from './audit-list'
import {
  createD1ReviewCentralStore,
  createSyncReviewCentralStore,
} from '../mcp/review-central/tools'
import { fetchConversationMetricsReport, parseMetricsWindowFromQuery } from '../conversation-metrics/query'
import { recordSampleRead, serializeSampleDetail, serializeSampleItem } from './quality'
import { exportClientFeedback, parseClientFeedbackQuery, readClientFeedbackPage, recordClientFeedbackAccess } from './client-feedback'
import { clerkIdsOf, listSupportItems, type SupportItemRow } from '../support/platform-list'
import { getHealth, listHealth, refreshTenantHealth } from '../ops/health-summary'
import type { OpsClinicSnapshot } from '../ops/metrics'
import { resolveAppBaseUrlFromEnv, resolveEmailTransport, type EmailTransport } from '../email'
import {
  d1CancelInvitation,
  d1CreateClinicWithOwnerInvitation,
  d1CreateInvitation,
  d1ListTeam,
  d1ResendInvitation,
} from '../team/d1-ops'
import {
  cancelOwnerInvite,
  createClinicWithOwnerInvite,
  inviteOwnerByEmail,
  resendOwnerInvite,
  type OwnerInviteServices,
} from './owner-invite'
import { startTenantPurgeWorkflow } from '../retention/workflow-start'
import { AI_USAGE_MONTH_TIMEZONE, aiUsageMonthBounds, sumAiUsageByTenant } from '../ai/usage-store'
import {
  getAiCost,
  getCostRates,
  getInfraCost,
  getPeopleCost,
  getRevenue,
  getTenantPlan,
  getTenantTime,
  patchTimeEntry,
  postCloudflareInvoice,
  postModelPrices,
  postPlanFee,
  postPlatformValue,
  postTenantPlan,
  postPremise,
  getPremise,
  postTestClinic,
  postTimeEntry,
  removeTimeEntry,
} from '../costs/routes-handlers'
import { getAiSwitches, putAiSwitch } from './ai-switch'
import { getCostAlertRecipients, putCostAlertRecipients, sendTestErrorAlert } from './cost-alerts'
import { getCostsNow } from '../costs/now'
import { spendThresholdsFromEnv } from '../costs/spend-watch'
import { cfWarnUsdFromEnv } from '../costs/cf-usage'
import { clinicCivilDateFromUtc, zonedCivilToUtc } from '../clinic/scheduling/timezone'
import {
  d1AssignOwner,
  d1CreateTenantWithOwner,
  d1GetOpenDeletionCommand,
  d1GetTenant,
  d1ListAudit,
  d1ListMembers,
  d1PendingDeletion,
  d1ReactivateTenant,
  d1RemoveOwner,
  d1SuspendTenant,
  d1UpdateTenant,
} from './d1-ops'
import {
  d1ListTenantOverview,
  d1ReadIntegrationStatus,
  listTenantOverview,
  readIntegrationStatus,
} from './overview'
import {
  serializeAdminTenantView,
  serializeMembership,
  serializeHealth,
  serializeHealthOverview,
  serializePlatformInvitation,
  serializeTenant,
} from './serialize'

type PlatformEnv = {
  Bindings: WorkerBindings
  Variables: AuthEnv['Variables']
}

const MAX_REASON_LENGTH = 300

/** Motivo opcional no corpo (a UI exige-o; a API mantém-se compatível). Lança se for longo demais. */
async function readReason(c: { req: { json: () => Promise<unknown> } }): Promise<string | undefined> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return undefined
  }
  const raw = (body as { reason?: unknown } | null)?.reason
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') throw new Error('reason_invalid')
  const reason = raw.trim()
  if (!reason) return undefined
  if (reason.length > MAX_REASON_LENGTH) throw new Error('reason_too_long')
  return reason
}

export type PlatformRouteOptions = {
  invalidatorFactory?: (env: WorkerBindings) => ClinicAccessInvalidator
  syncAdminDbFactory?: (env: WorkerBindings) => AdminDb | null
  /** Convite da primeira owner (DEC-194): relógio, e-mail e URL base, como na Equipe. */
  clockFactory?: () => Clock
  emailFactory?: (env: WorkerBindings) => EmailTransport
  appBaseUrlFactory?: (env: WorkerBindings) => string
  /** Leitura do snapshot do DO (saúde, #833); por omissão o Durable Object da clínica. */
  clinicStubFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => {
    getOpsSnapshot: (
      caller: ReturnType<typeof workerCaller>,
    ) => Promise<Partial<OpsClinicSnapshot> & { tenantId: string }>
    /** DEC-311: estado dos modelos de WhatsApp desta clínica (aba Saúde). */
    getWhatsappTemplateStates?: (
      caller: ReturnType<typeof workerCaller>,
    ) => Promise<WhatsappTemplateAdminState[]>
  }
  /** DEC-311 «Sincronizar agora»: por omissão, a mesma sincronização do cron diário. */
  templateSyncFactory?: (env: WorkerBindings) => (tenantId: string) => Promise<TemplateSyncResult>
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function adminErrorResponse(
  c: { json: (body: unknown, status?: number) => Response },
  err: unknown,
): Response {
  if (isAuthError(err)) return authErrorResponse(c, err)
  if (err instanceof ForbiddenError) {
    return c.json({ error: err.code }, 403)
  }
  if (err instanceof NotFoundError) {
    return c.json({ error: err.code }, 404)
  }
  if (err instanceof ConflictError) {
    return c.json({ error: err.code }, 409)
  }
  return c.json(
    { error: err instanceof Error ? err.message : 'platform_error' },
    400,
  )
}

export function createPlatformRoutes(opts: PlatformRouteOptions = {}): Hono<PlatformEnv> {
  const routes = new Hono<PlatformEnv>()
  const clockNow = (): Clock => opts.clockFactory?.() ?? systemClock
  const emailFor = (env: WorkerBindings): EmailTransport =>
    opts.emailFactory?.(env) ?? resolveEmailTransport(env, { clock: clockNow() })
  const baseUrlFor = (env: WorkerBindings): string =>
    opts.appBaseUrlFactory?.(env) ?? resolveAppBaseUrlFromEnv(env)
  const inviteServices = (env: WorkerBindings, db: AdminDb): OwnerInviteServices => ({
    db,
    clock: clockNow(),
    email: emailFor(env),
    appBaseUrl: baseUrlFor(env),
  })

  routes.get('/api/platform/tenants', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.read')
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
      const rows = syncDb ? listTenantOverview(syncDb) : await d1ListTenantOverview(c.env.DB)
      c.header('Cache-Control', 'no-store')
      // Campos de `serializeTenant` + contagens e estado do WhatsApp (sem número, sem conteúdo).
      return c.json({
        tenants: rows.map((r) => ({
          ...serializeTenant({
            id: r.id,
            name: r.name,
            timezone: r.timezone,
            status: r.status,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            suspendedAt: r.suspendedAt,
            pendingDeletionAt: r.pendingDeletionAt,
          }),
          ownerCount: r.ownerCount,
          memberCount: r.memberCount,
          whatsapp: r.whatsapp,
          lastInboundAt: r.lastInboundAt,
          lastAuditAt: r.lastAuditAt,
        })),
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/tenants', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      requirePlatformPermission(principal, 'platform.owners.manage')
      const body = await c.req.json<{
        name?: string
        timezone?: string
        id?: string
        ownerClerkUserId?: string
        ownerEmail?: string
      }>()
      const ownerEmail = body?.ownerEmail?.trim()
      const ownerClerkUserId = body?.ownerClerkUserId?.trim()
      if (ownerEmail && ownerClerkUserId) return c.json({ error: 'owner_ambiguous' }, 400)
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

      // DEC-194: primeira owner por convite emitido pelo superadmin — a clínica nasce sem owner ativa.
      if (ownerEmail) {
        if (!body?.name?.trim()) return c.json({ error: 'name_and_owner_required' }, 400)
        if (!EMAIL_RE.test(ownerEmail)) return c.json({ error: 'owner_email_invalid' }, 400)
        const input = {
          id: body.id,
          name: body.name,
          timezone: body.timezone,
          ownerEmail,
          actorClerkUserId: principal.clerkUserId,
        }
        const now = clockNow().nowMs()
        if (syncDb) {
          const created = await createClinicWithOwnerInvite(inviteServices(c.env, syncDb), input)
          c.header('Cache-Control', 'no-store')
          return c.json(
            {
              tenant: serializeTenant(created.tenant),
              invitation: serializePlatformInvitation(created.invitation, now),
              emailSent: created.emailSent,
              deliveryJobId: created.deliveryJobId,
            },
            201,
          )
        }
        const created = await d1CreateClinicWithOwnerInvitation(c.env.DB, emailFor(c.env), {
          ...input,
          appBaseUrl: baseUrlFor(c.env),
          now,
        })
        c.header('Cache-Control', 'no-store')
        return c.json(
          {
            tenant: serializeTenant({
              id: created.tenant.id,
              name: created.tenant.name,
              timezone: created.tenant.timezone,
              status: 'active',
              createdAt: created.tenant.createdAt,
              updatedAt: created.tenant.createdAt,
              suspendedAt: null,
              pendingDeletionAt: null,
            }),
            invitation: serializePlatformInvitation(created.invitation, now),
            emailSent: created.emailSent,
            deliveryJobId: created.deliveryJobId,
          },
          201,
        )
      }

      if (!body?.name?.trim() || !ownerClerkUserId) {
        return c.json({ error: 'name_and_owner_required' }, 400)
      }
      const created = syncDb
        ? createTenantWithOwner(syncDb, systemClock, {
            id: body.id,
            name: body.name,
            timezone: body.timezone,
            ownerClerkUserId,
            actorClerkUserId: principal.clerkUserId,
          })
        : await d1CreateTenantWithOwner(c.env.DB, {
            id: body.id,
            name: body.name,
            timezone: body.timezone,
            ownerClerkUserId,
            actorClerkUserId: principal.clerkUserId,
          })
      c.header('Cache-Control', 'no-store')
      return c.json(
        {
          tenant: serializeTenant(created.tenant),
          owner: serializeMembership(created.owner),
        },
        201,
      )
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.read')
      const tenantId = c.req.param('tenantId')
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

      if (syncDb) {
        const tenant = getTenant(syncDb, tenantId)
        if (!tenant) return c.json({ error: 'tenant_not_found' }, 404)
        const members = listMembersForTenant(syncDb, tenantId, { includeRevoked: true })
        const audit = listAuditForTenant(syncDb, tenantId, { limit: 30 })
        c.header('Cache-Control', 'no-store')
        return c.json(
          serializeAdminTenantView({
            tenant,
            members,
            integration: readIntegrationStatus(syncDb, tenantId),
            deletionCommand: getOpenDeletionCommand(syncDb, tenantId) ?? null,
            invitations: listPendingInvitationsForTenant(syncDb, tenantId),
            nowMs: clockNow().nowMs(),
            recentAudit: audit.map((e) => ({
              id: e.id,
              action: e.action,
              outcome: e.outcome,
              occurredAt: e.occurredAt,
              actorClerkUserId: e.actorClerkUserId,
              subjectClerkUserId: e.subjectClerkUserId,
            })),
          }),
        )
      }

      const tenant = await d1GetTenant(c.env.DB, tenantId)
      if (!tenant) return c.json({ error: 'tenant_not_found' }, 404)
      const members = await d1ListMembers(c.env.DB, tenantId)
      const audit = await d1ListAudit(c.env.DB, tenantId, 30)
      c.header('Cache-Control', 'no-store')
      return c.json(
        serializeAdminTenantView({
          tenant,
          members,
          integration: await d1ReadIntegrationStatus(c.env.DB, tenantId),
          deletionCommand: await d1GetOpenDeletionCommand(c.env.DB, tenantId),
          invitations: (await d1ListTeam(c.env.DB, tenantId, clockNow().nowMs())).invitations,
          nowMs: clockNow().nowMs(),
          recentAudit: audit,
        }),
      )
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.patch('/api/platform/tenants/:tenantId', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const body = await c.req.json<{ name?: string; timezone?: string }>()
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
      const tenant = syncDb
        ? updateTenant(syncDb, systemClock, {
            tenantId: c.req.param('tenantId'),
            actorClerkUserId: principal.clerkUserId,
            name: body?.name,
            timezone: body?.timezone,
          })
        : await d1UpdateTenant(c.env.DB, {
            tenantId: c.req.param('tenantId'),
            actorClerkUserId: principal.clerkUserId,
            name: body?.name,
            timezone: body?.timezone,
          })
      c.header('Cache-Control', 'no-store')
      return c.json({ tenant: serializeTenant(tenant) })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/tenants/:tenantId/suspend', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const tenantId = c.req.param('tenantId')
      const reason = await readReason(c)
      const invalidator =
        opts.invalidatorFactory?.(c.env) ?? createDoInvalidator(c.env)
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

      if (syncDb) {
        const result = await suspendTenantAndPropagate(syncDb, systemClock, invalidator, {
          tenantId,
          actorClerkUserId: principal.clerkUserId,
          source: 'tenant_suspend' satisfies FenceSource,
          reason,
        })
        c.header('Cache-Control', 'no-store')
        return c.json({
          tenant: serializeTenant(result.tenant),
          doNotified: result.doNotified,
          doError: result.doError ?? null,
          closedConnections: result.closedConnections,
          revokedSupportSessionIds: result.revokedSupportSessionIds,
          cancelledSupportRequestIds: result.cancelledSupportRequestIds,
        })
      }

      const lifecycle = await d1SuspendTenant(c.env.DB, tenantId, principal.clerkUserId, reason)
      const notified = await invalidator.applyTenantSuspended({
        tenantId,
        source: 'tenant_suspend',
      })
      c.header('Cache-Control', 'no-store')
      return c.json({
        tenant: serializeTenant(lifecycle.tenant),
        doNotified: notified.ok,
        doError: notified.ok ? null : notified.error,
        closedConnections: notified.ok ? notified.closedConnections : [],
        revokedSupportSessionIds: lifecycle.revokedSupportSessionIds,
        cancelledSupportRequestIds: lifecycle.cancelledSupportRequestIds,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/tenants/:tenantId/reactivate', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const tenantId = c.req.param('tenantId')
      const reason = await readReason(c)
      const invalidator =
        opts.invalidatorFactory?.(c.env) ?? createDoInvalidator(c.env)
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

      if (syncDb) {
        const result = await reactivateTenantAndPropagate(syncDb, systemClock, invalidator, {
          tenantId,
          actorClerkUserId: principal.clerkUserId,
          source: 'tenant_reactivate' satisfies FenceSource,
          reason,
        })
        c.header('Cache-Control', 'no-store')
        return c.json({
          tenant: serializeTenant(result.tenant),
          doNotified: result.doNotified,
          doError: result.doError ?? null,
          preservedRevokedMemberships: result.preservedRevokedMemberships,
          preservedRevokedSupport: result.preservedRevokedSupport,
        })
      }

      const lifecycle = await d1ReactivateTenant(c.env.DB, tenantId, principal.clerkUserId, reason)
      const clear = invalidator.applyTenantReactivated
      const notified = clear
        ? await clear({ tenantId, source: 'tenant_reactivate' })
        : { ok: false as const, error: 'reactivate_not_supported' }
      c.header('Cache-Control', 'no-store')
      return c.json({
        tenant: serializeTenant(lifecycle.tenant),
        doNotified: notified.ok,
        doError: notified.ok ? null : notified.error,
        preservedRevokedMemberships: lifecycle.preservedRevokedMemberships,
        preservedRevokedSupport: lifecycle.preservedRevokedSupport,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.delete('/api/platform/tenants/:tenantId', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const tenantId = c.req.param('tenantId')
      const reason = await readReason(c)
      const invalidator =
        opts.invalidatorFactory?.(c.env) ?? createDoInvalidator(c.env)
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

      if (syncDb) {
        const result = await markPendingDeletionAndPropagate(syncDb, systemClock, invalidator, {
          tenantId,
          actorClerkUserId: principal.clerkUserId,
          source: 'tenant_pending_deletion' satisfies FenceSource,
          reason,
        })
        // CI/unit: binding / env ausente → no-op; máquina sync continua a ser o driver.
        const workflow = await startTenantPurgeWorkflow(c.env?.TENANT_PURGE, {
          tenantId,
          commandId: result.deletionCommand.id,
          actorClerkUserId: principal.clerkUserId,
        })
        c.header('Cache-Control', 'no-store')
        return c.json({
          tenant: serializeTenant(result.tenant),
          deletionCommand: {
            id: result.deletionCommand.id,
            status: result.deletionCommand.status,
            requestedAt: result.deletionCommand.requestedAt,
          },
          doNotified: result.doNotified,
          doError: result.doError ?? null,
          closedConnections: result.closedConnections,
          workflow,
        })
      }

      const lifecycle = await d1PendingDeletion(c.env.DB, tenantId, principal.clerkUserId, reason)
      const notified = await invalidator.applyTenantSuspended({
        tenantId,
        source: 'tenant_pending_deletion',
      })
      const workflow = await startTenantPurgeWorkflow(c.env?.TENANT_PURGE, {
        tenantId,
        commandId: lifecycle.deletionCommand.id,
        actorClerkUserId: principal.clerkUserId,
      })
      c.header('Cache-Control', 'no-store')
      return c.json({
        tenant: serializeTenant(lifecycle.tenant),
        deletionCommand: {
          id: lifecycle.deletionCommand.id,
          status: lifecycle.deletionCommand.status,
          requestedAt: lifecycle.deletionCommand.requestedAt,
        },
        doNotified: notified.ok,
        doError: notified.ok ? null : notified.error,
        closedConnections: notified.ok ? notified.closedConnections : [],
        workflow,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  const healthDb = (env: WorkerBindings) => {
    const syncDb = opts.syncAdminDbFactory?.(env) ?? null
    return syncDb ? asyncFromSync(syncDb) : fromD1(env.DB)
  }
  const stubFor = (env: WorkerBindings, tenantId: string) =>
    opts.clinicStubFactory?.(env, tenantId) ?? env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId)))

  // DEC-193: lê o resumo gravado pelo cron; nunca consulta os Durable Objects a cada visita.
  /**
   * Owners ativas de todas as clínicas, com nome do Clerk em lote (DEC-247): só a lista PA-02 lê
   * esta rota, para que a visão geral, o ⌘K e o menu não paguem as chamadas ao Clerk. Uma chamada
   * `getUserList` por até 100 owners; falha do Clerk → só ids.
   */
  routes.get('/api/platform/tenant-owners', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const rows = await healthDb(c.env).all<{ tenant_id: string; clerk_user_id: string }>(
        `SELECT tenant_id, clerk_user_id FROM tenant_memberships
          WHERE status = 'active' AND role = 'owner'
          ORDER BY tenant_id, created_at, clerk_user_id`,
      )
      let profiles = new Map<string, { displayName: string | null; email: string | null }>()
      try {
        const reader = c.get('authServices').staffProfiles
        if (reader) profiles = await reader.readStaffProfiles(rows.map((r) => r.clerk_user_id))
      } catch {
        profiles = new Map()
      }
      const owners: Record<string, Array<{ clerkUserId: string; displayName: string | null; email: string | null }>> = {}
      for (const r of rows) {
        const p = profiles.get(r.clerk_user_id)
        ;(owners[r.tenant_id] ??= []).push({
          clerkUserId: r.clerk_user_id,
          displayName: p?.displayName ?? null,
          email: p?.email ?? null,
        })
      }
      c.header('Cache-Control', 'no-store')
      return c.json({ owners, clinicalAccess: false })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/health', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      c.header('Cache-Control', 'no-store')
      return c.json(serializeHealthOverview(await listHealth(healthDb(c.env))))
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId/health', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const row = await getHealth(healthDb(c.env), c.req.param('tenantId'))
      if (!row) return c.json({ error: 'tenant_not_found' }, 404)
      c.header('Cache-Control', 'no-store')
      return c.json({ health: serializeHealth(row), refreshIntervalMs: serializeHealthOverview([]).refreshIntervalMs })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  /** «Atualizar» na aba Saúde: relê o DO desta clínica agora e grava o resumo. */
  routes.post('/api/platform/tenants/:tenantId/health/refresh', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const tenantId = c.req.param('tenantId')
      const db = healthDb(c.env)
      const before = await getHealth(db, tenantId)
      if (!before) return c.json({ error: 'tenant_not_found' }, 404)
      if (before.tenantStatus !== 'active') return c.json({ error: 'tenant_not_active' }, 403)
      const stub = stubFor(c.env, tenantId)
      await refreshTenantHealth(
        db,
        tenantId,
        (id) => stub.getOpsSnapshot(workerCaller(id)),
        clockNow().nowMs(),
      )
      c.header('Cache-Control', 'no-store')
      return c.json({
        health: serializeHealth((await getHealth(db, tenantId))!),
        refreshIntervalMs: serializeHealthOverview([]).refreshIntervalMs,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  /**
   * DEC-311: modelos de WhatsApp desta clínica, com o motivo da Meta para a rejeição e o erro
   * de criação. Lê o DO desta clínica ao abrir a aba Saúde (uma clínica, como «Atualizar»; a
   * visão global continua só no D1, DEC-193). Só estados e códigos.
   */
  routes.get('/api/platform/tenants/:tenantId/whatsapp-templates', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const tenantId = c.req.param('tenantId')
      const health = await getHealth(healthDb(c.env), tenantId)
      if (!health) return c.json({ error: 'tenant_not_found' }, 404)
      if (health.tenantStatus !== 'active') return c.json({ error: 'tenant_not_active' }, 403)
      const stub = stubFor(c.env, tenantId)
      if (!stub.getWhatsappTemplateStates) return c.json({ error: 'not_available' }, 503)
      const templates = await stub.getWhatsappTemplateStates(workerCaller(tenantId))
      c.header('Cache-Control', 'no-store')
      return c.json({ templates, clinicalAccess: false })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  /**
   * DEC-311 «Sincronizar agora»: corre já, para esta clínica, a sincronização do cron diário (lê a
   * conta Meta, cria o que falta do catálogo e grava os estados no DO). Cria modelos na conta Meta
   * da clínica, por isso pede escrita e fica na auditoria (só estado e contagens). Devolve o estado
   * e os modelos relidos do DO; nenhuma mensagem nem token.
   */
  routes.post('/api/platform/tenants/:tenantId/whatsapp-templates/sync', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const tenantId = c.req.param('tenantId')
      const db = healthDb(c.env)
      const health = await getHealth(db, tenantId)
      if (!health) return c.json({ error: 'tenant_not_found' }, 404)
      if (health.tenantStatus !== 'active') return c.json({ error: 'tenant_not_active' }, 403)
      const sync = opts.templateSyncFactory?.(c.env) ?? ((id: string) => syncClinicTemplatesFromMeta({ env: c.env }, id))
      let result: TemplateSyncResult
      try {
        result = await sync(tenantId)
      } catch {
        result = { status: 'failed', errorCode: 'sync_threw' }
      }
      const audit = centralAuditInsert({
        id: crypto.randomUUID(),
        occurredAt: clockNow().nowMs(),
        actorClerkUserId: c.get('principal').clerkUserId,
        tenantId,
        action: 'whatsapp.templates_sync',
        objectType: 'tenant',
        objectId: tenantId,
        outcome: result.status === 'failed' ? 'error' : 'success',
        metadataJson: JSON.stringify(result),
      })
      await db.run(audit.sql, ...audit.params)
      const stub = stubFor(c.env, tenantId)
      const templates = stub.getWhatsappTemplateStates
        ? await stub.getWhatsappTemplateStates(workerCaller(tenantId))
        : []
      c.header('Cache-Control', 'no-store')
      return c.json({ result, templates, clinicalAccess: false })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  /** Nome de quem aparece nos pedidos de suporte, em lote; falha do Clerk → só ids. */
  const supportPayload = async (
    c: { env: WorkerBindings; get: (k: 'authServices') => AuthEnv['Variables']['authServices'] },
    items: SupportItemRow[],
    withPeople = true,
  ) => {
    let profiles = new Map<string, { displayName: string | null; email: string | null }>()
    try {
      const reader = withPeople ? c.get('authServices').staffProfiles : undefined
      if (reader) profiles = await reader.readStaffProfiles(clerkIdsOf(items))
    } catch {
      profiles = new Map()
    }
    const person = (id: string | null) =>
      id ? { clerkUserId: id, displayName: profiles.get(id)?.displayName ?? null, email: profiles.get(id)?.email ?? null } : null
    return {
      items: items.map((i) => ({
        requestId: i.requestId,
        tenantId: i.tenantId,
        tenantName: i.tenantName,
        actor: person(i.actorClerkUserId),
        subject: person(i.subjectClerkUserId),
        decider: person(i.deciderClerkUserId),
        revokedBy: person(i.revokedByClerkUserId),
        reason: i.reason,
        scope: i.scope,
        state: i.state,
        createdAt: i.createdAt,
        decidedAt: i.decidedAt,
        expiresAt: i.expiresAt,
        sessionId: i.sessionId,
        activatedAt: i.activatedAt,
        endedAt: i.endedAt,
        durationMs: i.durationMs,
        remainingMs: i.remainingMs,
      })),
      clinicalAccess: false as const,
    }
  }

  routes.get('/api/platform/support', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.support.request')
      const items = await listSupportItems(healthDb(c.env), clockNow().nowMs())
      c.header('Cache-Control', 'no-store')
      // `?people=0`: só estados, sem nomes do Clerk (contadores do menu, DEC-247; ADR-0006 custo).
      return c.json(await supportPayload(c, items, c.req.query('people') !== '0'))
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId/support', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.support.request')
      const tenantId = c.req.param('tenantId')
      const db = healthDb(c.env)
      if (!(await db.get(`SELECT id FROM tenants WHERE id = ?`, tenantId))) {
        return c.json({ error: 'tenant_not_found' }, 404)
      }
      const items = await listSupportItems(db, clockNow().nowMs(), { tenantId })
      c.header('Cache-Control', 'no-store')
      return c.json(await supportPayload(c, items))
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  /** Auditoria central, só leitura, por cursor. `tenantId` ausente = atividade de toda a plataforma. */
  const auditPayload = async (
    c: {
      env: WorkerBindings
      req: { query: (k: string) => string | undefined }
      get: (k: 'authServices') => AuthEnv['Variables']['authServices']
    },
    tenantId?: string,
  ): Promise<{ status: 200; body: unknown } | { status: 400; body: { error: string } }> => {
    const category = c.req.query('category')
    if (category && !(AUDIT_CATEGORIES as readonly string[]).includes(category)) {
      return { status: 400, body: { error: 'invalid_category' } }
    }
    const daysRaw = c.req.query('days')
    const days = daysRaw ? Number(daysRaw) : undefined
    if (days !== undefined && !(AUDIT_PERIOD_DAYS as readonly number[]).includes(days)) {
      return { status: 400, body: { error: 'invalid_days' } }
    }
    const limitRaw = c.req.query('limit')
    const limit = limitRaw ? Number(limitRaw) : undefined
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      return { status: 400, body: { error: 'invalid_limit' } }
    }
    const cursor = parseCursor(c.req.query('cursor'))
    if (cursor === 'invalid') return { status: 400, body: { error: 'invalid_cursor' } }
    const page = await listAuditPage(healthDb(c.env), {
      tenantId,
      category: category as AuditCategory | undefined,
      nowMs: clockNow().nowMs(),
      days,
      cursor,
      limit,
    })
    // Nome e e-mail pelo Clerk, em lote; falha do Clerk → só ids.
    let profiles = new Map<string, { displayName: string | null; email: string | null }>()
    try {
      const reader = c.get('authServices').staffProfiles
      if (reader) profiles = await reader.readStaffProfiles(auditClerkIds(page.rows))
    } catch {
      profiles = new Map()
    }
    const person = (id: string | null) =>
      id ? { clerkUserId: id, displayName: profiles.get(id)?.displayName ?? null, email: profiles.get(id)?.email ?? null } : null
    return {
      status: 200,
      body: {
        events: page.rows.map((r) => ({
          id: r.id,
          occurredAt: r.occurredAt,
          action: r.action,
          objectType: r.objectType,
          objectId: r.objectId,
          outcome: r.outcome,
          actor: person(r.actorClerkUserId),
          subject: person(r.subjectClerkUserId),
          tenantId: r.tenantId,
          tenantName: r.tenantName,
          supportSessionId: r.supportSessionId,
          metadata: r.metadata,
        })),
        nextCursor: page.nextCursor,
        clinicalAccess: false,
      },
    }
  }

  routes.get('/api/platform/audit', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await auditPayload(c)
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId/audit', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const tenantId = c.req.param('tenantId')
      if (!(await healthDb(c.env).get(`SELECT id FROM tenants WHERE id = ?`, tenantId))) {
        return c.json({ error: 'tenant_not_found' }, 404)
      }
      const out = await auditPayload(c, tenantId)
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // ---- Qualidade da IA (#834, DEC-193): as mesmas funções do Review MCP (DEC-159), em REST. ----
  const reviewStore = (env: WorkerBindings) => {
    const syncDb = opts.syncAdminDbFactory?.(env) ?? null
    return syncDb ? createSyncReviewCentralStore(syncDb) : createD1ReviewCentralStore(env.DB)
  }
  const numberParam = (raw: string | undefined): number | undefined | 'invalid' => {
    if (raw === undefined || raw === '') return undefined
    const n = Number(raw)
    return Number.isFinite(n) ? n : 'invalid'
  }

  routes.get('/api/platform/quality/metrics', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const sinceHours = numberParam(c.req.query('sinceHours'))
      if (sinceHours === 'invalid') return c.json({ error: 'invalid_window' }, 400)
      const nowMs = clockNow().nowMs()
      const window = parseMetricsWindowFromQuery({
        tenantId: c.req.query('tenantId'),
        sinceHours,
        nowMs,
      })
      if (!window) return c.json({ error: 'invalid_window' }, 400)
      const report = await fetchConversationMetricsReport(healthDb(c.env), window, nowMs)
      c.header('Cache-Control', 'no-store')
      return c.json({ metrics: report, clinicalAccess: false })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-269 (passo 1): tokens por clínica e modelo num mês. Só quantidades; o custo
  // entra com a tabela de preços (passo 3) e a tela com a PA-22 (passo 4).
  routes.get('/api/platform/ai-usage', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const nowMs = clockNow().nowMs()
      const month =
        c.req.query('month')?.trim() ||
        clinicCivilDateFromUtc(AI_USAGE_MONTH_TIMEZONE, nowMs).slice(0, 7)
      const bounds = aiUsageMonthBounds(month, (y, m, d) =>
        zonedCivilToUtc(AI_USAGE_MONTH_TIMEZONE, y, m, d, 0, 0, 0),
      )
      if (!bounds) return c.json({ error: 'invalid_month' }, 400)
      const rows = await sumAiUsageByTenant(healthDb(c.env), bounds.fromMs, bounds.toMs)
      c.header('Cache-Control', 'no-store')
      return c.json({
        month,
        timeZone: AI_USAGE_MONTH_TIMEZONE,
        closed: nowMs >= bounds.toMs,
        rows,
        clinicalAccess: false,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-269 (passo 2): tabela de preços com vigência e custo do modelo calculado na leitura.
  routes.get('/api/platform/cost-rates', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getCostRates(healthDb(c.env), clockNow().nowMs())
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/cost-rates/models', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postModelPrices(healthDb(c.env), body, {
        actorClerkUserId: principal.clerkUserId,
        nowMs: clockNow().nowMs(),
        newId: () => crypto.randomUUID(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/cost-rates/premises', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const principal = c.get('principal')
      const out = await postPremise(healthDb(c.env), body, {
        actorClerkUserId: principal.clerkUserId,
        nowMs: clockNow().nowMs(),
        newId: () => crypto.randomUUID(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/premise', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getPremise(healthDb(c.env), clockNow().nowMs(), c.req.query('month'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/cost-rates/plans', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postPlanFee(healthDb(c.env), body, {
        actorClerkUserId: principal.clerkUserId,
        nowMs: clockNow().nowMs(),
        newId: () => crypto.randomUUID(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/cost-rates/values', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postPlatformValue(healthDb(c.env), body, {
        actorClerkUserId: principal.clerkUserId,
        nowMs: clockNow().nowMs(),
        newId: () => crypto.randomUUID(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/ai-cost', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getAiCost(healthDb(c.env), clockNow().nowMs(), c.req.query('month'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-269 (passo 4): tempo de gente — lançado à mão (PA-24) e sessões de suporte pela duração.
  routes.get('/api/platform/people-cost', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getPeopleCost(healthDb(c.env), clockNow().nowMs(), c.req.query('month'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId/time', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getTenantTime(healthDb(c.env), clockNow().nowMs(), c.req.param('tenantId'), c.req.query('month'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  const timeCtx = (c: { get(k: 'principal'): { clerkUserId: string } }, tenantId: string) => ({
    tenantId,
    actorClerkUserId: c.get('principal').clerkUserId,
    nowMs: clockNow().nowMs(),
    newId: () => crypto.randomUUID(),
  })

  routes.post('/api/platform/tenants/:tenantId/time', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postTimeEntry(healthDb(c.env), body, timeCtx(c, c.req.param('tenantId')))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.patch('/api/platform/tenants/:tenantId/time/:entryId', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await patchTimeEntry(healthDb(c.env), c.req.param('entryId'), body, timeCtx(c, c.req.param('tenantId')))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.delete('/api/platform/tenants/:tenantId/time/:entryId', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const out = await removeTimeEntry(healthDb(c.env), c.req.param('entryId'), timeCtx(c, c.req.param('tenantId')))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-269 (passo 6; Q-PA-07): infra Cloudflare pelo rateio da fatura nas mensagens do mês.
  routes.get('/api/platform/infra-cost', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getInfraCost(healthDb(c.env), clockNow().nowMs(), c.req.query('month'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/cloudflare-invoices', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postCloudflareInvoice(healthDb(c.env), body, {
        actorClerkUserId: principal.clerkUserId,
        nowMs: clockNow().nowMs(),
        newId: () => crypto.randomUUID(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-269 (passo 5; Q-PA-08): mensalidade pelo plano da clínica e preço dos planos.
  routes.get('/api/platform/revenue', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getRevenue(healthDb(c.env), clockNow().nowMs(), c.req.query('month'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId/plan', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getTenantPlan(healthDb(c.env), clockNow().nowMs(), c.req.param('tenantId'))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/tenants/:tenantId/plan', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postTenantPlan(healthDb(c.env), body, timeCtx(c, c.req.param('tenantId')))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/tenants/:tenantId/test-clinic', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await postTestClinic(healthDb(c.env), body, timeCtx(c, c.req.param('tenantId')))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-285 (Proposto, fase 1): interruptor de emergência do modelo, da plataforma e por clínica.
  routes.get('/api/platform/ai-switch', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getAiSwitches(healthDb(c.env))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-285 (fase 3): PA-31 «Custos agora» — gasto de hoje, interruptor e avisos; só leitura.
  routes.get('/api/platform/costs-now', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const env = c.env as unknown as Record<string, string | undefined>
      const out = await getCostsNow(healthDb(c.env), clockNow().nowMs(), {
        thresholds: spendThresholdsFromEnv(env).thresholds,
        cfWarnUsd: cfWarnUsdFromEnv(env.CF_SPEND_PLATFORM_WARN_USD).warnUsd,
        cfConfigured: Boolean(env.CF_ACCOUNT_ID?.trim() && env.CF_ANALYTICS_TOKEN?.trim()),
      })
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-285: destinatários dos avisos de custo (até 10), definidos em «Custos agora».
  routes.get('/api/platform/cost-alert-recipients', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const out = await getCostAlertRecipients(healthDb(c.env))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.put('/api/platform/cost-alert-recipients', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await putCostAlertRecipients(healthDb(c.env), body, timeCtx(c, ''))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  // DEC-355: aviso de erros de teste, para provar que o e-mail chega aos destinatários.
  routes.post('/api/platform/error-alert-test', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const out = await sendTestErrorAlert(
        healthDb(c.env),
        emailFor(c.env),
        baseUrlFor(c.env),
        c.env.ERROR_WATCH_SERVICE?.trim() ?? '',
        timeCtx(c, ''),
      )
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.put('/api/platform/ai-switch', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const out = await putAiSwitch(healthDb(c.env), null, body, timeCtx(c, ''))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.put('/api/platform/tenants/:tenantId/ai-switch', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.write')
      const body: unknown = await c.req.json().catch(() => null)
      const tenantId = c.req.param('tenantId')
      const out = await putAiSwitch(healthDb(c.env), tenantId, body, timeCtx(c, tenantId))
      c.header('Cache-Control', 'no-store')
      return c.json(out.body, out.status)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/quality/samples', requireSuperadmin(), async (c) => {
    try {
      requirePlatformPermission(c.get('principal'), 'platform.tenants.read')
      const before = numberParam(c.req.query('before'))
      const limit = numberParam(c.req.query('limit'))
      if (before === 'invalid' || limit === 'invalid') return c.json({ error: 'invalid_params' }, 400)
      const result = await reviewStore(c.env).list({
        before: before ?? null,
        limit,
        tenantId: c.req.query('tenantId')?.trim() || null,
        source: c.req.query('source')?.trim() || null,
        nowMs: clockNow().nowMs(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json({
        samples: (result.items as Parameters<typeof serializeSampleItem>[0][]).map(serializeSampleItem),
        nextBefore: result.nextBefore,
        clinicalAccess: false,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/quality/samples/:sampleId', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.read')
      const nowMs = clockNow().nowMs()
      const detail = await reviewStore(c.env).get(c.req.param('sampleId'), nowMs)
      if (!detail) return c.json({ error: 'review_sample_not_found' }, 404)
      await recordSampleRead(healthDb(c.env), {
        actorClerkUserId: principal.clerkUserId,
        tenantId: detail.tenantId,
        sampleId: detail.id,
        nowMs,
      })
      c.header('Cache-Control', 'no-store')
      return c.json({ sample: serializeSampleDetail(detail), clinicalAccess: false })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  /** DEC-252(11) / REQ-123: Avaliações das clientes (PA-21), da cópia no D1 central. */
  routes.get('/api/platform/client-feedback', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.read')
      const nowMs = clockNow().nowMs()
      const query = parseClientFeedbackQuery((k) => c.req.query(k))
      const db = healthDb(c.env)
      const page = await readClientFeedbackPage(db, query, nowMs)
      await recordClientFeedbackAccess(db, {
        actorClerkUserId: principal.clerkUserId,
        tenantId: query.tenantId,
        action: 'client_feedback.read',
        filter: { days: query.days, choice: query.choice, q: query.q, page: query.page },
        nowMs,
      })
      c.header('Cache-Control', 'no-store')
      return c.json({ ...page, clinicalAccess: false })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/client-feedback/export.csv', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.read')
      const nowMs = clockNow().nowMs()
      const query = parseClientFeedbackQuery((k) => c.req.query(k))
      const db = healthDb(c.env)
      const { csv, rows } = await exportClientFeedback(db, query, nowMs)
      await recordClientFeedbackAccess(db, {
        actorClerkUserId: principal.clerkUserId,
        tenantId: query.tenantId,
        action: 'client_feedback.export',
        filter: { days: query.days, choice: query.choice, q: query.q, rows },
        nowMs,
      })
      c.header('Cache-Control', 'no-store')
      c.header('Content-Type', 'text/csv; charset=utf-8')
      c.header('Content-Disposition', `attachment; filename="avaliacoes-${new Date(nowMs).toISOString().slice(0, 10)}.csv"`)
      return c.body(`\uFEFF${csv}`)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.get('/api/platform/tenants/:tenantId/members', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.tenants.read')
      const tenantId = c.req.param('tenantId')
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
      let members: MembershipRow[]
      if (syncDb) {
        if (!getTenant(syncDb, tenantId)) return c.json({ error: 'tenant_not_found' }, 404)
        members = listMembersForTenant(syncDb, tenantId, { includeRevoked: true })
      } else {
        if (!(await d1GetTenant(c.env.DB, tenantId))) {
          return c.json({ error: 'tenant_not_found' }, 404)
        }
        members = await d1ListMembers(c.env.DB, tenantId)
      }
      // Nome e e-mail vêm do Clerk, em lote. Falha do Clerk não derruba a lista: a UI mostra o id.
      let profiles = new Map<string, { displayName: string | null; email: string | null }>()
      try {
        const reader = c.get('authServices').staffProfiles
        if (reader) profiles = await reader.readStaffProfiles(members.map((m) => m.clerkUserId))
      } catch {
        profiles = new Map()
      }
      c.header('Cache-Control', 'no-store')
      return c.json({
        tenantId,
        members: members.map((m) => ({
          ...serializeMembership(m),
          displayName: profiles.get(m.clerkUserId)?.displayName ?? null,
          email: profiles.get(m.clerkUserId)?.email ?? null,
        })),
        clinicalAccess: false,
      })
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post('/api/platform/tenants/:tenantId/invitations', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.owners.manage')
      const tenantId = c.req.param('tenantId')
      const body = await c.req.json<{ email?: string }>().catch(() => ({}) as { email?: string })
      const email = body?.email?.trim()
      if (!email || !EMAIL_RE.test(email)) return c.json({ error: 'owner_email_invalid' }, 400)
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
      const now = clockNow().nowMs()
      const sent = syncDb
        ? await inviteOwnerByEmail(inviteServices(c.env, syncDb), {
            tenantId,
            email,
            actorClerkUserId: principal.clerkUserId,
          })
        : await d1CreateInvitation(c.env.DB, emailFor(c.env), {
            tenantId,
            email,
            issuedByClerkUserId: principal.clerkUserId,
            appBaseUrl: baseUrlFor(c.env),
            now,
            role: 'owner',
            asPlatformAdmin: true,
          })
      c.header('Cache-Control', 'no-store')
      return c.json(
        {
          invitation: serializePlatformInvitation(sent.invitation, now),
          emailSent: sent.emailSent,
          deliveryJobId: sent.deliveryJobId,
        },
        201,
      )
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post(
    '/api/platform/tenants/:tenantId/invitations/:invitationId/resend',
    requireSuperadmin(),
    async (c) => {
      try {
        const principal = c.get('principal')
        requirePlatformPermission(principal, 'platform.owners.manage')
        const tenantId = c.req.param('tenantId')
        const invitationId = c.req.param('invitationId')
        const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
        const now = clockNow().nowMs()
        const sent = syncDb
          ? await resendOwnerInvite(inviteServices(c.env, syncDb), {
              tenantId,
              invitationId,
              actorClerkUserId: principal.clerkUserId,
            })
          : await d1ResendInvitation(c.env.DB, emailFor(c.env), {
              invitationId,
              tenantId,
              actorClerkUserId: principal.clerkUserId,
              appBaseUrl: baseUrlFor(c.env),
              now,
              asPlatformAdmin: true,
            })
        c.header('Cache-Control', 'no-store')
        return c.json({
          invitation: serializePlatformInvitation(sent.invitation, now),
          emailSent: sent.emailSent,
          deliveryJobId: sent.deliveryJobId,
        })
      } catch (err) {
        return adminErrorResponse(c, err)
      }
    },
  )

  routes.post(
    '/api/platform/tenants/:tenantId/invitations/:invitationId/cancel',
    requireSuperadmin(),
    async (c) => {
      try {
        const principal = c.get('principal')
        requirePlatformPermission(principal, 'platform.owners.manage')
        const tenantId = c.req.param('tenantId')
        const invitationId = c.req.param('invitationId')
        const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
        const now = clockNow().nowMs()
        const invitation = syncDb
          ? cancelOwnerInvite(inviteServices(c.env, syncDb), {
              tenantId,
              invitationId,
              actorClerkUserId: principal.clerkUserId,
            })
          : await d1CancelInvitation(c.env.DB, {
              invitationId,
              tenantId,
              actorClerkUserId: principal.clerkUserId,
              now,
              asPlatformAdmin: true,
            })
        c.header('Cache-Control', 'no-store')
        return c.json({ invitation: serializePlatformInvitation(invitation, now) })
      } catch (err) {
        return adminErrorResponse(c, err)
      }
    },
  )

  routes.post('/api/platform/tenants/:tenantId/owners', requireSuperadmin(), async (c) => {
    try {
      const principal = c.get('principal')
      requirePlatformPermission(principal, 'platform.owners.manage')
      const body = await c.req.json<{ clerkUserId?: string }>()
      if (!body?.clerkUserId?.trim()) {
        return c.json({ error: 'clerk_user_id_required' }, 400)
      }
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
      const owner = syncDb
        ? assignOwner(syncDb, systemClock, {
            tenantId: c.req.param('tenantId'),
            clerkUserId: body.clerkUserId.trim(),
            actorClerkUserId: principal.clerkUserId,
          })
        : await d1AssignOwner(c.env.DB, {
            tenantId: c.req.param('tenantId'),
            clerkUserId: body.clerkUserId.trim(),
            actorClerkUserId: principal.clerkUserId,
          })
      c.header('Cache-Control', 'no-store')
      return c.json({ owner: serializeMembership(owner) }, 201)
    } catch (err) {
      return adminErrorResponse(c, err)
    }
  })

  routes.post(
    '/api/platform/tenants/:tenantId/owners/replace',
    requireSuperadmin(),
    async (c) => {
      try {
        const principal = c.get('principal')
        requirePlatformPermission(principal, 'platform.owners.manage')
        const body = await c.req.json<{
          fromClerkUserId?: string
          toClerkUserId?: string
        }>()
        if (!body?.fromClerkUserId?.trim() || !body?.toClerkUserId?.trim()) {
          return c.json({ error: 'from_and_to_required' }, 400)
        }
        const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
        if (!syncDb) {
          // Replace atómico exige sync/transação; no D1 promove + remove em sequência.
          await d1AssignOwner(c.env.DB, {
            tenantId: c.req.param('tenantId'),
            clerkUserId: body.toClerkUserId.trim(),
            actorClerkUserId: principal.clerkUserId,
          })
          const from = await d1RemoveOwner(c.env.DB, {
            tenantId: c.req.param('tenantId'),
            clerkUserId: body.fromClerkUserId.trim(),
            actorClerkUserId: principal.clerkUserId,
          })
          const toMembers = await d1ListMembers(c.env.DB, c.req.param('tenantId'))
          const to = toMembers.find(
            (m) => m.clerkUserId === body.toClerkUserId!.trim() && m.status === 'active',
          )
          c.header('Cache-Control', 'no-store')
          return c.json({
            from: serializeMembership(from),
            to: to ? serializeMembership(to) : null,
          })
        }
        const result = replaceOwner(syncDb, systemClock, {
          tenantId: c.req.param('tenantId'),
          fromClerkUserId: body.fromClerkUserId.trim(),
          toClerkUserId: body.toClerkUserId.trim(),
          actorClerkUserId: principal.clerkUserId,
        })
        c.header('Cache-Control', 'no-store')
        return c.json({
          from: serializeMembership(result.from),
          to: serializeMembership(result.to),
        })
      } catch (err) {
        return adminErrorResponse(c, err)
      }
    },
  )

  routes.delete(
    '/api/platform/tenants/:tenantId/owners/:clerkUserId',
    requireSuperadmin(),
    async (c) => {
      try {
        const principal = c.get('principal')
        requirePlatformPermission(principal, 'platform.owners.manage')
        const tenantId = c.req.param('tenantId')
        const clerkUserId = c.req.param('clerkUserId')
        const invalidator =
          opts.invalidatorFactory?.(c.env) ?? createDoInvalidator(c.env)
        const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

        const removed = syncDb
          ? removeOwner(syncDb, systemClock, {
              tenantId,
              clerkUserId,
              actorClerkUserId: principal.clerkUserId,
            })
          : await d1RemoveOwner(c.env.DB, {
              tenantId,
              clerkUserId,
              actorClerkUserId: principal.clerkUserId,
            })

        const notified = await invalidator.applyUserFence({
          tenantId,
          clerkUserId,
          reason: 'membership_revoked',
          source: 'superadmin',
        })

        c.header('Cache-Control', 'no-store')
        return c.json({
          owner: serializeMembership(removed),
          doNotified: notified.ok,
          doError: notified.ok ? null : notified.error,
          closedConnections: notified.ok ? notified.closedConnections : [],
        })
      } catch (err) {
        return adminErrorResponse(c, err)
      }
    },
  )

  routes.get(
    '/api/platform/tenants/:tenantId/clinical-probe',
    requireSuperadmin(),
    async (c) => {
      c.header('Cache-Control', 'no-store')
      return c.json(
        {
          error: 'clinical_access_denied',
          clinicalAccess: false,
          hint: 'Conteúdo clínico exige membership ou sessão de suporte aprovada',
        },
        403,
      )
    },
  )

  return routes
}
