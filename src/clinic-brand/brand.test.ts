import { describe, expect, it } from 'vitest'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createControllableClock } from '../db/clock'
import { createMemoryR2Bucket } from '../attachments/memory-r2'
import { attachmentR2Key } from '../attachments/keys'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  createSyntheticVerifiedEmailReader,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { purgeTenantR2Prefix } from '../retention/r2-purge'
import { CLINIC_ACCENTS, isClinicAccent, logoPublicPath } from './accents'
import { LOGO_MAX_BYTES, logoR2Key, prepareLogo, sniffLogoFormat, type LogoRecoder } from './logo'
import { LOGO_CACHE_CONTROL } from './routes'

const clock = createControllableClock(1_800_000_000_000)

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const png = (extra = 32) => new Uint8Array([...PNG_HEAD, ...new Array(extra).fill(7)])
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const webp = () => new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 9, 9])
const svg = () => new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const gif = () => new TextEncoder().encode('GIF89a......')

/** Recodificador falso: diz o tamanho pedido e devolve um PNG novo (nunca os bytes do original). */
function fakeRecoder(size = { width: 800, height: 400 }): LogoRecoder & { calls: number } {
  const r = {
    calls: 0,
    async info() {
      return size
    },
    async toPng() {
      r.calls += 1
      return new Uint8Array([...PNG_HEAD, 1, 2, 3])
    },
  }
  return r
}

function testApp(recoder: LogoRecoder | null = fakeRecoder()) {
  const boot = bootAdminDb()
  const bucket = createMemoryR2Bucket()
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(boot.db),
    verifiedEmails: createSyntheticVerifiedEmailReader(),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => boot.db,
    clockFactory: () => clock,
    clinicBrand: { bucketFactory: () => bucket, recoderFactory: () => recoder },
  })
  const env = { ENVIRONMENT: 'development', AUTH_MODE: 'synthetic' } as never
  const call = (path: string, user: string | null, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (user) headers.set('Authorization', synthAuthHeader(user))
    headers.set('Origin', 'http://localhost:5173')
    return app.request(`http://localhost${path}`, { ...init, headers }, env)
  }
  const brand = (tenant: string, user: string) => call(`/api/tenants/${tenant}/brand`, user)
  const setAccent = (tenant: string, user: string, accent: unknown) =>
    call(`/api/tenants/${tenant}/brand/accent`, user, {
      method: 'PUT',
      body: JSON.stringify({ accent }),
      headers: { 'Content-Type': 'application/json' },
    })
  const upload = (tenant: string, user: string, bytes: Uint8Array, type = 'image/png') =>
    call(`/api/tenants/${tenant}/brand/logo`, user, { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer>, headers: { 'Content-Type': type } })
  const remove = (tenant: string, user: string) => call(`/api/tenants/${tenant}/brand/logo`, user, { method: 'DELETE' })
  return { boot, bucket, call, brand, setAccent, upload, remove }
}

describe('DEC-340 — acentos', () => {
  it('são quatro, fechados, com violeta como padrão', async () => {
    expect([...CLINIC_ACCENTS]).toEqual(['violeta', 'indigo', 'petroleo', 'ameixa'])
    expect(isClinicAccent('rose')).toBe(false)
    const t = testApp()
    try {
      expect(await (await t.brand('clinic-demo-a', 'user_synth_owner_a')).json()).toEqual({ accent: 'violeta', logoUrl: null })
    } finally {
      t.boot.close()
    }
  })

  it('só a responsável troca o acento (DEC-042); valor fora da lista é recusado', async () => {
    const t = testApp()
    try {
      expect((await t.setAccent('clinic-demo-a', 'user_synth_attendant_a', 'indigo')).status).toBe(403)
      expect((await t.setAccent('clinic-demo-a', 'user_synth_owner_a', '#ff0000')).status).toBe(400)
      expect((await t.setAccent('clinic-demo-a', 'user_synth_owner_a', 'petroleo')).status).toBe(200)
      // A equipe lê (Configurações mostra), mas não escreve.
      expect(await (await t.brand('clinic-demo-a', 'user_synth_attendant_a')).json()).toMatchObject({ accent: 'petroleo' })
      // Outra clínica não muda nem se vê.
      expect((await t.setAccent('clinic-demo-a', 'user_synth_owner_b', 'ameixa')).status).toBe(403)
    } finally {
      t.boot.close()
    }
  })
})

describe('DEC-340 — logotipo', () => {
  it('reconhece PNG, JPEG e WebP pelos bytes e recusa SVG, GIF e o resto', () => {
    expect(sniffLogoFormat(png())).toBe('png')
    expect(sniffLogoFormat(jpeg())).toBe('jpeg')
    expect(sniffLogoFormat(webp())).toBe('webp')
    expect(sniffLogoFormat(svg())).toBeNull()
    expect(sniffLogoFormat(gif())).toBeNull()
    expect(sniffLogoFormat(new Uint8Array())).toBeNull()
  })

  it('recusa antes de recodificar: vazio, grande demais, formato e pequeno demais', async () => {
    const r = fakeRecoder({ width: 200, height: 120 })
    expect(await prepareLogo(new Uint8Array(), r)).toEqual({ ok: false, reason: 'logo_empty' })
    expect(await prepareLogo(png(LOGO_MAX_BYTES), r)).toEqual({ ok: false, reason: 'logo_too_large' })
    expect(await prepareLogo(svg(), r)).toEqual({ ok: false, reason: 'logo_format' })
    expect(await prepareLogo(png(), r)).toEqual({ ok: false, reason: 'logo_too_small' })
    expect(r.calls).toBe(0)
  })

  it('o que vai para o R2 é o PNG recodificado, nunca os bytes enviados', async () => {
    const r = fakeRecoder()
    const res = await prepareLogo(jpeg(), r)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(sniffLogoFormat(res.logo.png)).toBe('png')
      expect(res.logo).toMatchObject({ width: 512, height: 256 })
    }
  })

  it('recodificador que não devolve PNG nunca chega ao R2', async () => {
    const r: LogoRecoder = { info: async () => ({ width: 600, height: 600 }), toPng: async () => svg() }
    expect(await prepareLogo(png(), r)).toEqual({ ok: false, reason: 'logo_unreadable' })
  })

  it('envio pela responsável, rota pública sem tenant_id com cache longa; a equipe não envia', async () => {
    const t = testApp()
    try {
      expect((await t.upload('clinic-demo-a', 'user_synth_attendant_a', png())).status).toBe(403)
      expect((await t.upload('clinic-demo-a', 'user_synth_owner_a', svg(), 'image/svg+xml')).status).toBe(415)
      const res = await t.upload('clinic-demo-a', 'user_synth_owner_a', png())
      expect(res.status).toBe(200)
      const { logoUrl } = (await res.json()) as { logoUrl: string }
      expect(logoUrl).toMatch(/^\/marca\/[A-Za-z0-9_-]+\.png$/)
      expect(logoUrl).not.toContain('clinic-demo-a')
      const pub = await t.call(logoUrl, null)
      expect(pub.status).toBe(200)
      expect(pub.headers.get('content-type')).toBe('image/png')
      expect(pub.headers.get('cache-control')).toBe(LOGO_CACHE_CONTROL)
      expect(pub.headers.get('x-content-type-options')).toBe('nosniff')
      expect(sniffLogoFormat(new Uint8Array(await pub.arrayBuffer()))).toBe('png')
      expect(await (await t.brand('clinic-demo-a', 'user_synth_attendant_a')).json()).toMatchObject({ logoUrl })
    } finally {
      t.boot.close()
    }
  })

  it('trocar ou remover apaga o anterior; endereço antigo responde 404', async () => {
    const t = testApp()
    try {
      const first = ((await (await t.upload('clinic-demo-a', 'user_synth_owner_a', png())).json()) as { logoUrl: string }).logoUrl
      const second = ((await (await t.upload('clinic-demo-a', 'user_synth_owner_a', webp())).json()) as { logoUrl: string }).logoUrl
      expect(second).not.toBe(first)
      expect((await t.call(first, null)).status).toBe(404)
      expect((await t.call(second, null)).status).toBe(200)
      expect((await t.bucket.list({ prefix: 'tenants/clinic-demo-a/brand/' })).objects).toHaveLength(1)
      expect((await t.remove('clinic-demo-a', 'user_synth_attendant_a')).status).toBe(403)
      expect((await t.remove('clinic-demo-a', 'user_synth_owner_a')).status).toBe(200)
      expect((await t.call(second, null)).status).toBe(404)
      expect((await t.bucket.list({ prefix: 'tenants/clinic-demo-a/brand/' })).objects).toHaveLength(0)
    } finally {
      t.boot.close()
    }
  })

  it('clínica suspensa não serve o logotipo; nome de ficheiro estranho é 404', async () => {
    const t = testApp()
    try {
      const url = ((await (await t.upload('clinic-demo-a', 'user_synth_owner_a', png())).json()) as { logoUrl: string }).logoUrl
      t.boot.raw.prepare(`UPDATE tenants SET status = 'suspended' WHERE id = 'clinic-demo-a'`).run()
      expect((await t.call(url, null)).status).toBe(404)
      expect((await t.call('/marca/..%2Fsegredo.png', null)).status).toBe(404)
      expect((await t.call('/marca/abc.svg', null)).status).toBe(404)
    } finally {
      t.boot.close()
    }
  })

  it('sem o binding Images o envio responde 503 e não grava nada', async () => {
    const t = testApp(null)
    try {
      expect((await t.upload('clinic-demo-a', 'user_synth_owner_a', png())).status).toBe(503)
      expect((await t.bucket.list({ prefix: 'tenants/clinic-demo-a/' })).objects).toHaveLength(0)
    } finally {
      t.boot.close()
    }
  })

  it('o seletor de clínicas recebe o logotipo de cada uma (e null sem logotipo)', async () => {
    const t = testApp()
    try {
      const url = ((await (await t.upload('clinic-demo-a', 'user_synth_owner_a', png())).json()) as { logoUrl: string }).logoUrl
      const res = await t.call('/api/me/tenants', 'user_synth_multi')
      const { tenants } = (await res.json()) as { tenants: { tenantId: string; logoUrl: string | null }[] }
      expect(tenants.find((x) => x.tenantId === 'clinic-demo-a')?.logoUrl).toBe(url)
      expect(tenants.filter((x) => x.tenantId !== 'clinic-demo-a').every((x) => x.logoUrl === null)).toBe(true)
    } finally {
      t.boot.close()
    }
  })

  it('a purga da clínica apaga o logotipo junto com os anexos (REQ-071)', async () => {
    const bucket = createMemoryR2Bucket()
    await bucket.put(attachmentR2Key('clinic-demo-a', 'att1'), new Uint8Array([1]))
    await bucket.put(logoR2Key('clinic-demo-a', 'logoid_0123456789abcd'), new Uint8Array([1]))
    await bucket.put(logoR2Key('clinic-demo-b', 'logoid_0123456789abcd'), new Uint8Array([1]))
    const r = await purgeTenantR2Prefix(bucket, 'clinic-demo-a')
    expect(r.deletedKeys).toBe(2)
    expect((await bucket.list({ prefix: 'tenants/clinic-demo-a/' })).objects).toHaveLength(0)
    expect((await bucket.list({ prefix: 'tenants/clinic-demo-b/' })).objects).toHaveLength(1)
  })

  it('o caminho público nunca leva tenant_id', () => {
    expect(logoPublicPath(null)).toBeNull()
    expect(logoPublicPath('abc')).toBe('/marca/abc.png')
  })
})
