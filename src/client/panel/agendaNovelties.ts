/**
 * DEC-248(2) / #1107 — novidades da agenda deste membro, partilhadas entre a
 * barra (contador na Agenda), a faixa «Novidades» e os cartões («Novo»).
 *
 * Uma só cópia por clínica: quem mostra lê daqui; quem sabe que a agenda mudou
 * (evento `appointment.*`, foco, ação «Vi») pede um refresh. O servidor é a
 * fonte de verdade de «já viu»; aqui é só cache para o ecrã.
 */
import { useEffect, useState } from 'react'
import type { AgendaNoveltyItem, PanelApi } from './api'
import { setAppBadgePart } from './badge'

/** Disparado pelo tempo real em qualquer `appointment.*`. */
export const AGENDA_CHANGED_EVENT = 'tredane:agenda-changed'
const STORE_EVENT = 'tredane:agenda-novelties'

type NoveltiesApi = Pick<PanelApi, 'listAgendaNovelties' | 'markAgendaSeen'>

type Snapshot = { tenantId: string; items: AgendaNoveltyItem[] } | null
let snapshot: Snapshot = null
let inflight: Promise<void> | null = null

function publish(next: Snapshot): void {
  snapshot = next
  setAppBadgePart('agenda', next?.items.length ?? 0)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORE_EVENT))
}

export function getAgendaNovelties(tenantId: string): AgendaNoveltyItem[] {
  return snapshot?.tenantId === tenantId ? snapshot.items : []
}

export function refreshAgendaNovelties(api: NoveltiesApi, tenantId: string): Promise<void> {
  if (inflight) return inflight
  inflight = api
    .listAgendaNovelties(tenantId)
    .then((res) => publish({ tenantId, items: res.items }))
    .catch(() => undefined)
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** «Vi» um compromisso (abrir o detalhe) ou tudo («Marcar como vistas»). */
export async function markAgendaSeen(
  api: NoveltiesApi,
  tenantId: string,
  input: { all: true } | { appointmentId: string },
): Promise<void> {
  // Otimista: tira já do ecrã; o refresh confirma com o servidor.
  const current = getAgendaNovelties(tenantId)
  publish({
    tenantId,
    items:
      'all' in input ? [] : current.filter((i) => i.appointmentId !== input.appointmentId),
  })
  try {
    await api.markAgendaSeen(tenantId, input)
  } catch {
    /* sem rede ou sem permissão: o refresh repõe o que o servidor tem */
  }
  await refreshAgendaNovelties(api, tenantId)
}

/** Troca de clínica / saída: não mostrar novidades de outra clínica. */
export function resetAgendaNovelties(): void {
  publish(null)
}

/**
 * Novidades deste membro na clínica. `enabled: false` para quem não opera a
 * agenda (profissional): não pede nada.
 */
export function useAgendaNovelties(
  api: NoveltiesApi | null | undefined,
  tenantId: string,
  enabled = true,
): AgendaNoveltyItem[] {
  const [items, setItems] = useState<AgendaNoveltyItem[]>(() => getAgendaNovelties(tenantId))

  useEffect(() => {
    if (!enabled || !api) return
    const sync = () => setItems(getAgendaNovelties(tenantId))
    const refresh = () => void refreshAgendaNovelties(api, tenantId)
    sync()
    refresh()
    window.addEventListener(STORE_EVENT, sync)
    window.addEventListener(AGENDA_CHANGED_EVENT, refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener(STORE_EVENT, sync)
      window.removeEventListener(AGENDA_CHANGED_EVENT, refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [api, tenantId, enabled])

  return enabled ? items : []
}

/**
 * Conta as mudanças da agenda (`appointment.*` do tempo real). Quem mostra
 * horários de um contato (faixa «Próximo», agenda do contato, ficha) usa o
 * valor como dependência para reler: assim uma marcação, remarcação ou
 * cancelamento feito noutro sítio (Agendar, página da cliente, outra pessoa
 * da equipe, a própria folha) atualiza todos os lugares, não só o que agiu.
 */
export function useAgendaChangedTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick((n) => n + 1)
    window.addEventListener(AGENDA_CHANGED_EVENT, bump)
    return () => window.removeEventListener(AGENDA_CHANGED_EVENT, bump)
  }, [])
  return tick
}
