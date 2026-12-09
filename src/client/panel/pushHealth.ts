/**
 * Estado real dos avisos neste aparelho (DEC-248(1), #1106).
 *
 * Classe do defeito: o aparelho parece ter avisos, mas o servidor não consegue
 * entregar. Causas: servidor sem push real, chave VAPID trocada, subscrição
 * renovada pelo navegador (`pushsubscriptionchange`), subscrição apagada no
 * servidor (404/410, membership) e permissão retirada nas configurações.
 * Uma só função lê o estado e repara o que dá para reparar sem pedir nada à
 * pessoa; o sino e o ecrã Avisos usam-na, nunca a subscrição local sozinha.
 */
import {
  detectInstallPlatform,
  isPushSupported,
  isStandaloneDisplay,
  urlBase64ToUint8Array,
} from './pwa'

export type DevicePushState =
  /** iPhone/iPad fora da Tela de Início: o Safari não oferece push. */
  | 'needs_install'
  | 'unsupported'
  /** O servidor deste ambiente não envia push real. */
  | 'server_unavailable'
  | 'denied'
  | 'off'
  | 'active'
  /** Não deu para verificar (rede, sessão). */
  | 'error'

export type PushHealthApi = {
  getPushVapidPublicKey(): Promise<{ publicKey: string | null; supported: boolean }>
  listPushSubscriptions(tenantId: string): Promise<{ subscriptions: Array<{ endpoint: string }> }>
  subscribePush(
    tenantId: string,
    body: {
      subscription: {
        endpoint: string
        expirationTime?: number | null
        keys: { p256dh: string; auth: string }
      }
    },
  ): Promise<unknown>
}

export const DEVICE_PUSH_STATE_TEXT: Record<DevicePushState, string> = {
  needs_install: 'Instale o Tredane na Tela de Início para receber avisos neste iPhone.',
  unsupported: 'Este navegador não recebe avisos. O painel continua funcionando sem eles.',
  server_unavailable: 'Os avisos ainda não estão configurados neste ambiente.',
  denied:
    'Os avisos estão bloqueados para o Tredane nas configurações do celular. Libere lá e volte aqui.',
  off: 'Avisos desligados neste aparelho.',
  active: 'Avisos ligados neste aparelho.',
  error: 'Não foi possível verificar os avisos agora.',
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return true // o navegador não expõe a chave: não há o que comparar
  const x = new Uint8Array(a)
  if (x.length !== b.length) return false
  for (let i = 0; i < x.length; i += 1) if (x[i] !== b[i]) return false
  return true
}

function toInput(sub: PushSubscription) {
  const json = sub.toJSON()
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null
  return {
    endpoint: json.endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  }
}

/**
 * Lê o estado e repara: chave trocada → nova subscrição com a chave do
 * servidor; subscrição que o servidor não conhece → regista-a. Só repara com a
 * permissão já dada; nunca abre o pedido de permissão.
 */
export async function reconcileDevicePush(
  api: PushHealthApi,
  tenantId: string,
): Promise<DevicePushState> {
  if (detectInstallPlatform() === 'ios' && !isStandaloneDisplay()) return 'needs_install'
  if (!isPushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'

  try {
    const vapid = await api.getPushVapidPublicKey()
    if (!vapid.supported || !vapid.publicKey) return 'server_unavailable'

    const reg = await navigator.serviceWorker.getRegistration()
    let sub = reg ? await reg.pushManager.getSubscription() : null
    if (!reg || !sub || Notification.permission !== 'granted') return 'off'

    const key = urlBase64ToUint8Array(vapid.publicKey)
    if (!sameKey(sub.options?.applicationServerKey, key)) {
      await sub.unsubscribe().catch(() => false)
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key.buffer as ArrayBuffer,
      })
    }

    const input = toInput(sub)
    if (!input) return 'error'
    const known = await api.listPushSubscriptions(tenantId)
    if (!known.subscriptions.some((s) => s.endpoint === input.endpoint)) {
      await api.subscribePush(tenantId, { subscription: input })
    }
    return 'active'
  } catch {
    return 'error'
  }
}

const TTL_MS = 30_000
const cache = new Map<string, { at: number; state: Promise<DevicePushState> }>()

/** Igual a {@link reconcileDevicePush}, com cache curto por clínica (o sino lê em cada foco). */
export function getDevicePushState(
  api: PushHealthApi,
  tenantId: string,
  opts: { force?: boolean } = {},
): Promise<DevicePushState> {
  const hit = cache.get(tenantId)
  if (!opts.force && hit && Date.now() - hit.at < TTL_MS) return hit.state
  const state = reconcileDevicePush(api, tenantId)
  cache.set(tenantId, { at: Date.now(), state })
  return state
}

/** Para testes e troca de clínica. */
export function clearDevicePushStateCache(): void {
  cache.clear()
}
