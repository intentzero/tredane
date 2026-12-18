/**
 * Rotas Equipe / convites (#25 / DEC-021–026).
 * Sem UI de biblioteca (#22); API + e-mail simulado + testes sintéticos.
 */
import { Hono } from 'hono'
import type { Clock } from '../db/clock'
import { systemClock } from '../db/clock'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  promoteAttendantToOwner,
  demoteOwnerToAttendant,
} from '../db/admin'
import { centralAuditStatement } from '../db/admin/central-audit'
import { newId } from '../db/admin/ids'
import { requireClinicPermission } from '../auth/authorize'
import type { Permission } from '../auth/types'
import {
  authErrorResponse,
  requireAuth,
  requireTenantAccess,
  type AuthEnv,
} from '../auth/middleware'
import { isAuthError } from '../auth/errors'
import type { AdminDb } from '../db/admin/store'
import type { WorkerBindings } from '../worker/bindings'
import {
  resolveAppBaseUrlFromEnv,
  resolveEmailTransport,
  type EmailTransport,
  type SimulatedEmailTransport,
} from '../email'
import {
  acceptAttendantInvite,
  cancelAttendantInvite,
  inviteAttendant,
  loadTeamSnapshot,
  peekInvitation,
  resendAttendantInvite,
  type TeamServices,
} from './service'
import {
  d1AcceptInvitation,
  d1CancelInvitation,
  d1CreateInvitation,
  d1GetInvitation,
  d1GetProfessionalLogin,
  d1LinkProfessionalLogin,
  d1RecordLoginInvitation,
  d1ListProfessionalLoginsByUser,
  d1ListTeam,
  d1ReleaseProfessionalLogin,
  d1ResendInvitation,
} from './d1-ops'
import {
  getProfessionalLogin,
  linkProfessionalLogin,
  recordLoginInvitation,
  listProfessionalLoginsByUser,
  releaseProfessionalLogin,
} from './professional-login'
import { normalizeEmail } from '../db/admin/ids'
import { listMembersForTenant } from '../db/admin'
import {
  conflictRetryHints,
  serializeInvitation,
  serializeTeamMember,
} from './serialize'
import { d1PreviewInviteEmail, previewInviteEmail } from './invite-preview'
import { hitRateLimit, rateBucket, type RateDecision } from '../clientweb/rate-limit'
import {
  createDoEventPublisher,
  type ClinicEventPublisher,
} from '../realtime'

type TeamEnv = {
  Bindings: WorkerBindings
  Variables: AuthEnv['Variables']
}

export type TeamRouteOptions = {
  syncAdminDbFactory?: (env: WorkerBindings) => AdminDb | null
  clockFactory?: () => Clock
  emailFactory?: (env: WorkerBindings) => EmailTransport
  appBaseUrlFactory?: (env: WorkerBindings) => string
  /** Publicação best-effort no DO da clínica (DEC-038; padrão support). */
  eventPublisherFactory?: (env: WorkerBindings) => ClinicEventPublisher
  /** Expõe mailbox simulado aos testes (quando o transport é simulated). */
  onSimulatedTransport?: (transport: SimulatedEmailTransport) => void
  /**
   * Limite da leitura pública do convite (DEC-283). Por defeito, janela fixa no D1
   * (`client_web_rate_limits`, chave = hash do IP); os testes injetam um contador.
   */
  previewRateLimiter?: (env: WorkerBindings, ip: string) => Promise<RateDecision>
}

/** Valores **Confirmados** (DEC-283 (iii), Paulo 12/12/2026): a tela pede uma vez por visita ao Entrar. */
export const INVITE_PREVIEW_LIMIT = 30
export const INVITE_PREVIEW_WINDOW_MS = 10 * 60 * 1000
/** Tokens emitidos têm 43 caracteres; acima disto nem se calcula o hash. */
const INVITE_TOKEN_MAX_LENGTH = 256

function teamErrorResponse(
  c: { json: (body: unknown, status?: number) => Response },
  err: unknown,
  hints: Record<string, unknown> = {},
): Response {
  if (isAuthError(err)) return authErrorResponse(c, err)
  if (err instanceof ForbiddenError) {
    return c.json({ error: err.code, ...hints }, 403)
  }
  if (err instanceof NotFoundError) {
    return c.json({ error: err.code, ...hints }, 404)
  }
  if (err instanceof ConflictError) {
    const status =
      err.code === 'invitation_resend_cooldown'
      || err.code === 'invitation_resend_quota'
        ? 429
        : 409
    return c.json({ error: err.code, ...hints }, status)
  }
  return c.json(
    { error: err instanceof Error ? err.message : 'team_error' },
    400,
  )
}

function resolveEmail(
  env: WorkerBindings | undefined,
  opts: TeamRouteOptions,
  clock: Clock,
): EmailTransport {
  const email =
    opts.emailFactory?.((env ?? {}) as WorkerBindings)
    ?? resolveEmailTransport(env, { clock })
  if (
    opts.onSimulatedTransport
    && email.name === 'simulated'
    && 'mailbox' in email
  ) {
    opts.onSimulatedTransport(email as SimulatedEmailTransport)
  }
  return email
}

function resolveAppBaseUrl(env: WorkerBindings | undefined, opts: TeamRouteOptions): string {
  return (
    opts.appBaseUrlFactory?.((env ?? {}) as WorkerBindings)
    ?? resolveAppBaseUrlFromEnv(env)
  )
}

function resolveTeamServices(
  env: WorkerBindings | undefined,
  opts: TeamRouteOptions,
): TeamServices | null {
  const db = opts.syncAdminDbFactory?.((env ?? {}) as WorkerBindings) ?? null
  if (!db) return null
  const clock = opts.clockFactory?.() ?? systemClock
  return {
    db,
    clock,
    email: resolveEmail(env, opts, clock),
    appBaseUrl: resolveAppBaseUrl(env, opts),
  }
}

function resolveEvents(
  env: WorkerBindings | undefined,
  opts: TeamRouteOptions,
): ClinicEventPublisher {
  return (
    opts.eventPublisherFactory?.((env ?? {}) as WorkerBindings)
    ?? createDoEventPublisher((env ?? {}) as WorkerBindings)
  )
}

/**
 * Após aceite no D1: sinal `invitation.accepted` para owners no DO (DEC-038).
 * Falha de fan-out não reverte o membership (mesma classe que support).
 */
async function notifyOwnersInvitationAccepted(
  events: ClinicEventPublisher,
  input: {
    tenantId: string
    invitationId: string
    clerkUserId: string
    role: string
    email: string
  },
): Promise<boolean> {
  try {
    const published = await events.publishTenantEvent({
      tenantId: input.tenantId,
      type: 'invitation.accepted',
      entityType: 'tenant_invitation',
      entityId: input.invitationId,
      audience: 'owners',
      eventId: `inv:accepted:${input.invitationId}`,
      payload: {
        invitationId: input.invitationId,
        clerkUserId: input.clerkUserId,
        role: input.role,
        status: 'accepted',
        email: input.email,
      },
    })
    return published.ok
  } catch {
    // Membership já está no D1 — nunca falhar o aceite por fan-out.
    return false
  }
}

async function resolveVerifiedEmail(
  c: {
    get: (k: 'authServices') => AuthEnv['Variables']['authServices']
    req: { header: (name: string) => string | undefined }
  },
  clerkUserId: string,
): Promise<{ ok: true; email: string } | { ok: false; code: string }> {
  const authServices = c.get('authServices')
  const emailReader = authServices.verifiedEmails
  if (!emailReader) {
    return { ok: false, code: 'verified_email_reader_missing' }
  }

  let verified = await emailReader.readPrimaryVerifiedEmail(clerkUserId)
  const headerOverride = c.req.header('X-Synth-Verified-Email')
  if (headerOverride !== undefined) {
    const trimmed = headerOverride.trim()
    verified = trimmed
      ? { ok: true, email: trimmed.toLowerCase() }
      : { ok: false, reason: 'unverified' }
  }

  if (!verified.ok) {
    const code =
      verified.reason === 'unverified'
        ? 'invitation_email_unverified'
        : verified.reason === 'unavailable'
          ? 'verified_email_unavailable'
          : 'invitation_email_missing'
    return { ok: false, code }
  }
  return { ok: true, email: verified.email }
}

export function createTeamRoutes(opts: TeamRouteOptions = {}): Hono<TeamEnv> {
  const routes = new Hono<TeamEnv>()

  routes.get(
    '/api/tenants/:tenantId/team',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.context.read')
      } catch (err) {
        return authErrorResponse(c, err)
      }

      const callerIsOwner = ctx.role === 'owner'
      const services = resolveTeamServices(c.env, opts)
      const clock = opts.clockFactory?.() ?? systemClock
      const now = clock.nowMs()

      try {
        const snap = services
          ? loadTeamSnapshot(services, ctx.tenantId)
          : await d1ListTeam(c.env.DB, ctx.tenantId, now)

        const professionalByUser = services
          ? listProfessionalLoginsByUser(services.db, ctx.tenantId)
          : await d1ListProfessionalLoginsByUser(c.env.DB, ctx.tenantId)

        const activeOwnerCount = snap.members.filter(
          (m) => m.role === 'owner' && m.status === 'active',
        ).length

        // DEC-102: enriquecer nome + e-mail no Worker (sem cache D1 neste recorte).
        const profileReader = c.get('authServices').staffProfiles
        const profiles = profileReader
          ? await profileReader.readStaffProfiles(snap.members.map((m) => m.clerkUserId))
          : new Map()

        c.header('Cache-Control', 'no-store')
        return c.json({
          tenantId: ctx.tenantId,
          members: snap.members.map((m) => {
            const profile = profiles.get(m.clerkUserId)
            const login = professionalByUser.get(m.clerkUserId)
            return serializeTeamMember(m, {
              callerIsOwner,
              activeOwnerCount,
              displayName: profile?.displayName ?? null,
              email: profile?.email ?? null,
              professionalResourceId: login?.resourceId ?? null,
              alsoAttendantFromFicha: login ? login.alsoAttendant : null,
            })
          }),
          invitations: snap.invitations.map((inv) =>
            serializeInvitation(inv, {
              nowMs: now,
              resendCountInWindow: snap.resendCounts.get(inv.id) ?? 0,
              callerIsOwner,
            }),
          ),
        })
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  routes.post(
    '/api/tenants/:tenantId/invitations',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)

      const body = await c.req
        .json<{ email?: string; role?: string }>()
        .catch(() => null)
      const email = body?.email?.trim()
      if (!email) return c.json({ error: 'email_required' }, 400)

      const roleRaw = body?.role?.trim()
      if (roleRaw && roleRaw !== 'attendant' && roleRaw !== 'owner' && roleRaw !== 'professional') {
        return c.json({ error: 'invalid_invitation_role' }, 400)
      }
      const role = roleRaw === 'owner' || roleRaw === 'professional' ? roleRaw : 'attendant'
      const invitePermission: Permission =
        role === 'owner'
          ? 'clinic.members.invite_owner'
          : 'clinic.members.invite_attendant'
      try {
        requireClinicPermission(ctx, invitePermission)
      } catch (err) {
        return authErrorResponse(c, err)
      }

      const services = resolveTeamServices(c.env, opts)
      const clock = opts.clockFactory?.() ?? systemClock

      try {
        if (services) {
          const result = await inviteAttendant(services, {
            tenantId: ctx.tenantId,
            email,
            issuedByClerkUserId: principal.clerkUserId,
            role,
          })
          c.header('Cache-Control', 'no-store')
          return c.json(
            {
              invitation: serializeInvitation(result.issued.invitation, {
                nowMs: services.clock.nowMs(),
                resendCountInWindow: 0,
                callerIsOwner: true,
              }),
              emailSent: result.emailSent,
              deliveryJobId: result.deliveryJobId,
            },
            201,
          )
        }

        const result = await d1CreateInvitation(
          c.env.DB,
          resolveEmail(c.env, opts, clock),
          {
            tenantId: ctx.tenantId,
            email,
            issuedByClerkUserId: principal.clerkUserId,
            appBaseUrl: resolveAppBaseUrl(c.env, opts),
            now: clock.nowMs(),
            role,
          },
        )
        c.header('Cache-Control', 'no-store')
        return c.json(
          {
            invitation: serializeInvitation(result.invitation, {
              nowMs: clock.nowMs(),
              resendCountInWindow: 0,
              callerIsOwner: true,
            }),
            emailSent: result.emailSent,
            deliveryJobId: result.deliveryJobId,
          },
          201,
        )
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  routes.post(
    '/api/tenants/:tenantId/invitations/:invitationId/resend',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.members.invite_attendant')
      } catch (err) {
        return authErrorResponse(c, err)
      }

      const invitationId = c.req.param('invitationId')
      const services = resolveTeamServices(c.env, opts)
      const clock = opts.clockFactory?.() ?? systemClock
      const now = clock.nowMs()

      const preview = services
        ? peekInvitation(services.db, invitationId)
        : await d1GetInvitation(c.env.DB, invitationId)
      if (preview && preview.tenantId !== ctx.tenantId) {
        return c.json({ error: 'invitation_not_found' }, 404)
      }

      try {
        if (services) {
          const result = await resendAttendantInvite(services, {
            invitationId,
            actorClerkUserId: principal.clerkUserId,
          })
          if (result.issued.invitation.tenantId !== ctx.tenantId) {
            return c.json({ error: 'invitation_not_found' }, 404)
          }
          c.header('Cache-Control', 'no-store')
          return c.json({
            invitation: serializeInvitation(result.issued.invitation, {
              nowMs: now,
              callerIsOwner: true,
            }),
            emailSent: result.emailSent,
            deliveryJobId: result.deliveryJobId,
          })
        }

        const result = await d1ResendInvitation(
          c.env.DB,
          resolveEmail(c.env, opts, clock),
          {
            invitationId,
            actorClerkUserId: principal.clerkUserId,
            tenantId: ctx.tenantId,
            appBaseUrl: resolveAppBaseUrl(c.env, opts),
            now,
          },
        )
        c.header('Cache-Control', 'no-store')
        return c.json({
          invitation: serializeInvitation(result.invitation, {
            nowMs: now,
            callerIsOwner: true,
          }),
          emailSent: result.emailSent,
          deliveryJobId: result.deliveryJobId,
        })
      } catch (err) {
        const hints =
          err instanceof ConflictError
            ? conflictRetryHints(err.code, now, preview ?? undefined)
            : {}
        return teamErrorResponse(c, err, hints)
      }
    },
  )

  routes.post(
    '/api/tenants/:tenantId/invitations/:invitationId/cancel',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.members.invite_attendant')
      } catch (err) {
        return authErrorResponse(c, err)
      }

      const invitationId = c.req.param('invitationId')
      const services = resolveTeamServices(c.env, opts)
      const clock = opts.clockFactory?.() ?? systemClock
      const now = clock.nowMs()

      try {
        if (services) {
          const preview = peekInvitation(services.db, invitationId)
          if (!preview || preview.tenantId !== ctx.tenantId) {
            return c.json({ error: 'invitation_not_found' }, 404)
          }
          const cancelled = cancelAttendantInvite(services, {
            invitationId,
            actorClerkUserId: principal.clerkUserId,
          })
          c.header('Cache-Control', 'no-store')
          return c.json({
            invitation: serializeInvitation(cancelled, {
              nowMs: now,
              callerIsOwner: true,
            }),
          })
        }

        const cancelled = await d1CancelInvitation(c.env.DB, {
          invitationId,
          actorClerkUserId: principal.clerkUserId,
          tenantId: ctx.tenantId,
          now,
        })
        c.header('Cache-Control', 'no-store')
        return c.json({
          invitation: serializeInvitation(cancelled, {
            nowMs: now,
            callerIsOwner: true,
          }),
        })
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  /**
   * Leitura pública e mínima do convite (DEC-283, Confirmado): só o e-mail mascarado.
   * Sem sessão (quem abre o link ainda não entrou). Token no corpo, nunca na URL nem em
   * logs; a mesma resposta para token inválido, expirado, cancelado ou já usado.
   */
  routes.post('/api/invitations/preview', async (c) => {
    c.header('Cache-Control', 'no-store')
    const clock = opts.clockFactory?.() ?? systemClock
    const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido'
    const limited = opts.previewRateLimiter
      ? await opts.previewRateLimiter(c.env, ip)
      : c.env?.DB
        ? await hitRateLimit(c.env.DB, clock, {
            bucket: await rateBucket('invite-preview:ip', ip),
            limit: INVITE_PREVIEW_LIMIT,
            windowMs: INVITE_PREVIEW_WINDOW_MS,
          })
        : { allowed: true, retryAfterSec: 0 }
    if (!limited.allowed) {
      c.header('Retry-After', String(limited.retryAfterSec))
      return c.json({ error: 'rate_limited' }, 429)
    }
    const body = await c.req.json<{ token?: unknown }>().catch(() => null)
    const rawToken = typeof body?.token === 'string' ? body.token.trim() : ''
    if (!rawToken || rawToken.length > INVITE_TOKEN_MAX_LENGTH) {
      return c.json({ email: null })
    }
    const services = resolveTeamServices(c.env, opts)
    const now = clock.nowMs()
    try {
      const email = services
        ? await previewInviteEmail(services.db, rawToken, now)
        : await d1PreviewInviteEmail(c.env.DB, rawToken, now)
      return c.json({ email })
    } catch {
      // Falha a ler: a tela segue sem o aviso; nada sobre o token vai para o log.
      return c.json({ email: null })
    }
  })

  /**
   * Aceite: sessão Clerk + e-mail verificado correspondente.
   * Tenant/role do body são ignorados — só o token + e-mail Clerk.
   */
  routes.post('/api/invitations/accept', requireAuth(), async (c) => {
    const principal = c.get('principal')
    const body = await c.req
      .json<{ token?: string; tenantId?: string; role?: string }>()
      .catch(() => null)
    const rawToken = body?.token?.trim()
    if (!rawToken) return c.json({ error: 'token_required' }, 400)

    const verified = await resolveVerifiedEmail(c, principal.clerkUserId)
    if (!verified.ok) {
      return c.json(
        { error: verified.code },
        verified.code === 'verified_email_reader_missing' ? 500 : 403,
      )
    }

    const services = resolveTeamServices(c.env, opts)
    const clock = opts.clockFactory?.() ?? systemClock
    const now = clock.nowMs()

    try {
      const result = services
        ? await acceptAttendantInvite(services, {
            rawToken,
            acceptorClerkUserId: principal.clerkUserId,
            verifiedEmail: verified.email,
          })
        : await d1AcceptInvitation(c.env.DB, {
            rawToken,
            acceptorClerkUserId: principal.clerkUserId,
            verifiedEmail: verified.email,
            now,
          })

      const realtimeNotified = await notifyOwnersInvitationAccepted(
        resolveEvents(c.env, opts),
        {
          tenantId: result.invitation.tenantId,
          invitationId: result.invitation.id,
          clerkUserId: principal.clerkUserId,
          role: result.invitation.role,
          email: result.invitation.normalizedEmail,
        },
      )

      c.header('Cache-Control', 'no-store')
      return c.json({
        invitation: serializeInvitation(result.invitation, {
          nowMs: now,
          callerIsOwner: false,
        }),
        membership: {
          tenantId: result.invitation.tenantId,
          clerkUserId: principal.clerkUserId,
          role: result.invitation.role,
          status: 'active',
        },
        realtimeNotified,
      })
    } catch (err) {
      return teamErrorResponse(c, err)
    }
  })

  /** DEC-103: promove attendant ativo → owner. */
  routes.post(
    '/api/tenants/:tenantId/members/:clerkUserId/promote',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.members.promote_to_owner')
      } catch (err) {
        return authErrorResponse(c, err)
      }

      const targetUserId = c.req.param('clerkUserId')
      if (!targetUserId) return c.json({ error: 'member_required' }, 400)

      const services = resolveTeamServices(c.env, opts)
      try {
        if (services) {
          const membership = promoteAttendantToOwner(services.db, services.clock, {
            tenantId: ctx.tenantId,
            clerkUserId: targetUserId,
            actorClerkUserId: principal.clerkUserId,
          })
          c.header('Cache-Control', 'no-store')
          return c.json({
            membership: {
              tenantId: membership.tenantId,
              clerkUserId: membership.clerkUserId,
              role: membership.role,
              status: membership.status,
            },
          })
        }

        const membership = await d1PromoteAttendant(c.env.DB, {
          tenantId: ctx.tenantId,
          clerkUserId: targetUserId,
          actorClerkUserId: principal.clerkUserId,
          now: (opts.clockFactory?.() ?? systemClock).nowMs(),
        })
        c.header('Cache-Control', 'no-store')
        return c.json({ membership })
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  /** DEC-103: despromove owner → attendant; protege o último. */
  routes.post(
    '/api/tenants/:tenantId/members/:clerkUserId/demote',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.members.demote_owner')
      } catch (err) {
        return authErrorResponse(c, err)
      }

      const targetUserId = c.req.param('clerkUserId')
      if (!targetUserId) return c.json({ error: 'member_required' }, 400)

      const services = resolveTeamServices(c.env, opts)
      try {
        if (services) {
          const membership = demoteOwnerToAttendant(services.db, services.clock, {
            tenantId: ctx.tenantId,
            clerkUserId: targetUserId,
            actorClerkUserId: principal.clerkUserId,
          })
          c.header('Cache-Control', 'no-store')
          return c.json({
            membership: {
              tenantId: membership.tenantId,
              clerkUserId: membership.clerkUserId,
              role: membership.role,
              status: membership.status,
            },
          })
        }

        const membership = await d1DemoteOwner(c.env.DB, {
          tenantId: ctx.tenantId,
          clerkUserId: targetUserId,
          actorClerkUserId: principal.clerkUserId,
          now: (opts.clockFactory?.() ?? systemClock).nowMs(),
        })
        c.header('Cache-Control', 'no-store')
        return c.json({ membership })
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  routes.get(
    '/api/tenants/:tenantId/professional-logins/:resourceId',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.config.write')
      } catch (err) {
        return authErrorResponse(c, err)
      }
      const resourceId = c.req.param('resourceId')
      const services = resolveTeamServices(c.env, opts)
      const login = services
        ? getProfessionalLogin(services.db, ctx.tenantId, resourceId)
        : await d1GetProfessionalLogin(c.env.DB, ctx.tenantId, resourceId)
      c.header('Cache-Control', 'no-store')
      return c.json({ login })
    },
  )

  routes.put(
    '/api/tenants/:tenantId/professional-logins/:resourceId',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.config.write')
      } catch (err) {
        return authErrorResponse(c, err)
      }
      const body = await c.req
        .json<{ email?: string; alsoAttendant?: boolean; clerkUserId?: string }>()
        .catch(() => null)
      const email = body?.email?.trim()
      if (!email) return c.json({ error: 'email_required' }, 400)
      const resourceId = c.req.param('resourceId')
      const alsoAttendant = body?.alsoAttendant === true
      const requestedUserId = body?.clerkUserId?.trim() || null
      const services = resolveTeamServices(c.env, opts)
      const clock = opts.clockFactory?.() ?? systemClock
      try {
        const snap = services
          ? { members: listMembersForTenant(services.db, ctx.tenantId, { includeRevoked: false }) }
          : await d1ListTeam(c.env.DB, ctx.tenantId, clock.nowMs())
        const activeMembers = snap.members.filter((m) => m.status === 'active')
        let bound: string | null = null
        if (requestedUserId && activeMembers.some((m) => m.clerkUserId === requestedUserId)) {
          bound = requestedUserId
        } else {
          const profileReader = c.get('authServices').staffProfiles
          const profiles = profileReader
            ? await profileReader.readStaffProfiles(activeMembers.map((m) => m.clerkUserId))
            : new Map()
          const want = normalizeEmail(email)
          bound =
            activeMembers.find((m) => {
              const found = profiles.get(m.clerkUserId)?.email
              return found ? normalizeEmail(found) === want : false
            })?.clerkUserId ?? null
        }
        if (services) {
          const result = await linkProfessionalLogin(
            services.db,
            services.clock,
            services.email,
            services.appBaseUrl,
            {
              tenantId: ctx.tenantId,
              resourceId,
              email,
              alsoAttendant,
              actorClerkUserId: principal.clerkUserId,
              boundClerkUserId: bound,
            },
          )
          // DEC-371: ficha à espera de quem ainda não entrou — sai o convite com o papel da ficha.
          const invitationId = result.login.clerkUserId
            ? null
            : await inviteUnlessPending(async () =>
                (
                  await inviteAttendant(services, {
                    tenantId: ctx.tenantId,
                    email,
                    issuedByClerkUserId: principal.clerkUserId,
                    role: alsoAttendant ? 'attendant' : 'professional',
                  })
                ).issued.invitation.id,
              )
          if (invitationId) {
            recordLoginInvitation(services.db, { tenantId: ctx.tenantId, resourceId, invitationId })
          }
          const invitationSent = invitationId !== null
          c.header('Cache-Control', 'no-store')
          return c.json({
            login: result.login,
            invitationSent,
            membershipRole: result.membershipRole,
          })
        }
        const transport = resolveEmail(c.env, opts, clock)
        const result = await d1LinkProfessionalLogin(c.env.DB, transport, {
          tenantId: ctx.tenantId,
          resourceId,
          email,
          alsoAttendant,
          actorClerkUserId: principal.clerkUserId,
          boundClerkUserId: bound,
          appBaseUrl: resolveAppBaseUrl(c.env, opts),
          now: clock.nowMs(),
        })
        const invitationId = result.login.clerkUserId
          ? null
          : await inviteUnlessPending(async () =>
              (
                await d1CreateInvitation(c.env.DB, transport, {
                  tenantId: ctx.tenantId,
                  email,
                  issuedByClerkUserId: principal.clerkUserId,
                  appBaseUrl: resolveAppBaseUrl(c.env, opts),
                  now: clock.nowMs(),
                  role: alsoAttendant ? 'attendant' : 'professional',
                })
              ).invitation.id,
            )
        if (invitationId) {
          await d1RecordLoginInvitation(c.env.DB, {
            tenantId: ctx.tenantId,
            resourceId,
            invitationId,
          })
        }
        const invitationSent = invitationId !== null
        c.header('Cache-Control', 'no-store')
        return c.json({ ...result, invitationSent })
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  routes.post(
    '/api/tenants/:tenantId/professional-logins/:resourceId/release',
    requireAuth(),
    requireTenantAccess({}),
    async (c) => {
      const ctx = c.get('tenantContext')
      const principal = c.get('principal')
      if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
      try {
        requireClinicPermission(ctx, 'clinic.config.write')
      } catch (err) {
        return authErrorResponse(c, err)
      }
      const services = resolveTeamServices(c.env, opts)
      const resourceId = c.req.param('resourceId')
      try {
        const result = services
          ? releaseProfessionalLogin(services.db, services.clock, {
              tenantId: ctx.tenantId,
              resourceId,
              actorClerkUserId: principal.clerkUserId,
            })
          : await d1ReleaseProfessionalLogin(c.env.DB, {
              tenantId: ctx.tenantId,
              resourceId,
              actorClerkUserId: principal.clerkUserId,
              now: (opts.clockFactory?.() ?? systemClock).nowMs(),
            })
        c.header('Cache-Control', 'no-store')
        return c.json(result)
      } catch (err) {
        return teamErrorResponse(c, err)
      }
    },
  )

  return routes
}

async function d1PromoteAttendant(
  db: D1Database,
  input: {
    tenantId: string
    clerkUserId: string
    actorClerkUserId: string
    now: number
  },
): Promise<{
  tenantId: string
  clerkUserId: string
  role: string
  status: string
}> {
  const existing = await db
    .prepare(
      `SELECT role, status FROM tenant_memberships
       WHERE tenant_id = ? AND clerk_user_id = ?`,
    )
    .bind(input.tenantId, input.clerkUserId)
    .first<{ role: string; status: string }>()
  if (!existing || existing.status !== 'active') {
    throw new NotFoundError('membership_not_found', 'Membership ativo inexistente')
  }
  if (existing.role === 'owner') {
    return {
      tenantId: input.tenantId,
      clerkUserId: input.clerkUserId,
      role: 'owner',
      status: 'active',
    }
  }
  if (existing.role !== 'attendant') {
    throw new ConflictError('not_an_attendant', 'Só atendentes podem ser promovidos a responsável')
  }
  const updated = await db
    .prepare(
      `UPDATE tenant_memberships SET role = 'owner'
       WHERE tenant_id = ? AND clerk_user_id = ? AND status = 'active' AND role = 'attendant'`,
    )
    .bind(input.tenantId, input.clerkUserId)
    .run()
  if (!updated.meta.changes || updated.meta.changes < 1) {
    throw new ConflictError('owner_promote_conflict', 'Promoção não aplicada')
  }
  await centralAuditStatement(db, {
    id: newId('aud'),
    occurredAt: input.now,
    actorClerkUserId: input.actorClerkUserId,
    subjectClerkUserId: input.clerkUserId,
    tenantId: input.tenantId,
    action: 'owner.promote',
    objectType: 'tenant_membership',
    objectId: `${input.tenantId}:${input.clerkUserId}`,
    outcome: 'success',
    supportSessionId: null,
    metadataJson: JSON.stringify({ from: 'attendant', to: 'owner', via: 'clinic_equipe' }),
  }).run()
  return {
    tenantId: input.tenantId,
    clerkUserId: input.clerkUserId,
    role: 'owner',
    status: 'active',
  }
}

async function d1DemoteOwner(
  db: D1Database,
  input: {
    tenantId: string
    clerkUserId: string
    actorClerkUserId: string
    now: number
  },
): Promise<{
  tenantId: string
  clerkUserId: string
  role: string
  status: string
}> {
  const existing = await db
    .prepare(
      `SELECT role, status FROM tenant_memberships
       WHERE tenant_id = ? AND clerk_user_id = ?`,
    )
    .bind(input.tenantId, input.clerkUserId)
    .first<{ role: string; status: string }>()
  if (!existing || existing.status !== 'active') {
    throw new NotFoundError('membership_not_found', 'Membership inexistente')
  }
  if (existing.role !== 'owner') {
    throw new ConflictError('not_an_owner', 'Só responsáveis podem ser despromovidos')
  }
  const count = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM tenant_memberships
       WHERE tenant_id = ? AND role = 'owner' AND status = 'active'`,
    )
    .bind(input.tenantId)
    .first<{ n: number }>()
  if (Number(count?.n ?? 0) <= 1) {
    throw new ForbiddenError(
      'last_owner_protected',
      'Não é permitido despromover o último owner ativo',
    )
  }
  const updated = await db
    .prepare(
      `UPDATE tenant_memberships SET role = 'attendant'
       WHERE tenant_id = ? AND clerk_user_id = ? AND status = 'active' AND role = 'owner'`,
    )
    .bind(input.tenantId, input.clerkUserId)
    .run()
  if (!updated.meta.changes || updated.meta.changes < 1) {
    throw new ConflictError('owner_demote_conflict', 'Despromoção não aplicada')
  }
  await centralAuditStatement(db, {
    id: newId('aud'),
    occurredAt: input.now,
    actorClerkUserId: input.actorClerkUserId,
    subjectClerkUserId: input.clerkUserId,
    tenantId: input.tenantId,
    action: 'owner.demote',
    objectType: 'tenant_membership',
    objectId: `${input.tenantId}:${input.clerkUserId}`,
    outcome: 'success',
    supportSessionId: null,
    metadataJson: JSON.stringify({ from: 'owner', to: 'attendant' }),
  }).run()
  return {
    tenantId: input.tenantId,
    clerkUserId: input.clerkUserId,
    role: 'attendant',
    status: 'active',
  }
}

/**
 * DEC-371: o convite da ficha à espera. Se já há convite pendente para o e-mail (mandado pela
 * Equipe ou por um salvar anterior), não se manda outro: o aceite desse liga a ficha. Devolve o
 * id do convite novo, que a ficha grava para o poder anular (troca de e-mail, desativar).
 */
async function inviteUnlessPending(issue: () => Promise<string>): Promise<string | null> {
  try {
    return await issue()
  } catch (err) {
    if (err instanceof ConflictError && err.code === 'invitation_already_pending') return null
    throw err
  }
}
