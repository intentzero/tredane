/**
 * Onboarding Tech Provider (subscribed_apps + register) depois do Embedded Signup.
 *
 * Classe do defeito (DEC-244): «vínculo marcado activo sem a Meta ter confirmado
 * cada passo do onboarding». A prova é uma matriz: cada passo × cada forma de
 * falha da Graph × os dois caminhos (serviço síncrono e D1) → nunca há vínculo
 * activo e o responsável recebe uma frase. Mais: forma exacta dos pedidos, PIN
 * cifrado e reutilizado por número, e configuração do override fail-closed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { createControllableClock } from '../db/clock'
import { adminDbAsD1 } from '../clientweb/test-d1'
import { createWhatsappService, WhatsappServiceError } from './service'
import { createD1WhatsappOps } from './d1-ops'
import { createLiveMetaAdapter, createSyntheticMetaAdapter, SYNTHETIC_CODES, type MetaEnv } from './meta'
import {
  generateTwoStepPin,
  onboardingStepError,
  resolveWebhookOverride,
  WHATSAPP_WEBHOOK_PATH,
} from './onboarding'
import { getActiveBindingForTenant } from './bindings'

const OWNER = 'user_synth_owner_a'
const T_A = 'clinic-demo-a'
const T_B = 'clinic-demo-b'
const KEY = 'k'.repeat(40)
const BASE = 'https://app.example.test'
const VERIFY = 'verify-token-test'
const BUSINESS_TOKEN = 'EAAG_business_token_test'

const LIVE_ENV: MetaEnv & Record<string, string> = {
  META_MODE: 'live',
  META_APP_ID: 'app_test',
  META_APP_SECRET: 'secret_test',
  META_CONFIG_ID: 'cfg_test',
  META_GRAPH_API_VERSION: 'v25.0',
  APP_BASE_URL: `${BASE}/painel`,
  META_VERIFY_TOKEN: VERIFY,
  TOKEN_ENCRYPTION_KEY: KEY,
  ENVIRONMENT: 'test',
}

type Call = { method: string; url: string; auth: string | null; body: unknown }

type StepResponse = () => Response | Promise<Response>

const ok = (): Response => Response.json({ success: true })

/** Formas de «não sucesso» que a Graph (ou a rede) pode produzir. */
const FAILURE_MODES: Record<string, StepResponse> = {
  http_400_graph_error: () =>
    Response.json({ error: { code: 100, error_subcode: 33, message: 'x' } }, { status: 400 }),
  http_403_permission: () => Response.json({ error: { code: 200 } }, { status: 403 }),
  http_500_no_body: () => new Response('', { status: 500 }),
  ok_success_false: () => Response.json({ success: false }),
  ok_empty_object: () => Response.json({}),
  ok_success_string: () => Response.json({ success: 'true' }),
  ok_not_json: () => new Response('<html>ok</html>', { status: 200 }),
  network_error: () => {
    throw new TypeError('fetch failed')
  },
  timeout: () => {
    const e = new Error('aborted')
    e.name = 'AbortError'
    throw e
  },
}

function stubGraph(routes: { subscribe?: StepResponse; register?: StepResponse } = {}) {
  const calls: Call[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    calls.push({ method: init?.method ?? 'GET', url, auth: headers.get('authorization'), body })
    if (url.includes('/oauth/access_token')) {
      return Response.json({ access_token: BUSINESS_TOKEN, token_type: 'bearer' })
    }
    if (url.endsWith('/subscribed_apps')) return (routes.subscribe ?? ok)()
    if (url.endsWith('/register')) return (routes.register ?? ok)()
    return new Response('unexpected', { status: 599 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/** D1 sobre o AdminDb em memória, com `batch` sequencial (o mínimo que d1-ops usa). */
function d1For(admin: ReturnType<typeof bootAdminDb>) {
  const d1 = adminDbAsD1(admin.db) as unknown as {
    prepare: (sql: string) => { run: () => Promise<unknown> }
    batch?: (stmts: Array<{ run: () => Promise<unknown> }>) => Promise<unknown[]>
  }
  d1.batch = async (stmts) => {
    const out: unknown[] = []
    for (const s of stmts) out.push(await s.run())
    return out
  }
  return d1 as unknown as D1Database
}

type PathName = 'sync' | 'd1'

function makeOps(path: PathName, env: Record<string, string | undefined> = LIVE_ENV) {
  const admin = bootAdminDb()
  const clock = createControllableClock(1_700_000_000_000)
  const meta = env.META_MODE === 'live' ? createLiveMetaAdapter(env) : createSyntheticMetaAdapter()
  const sync = createWhatsappService({ db: admin.db, clock, meta, metaEnv: env })
  const ops =
    path === 'sync'
      ? sync
      : createD1WhatsappOps({
          db: d1For(admin),
          meta,
          metaMode: meta.mode,
          metaEnv: env,
          nowMs: () => clock.nowMs(),
        })
  async function connect(opts: { tenantId?: string; phoneNumberId?: string; wabaId?: string; purpose?: 'connect' | 'reconnect' | 'replace' } = {}) {
    const tenantId = opts.tenantId ?? T_A
    // Sessão criada pelo serviço síncrono: mesma tabela que o caminho D1 lê.
    const session = sync.startSignupSession({
      tenantId,
      actorClerkUserId: OWNER,
      purpose: opts.purpose ?? 'connect',
    })
    return ops.completeSignup({
      tenantId,
      actorClerkUserId: OWNER,
      payload: {
        state: session.state,
        code: env.META_MODE === 'live' ? 'live_code' : SYNTHETIC_CODES.valid,
        phoneNumberId: opts.phoneNumberId ?? 'pn_onb_1',
        wabaId: opts.wabaId ?? 'waba_onb_1',
        displayPhone: '+15550001111',
      },
    })
  }
  const pinRow = (phoneNumberId = 'pn_onb_1') =>
    admin.db.get<{ pin_cipher: string; tenant_id: string }>(
      `SELECT pin_cipher, tenant_id FROM whatsapp_phone_pins WHERE phone_number_id = ?`,
      phoneNumberId,
    )
  return { admin, connect, pinRow, active: (t = T_A) => getActiveBindingForTenant(admin.db, t) }
}

const PATHS: PathName[] = ['sync', 'd1']

describe('onboarding Tech Provider — pedidos à Graph (adaptador live)', () => {
  it.each(PATHS)('[%s] troca → subscribed_apps com override → register com PIN; depois activa', async (path) => {
    const calls = stubGraph()
    const h = makeOps(path)
    try {
      const view = await h.connect()
      expect(view.status).toBe('connected')
      const posts = calls.filter((c) => c.method === 'POST')
      expect(posts.map((c) => c.url)).toEqual([
        'https://graph.facebook.com/v25.0/waba_onb_1/subscribed_apps',
        'https://graph.facebook.com/v25.0/pn_onb_1/register',
      ])
      for (const p of posts) expect(p.auth).toBe(`Bearer ${BUSINESS_TOKEN}`)
      // Override = origem de APP_BASE_URL + caminho do webhook; verify token do Worker.
      expect(posts[0]!.body).toEqual({
        override_callback_uri: `${BASE}${WHATSAPP_WEBHOOK_PATH}`,
        verify_token: VERIFY,
      })
      const reg = posts[1]!.body as { messaging_product: string; pin: string }
      expect(reg.messaging_product).toBe('whatsapp')
      expect(reg.pin).toMatch(/^\d{6}$/)
      expect(Object.keys(reg).sort()).toEqual(['messaging_product', 'pin'])
      // PIN cifrado (AES-GCM v2), nunca em claro, na tabela por número.
      const row = h.pinRow()!
      expect(row.tenant_id).toBe(T_A)
      expect(row.pin_cipher.startsWith('v2:')).toBe(true)
      expect(row.pin_cipher).not.toContain(reg.pin)
      expect(JSON.stringify(view)).not.toContain(reg.pin)
    } finally {
      h.admin.close()
    }
  })

  it('número já registado: reconectar reusa o mesmo PIN (re-registo idempotente)', async () => {
    const calls = stubGraph()
    const h = makeOps('sync')
    try {
      await h.connect()
      const firstPin = (calls.find((c) => c.url.endsWith('/register'))!.body as { pin: string }).pin
      h.admin.db.run(
        `UPDATE whatsapp_phone_bindings SET status = 'interrupted', interrupted_at = 1 WHERE tenant_id = ?`,
        T_A,
      )
      await h.connect({ purpose: 'reconnect' })
      const pins = calls
        .filter((c) => c.url.endsWith('/register'))
        .map((c) => (c.body as { pin: string }).pin)
      expect(pins).toEqual([firstPin, firstPin])
      expect(h.active()?.status).toBe('active')
    } finally {
      h.admin.close()
    }
  })

  it('número noutra clínica: recusa sem tocar na WABA nem no registo', async () => {
    const calls = stubGraph()
    const h = makeOps('sync')
    try {
      await h.connect({ tenantId: T_B })
      const before = calls.filter((c) => c.method === 'POST').length
      await expect(h.connect({ tenantId: T_A })).rejects.toMatchObject({ code: 'phone_in_use' })
      expect(calls.filter((c) => c.method === 'POST').length).toBe(before)
      expect(h.pinRow()!.tenant_id).toBe(T_B)
    } finally {
      h.admin.close()
    }
  })
})

describe('classe: nenhum passo sem `success: true` deixa o vínculo activo', () => {
  const cases = PATHS.flatMap((path) =>
    (['subscribe', 'register'] as const).flatMap((step) =>
      Object.keys(FAILURE_MODES).map((mode) => [path, step, mode] as const),
    ),
  )

  it.each(cases)('[%s] %s falha com %s → erro ao responsável, sem conexão', async (path, step, mode) => {
    const calls = stubGraph({ [step]: FAILURE_MODES[mode] })
    const h = makeOps(path)
    try {
      const err = await h.connect().then(
        () => null,
        (e: unknown) => e,
      )
      expect(err).toBeInstanceOf(WhatsappServiceError)
      const e = err as WhatsappServiceError
      expect(e.code).toMatch(/^whatsapp_(webhook_subscribe|register)_failed$/)
      expect(e.status).toBeGreaterThanOrEqual(500)
      // Frase para o responsável (não um código cru) que diz que nada ficou ligado.
      expect(e.message).toMatch(/Nada foi conectado/)
      expect(h.active()).toBeUndefined()
      expect(h.admin.db.get(`SELECT 1 AS x FROM whatsapp_credentials`)).toBeUndefined()
      // Ordem: register nunca corre se o subscribe falhou.
      const registerCalls = calls.filter((c) => c.url.endsWith('/register')).length
      expect(registerCalls).toBe(step === 'subscribe' ? 0 : 1)
    } finally {
      h.admin.close()
    }
  })

  it.each(PATHS)('[%s] depois de uma falha, nova tentativa com sucesso conecta e reusa o PIN', async (path) => {
    let fail = true
    const calls = stubGraph({
      register: () => (fail ? FAILURE_MODES.timeout!() : ok()),
    })
    const h = makeOps(path)
    try {
      await expect(h.connect()).rejects.toBeInstanceOf(WhatsappServiceError)
      fail = false
      const view = await h.connect()
      expect(view.status).toBe('connected')
      const pins = calls
        .filter((c) => c.url.endsWith('/register'))
        .map((c) => (c.body as { pin: string }).pin)
      // O PIN foi gravado antes do 1.º register: a Meta pode tê-lo aceite.
      expect(new Set(pins).size).toBe(1)
    } finally {
      h.admin.close()
    }
  })
})

describe('frases por código Graph do register', () => {
  const base = { ok: false as const, errorCode: 'x', metaSubcode: null }
  it.each([
    [133005, 'whatsapp_register_pin_mismatch', 409],
    [133008, 'whatsapp_register_rate_limited', 429],
    [133009, 'whatsapp_register_rate_limited', 429],
    [133016, 'whatsapp_register_rate_limited', 429],
    [100, 'whatsapp_register_failed', 502],
    [null, 'whatsapp_register_failed', 502],
  ])('código %s → %s', (metaCode, code, status) => {
    const e = onboardingStepError('register', { ...base, metaCode })
    expect(e.code).toBe(code)
    expect(e.status).toBe(status)
    expect(e.message).toMatch(/\.$/)
  })

  it('subscribe falha → sempre whatsapp_webhook_subscribe_failed, qualquer código', () => {
    for (const metaCode of [100, 133005, 133016, null]) {
      expect(onboardingStepError('subscribe', { ...base, metaCode }).code).toBe(
        'whatsapp_webhook_subscribe_failed',
      )
    }
  })
})

describe('adaptador sintético segue a mesma regra', () => {
  it.each([
    ['pn_onb_fail_subscribe', 'whatsapp_webhook_subscribe_failed'],
    ['pn_onb_timeout_subscribe', 'whatsapp_webhook_subscribe_failed'],
    ['pn_onb_nosuccess_register', 'whatsapp_register_failed'],
    ['pn_onb_fail_register', 'whatsapp_register_failed'],
    ['pn_onb_pin_mismatch_register', 'whatsapp_register_pin_mismatch'],
    ['pn_onb_rate_limited_register', 'whatsapp_register_rate_limited'],
  ])('%s → %s, sem conexão', async (marker, code) => {
    const h = makeOps('sync', { META_MODE: 'synthetic' })
    try {
      await expect(
        h.connect({ phoneNumberId: marker, wabaId: `waba_${marker}` }),
      ).rejects.toMatchObject({ code })
      expect(h.active()).toBeUndefined()
    } finally {
      h.admin.close()
    }
  })

  it('sem marcador conecta e guarda o PIN do número', async () => {
    const h = makeOps('d1', { META_MODE: 'synthetic' })
    try {
      expect((await h.connect()).status).toBe('connected')
      expect(h.pinRow()).toBeDefined()
    } finally {
      h.admin.close()
    }
  })
})

describe('override do webhook: configuração fail-closed', () => {
  it('origem de APP_BASE_URL + /api/webhooks/whatsapp', () => {
    expect(
      resolveWebhookOverride({ APP_BASE_URL: 'https://app.tredane.com/', META_VERIFY_TOKEN: 't' }, 'live'),
    ).toEqual({ callbackUri: 'https://app.tredane.com/api/webhooks/whatsapp', verifyToken: 't' })
  })

  it.each([
    ['sem APP_BASE_URL', { META_VERIFY_TOKEN: 't' }, 'live'],
    ['sem META_VERIFY_TOKEN', { APP_BASE_URL: 'https://a.test' }, 'live'],
    ['http em live', { APP_BASE_URL: 'http://a.test', META_VERIFY_TOKEN: 't' }, 'live'],
    ['URL inválido', { APP_BASE_URL: 'não é url', META_VERIFY_TOKEN: 't' }, 'live'],
    ['sintético em staging sem config', { ENVIRONMENT: 'staging' }, 'synthetic'],
  ] as const)('%s → 503 whatsapp_onboarding_config_missing', (_n, env, mode) => {
    expect(() => resolveWebhookOverride(env, mode)).toThrow(
      expect.objectContaining({ code: 'whatsapp_onboarding_config_missing', status: 503 }),
    )
  })

  it.each(PATHS)('[%s] live sem APP_BASE_URL: nenhuma chamada de onboarding, sem conexão', async (path) => {
    const calls = stubGraph()
    const h = makeOps(path, { ...LIVE_ENV, APP_BASE_URL: undefined })
    try {
      await expect(h.connect()).rejects.toMatchObject({ code: 'whatsapp_onboarding_config_missing' })
      expect(calls.filter((c) => c.method === 'POST')).toEqual([])
      expect(h.active()).toBeUndefined()
    } finally {
      h.admin.close()
    }
  })

  it('sintético local usa fixtures (localhost + verify token sintético)', () => {
    const w = resolveWebhookOverride({}, 'synthetic')
    expect(w.callbackUri).toBe('http://localhost:8787/api/webhooks/whatsapp')
    expect(w.verifyToken.length).toBeGreaterThan(0)
  })
})

describe('PIN de duas etapas', () => {
  it('6 dígitos, com zeros à esquerda possíveis, distribuição sem viés óbvio', () => {
    const pins = Array.from({ length: 2000 }, () => generateTwoStepPin())
    for (const p of pins) expect(p).toMatch(/^\d{6}$/)
    expect(new Set(pins).size).toBeGreaterThan(1990)
    const firstDigits = new Set(pins.map((p) => p[0]))
    expect(firstDigits.size).toBe(10)
  })

  it('PIN guardado ilegível (chave trocada) → falha fechada antes do register', async () => {
    const calls = stubGraph()
    const h = makeOps('sync')
    try {
      h.admin.db.run(
        `INSERT INTO whatsapp_phone_pins (phone_number_id, tenant_id, pin_cipher, created_at, updated_at)
         VALUES ('pn_onb_1', ?, 'v2:AAAAAAAAAAAAAAAA.AAAA', 1, 1)`,
        T_A,
      )
      await expect(h.connect()).rejects.toMatchObject({ code: 'whatsapp_pin_unavailable' })
      expect(calls.filter((c) => c.url.endsWith('/register'))).toEqual([])
      expect(h.active()).toBeUndefined()
    } finally {
      h.admin.close()
    }
  })
})
