/**
 * DEC-156 — contagem «Precisa de alguém» no shell + pedido suave de permissão de
 * notificações enquanto houver conversas à espera.
 * Limpa com `conversation.assigned.clearedAwaitingTeam` / resume (DEC-155).
 *
 * Confirmado (Paulo, 16/11/2026): título do separador `(N) Precisa de alguém · Tredane`
 * (opção E). A faixa amarela do shell (opção A) saiu pela DEC-306 (Paulo, 13/12/2026):
 * a contagem vai para o selo da aba Conversas (`needsPersonCount`).
 */
import { useEffect, useState } from 'react'
import type { PanelApi } from '../../api'
import { isPushSupported, subscribePush } from '../../pwa'
import { useInboxRealtime } from '../../realtime/InboxRealtime'
import { publishNeedsPersonCount } from './needsPersonCount'

const PERMISSION_PROMPTED_KEY = 'tredane.push.needs_person_prompted'
/** Áreas com WS pedem refresh da faixa do shell sem segundo socket. */
export const NEEDS_PERSON_REFRESH_EVENT = 'tredane:needs-person-refresh'
const DEFAULT_DOC_TITLE = 'Tredane | Atendimento inteligente'
const POLL_MS = 20_000

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
}

export function NeedsPersonAlerts({ tenantId, api, generation }: Props) {
  const [count, setCount] = useState(0)

  async function refresh() {
    if (typeof api.listInboxConversations !== 'function') return
    try {
      const res = await api.listInboxConversations(
        tenantId,
        { filter: 'needs_person', limit: 1 },
        { generation, expectGeneration: () => generation },
      )
      const n = res.counts?.needsPerson ?? 0
      setCount(n)
      publishNeedsPersonCount(tenantId, n)
      if (n > 0) void maybeAskNotificationPermission(api)
    } catch {
      /* silencioso — o resto do painel continua */
    }
  }

  useEffect(() => {
    void refresh()
  }, [tenantId, generation])

  // Dentro de um InboxRealtimeProvider (áreas) — refresh imediato.
  useInboxRealtime(() => {
    void refresh()
  })

  // Shell: sem WS próprio — poll + foco + evento das áreas.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const onCustom = () => {
      void refresh()
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    window.addEventListener(NEEDS_PERSON_REFRESH_EVENT, onCustom)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, POLL_MS)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
      window.removeEventListener(NEEDS_PERSON_REFRESH_EVENT, onCustom)
      window.clearInterval(timer)
    }
  }, [tenantId, generation])

  // Opção E: título do separador enquanto há handoff aberto.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const previous = document.title || DEFAULT_DOC_TITLE
    if (count > 0) {
      document.title =
        count === 1
          ? 'Precisa de alguém · Tredane'
          : `(${count}) Precisa de alguém · Tredane`
    } else {
      document.title = DEFAULT_DOC_TITLE
    }
    return () => {
      document.title = previous.includes('Precisa de alguém')
        ? DEFAULT_DOC_TITLE
        : previous
    }
  }, [count])

  return null
}

async function maybeAskNotificationPermission(api: PanelApi): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return
  if (Notification.permission !== 'default') return
  if (!isPushSupported()) return
  try {
    if (window.localStorage.getItem(PERMISSION_PROMPTED_KEY) === '1') return
    window.localStorage.setItem(PERMISSION_PROMPTED_KEY, '1')
  } catch {
    /* continua: tenta uma vez nesta sessão */
  }
  try {
    if (typeof api.getPushVapidPublicKey !== 'function') return
    const vapid = await api.getPushVapidPublicKey()
    if (!vapid.supported || !vapid.publicKey) return
    await subscribePush(vapid.publicKey)
  } catch {
    /* permissão negada ou falha — AvisosScreen continua disponível */
  }
}
