/**
 * Rotas HTTP de tempo real e revogação (#23).
 * Sem telas produtivas do painel (#22).
 */
import { Hono } from 'hono'
import { systemClock } from '../db/clock'
import { requireClinicPermission } from '../auth/authorize'
import {
  authErrorResponse,
  requireAuth,
  requireTenantAccess,
  type AuthEnv,
} from '../auth/middleware'
import { isAuthError } from '../auth/errors'
import { ForbiddenError, NotFoundError, ConflictError } from '../db/admin/errors'
import { workerCaller } from '../clinic'
import {
  revokeMembershipAndPropagate,
  type ClinicAccessInvalidator,
} from './revoke'
import {
  WORKER_WS_ASSERTION, stripInternalHeaders,
  WS_INTERNAL_HEADERS,
  type FenceSource,
} from './protocol'
import { isEventVisibleToRole } from './events'
import type { WorkerBindings } from '../worker/bindings'
import { assertClinicTenantId } from '../clinic/envelopes'
import { isDevelopmentEnv } from '../security/env-gate'
import { WS_TICKET_HEADER, WS_TICKET_QUERY, isWellFormedWsTicket } from './ticket'
import type { AdminDb } from '../db/admin/store'
import { centralAuditStatement } from '../db/admin/central-audit'
import { newId } from '../db/admin/ids'

import { clinicDurableObjectName } from '../clinic/demo/do-name'
type RealtimeBindings = WorkerBindings

type RealtimeEnv = {
  Bindings: RealtimeBindings
  Variables: AuthEnv['Variables']
}

function clinicStub(env: RealtimeBindings, tenantId: string) {
  return env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId)))
}

export function createDoInvalidator(env: RealtimeBindings): ClinicAccessInvalidator {
  return {
    async applyUserFence(input) {
      try {
        const result = await clinicStub(env, input.tenantId).applyUserFence(input)
        return { ok: true, closedConnections: result.closedConnections }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'do_notify_failed',
        }
      }
    },
    async applyTenantSuspended(input) {
      try {
        const result = await clinicStub(env, input.tenantId).applyTenantSuspended(input)
        return { ok: true, closedConnections: result.closedConnections }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'do_notify_failed',
        }
      }
    },
    async applyTenantReactivated(input) {
      try {
        const result = await clinicStub(env, input.tenantId).applyTenantReactivated(input)
        return { ok: true, closedConnections: result.closedConnections }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'do_notify_failed',
        }
      }
    },
  }
}

export type ClinicEventPublisher = {
  publishTenantEvent(input: {
    tenantId: string
    type: string
    entityType: string
    entityId: string
    payload: Record<string, unknown>
    audience?: 'all' | 'owners' | 'subject' | 'owners_and_subject'
    eventId?: string
  }): Promise<
    | { ok: true; seq: number; delivered: string[]; revoked: string[] }
    | { ok: false; error: string }
  >
  /** Fecha as ligações WebSocket de **uma** sessão de suporte (ADR-0017 §4), sem tocar nas do subject. Best-effort. */
  closeSupportSession?(input: {
    tenantId: string
    supportSessionId: string
    reason: 'support_revoked' | 'session_expired'
  }): Promise<{ ok: true; closedConnections: string[] } | { ok: false; error: string }>
}

/** Publica evento versionado no DO e faz fan-out (best-effort). */
export function createDoEventPublisher(env: RealtimeBindings): ClinicEventPublisher {
  return {
    async closeSupportSession(input) {
      try {
        const result = await clinicStub(env, input.tenantId).applySupportSessionFence(input)
        return { ok: true, closedConnections: result.closedConnections }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'do_fence_failed' }
      }
    },
    async publishTenantEvent(input) {
      try {
        const result = await clinicStub(env, input.tenantId).publishTenantEvent(
          workerCaller(input.tenantId, 'system:support'),
          {
            type: input.type,
            entityType: input.entityType,
            entityId: input.entityId,
            payload: input.payload,
            audience: input.audience,
            eventId: input.eventId,
          },
        )
        return {
          ok: true,
          seq: result.seq,
          delivered: result.fanout.delivered,
          revoked: result.fanout.revoked,
        }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'do_publish_failed',
        }
      }
    },
  }
}

export type WsTicketIdentity = {
  clerkUserId: string
  sessionId: string
  role: 'owner' | 'attendant' | 'professional'
  supportSessionId?: string
}

export type WsTicketIssuer = {
  issue(
    tenantId: string,
    identity: WsTicketIdentity,
  ): Promise<{ ticket: string; expiresAt: number }>
}

export type RealtimeRouteOptions = {
  /** Testes unitários (sem DO). Default: RPC `issueWsTicket` no DO da clínica. */
  ticketIssuerFactory?: (env: RealtimeBindings) => WsTicketIssuer
  invalidatorFactory?: (env: RealtimeBindings) => ClinicAccessInvalidator
  /** Preferido em testes unitários com node:sqlite. */
  syncAdminDbFactory?: (env: RealtimeBindings) => AdminDb | null
}

export function createRealtimeRoutes(opts: RealtimeRouteOptions = {}): Hono<RealtimeEnv> {
  const routes = new Hono<RealtimeEnv>()

  /**
   * Bilhete curto para o WebSocket do browser (que não envia Authorization).
   * Mesma autenticação Clerk + membership D1 + permissão da API do inbox.
   */
  routes.post(
    '/api/tenants/:tenantId/realtime/ticket',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.inbox.read')
      } catch (inboxErr) {
        try {
          requireClinicPermission(ctx, 'clinic.agenda.read')
        } catch {
          return authErrorResponse(c, inboxErr)
        }
      }
      const issuer = opts.ticketIssuerFactory?.(c.env) ?? {
        issue: (tenantId: string, identity: WsTicketIdentity) =>
          clinicStub(c.env, tenantId).issueWsTicket(
            workerCaller(tenantId, identity.clerkUserId),
            identity,
          ),
      }
      // Sessão de suporte (ADR-0017 §4): bilhete só de leitura, preso à sessão e com a identidade do subject
      // (a ligação nunca passa por «presença» dele). O DO volta a verificar a sessão ao aceitar.
      const issued = await issuer.issue(
        ctx.tenantId,
        ctx.support
          ? {
              clerkUserId: ctx.support.subjectClerkUserId,
              sessionId: principal.sessionId,
              role: ctx.role,
              supportSessionId: ctx.support.sessionId,
            }
          : {
              clerkUserId: principal.clerkUserId,
              sessionId: principal.sessionId,
              role: ctx.role,
            },
      )
      c.header('Cache-Control', 'no-store')
      return c.json({ ticket: issued.ticket, expiresAt: issued.expiresAt })
    },
  )

  /**
   * Upgrade com `?ticket=` (browser). Sem bilhete, segue o caminho Bearer/cookie
   * abaixo (requireAuth → 401 se não autenticado).
   */
  routes.get('/api/tenants/:tenantId/ws', async (c, next) => {
    const ticket = c.req.query(WS_TICKET_QUERY)
    if (ticket === undefined) return next()
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ error: 'websocket_upgrade_required' }, 426)
    }
    if (!isWellFormedWsTicket(ticket)) {
      return c.json({ error: 'ticket_invalid' }, 401)
    }
    const tenantId = c.req.param('tenantId')
    try {
      assertClinicTenantId(tenantId, { allowSynthetic: isDevelopmentEnv(c.env) })
    } catch {
      return c.json({ error: 'tenant_access_denied' }, 403)
    }
    // Defesa extra (CSWSH): Origin do browser deve ser uma origem autorizada.
    const origin = c.req.header('Origin')
    const allowed = (c.env?.CLERK_AUTHORIZED_PARTIES ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (origin && allowed.length > 0 && !allowed.includes(origin)) {
      return c.json({ error: 'origin_rejected' }, 403)
    }
    const headers = stripInternalHeaders(c.req.raw.headers)
    headers.set(WS_INTERNAL_HEADERS.assertion, WORKER_WS_ASSERTION)
    headers.set(WS_INTERNAL_HEADERS.tenantId, tenantId)
    headers.set(WS_TICKET_HEADER, ticket)
    const forward = new URL(c.req.raw.url)
    forward.search = ''
    return clinicStub(c.env, tenantId).fetch(
      new Request(forward.toString(), { method: 'GET', headers }),
    )
  })

  routes.get(
    '/api/tenants/:tenantId/ws',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.inbox.read')
      } catch (err) {
        return authErrorResponse(c, err)
      }
      if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
        return c.json({ error: 'websocket_upgrade_required' }, 426)
      }

      const headers = stripInternalHeaders(c.req.raw.headers)
      headers.set(WS_INTERNAL_HEADERS.assertion, WORKER_WS_ASSERTION)
      headers.set(WS_INTERNAL_HEADERS.tenantId, ctx.tenantId)
      headers.set(WS_INTERNAL_HEADERS.clerkUserId, principal.clerkUserId)
      headers.set(WS_INTERNAL_HEADERS.sessionId, principal.sessionId)
      headers.set(WS_INTERNAL_HEADERS.role, ctx.role)

      return clinicStub(c.env, ctx.tenantId).fetch(
        new Request(c.req.raw.url, { method: 'GET', headers }),
      )
    },
  )

  routes.get(
    '/api/tenants/:tenantId/realtime/events',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.inbox.read')
      } catch (err) {
        return authErrorResponse(c, err)
      }
      const after = Number(c.req.query('after') ?? '0')
      if (!Number.isFinite(after) || after < 0) {
        return c.json({ error: 'invalid_after' }, 400)
      }
      const result = (await clinicStub(c.env, ctx.tenantId).listEventsAfter(
        workerCaller(ctx.tenantId, c.get('principal').clerkUserId),
        after,
      )) as {
        eventSeq: number
        events: Array<{
          seq: number
          eventId: string
          type: string
          entityType: string
          entityId: string
          occurredAt: number
          payload: Record<string, unknown>
        }>
      }
      c.header('Cache-Control', 'no-store')
      const principal = c.get('principal')
      const visible = result.events.filter((e) =>
        isEventVisibleToRole(e.payload, ctx.role, principal.clerkUserId, {
          type: e.type,
          entityType: e.entityType,
        }),
      )
      return c.json({
        tenantId: ctx.tenantId,
        eventSeq: result.eventSeq,
        events: visible.map((e) => ({
          seq: e.seq,
          eventId: e.eventId,
          type: e.type,
          entity: { type: e.entityType, id: e.entityId },
          occurredAt: e.occurredAt,
          payload: e.payload,
        })),
      })
    },
  )

  routes.get(
    '/api/tenants/:tenantId/realtime/snapshot',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.inbox.read')
      } catch (err) {
        return authErrorResponse(c, err)
      }
      const caller = workerCaller(ctx.tenantId, c.get('principal').clerkUserId)
      const stub = clinicStub(c.env, ctx.tenantId)
      const [status, contacts, inbox] = await Promise.all([
        stub.getStatus(caller),
        stub.listSyntheticContacts(caller),
        stub.listInboxSnapshot(caller, c.get('principal').clerkUserId),
      ])
      c.header('Cache-Control', 'no-store')
      return c.json({
        tenantId: ctx.tenantId,
        eventSeq: status.eventSeq,
        contacts,
        conversations: inbox.conversations,
        inboxCounts: inbox.counts,
        opportunities: inbox.opportunities ?? [],
        opportunityCounts: inbox.opportunityCounts ?? [],
        connectionHint: { reconcileRequired: true },
      })
    },
  )

  routes.post(
    '/api/tenants/:tenantId/members/:clerkUserId/revoke',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)

      const targetUserId = c.req.param('clerkUserId')
      if (!targetUserId) return c.json({ error: 'member_required' }, 400)
      if (targetUserId === principal.clerkUserId) {
        return c.json({ error: 'cannot_revoke_self' }, 400)
      }

      const invalidator =
        opts.invalidatorFactory?.(c.env) ?? createDoInvalidator(c.env)
      const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null

      try {
        // DEC-103: attendants e owners (com last_owner_protected). Permissão conforme o alvo.
        let targetRole: string | null = null
        if (syncDb) {
          const target = syncDb.get<{ role: string; status: string }>(
            `SELECT role, status FROM tenant_memberships
             WHERE tenant_id = ? AND clerk_user_id = ?`,
            ctx.tenantId,
            targetUserId,
          )
          if (!target) return c.json({ error: 'membership_not_found' }, 404)
          targetRole = target.role
        } else {
          const target = await c.env.DB.prepare(
            `SELECT role, status FROM tenant_memberships
             WHERE tenant_id = ? AND clerk_user_id = ?`,
          )
            .bind(ctx.tenantId, targetUserId)
            .first<{ role: string; status: string }>()
          if (!target) return c.json({ error: 'membership_not_found' }, 404)
          targetRole = target.role
        }

        try {
          requireClinicPermission(
            ctx,
            targetRole === 'owner'
              ? 'clinic.members.revoke_owner'
              : 'clinic.members.revoke_attendant',
          )
        } catch (err) {
          return authErrorResponse(c, err)
        }

        if (syncDb) {
          const result = await revokeMembershipAndPropagate(
            syncDb,
            systemClock,
            invalidator,
            {
              tenantId: ctx.tenantId,
              clerkUserId: targetUserId,
              actorClerkUserId: principal.clerkUserId,
              allowOwnerTarget: targetRole === 'owner',
              source: 'membership_revoke' satisfies FenceSource,
            },
          )
          c.header('Cache-Control', 'no-store')
          return c.json({
            tenantId: ctx.tenantId,
            clerkUserId: targetUserId,
            status: result.membership.status,
            doNotified: result.doNotified,
            doError: result.doError ?? null,
            closedConnections: result.closedConnections,
          })
        }

        return await revokeMembershipViaD1(
          c.env.DB,
          invalidator,
          {
            tenantId: ctx.tenantId,
            targetUserId,
            actorClerkUserId: principal.clerkUserId,
            allowOwnerTarget: targetRole === 'owner',
          },
          (body, status) => c.json(body, status),
        )
      } catch (err) {
        if (isAuthError(err)) return authErrorResponse(c, err)
        if (err instanceof ForbiddenError) {
          return c.json({ error: err.code }, 403)
        }
        if (err instanceof NotFoundError) {
          return c.json({ error: err.code }, 404)
        }
        if (err instanceof ConflictError) {
          return c.json({ error: err.code }, 400)
        }
        return c.json(
          { error: err instanceof Error ? err.message : 'revoke_failed' },
          400,
        )
      }
    },
  )

  return routes
}

async function revokeMembershipViaD1(
  db: D1Database,
  invalidator: ClinicAccessInvalidator,
  input: {
    tenantId: string
    targetUserId: string
    actorClerkUserId: string
    allowOwnerTarget?: boolean
  },
  json: (body: unknown, status?: 200 | 400 | 403 | 404) => Response,
): Promise<Response> {
  const now = Date.now()
  const actor = await db
    .prepare(
      `SELECT role, status FROM tenant_memberships
       WHERE tenant_id = ? AND clerk_user_id = ?`,
    )
    .bind(input.tenantId, input.actorClerkUserId)
    .first<{ role: string; status: string }>()

  if (!actor || actor.status !== 'active' || actor.role !== 'owner') {
    return json({ error: 'permission_denied' }, 403)
  }

  const target = await db
    .prepare(
      `SELECT role, status FROM tenant_memberships
       WHERE tenant_id = ? AND clerk_user_id = ?`,
    )
    .bind(input.tenantId, input.targetUserId)
    .first<{ role: string; status: string }>()

  if (!target) return json({ error: 'membership_not_found' }, 404)
  if (target.role === 'owner' && target.status === 'active') {
    if (!input.allowOwnerTarget) {
      return json({ error: 'cannot_revoke_owner' }, 403)
    }
    const owners = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM tenant_memberships
         WHERE tenant_id = ? AND role = 'owner' AND status = 'active'`,
      )
      .bind(input.tenantId)
      .first<{ n: number }>()
    if (Number(owners?.n ?? 0) <= 1) {
      return json({ error: 'last_owner_protected' }, 403)
    }
  }

  if (target.status === 'active') {
    const updated = await db
      .prepare(
        `UPDATE tenant_memberships
         SET status = 'revoked', revoked_at = ?
         WHERE tenant_id = ? AND clerk_user_id = ? AND status = 'active'`,
      )
      .bind(now, input.tenantId, input.targetUserId)
      .run()
    if (!updated.meta.changes || updated.meta.changes < 1) {
      return json({ error: 'membership_revoke_conflict' }, 400)
    }
    // #42 — remove assinaturas push do membro revogado neste tenant.
    await db
      .prepare(
        `DELETE FROM push_subscriptions WHERE tenant_id = ? AND clerk_user_id = ?`,
      )
      .bind(input.tenantId, input.targetUserId)
      .run()
    // DEC-264 — e as preferências dele nesta clínica.
    await db
      .prepare(`DELETE FROM member_preferences WHERE tenant_id = ? AND clerk_user_id = ?`)
      .bind(input.tenantId, input.targetUserId)
      .run()
    await centralAuditStatement(db, {
      id: newId('aud'),
      occurredAt: now,
      actorClerkUserId: input.actorClerkUserId,
      subjectClerkUserId: input.targetUserId,
      tenantId: input.tenantId,
      action: 'membership.revoke',
      objectType: 'tenant_membership',
      objectId: `${input.tenantId}:${input.targetUserId}`,
      outcome: 'success',
      supportSessionId: null,
      metadataJson: JSON.stringify({ role: target.role }),
    }).run()
  }

  const notified = await invalidator.applyUserFence({
    tenantId: input.tenantId,
    clerkUserId: input.targetUserId,
    reason: 'membership_revoked',
    source: 'membership_revoke',
  })

  return json({
    tenantId: input.tenantId,
    clerkUserId: input.targetUserId,
    status: 'revoked',
    doNotified: notified.ok,
    doError: notified.ok ? null : notified.error,
    closedConnections: notified.ok ? notified.closedConnections : [],
  })
}
