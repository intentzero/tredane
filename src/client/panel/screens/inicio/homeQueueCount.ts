import { useSyncExternalStore } from 'react'

/**
 * Contagens da fila do Início, por clínica. O Início publica-as cada vez que carrega o
 * resumo; a barra só lê. Sem Início carregado nesta sessão, não há selo.
 *
 * - `total` (DEC-271(a)): tudo o que precisa de alguém; é a linha «N precisam de você» do
 *   menu lateral no desktop (DEC-284).
 * - `badge` (DEC-306): só o que não é conversa (Pix e presença); é o selo da aba Início. As
 *   conversas «Precisa de alguém» têm o selo da aba Conversas, para o número não se repetir.
 */
type Counts = { total: number; badge: number }

const counts = new Map<string, Counts>()
const listeners = new Set<() => void>()

export function publishHomeQueueCount(tenantId: string, total: number, badge: number) {
  const prev = counts.get(tenantId)
  if (prev?.total === total && prev.badge === badge) return
  counts.set(tenantId, { total, badge })
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useHomeQueueCount(tenantId: string): number {
  return useSyncExternalStore(
    subscribe,
    () => counts.get(tenantId)?.total ?? 0,
    () => 0,
  )
}

/** Selo da aba Início (DEC-306): Pix e presença, sem as conversas. */
export function useHomeBadgeCount(tenantId: string): number {
  return useSyncExternalStore(
    subscribe,
    () => counts.get(tenantId)?.badge ?? 0,
    () => 0,
  )
}

/** Testes. */
export function resetHomeQueueCounts() {
  counts.clear()
  for (const l of listeners) l()
}
