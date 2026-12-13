import { useSyncExternalStore } from 'react'

/**
 * Selo da aba Conversas (DEC-306): conversas «Precisa de alguém», por clínica — o mesmo
 * número do filtro da lista e do título do separador (DEC-156). Quem publica é o
 * `NeedsPersonAlerts` do shell; a barra só lê. Substitui a faixa amarela do shell.
 */
const counts = new Map<string, number>()
const listeners = new Set<() => void>()

export function publishNeedsPersonCount(tenantId: string, count: number) {
  if (counts.get(tenantId) === count) return
  counts.set(tenantId, count)
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useNeedsPersonCount(tenantId: string): number {
  return useSyncExternalStore(
    subscribe,
    () => counts.get(tenantId) ?? 0,
    () => 0,
  )
}

/** Testes. */
export function resetNeedsPersonCounts() {
  counts.clear()
  for (const l of listeners) l()
}
