import { useSyncExternalStore } from 'react'

/**
 * DEC-338: no celular o único «Agendar» é o da barra de baixo (DEC-334). Para ele não perder o
 * que o botão da tela levava (o dia à vista, a profissional escolhida — DEC-235 (4) — e a volta
 * à Semana), a Agenda do celular publica aqui esse contexto enquanto está montada e a barra lê-o.
 * Fora da Agenda não há contexto e o «Agendar» abre sem data, como antes.
 */
export type AgendarContext = {
  tenantId: string
  date: string
  professionalId?: string
  fromWeek?: true
}

let current: AgendarContext | null = null
const listeners = new Set<() => void>()

function same(a: AgendarContext | null, b: AgendarContext | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.tenantId === b.tenantId && a.date === b.date && a.professionalId === b.professionalId && a.fromWeek === b.fromWeek
}

export function setAgendarContext(next: AgendarContext | null): void {
  if (same(current, next)) return
  current = next
  for (const l of listeners) l()
}

/** Limpa só se o contexto ainda for o deste dono (evita apagar o de uma Agenda que já montou). */
export function clearAgendarContext(owner: AgendarContext | null): void {
  if (owner && same(current, owner)) setAgendarContext(null)
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useAgendarContext(tenantId: string): AgendarContext | null {
  const ctx = useSyncExternalStore(subscribe, () => current, () => null)
  return ctx && ctx.tenantId === tenantId ? ctx : null
}
