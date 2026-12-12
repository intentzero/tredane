/**
 * Rota do Início (TEL-14 / DEC-240).
 * Leitura: owner + attendant (clinic.inbox.read). A profissional não tem
 * Início (DEC-204) e recebe 403.
 */
import { Hono } from 'hono'
import { requireClinicPermission } from '../auth/authorize'
import {
  authErrorResponse,
  requireAuth,
  requireTenantAccess,
  type AuthEnv,
} from '../auth/middleware'
import { isAuthError } from '../auth/errors'
import { ClinicError, workerCaller } from '../clinic'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import type { WorkerBindings } from '../worker/bindings'
import { withoutIndicatorMoney } from '../clinic/home'
import type { HomeGateway } from './gateway'

type HomeEnv = {
  Bindings: WorkerBindings
  Variables: AuthEnv['Variables']
}

export type HomeRouteOptions = {
  gatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => HomeGateway | Promise<HomeGateway>
}

function homeErrorResponse(
  c: { json: (body: unknown, status?: number) => Response },
  err: unknown,
): Response {
  if (isAuthError(err)) return authErrorResponse(c, err)
  if (err instanceof ClinicError) {
    const status =
      err.code === 'tenant_mismatch' || err.code === 'unauthorized_caller'
        ? 403
        : 400
    return c.json({ error: err.code, message: err.message }, status)
  }
  return c.json({ error: 'home_error' }, 500)
}

function createDoGateway(env: WorkerBindings, tenantId: string): HomeGateway {
  const stub = env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId)))
  return { summary: (caller) => stub.getHomeSummary(caller) }
}

export function createHomeRoutes(opts: HomeRouteOptions = {}) {
  const app = new Hono<HomeEnv>()

  app.get(
    '/api/tenants/:tenantId/home',
    requireAuth(),
    requireTenantAccess({ param: 'tenantId' }),
    async (c) => {
      try {
        const ctx = c.get('tenantContext')!
        requireClinicPermission(ctx, 'clinic.inbox.read')
        const gw = opts.gatewayFactory
          ? await opts.gatewayFactory(c.env, ctx.tenantId)
          : createDoGateway(c.env, ctx.tenantId)
        const summary = await gw.summary(
          workerCaller(ctx.tenantId, c.get('principal').clerkUserId),
        )
        // DEC-285: o faturamento e os sinais dos indicadores só chegam à responsável.
        return c.json(
          ctx.role === 'owner'
            ? summary
            : { ...summary, indicators: withoutIndicatorMoney(summary.indicators) },
        )
      } catch (err) {
        return homeErrorResponse(c, err)
      }
    },
  )

  return app
}
