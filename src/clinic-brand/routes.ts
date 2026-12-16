/**
 * DEC-340 — rotas da identidade da clínica.
 *
 * - `GET  /api/tenants/:tenantId/brand`        qualquer membro: acento e logotipo (Configurações mostra).
 * - `PUT  /api/tenants/:tenantId/brand/accent` só a responsável (DEC-042): um dos quatro acentos.
 * - `PUT  /api/tenants/:tenantId/brand/logo`   só a responsável: corpo = bytes da imagem.
 * - `DELETE /api/tenants/:tenantId/brand/logo` só a responsável.
 * - `GET  /marca/:file`                        público, sem `tenant_id` nem `contact_id` (ADR-0018),
 *   cache longa: o identificador muda a cada envio.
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
import { createChannelLogger } from '../ops/log'
import { isClinicAccent, logoPublicPath } from './accents'
import {
  LOGO_MAX_BYTES,
  imagesBindingRecoder,
  isLogoId,
  logoR2Key,
  newLogoId,
  prepareLogo,
  type LogoRecoder,
} from './logo'
import { findActiveLogoTenant, readClinicBrand, writeClinicAccent, writeClinicLogo } from './store'

const log = createChannelLogger('clinic_brand')

type BrandEnv = { Bindings: WorkerBindings; Variables: AuthEnv['Variables'] }

export type ClinicBrandRouteOptions = {
  syncAdminDbFactory?: (env: WorkerBindings) => AdminDb | null
  clockFactory?: () => Clock
  /** Testes: R2 em memória. */
  bucketFactory?: (env: WorkerBindings) => R2Bucket
  /** Testes: recodificador falso. Em produção, o binding Images. */
  recoderFactory?: (env: WorkerBindings) => LogoRecoder | null
}

/** Cache da rota pública: o endereço muda a cada envio, por isso pode ser imutável. */
export const LOGO_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const BASE = '/api/tenants/:tenantId/brand'

export function createClinicBrandRoutes(opts: ClinicBrandRouteOptions = {}) {
  const routes = new Hono<BrandEnv>()
  const dbOf = (env: WorkerBindings): AsyncAdminDb => {
    const sync = opts.syncAdminDbFactory?.(env) ?? null
    return sync ? asyncFromSync(sync) : fromD1(env.DB)
  }
  const bucketOf = (env: WorkerBindings) => opts.bucketFactory?.(env) ?? env.ATTACHMENTS
  const recoderOf = (env: WorkerBindings): LogoRecoder | null =>
    opts.recoderFactory ? opts.recoderFactory(env) : env.IMAGES ? imagesBindingRecoder(env.IMAGES) : null
  const now = () => (opts.clockFactory?.() ?? systemClock).nowMs()

  routes.get(BASE, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    try {
      requireClinicPermission(ctx, 'clinic.context.read')
      const brand = await readClinicBrand(dbOf(c.env), ctx.tenantId)
      if (!brand) return c.json({ error: 'tenant_not_found' }, 404)
      c.header('Cache-Control', 'no-store')
      return c.json({ accent: brand.accent, logoUrl: brand.logoUrl })
    } catch (err) {
      if (isAuthError(err)) return authErrorResponse(c, err)
      return c.json({ error: 'brand_error' }, 503)
    }
  })

  routes.put(`${BASE}/accent`, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    try {
      requireClinicPermission(ctx, 'clinic.config.write')
    } catch (err) {
      return authErrorResponse(c, err)
    }
    const body = await c.req.json<{ accent?: unknown }>().catch(() => ({}) as { accent?: unknown })
    if (!isClinicAccent(body.accent)) return c.json({ error: 'invalid_accent' }, 400)
    await writeClinicAccent(dbOf(c.env), ctx.tenantId, body.accent, now())
    log({ level: 'info', event: 'clinic_brand.accent_set', detail: { tenantId: ctx.tenantId, accent: body.accent } })
    c.header('Cache-Control', 'no-store')
    return c.json({ ok: true, accent: body.accent })
  })

  routes.put(`${BASE}/logo`, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    try {
      requireClinicPermission(ctx, 'clinic.config.write')
    } catch (err) {
      return authErrorResponse(c, err)
    }
    const declared = Number(c.req.header('content-length') ?? '0')
    if (declared > LOGO_MAX_BYTES) return c.json({ error: 'logo_too_large' }, 413)
    const recoder = recoderOf(c.env)
    if (!recoder) return c.json({ error: 'logo_unavailable' }, 503)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const prepared = await prepareLogo(bytes, recoder)
    if (!prepared.ok) {
      const status = prepared.reason === 'logo_too_large' ? 413 : prepared.reason === 'logo_format' ? 415 : 422
      log({ level: 'info', event: 'clinic_brand.logo_refused', detail: { tenantId: ctx.tenantId, reason: prepared.reason } })
      return c.json({ error: prepared.reason }, status)
    }
    const logoId = newLogoId()
    const bucket = bucketOf(c.env)
    await bucket.put(logoR2Key(ctx.tenantId, logoId), prepared.logo.png, {
      httpMetadata: { contentType: 'image/png' },
      customMetadata: { width: String(prepared.logo.width), height: String(prepared.logo.height) },
    })
    const previous = await writeClinicLogo(dbOf(c.env), ctx.tenantId, logoId, now())
    if (previous && isLogoId(previous)) await bucket.delete(logoR2Key(ctx.tenantId, previous))
    log({ level: 'info', event: 'clinic_brand.logo_set', detail: { tenantId: ctx.tenantId } })
    c.header('Cache-Control', 'no-store')
    return c.json({ ok: true, logoUrl: logoPublicPath(logoId) })
  })

  routes.delete(`${BASE}/logo`, requireAuth(), requireTenantAccess({}), async (c) => {
    const ctx = c.get('tenantContext')
    if (!ctx) return c.json({ error: 'tenant_access_denied' }, 403)
    try {
      requireClinicPermission(ctx, 'clinic.config.write')
    } catch (err) {
      return authErrorResponse(c, err)
    }
    const previous = await writeClinicLogo(dbOf(c.env), ctx.tenantId, null, now())
    if (previous && isLogoId(previous)) await bucketOf(c.env).delete(logoR2Key(ctx.tenantId, previous))
    log({ level: 'info', event: 'clinic_brand.logo_removed', detail: { tenantId: ctx.tenantId } })
    c.header('Cache-Control', 'no-store')
    return c.json({ ok: true, logoUrl: null })
  })

  routes.get('/marca/:file', async (c) => {
    const file = c.req.param('file')
    const m = /^([A-Za-z0-9_-]+)\.png$/.exec(file)
    const notFound = () => {
      c.header('Cache-Control', 'no-store')
      return c.body(null, 404)
    }
    if (!m || !isLogoId(m[1]!)) return notFound()
    const logoId = m[1]!
    const tenantId = await findActiveLogoTenant(dbOf(c.env), logoId)
    if (!tenantId) return notFound()
    const object = await bucketOf(c.env).get(logoR2Key(tenantId, logoId))
    if (!object) return notFound()
    return new Response(object.body, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': LOGO_CACHE_CONTROL,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    })
  })

  return routes
}
