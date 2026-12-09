import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * DEC-248(1): matriz das causas de «o aparelho parece ter avisos mas não recebe».
 * Cada linha é uma causa da classe; a reconciliação diz o estado certo e repara
 * o que pode sem pedir permissão.
 */
const pwa = {
  platform: 'android' as 'ios' | 'android' | 'desktop',
  standalone: false,
  supported: true,
}
vi.mock('./pwa', async () => {
  const actual = await vi.importActual<typeof import('./pwa')>('./pwa')
  return {
    urlBase64ToUint8Array: actual.urlBase64ToUint8Array,
    detectInstallPlatform: () => pwa.platform,
    isStandaloneDisplay: () => pwa.standalone,
    isPushSupported: () => pwa.supported,
  }
})

import { clearDevicePushStateCache, reconcileDevicePush, type PushHealthApi } from './pushHealth'
import { urlBase64ToUint8Array } from './pwa'

const SERVER_KEY = 'BALIO4JBk9PGQZcmBfTAZit11wrJxlMDZ7t7REawkPdWJKFmQ6J2Vn5UlRNoiDHbzT791SVMB1bbwgfdksK7dAo'
const OTHER_KEY = SERVER_KEY.replace(/^BA/, 'BB')

function fakeSub(endpoint: string, key: string | null) {
  return {
    endpoint,
    options: { applicationServerKey: key ? urlBase64ToUint8Array(key).buffer : null },
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
  }
}

let current: ReturnType<typeof fakeSub> | null
const subscribe = vi.fn()

function setup(opts: {
  permission: NotificationPermission
  sub: ReturnType<typeof fakeSub> | null
}) {
  current = opts.sub
  ;(globalThis as { Notification?: unknown }).Notification = { permission: opts.permission }
  subscribe.mockReset().mockImplementation(async () => {
    current = fakeSub('https://push.example/new', SERVER_KEY)
    return current
  })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => current, subscribe },
      }),
    },
  })
}

function api(over: Partial<{ supported: boolean; known: string[] }> = {}) {
  const a = {
    getPushVapidPublicKey: vi.fn().mockResolvedValue({
      publicKey: over.supported === false ? null : SERVER_KEY,
      supported: over.supported !== false,
    }),
    listPushSubscriptions: vi
      .fn()
      .mockResolvedValue({ subscriptions: (over.known ?? []).map((endpoint) => ({ endpoint })) }),
    subscribePush: vi.fn().mockResolvedValue({}),
  }
  return a as typeof a & PushHealthApi
}

describe('reconcileDevicePush', () => {
  beforeEach(() => {
    pwa.platform = 'android'
    pwa.standalone = false
    pwa.supported = true
    clearDevicePushStateCache()
  })
  afterEach(() => vi.restoreAllMocks())

  it('iPhone fora da Tela de Início → needs_install (antes de olhar o resto)', async () => {
    pwa.platform = 'ios'
    pwa.supported = false
    setup({ permission: 'default', sub: null })
    expect(await reconcileDevicePush(api(), 't1')).toBe('needs_install')
  })

  it('navegador sem push → unsupported', async () => {
    pwa.supported = false
    setup({ permission: 'default', sub: null })
    expect(await reconcileDevicePush(api(), 't1')).toBe('unsupported')
  })

  it('permissão bloqueada → denied', async () => {
    setup({ permission: 'denied', sub: fakeSub('https://push.example/a', SERVER_KEY) })
    expect(await reconcileDevicePush(api(), 't1')).toBe('denied')
  })

  it('servidor sem push real → server_unavailable, mesmo com subscrição local', async () => {
    setup({ permission: 'granted', sub: fakeSub('https://push.example/a', SERVER_KEY) })
    expect(await reconcileDevicePush(api({ supported: false }), 't1')).toBe('server_unavailable')
  })

  it('sem subscrição → off, e não pede permissão', async () => {
    setup({ permission: 'default', sub: null })
    expect(await reconcileDevicePush(api(), 't1')).toBe('off')
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('subscrição conhecida e chave igual → active sem escrever', async () => {
    setup({ permission: 'granted', sub: fakeSub('https://push.example/a', SERVER_KEY) })
    const a = api({ known: ['https://push.example/a'] })
    expect(await reconcileDevicePush(a, 't1')).toBe('active')
    expect(a.subscribePush).not.toHaveBeenCalled()
  })

  it('servidor perdeu a subscrição (410, renovação do navegador) → regista de novo', async () => {
    setup({ permission: 'granted', sub: fakeSub('https://push.example/renewed', SERVER_KEY) })
    const a = api({ known: ['https://push.example/old'] })
    expect(await reconcileDevicePush(a, 't1')).toBe('active')
    expect(a.subscribePush).toHaveBeenCalledWith('t1', {
      subscription: expect.objectContaining({ endpoint: 'https://push.example/renewed' }),
    })
  })

  it('chave VAPID trocada (ex.: sintética → real) → nova subscrição com a chave do servidor', async () => {
    const old = fakeSub('https://push.example/old-key', OTHER_KEY)
    setup({ permission: 'granted', sub: old })
    const a = api()
    expect(await reconcileDevicePush(a, 't1')).toBe('active')
    expect(old.unsubscribe).toHaveBeenCalled()
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(a.subscribePush).toHaveBeenCalledWith('t1', {
      subscription: expect.objectContaining({ endpoint: 'https://push.example/new' }),
    })
  })

  it('falha de rede → error (o sino fica indeterminado, não verde)', async () => {
    setup({ permission: 'granted', sub: fakeSub('https://push.example/a', SERVER_KEY) })
    const a = api()
    a.listPushSubscriptions.mockRejectedValue(new Error('offline'))
    expect(await reconcileDevicePush(a, 't1')).toBe('error')
  })
})
