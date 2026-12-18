/* Tredane service worker (#42 / DEC-040).
 * Cache só de assets estáticos locais — nunca /api/* nem respostas autenticadas.
 */
const CACHE_VERSION = 'tredane-pwa-v6'
// Os ícones dependem do ambiente (src/client/pwa/appIcons.ts) e entram no cache ao primeiro uso.
const PRECACHE = ['/manifest.webmanifest']
// Ícone das notificações: o do ambiente, lido do manifesto que a página instalou.
const NOTIFICATION_ICON_FALLBACK = '/icons/producao-192.v2.png'

async function environmentIcon() {
  try {
    const res = (await caches.match('/manifest.webmanifest')) || (await fetch('/manifest.webmanifest'))
    const manifest = await res.json()
    const icon = Array.isArray(manifest.icons)
      ? manifest.icons.find((i) => i && i.sizes === '192x192' && typeof i.src === 'string')
      : undefined
    return icon ? icon.src : NOTIFICATION_ICON_FALLBACK
  } catch {
    return NOTIFICATION_ICON_FALLBACK
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => {
      return self.skipWaiting()
    }),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((k) => k.startsWith('tredane-pwa-') && k !== CACHE_VERSION)
          .map((k) => caches.delete(k)),
      )
      await self.clients.claim()
    })(),
  )
})

function isApiRequest(url) {
  return url.pathname.startsWith('/api/')
}

function isNavigational(request) {
  return request.mode === 'navigate' || request.destination === 'document'
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  if (isApiRequest(url)) return // network only — sem cache de PII/auth

  if (isNavigational(event.request)) {
    event.respondWith(
      fetch(event.request)
        .then((res) => res)
        .catch(async () => {
          const cached = await caches.match('/')
          if (cached) return cached
          return new Response(
            '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Tredane</title><body style="font-family:system-ui;padding:24px"><h1>Sem ligação</h1><p>O painel precisa de internet para carregar dados da clínica. Nenhuma ação foi confirmada offline.</p></body></html>',
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          )
        }),
    )
    return
  }

  // Assets estáticos: cache-first com atualização em background
  if (
    event.request.method === 'GET' &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/icons/') ||
      url.pathname.endsWith('.webmanifest') ||
      url.pathname.endsWith('.css') ||
      url.pathname.endsWith('.js') ||
      url.pathname.endsWith('.woff2'))
  ) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const hit = await cache.match(event.request)
        const fetchPromise = fetch(event.request)
          .then((res) => {
            if (res.ok) void cache.put(event.request, res.clone())
            return res
          })
          .catch(() => hit)
        return hit || fetchPromise
      }),
    )
  }
})

self.addEventListener('push', (event) => {
  let data = {
    title: 'Tredane',
    body: 'Nova conversa',
    url: '/entrar',
    tag: 'tredane',
  }
  try {
    if (event.data) {
      const parsed = event.data.json()
      data = {
        title: typeof parsed.title === 'string' ? parsed.title : data.title,
        body: typeof parsed.body === 'string' ? parsed.body : data.body,
        url: typeof parsed.url === 'string' ? parsed.url : data.url,
        tag: typeof parsed.tag === 'string' ? parsed.tag : data.tag,
        badgeCount:
          typeof parsed.badgeCount === 'number' && parsed.badgeCount >= 0
            ? Math.floor(parsed.badgeCount)
            : undefined,
      }
    }
  } catch {
    /* ignore malformed */
  }

  // Tag por conversa (`conversation:<tenant>:<conversa>`): avisos repetidos da
  // mesma conversa substituem o anterior em vez de empilhar. Não suprimimos o
  // aviso quando a conversa está aberta: no iOS cada push TEM de mostrar uma
  // notificação, senão o Safari pode revogar a inscrição. A supressão «app
  // aberta» é feita no servidor (presença via WebSocket): nem chega push.
  event.waitUntil(
    environmentIcon().then((notificationIcon) =>
      Promise.all([
        updateAppBadge(data.badgeCount),
        self.registration.showNotification(data.title, {
          body: data.body,
          icon: notificationIcon,
          badge: notificationIcon,
          tag: data.tag,
          data: { url: data.url },
          renotify: true,
        }),
      ]),
    ),
  )
})

/** Badging API (iOS 16.4+ PWA instalada com permissão de notificações). */
function updateAppBadge(count) {
  try {
    const nav = self.navigator
    if (typeof count !== 'number' || !nav) return Promise.resolve()
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      return nav.setAppBadge(count).catch(() => undefined)
    }
    if (count === 0 && typeof nav.clearAppBadge === 'function') {
      return nav.clearAppBadge().catch(() => undefined)
    }
  } catch {
    /* sem suporte */
  }
  return Promise.resolve()
}

/* DEC-248(1): o navegador pode renovar ou expirar a subscrição sem a página
 * aberta. Volta a subscrever com a mesma chave e avisa as janelas abertas; o
 * painel regista o endpoint novo no servidor na próxima verificação (o SW não
 * tem sessão para chamar a API). O endpoint antigo sai no próximo 404/410. */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      let sub = event.newSubscription || null
      const old = event.oldSubscription
      const key = old && old.options ? old.options.applicationServerKey : null
      if (!sub && key) {
        try {
          sub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: key,
          })
        } catch {
          /* sem permissão ou sem rede: o painel mostra o estado */
        }
      }
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of clients) client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target =
    (event.notification.data && event.notification.data.url) || '/entrar'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus()
          if ('navigate' in client) {
            return client.navigate(target)
          }
          return undefined
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target)
      return undefined
    }),
  )
})

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
  if (event.data.type === 'CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))),
    )
  }
})
