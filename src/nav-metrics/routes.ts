/**
 * DEC-338 (4) — medir o uso das abas no Workers Analytics Engine.
 *
 * Um ponto por abertura de área ou vista: índice = clínica; blobs = área, vista, origem, largura
 * e papel (tirado da membership aqui, nunca do pedido). Sem id de pessoa, de contato nem texto.
 * Só a operação do Tredane lê (SQL API da conta); a clínica não vê.
 *
 * Sem o binding `NAV_METRICS` a rota aceita e não grava: é assim no desenvolvimento e em
 * produção enquanto a base legal e a retenção estão Em aberto. Sessões de suporte não contam.
 */
import { Hono } from 'hono'
import { requireAuth, requireTenantAccess, type AuthEnv } from '../auth/middleware'
import type { WorkerBindings } from '../worker/bindings'
import { parseNavPoint } from './vocab'

type NavEnv = { Bindings: WorkerBindings; Variables: AuthEnv['Variables'] }

export const NAV_EVENTS_PATH = '/api/tenants/:tenantId/nav-events'

export function createNavMetricsRoutes() {
  const routes = new Hono<NavEnv>()

  routes.post(NAV_EVENTS_PATH, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    const point = parseNavPoint(await c.req.json().catch(() => null))
    if (!point) return c.json({ error: 'invalid_nav_point' }, 400)
    const dataset = c.env?.NAV_METRICS
    if (dataset && !ctx.support) {
      try {
        dataset.writeDataPoint({
          indexes: [ctx.tenantId],
          blobs: [point.area, point.view, point.origin, point.width, ctx.role],
          doubles: [1],
        })
      } catch {
        // Medir nunca parte a navegação: um ponto perdido não é erro para quem usa o painel.
      }
    }
    c.header('Cache-Control', 'no-store')
    return c.body(null, 204)
  })

  return routes
}
