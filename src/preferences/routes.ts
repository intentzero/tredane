/**
 * DEC-264 — rotas das preferências da pessoa nesta clínica.
 * GET devolve as da própria pessoa; PUT grava uma chave fechada. Nunca de outra pessoa.
 */
import { Hono } from 'hono'
import type { Clock } from '../db/clock'
import { systemClock } from '../db/clock'
import { asyncFromSync, fromD1, type AsyncAdminDb } from '../db/admin/async-store'
import type { AdminDb } from '../db/admin/store'
import { authErrorResponse, requireAuth, requireTenantAccess, type AuthEnv } from '../auth/middleware'
import { isAuthError } from '../auth/errors'
import { requireClinicPermission } from '../auth/authorize'
import type { WorkerBindings } from '../worker/bindings'
import { isMemberPreference, listMemberPreferences, setMemberPreference } from './member-preferences'

type PrefEnv = { Bindings: WorkerBindings; Variables: AuthEnv['Variables'] }

export type PreferenceRouteOptions = {
  syncAdminDbFactory?: (env: WorkerBindings) => AdminDb | null
  clockFactory?: () => Clock
}

function resolveDb(env: WorkerBindings, opts: PreferenceRouteOptions): AsyncAdminDb {
  const sync = opts.syncAdminDbFactory?.(env) ?? null
  return sync ? asyncFromSync(sync) : fromD1(env.DB)
}

const PATH = '/api/tenants/:tenantId/me/preferences'

export function createPreferenceRoutes(opts: PreferenceRouteOptions = {}) {
  const routes = new Hono<PrefEnv>()

  routes.get(PATH, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    const principal = c.get('principal')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    try {
      requireClinicPermission(ctx, 'clinic.agenda.read')
      const preferences = await listMemberPreferences(resolveDb(c.env, opts), {
        tenantId: ctx.tenantId,
        clerkUserId: principal.clerkUserId,
      })
      c.header('Cache-Control', 'no-store')
      return c.json({ preferences })
    } catch (err) {
      if (isAuthError(err)) return authErrorResponse(c, err)
      return c.json({ error: err instanceof Error ? err.message : 'preferences_error' }, 503)
    }
  })

  routes.put(PATH, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    const principal = c.get('principal')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    const body = await c.req.json<{ key?: unknown; value?: unknown }>().catch(() => ({}) as { key?: unknown; value?: unknown })
    if (!isMemberPreference(body.key, body.value)) return c.json({ error: 'invalid_member_preference' }, 400)
    try {
      requireClinicPermission(ctx, 'clinic.agenda.read')
      await setMemberPreference(resolveDb(c.env, opts), opts.clockFactory?.() ?? systemClock, {
        tenantId: ctx.tenantId,
        clerkUserId: principal.clerkUserId,
        key: body.key,
        value: body.value as string,
      })
      c.header('Cache-Control', 'no-store')
      return c.json({ ok: true })
    } catch (err) {
      if (isAuthError(err)) return authErrorResponse(c, err)
      return c.json({ error: err instanceof Error ? err.message : 'preferences_error' }, 503)
    }
  })

  return routes
}
