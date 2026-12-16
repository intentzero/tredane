/**
 * DEC-349 — foto do contato: o que entra (só raster recodificado), onde fica (R2 privado por
 * clínica) e quem a vê (painel com acesso à clínica; nunca outra clínica, nunca rota pública).
 */
import { describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createControllableClock } from '../db/clock'
import { createMemoryR2Bucket } from '../attachments/memory-r2'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { bootClinicDb } from '../clinic/test-db'
import { upsertContact } from '../clinic/contacts'
import { createMemoryInboxRegistry } from '../inbox/gateway'
import { purgeTenantR2Prefix } from '../retention/r2-purge'
import type { ClientWebDetails } from '../clinic/profile/contact-details'
import { adminDbAsD1 } from '../clientweb/test-d1'
import { issueClientWebLink } from '../clientweb/links'
import { createClientWebRoutes, CLIENT_WEB_COOKIE } from '../clientweb/routes'
import type { WorkerBindings } from '../worker/bindings'
import {
  PHOTO_MAX_BYTES,
  contactPhotoR2Key,
  preparePhoto,
  type PhotoRecoder,
} from './photo'

const JPEG_OUT = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x51, 0x52, 0x53])
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const png = (extra = 32) => new Uint8Array([...PNG_HEAD, ...new Array(extra).fill(7)])
const svg = () => new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

function fakeRecoder(size = { width: 1200, height: 900 }): PhotoRecoder & { sides: number[] } {
  const r = {
    sides: [] as number[],
    async info() {
      return size
    },
    async toSquareJpeg(_bytes: Uint8Array, side: number) {
      r.sides.push(side)
      return JPEG_OUT
    },
  }
  return r
}

describe('DEC-349 — preparar a foto', () => {
  it('recusa vazio, grande demais, SVG e pequena demais antes de recodificar', async () => {
    const r = fakeRecoder({ width: 80, height: 300 })
    expect(await preparePhoto(new Uint8Array(), r)).toEqual({ ok: false, reason: 'photo_empty' })
    expect(await preparePhoto(png(PHOTO_MAX_BYTES), r)).toEqual({ ok: false, reason: 'photo_too_large' })
    expect(await preparePhoto(svg(), r)).toEqual({ ok: false, reason: 'photo_format' })
    expect(await preparePhoto(png(), r)).toEqual({ ok: false, reason: 'photo_too_small' })
    expect(r.sides).toEqual([])
  })

  it('o que vai para o R2 é o JPEG quadrado recodificado, nunca os bytes enviados', async () => {
    const r = fakeRecoder()
    const res = await preparePhoto(png(), r)
    expect(res).toEqual({ ok: true, jpeg: JPEG_OUT })
    expect(r.sides).toEqual([512])
    const small = fakeRecoder({ width: 300, height: 200 })
    await preparePhoto(png(), small)
    // Nunca amplia: o lado é o menor do original.
    expect(small.sides).toEqual([200])
  })

  it('recodificador que não devolve JPEG nunca chega ao R2', async () => {
    const r: PhotoRecoder = { info: async () => ({ width: 600, height: 600 }), toSquareJpeg: async () => svg() }
    expect(await preparePhoto(png(), r)).toEqual({ ok: false, reason: 'photo_unreadable' })
  })
})

function panelApp() {
  const admin = bootAdminDb()
  const clinics = new Map<string, ReturnType<typeof bootClinicDb>>()
  const clinic = (tenantId: string) => {
    let b = clinics.get(tenantId)
    if (!b) {
      b = bootClinicDb()
      clinics.set(tenantId, b)
    }
    return b
  }
  const registry = createMemoryInboxRegistry((t) => ({ db: clinic(t).db, clock: clinic(t).clock }))
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(admin.db),
  }
  const bucket = createMemoryR2Bucket()
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => admin.db,
    inboxGatewayFactory: (_env, tenantId) => registry(tenantId),
    contactPhoto: { bucketFactory: () => bucket, recoderFactory: () => fakeRecoder() },
  })
  const env = { ENVIRONMENT: 'development', AUTH_MODE: 'synthetic' } as never
  const call = (path: string, user: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', synthAuthHeader(user))
    headers.set('Origin', 'http://localhost:5173')
    return app.request(`http://localhost${path}`, { ...init, headers }, env)
  }
  const { db, clock } = clinic('clinic-demo-a')
  const contact = upsertContact(db, { tenantId: 'clinic-demo-a', channel: 'whatsapp', address: '5511999994321', displayName: 'Ana Souza' }, clock)
  const base = `/api/tenants/clinic-demo-a/inbox/contacts/${contact.id}`
  const close = () => {
    for (const c of clinics.values()) c.close()
    admin.close()
  }
  return { call, bucket, contact, base, close }
}

describe('DEC-349 — rotas da foto no painel', () => {
  it('a atendente põe a foto; a ficha a mostra e só a foto em vigor é servida', async () => {
    const t = panelApp()
    try {
      const put = await t.call(`${t.base}/photo?source=chat`, 'user_synth_attendant_a', {
        method: 'PUT',
        body: png() as Uint8Array<ArrayBuffer>,
      })
      expect(put.status).toBe(200)
      const first = ((await put.json()) as { details: { photo: { id: string; source: string } } }).details.photo
      expect(first.source).toBe('chat')
      const got = await t.call(`${t.base}/photo/${first.id}`, 'user_synth_attendant_a')
      expect(got.status).toBe(200)
      expect(got.headers.get('content-type')).toBe('image/jpeg')
      expect(got.headers.get('cache-control')).toMatch(/^private/)
      expect(new Uint8Array(await got.arrayBuffer())).toEqual(JPEG_OUT)

      const detail = await (await t.call(t.base, 'user_synth_attendant_a')).json() as {
        contact: { photoId: string }
        details: { photo: { id: string } }
      }
      expect(detail.contact.photoId).toBe(first.id)
      expect(detail.details.photo.id).toBe(first.id)

      // Trocar apaga o ficheiro anterior e a URL antiga deixa de servir.
      const second = ((await (await t.call(`${t.base}/photo`, 'user_synth_owner_a', { method: 'PUT', body: png() as Uint8Array<ArrayBuffer> })).json()) as {
        details: { photo: { id: string } }
      }).details.photo
      expect(second.id).not.toBe(first.id)
      expect(await t.bucket.get(contactPhotoR2Key('clinic-demo-a', t.contact.id, first.id))).toBeNull()
      expect((await t.call(`${t.base}/photo/${first.id}`, 'user_synth_attendant_a')).status).toBe(404)

      // Remover apaga e volta às iniciais.
      const removed = await t.call(`${t.base}/photo`, 'user_synth_attendant_a', { method: 'DELETE' })
      expect(((await removed.json()) as { details: { photo: unknown } }).details.photo).toBeNull()
      expect(await t.bucket.get(contactPhotoR2Key('clinic-demo-a', t.contact.id, second.id))).toBeNull()
    } finally {
      t.close()
    }
  })

  it('SVG é recusado; outra clínica não envia nem vê', async () => {
    const t = panelApp()
    try {
      const bad = await t.call(`${t.base}/photo`, 'user_synth_attendant_a', { method: 'PUT', body: svg() as Uint8Array<ArrayBuffer> })
      expect(bad.status).toBe(415)
      const ok = (await (await t.call(`${t.base}/photo`, 'user_synth_attendant_a', { method: 'PUT', body: png() as Uint8Array<ArrayBuffer> })).json()) as {
        details: { photo: { id: string } }
      }
      const other = await t.call(`${t.base}/photo/${ok.details.photo.id}`, 'user_synth_owner_b')
      expect(other.status).toBe(403)
      const otherPut = await t.call(`${t.base}/photo`, 'user_synth_owner_b', { method: 'PUT', body: png() as Uint8Array<ArrayBuffer> })
      expect(otherPut.status).toBe(403)
    } finally {
      t.close()
    }
  })

  it('contato inexistente não deixa ficheiro órfão no R2', async () => {
    const t = panelApp()
    try {
      const res = await t.call('/api/tenants/clinic-demo-a/inbox/contacts/ctc_nao_existe/photo', 'user_synth_attendant_a', {
        method: 'PUT',
        body: png() as Uint8Array<ArrayBuffer>,
      })
      expect(res.status).toBe(404)
      const listed = await t.bucket.list({ prefix: 'tenants/clinic-demo-a/contact-photos/' })
      expect(listed.objects).toHaveLength(0)
    } finally {
      t.close()
    }
  })

  it('a purga da clínica apaga as fotos (REQ-071)', async () => {
    const bucket = createMemoryR2Bucket()
    await bucket.put(contactPhotoR2Key('clinic-x', 'ctc_1', 'p'.repeat(24)), JPEG_OUT)
    await bucket.put(contactPhotoR2Key('clinic-y', 'ctc_1', 'p'.repeat(24)), JPEG_OUT)
    await purgeTenantR2Prefix(bucket, 'clinic-x')
    expect((await bucket.list({ prefix: 'tenants/clinic-x/' })).objects).toHaveLength(0)
    expect((await bucket.list({ prefix: 'tenants/clinic-y/' })).objects).toHaveLength(1)
  })
})

describe('DEC-349 — «Seus dados» na página (sem tenant_id nem contact_id)', () => {
  const ORIGIN = 'https://app.test'
  const ENV = {} as unknown as WorkerBindings

  async function pageApp() {
    const { db, close } = bootAdminDb()
    const clock = createControllableClock(1_800_000_000_000)
    const d1 = adminDbAsD1(db)
    const bucket = createMemoryR2Bucket()
    let details: ClientWebDetails = {
      displayName: 'Marina Alves',
      preferredName: null,
      birthday: null,
      offers: false,
      offersAt: null,
      photoVersion: null,
      dataDeletionRequested: false,
    }
    const patches: unknown[] = []
    let deletion = 0
    const app = new Hono<{ Bindings: WorkerBindings }>().route(
      '/',
      createClientWebRoutes({
        dbFactory: () => d1,
        clockFactory: () => clock,
        stateLookup: async () => ({ clinicName: 'Clínica Aurora', firstName: 'Marina', timezone: 'America/Sao_Paulo', appointments: [] }),
        photoBucketFactory: () => bucket,
        photoRecoderFactory: () => fakeRecoder(),
        detailsPort: (_env, session) => ({
          read: async () => details,
          update: async (patch) => {
            patches.push({ patch, contactId: session.contactId })
            if ('offers' in patch && typeof patch.offers !== 'boolean') return { error: 'invalid_offers' }
            details = { ...details, ...(patch.preferredName !== undefined ? { preferredName: patch.preferredName as string } : {}) }
            return { details }
          },
          setPhoto: async (photoId) => {
            const previousPhotoId = details.photoVersion
            details = { ...details, photoVersion: photoId }
            return { details, previousPhotoId }
          },
          photoId: async () => details.photoVersion,
          requestDeletion: async () => {
            deletion += 1
            return { status: deletion === 1 ? 'requested' : 'already' }
          },
        }),
      }),
    )
    const { token } = await issueClientWebLink(d1, clock, {
      tenantId: 'clinic-a',
      bindingId: 'bind-a',
      contactId: 'ctc-1',
      conversationId: 'cnv-1',
      purpose: 'home',
    })
    const ex = await app.request(`${ORIGIN}/api/c/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ token }),
    }, ENV)
    const cookie = (ex.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    expect(cookie).toContain(CLIENT_WEB_COOKIE)
    const req = (path: string, init: RequestInit = {}, withCookie = true) => {
      const headers = new Headers(init.headers)
      if (withCookie) headers.set('Cookie', cookie)
      if (init.method && init.method !== 'GET') headers.set('Origin', ORIGIN)
      return app.request(`${ORIGIN}${path}`, { ...init, headers }, ENV)
    }
    return { req, bucket, patches, close }
  }

  it('lê e muda só pelos campos permitidos, com a sessão; sem sessão, 401', async () => {
    const t = await pageApp()
    try {
      expect((await t.req('/api/c/me', {}, false)).status).toBe(401)
      const me = await t.req('/api/c/me')
      expect(me.status).toBe(200)
      expect(JSON.stringify(await me.json())).not.toMatch(/clinic-a|ctc-1|cnv-1/)
      const named = await t.req('/api/c/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredName: 'Mari', displayName: 'Outra', contactId: 'ctc-2' }),
      })
      expect(named.status).toBe(200)
      // O contato vem da sessão; campos alheios no corpo não passam.
      expect(t.patches).toEqual([{ patch: { preferredName: 'Mari' }, contactId: 'ctc-1' }])
      const badOffers = await t.req('/api/c/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offers: 'sim' }),
      })
      expect(badOffers.status).toBe(400)
      const empty = await t.req('/api/c/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      expect(empty.status).toBe(400)
    } finally {
      t.close()
    }
  })

  it('a cliente põe, vê e remove a sua foto; o pedido de apagar abre uma vez', async () => {
    const t = await pageApp()
    try {
      expect((await t.req('/api/c/me/photo')).status).toBe(404)
      const put = await t.req('/api/c/me/photo', { method: 'PUT', body: png() as Uint8Array<ArrayBuffer> })
      expect(put.status).toBe(200)
      const v = ((await put.json()) as ClientWebDetails).photoVersion!
      const got = await t.req(`/api/c/me/photo?v=${v}`)
      expect(got.status).toBe(200)
      expect(got.headers.get('cache-control')).toBe('private, no-store')
      expect((await t.req('/api/c/me/photo', { method: 'PUT', body: svg() as Uint8Array<ArrayBuffer> })).status).toBe(415)
      const del = await t.req('/api/c/me/photo', { method: 'DELETE' })
      expect(((await del.json()) as ClientWebDetails).photoVersion).toBeNull()
      expect(await t.bucket.get(contactPhotoR2Key('clinic-a', 'ctc-1', v))).toBeNull()
      expect(await (await t.req('/api/c/me/delete-request', { method: 'POST' })).json()).toEqual({ status: 'requested' })
      expect(await (await t.req('/api/c/me/delete-request', { method: 'POST' })).json()).toEqual({ status: 'already' })
    } finally {
      t.close()
    }
  })
})
