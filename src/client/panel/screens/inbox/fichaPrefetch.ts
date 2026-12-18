import type { InboxContactDetail, PanelApi } from '../../api'

/**
 * DEC-359 (ii): a ficha do contato pede os dados quando o dedo (ou o rato) carrega no que a abre,
 * e não só depois de a tela nova montar. Com sorte, quando a ficha monta os dados já chegaram e
 * ela nasce sem carregando; senão, espera menos. Todo o painel abre a ficha por aqui
 * (cerca em `fichaPrefetch.test.ts`).
 *
 * A entrada é por sessão (`api`), por clínica e por geração (DEC-017): nunca se serve a ficha de
 * outra clínica nem de uma geração anterior. Vale poucos segundos e serve só a primeira leitura
 * da ficha: as releituras (agenda, tempo real) pedem sempre de novo.
 */
export const FICHA_PREFETCH_TTL_MS = 15_000

type Entry = {
  promise: Promise<InboxContactDetail>
  value?: InboxContactDetail
  at: number
}

type Store = {
  details: Map<string, Entry>
  /** Conversa → contato, para a ficha aberta por `/conversas/:conv/contato` não perguntar à conversa. */
  contactOf: Map<string, { contactId: string; at: number }>
}

const stores = new WeakMap<PanelApi, Store>()

function store(api: PanelApi): Store {
  let s = stores.get(api)
  if (!s) {
    s = { details: new Map(), contactOf: new Map() }
    stores.set(api, s)
  }
  return s
}

const key = (tenantId: string, generation: number, id: string) => `${tenantId}|${generation}|${id}`

function fresh(at: number, now: number): boolean {
  return now - at < FICHA_PREFETCH_TTL_MS
}

export type FichaTarget = {
  api: PanelApi
  tenantId: string
  generation: number
  contactId: string
  conversationId?: string
}

/** Começa a pedir a ficha (sem repetir um pedido ainda fresco). Nunca lança. */
export function prefetchFicha(target: FichaTarget, now = Date.now()): void {
  const { api, tenantId, generation, contactId, conversationId } = target
  if (!contactId) return
  const s = store(api)
  if (conversationId) s.contactOf.set(key(tenantId, generation, conversationId), { contactId, at: now })
  const k = key(tenantId, generation, contactId)
  const known = s.details.get(k)
  if (known && fresh(known.at, now)) return
  const entry: Entry = {
    at: now,
    promise: api.getInboxContact(tenantId, contactId, {
      generation,
      expectGeneration: () => generation,
    }),
  }
  entry.promise.then(
    (value) => {
      entry.value = value
    },
    () => {
      // Um pedido antecipado que falha não deixa rasto: a ficha pede de novo ao montar.
      if (s.details.get(k) === entry) s.details.delete(k)
    },
  )
  s.details.set(k, entry)
}

/** A ficha já chegada (para a primeira pintura), sem a gastar. */
export function peekFicha(
  api: PanelApi,
  tenantId: string,
  generation: number,
  contactId: string,
  now = Date.now(),
): InboxContactDetail | null {
  const entry = store(api).details.get(key(tenantId, generation, contactId))
  return entry && fresh(entry.at, now) ? (entry.value ?? null) : null
}

/**
 * O pedido antecipado, se ainda é fresco. Não o gasta: um efeito cancelado (o React corre os
 * efeitos duas vezes em desenvolvimento) não pode deixar a ficha sem ele. Quem o usa até ao fim
 * chama `forgetFicha`.
 */
export function takeFicha(
  api: PanelApi,
  tenantId: string,
  generation: number,
  contactId: string,
  now = Date.now(),
): Promise<InboxContactDetail> | null {
  const entry = store(api).details.get(key(tenantId, generation, contactId))
  return entry && fresh(entry.at, now) ? entry.promise : null
}

/** Gasta o pedido antecipado: a próxima leitura da ficha pede de novo ao servidor. */
export function forgetFicha(
  api: PanelApi,
  tenantId: string,
  generation: number,
  contactId: string,
): void {
  store(api).details.delete(key(tenantId, generation, contactId))
}

/** O contato de uma conversa, se quem abriu a ficha o disse. */
export function fichaContactOf(
  api: PanelApi,
  tenantId: string,
  generation: number,
  conversationId: string,
  now = Date.now(),
): string | null {
  const hit = store(api).contactOf.get(key(tenantId, generation, conversationId))
  return hit && fresh(hit.at, now) ? hit.contactId : null
}
