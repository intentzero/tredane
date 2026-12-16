/**
 * DEC-349 — rotas da foto do contato no painel. Nunca públicas.
 *
 * - `PUT    /api/tenants/:tenantId/inbox/contacts/:contactId/photo?source=team|chat`
 *   corpo = bytes da imagem (a câmara, a galeria ou uma imagem do chat já recortada no painel).
 * - `DELETE /api/tenants/:tenantId/inbox/contacts/:contactId/photo`
 * - `GET    /api/tenants/:tenantId/inbox/contacts/:contactId/photo/:photoId`
 *   só a foto em vigor; `clinic.inbox.read`.
 *
 * Escrever pede `clinic.inbox.reply` (owner e atendente, como o sexo na ficha, DEC-281).
 */
import { Hono } from 'hono'
import { requireClinicPermission } from '../auth/authorize'
import { isAuthError } from '../auth/errors'
import { authErrorResponse, requireAuth, requireTenantAccess, type AuthEnv } from '../auth/middleware'
import { workerCaller } from '../clinic/envelopes'
import { NotFoundError, ValidationError } from '../clinic/errors'
import { createClinicDoInboxGateway, type InboxGateway } from '../inbox/gateway'
import { resolveOutboundAuthorDisplayName } from '../inbox/routes'
import { createChannelLogger } from '../ops/log'
import type { WorkerBindings } from '../worker/bindings'
import {
  PHOTO_MAX_BYTES,
  contactPhotoR2Key,
  deleteContactPhoto,
  imagesBindingPhotoRecoder,
  isPhotoId,
  newPhotoId,
  photoRejectionStatus,
  photoResponseHeaders,
  preparePhoto,
  type PhotoRecoder,
} from './photo'

const log = createChannelLogger('contact_photo')

type PhotoEnv = { Bindings: WorkerBindings; Variables: AuthEnv['Variables'] }

export type ContactPhotoRouteOptions = {
  gatewayFactory?: (env: WorkerBindings, tenantId: string) => InboxGateway | Promise<InboxGateway>
  bucketFactory?: (env: WorkerBindings) => R2Bucket
  recoderFactory?: (env: WorkerBindings) => PhotoRecoder | null
}

const BASE = '/api/tenants/:tenantId/inbox/contacts/:contactId/photo'

function errorResponse(c: { json: (b: unknown, s?: number) => Response }, err: unknown): Response {
  if (isAuthError(err)) return authErrorResponse(c as never, err)
  if (err instanceof ValidationError) return c.json({ error: err.code }, 400)
  if (err instanceof NotFoundError) return c.json({ error: err.code }, 404)
  throw err
}

export function createContactPhotoRoutes(opts: ContactPhotoRouteOptions = {}) {
  const app = new Hono<PhotoEnv>()
  const tenant = [requireAuth(), requireTenantAccess({ param: 'tenantId' })] as const
  const gatewayOf = (env: WorkerBindings, tenantId: string) =>
    opts.gatewayFactory ? opts.gatewayFactory(env, tenantId) : createClinicDoInboxGateway(env, tenantId)
  const bucketOf = (env: WorkerBindings) => opts.bucketFactory?.(env) ?? env.ATTACHMENTS
  const recoderOf = (env: WorkerBindings): PhotoRecoder | null =>
    opts.recoderFactory ? opts.recoderFactory(env) : env.IMAGES ? imagesBindingPhotoRecoder(env.IMAGES) : null

  app.put(BASE, ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      const principal = c.get('principal')
      requireClinicPermission(ctx, 'clinic.inbox.reply')
      const tenantId = c.req.param('tenantId')
      const contactId = c.req.param('contactId')
      const source = c.req.query('source') === 'chat' ? 'chat' : 'team'
      const declared = Number(c.req.header('content-length') ?? '0')
      if (declared > PHOTO_MAX_BYTES) return c.json({ error: 'photo_too_large' }, 413)
      const recoder = recoderOf(c.env)
      if (!recoder) return c.json({ error: 'photo_unavailable' }, 503)
      const prepared = await preparePhoto(new Uint8Array(await c.req.arrayBuffer()), recoder)
      if (!prepared.ok) {
        log({ level: 'info', event: 'contact_photo.refused', detail: { tenantId, reason: prepared.reason } })
        return c.json({ error: prepared.reason }, photoRejectionStatus(prepared.reason))
      }
      const photoId = newPhotoId()
      const bucket = bucketOf(c.env)
      await bucket.put(contactPhotoR2Key(tenantId, contactId, photoId), prepared.jpeg, {
        httpMetadata: { contentType: 'image/jpeg' },
      })
      const gw = await gatewayOf(c.env, tenantId)
      let result
      try {
        result = await gw.setContactPhoto(workerCaller(tenantId, principal.clerkUserId), {
          contactId,
          photoId,
          source,
          actorClerkUserId: principal.clerkUserId,
          actorDisplayName: await resolveOutboundAuthorDisplayName(c.env, principal.clerkUserId, null),
        })
      } catch (err) {
        // Contato inexistente ou noutra clínica: o ficheiro novo não fica órfão.
        await deleteContactPhoto(bucket, tenantId, contactId, photoId)
        throw err
      }
      await deleteContactPhoto(bucket, tenantId, contactId, result.previousPhotoId)
      log({ level: 'info', event: 'contact_photo.set', detail: { tenantId, source } })
      c.header('Cache-Control', 'no-store')
      return c.json({ details: result.details })
    } catch (err) {
      return errorResponse(c, err)
    }
  })

  app.delete(BASE, ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      const principal = c.get('principal')
      requireClinicPermission(ctx, 'clinic.inbox.reply')
      const tenantId = c.req.param('tenantId')
      const contactId = c.req.param('contactId')
      const gw = await gatewayOf(c.env, tenantId)
      const result = await gw.setContactPhoto(workerCaller(tenantId, principal.clerkUserId), {
        contactId,
        photoId: null,
        source: 'team',
        actorClerkUserId: principal.clerkUserId,
        actorDisplayName: null,
      })
      await deleteContactPhoto(bucketOf(c.env), tenantId, contactId, result.previousPhotoId)
      log({ level: 'info', event: 'contact_photo.removed', detail: { tenantId } })
      c.header('Cache-Control', 'no-store')
      return c.json({ details: result.details })
    } catch (err) {
      return errorResponse(c, err)
    }
  })

  app.get(`${BASE}/:photoId`, ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      const principal = c.get('principal')
      requireClinicPermission(ctx, 'clinic.inbox.read')
      const tenantId = c.req.param('tenantId')
      const contactId = c.req.param('contactId')
      const photoId = c.req.param('photoId')
      if (!isPhotoId(photoId)) return c.json({ error: 'photo_not_found' }, 404)
      const gw = await gatewayOf(c.env, tenantId)
      // Só a foto em vigor: uma removida ou trocada não volta a sair, mesmo que o objeto ainda exista.
      const current = await gw.getContactPhotoId(workerCaller(tenantId, principal.clerkUserId), { contactId })
      if (current !== photoId) return c.json({ error: 'photo_not_found' }, 404)
      const obj = await bucketOf(c.env).get(contactPhotoR2Key(tenantId, contactId, photoId))
      if (!obj) return c.json({ error: 'photo_not_found' }, 404)
      return new Response(obj.body, { headers: photoResponseHeaders() })
    } catch (err) {
      return errorResponse(c, err)
    }
  })

  return app
}
