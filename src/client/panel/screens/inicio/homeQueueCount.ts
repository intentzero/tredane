import { useSyncExternalStore } from 'react'

/**
 * Selo da aba Início (DEC-271(a)): quantas coisas precisam de alguém, por clínica.
 * O Início publica o total cada vez que carrega o resumo; a barra só lê. Sem Início
 * carregado nesta sessão, não há selo.
 */
const counts = new Map<string, number>()
const listeners = new Set<() => void>()

export function publishHomeQueueCount(tenantId: string, total: number) {
  if (counts.get(tenantId) === total) return
  counts.set(tenantId, total)
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useHomeQueueCount(tenantId: string): number {
  return useSyncExternalStore(
    subscribe,
    () => counts.get(tenantId) ?? 0,
    () => 0,
  )
}

/** Testes. */
export function resetHomeQueueCounts() {
  counts.clear()
  for (const l of listeners) l()
}
