/**
 * Interruptor de emergência do modelo (DEC-285, **Proposto**, fase 1).
 *
 * Classe do defeito: gasto automático com o provedor sem um ponto único onde a plataforma o possa
 * parar. A camada é a construção do adaptador (`buildAiAdapter`): toda chamada paga passa por
 * `GatedAiAdapter`, que lê o nível antes de chamar o provedor. Desligado, a chamada não sai e o
 * resultado é uma falha `switched_off`, que segue o caminho de falha do modelo que já existe
 * (frase da DEC-107 e alerta à equipe). O que o código responde sem modelo (léxico, handlers,
 * página web) continua a funcionar.
 *
 * Nível efetivo = o mais restritivo entre a plataforma (`scope = 'platform'`) e a clínica. Sem
 * linha = ligado. A leitura fica em cache por isolate durante `AI_SWITCH_CACHE_MS`: mudar o nível
 * vale em todas as chamadas novas, no máximo, esse tempo depois, sem publicar o Worker.
 *
 * Falha de leitura do D1: mantém o último nível conhecido; sem nenhum, segue ligado e regista
 * `ai.switch.read_failed`. O teto que não depende do nosso código é o limite de gasto do AI Gateway
 * (runbook `custos-emergencia.md`).
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { AiProviderAdapter } from './contract'
import type { AiGatewayRequestInspection, AiGenerateInput, AiGenerateResult } from './types'

export const AI_SWITCH_LEVELS = ['on', 'off'] as const
export type AiSwitchLevel = (typeof AI_SWITCH_LEVELS)[number]

/** Âmbito da linha que vale para todas as clínicas. Os ids de clínica começam por `tenant_`. */
export const AI_SWITCH_PLATFORM_SCOPE = 'platform'

/** Tempo máximo entre mudar o nível e ele valer num isolate já quente. */
export const AI_SWITCH_CACHE_MS = 30_000

export const AI_SWITCH_REASON_MAX = 200

export type AiSwitchRow = {
  scope: string
  level: AiSwitchLevel
  reason: string | null
  actorClerkUserId: string
  updatedAt: number
}

/** Decide se a chamada ao provedor pode sair. `scope` diz que linha a desligou. */
export type AiGateDecision = { allowed: true } | { allowed: false; scope: 'platform' | 'tenant' }
export type AiGate = () => Promise<AiGateDecision>

const isLevel = (v: unknown): v is AiSwitchLevel => v === 'on' || v === 'off'

type DbRow = { scope: string; level: string; reason: string | null; actor_clerk_user_id: string; updated_at: number }

const toRow = (r: DbRow): AiSwitchRow => ({
  scope: r.scope,
  level: isLevel(r.level) ? r.level : 'off',
  reason: r.reason,
  actorClerkUserId: r.actor_clerk_user_id,
  updatedAt: Number(r.updated_at),
})

/** Todas as linhas gravadas (plataforma e clínicas), para a Platform Admin. */
export async function listAiSwitches(db: AsyncAdminDb): Promise<AiSwitchRow[]> {
  const rows = await db.all<DbRow>(
    'SELECT scope, level, reason, actor_clerk_user_id, updated_at FROM ai_switches ORDER BY scope',
  )
  return rows.map(toRow)
}

/** Leitura sem cache do nível efetivo de uma clínica. */
export async function readAiGateDecision(db: AsyncAdminDb, tenantId: string): Promise<AiGateDecision> {
  const rows = await db.all<{ scope: string; level: string }>(
    'SELECT scope, level FROM ai_switches WHERE scope IN (?, ?)',
    AI_SWITCH_PLATFORM_SCOPE,
    tenantId,
  )
  // Um nível que este código não conhece conta como desligado: quem o gravou quis restringir.
  const off = (scope: string) => rows.some((r) => r.scope === scope && r.level !== 'on')
  if (off(AI_SWITCH_PLATFORM_SCOPE)) return { allowed: false, scope: 'platform' }
  if (off(tenantId)) return { allowed: false, scope: 'tenant' }
  return { allowed: true }
}

type Cached = { decision: AiGateDecision; readAt: number }

/**
 * Cache por isolate. Um por base de dados (`aiGateFor`); os testes criam o seu com relógio próprio.
 */
export class AiSwitchCache {
  #db: AsyncAdminDb
  #now: () => number
  #ttlMs: number
  #byTenant = new Map<string, Cached>()

  constructor(db: AsyncAdminDb, opts: { now?: () => number; ttlMs?: number } = {}) {
    this.#db = db
    this.#now = opts.now ?? (() => Date.now())
    this.#ttlMs = opts.ttlMs ?? AI_SWITCH_CACHE_MS
  }

  async decide(tenantId: string): Promise<AiGateDecision> {
    const now = this.#now()
    const hit = this.#byTenant.get(tenantId)
    if (hit && now - hit.readAt < this.#ttlMs) return hit.decision
    try {
      const decision = await readAiGateDecision(this.#db, tenantId)
      this.#byTenant.set(tenantId, { decision, readAt: now })
      return decision
    } catch (err) {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'ai.switch.read_failed',
          tenantId,
          keptLast: Boolean(hit),
          message: err instanceof Error ? err.message : 'erro',
        }),
      )
      return hit?.decision ?? { allowed: true }
    }
  }

  gate(tenantId: string): AiGate {
    return () => this.decide(tenantId)
  }
}

const caches = new WeakMap<object, AiSwitchCache>()

/**
 * Porta da clínica sobre o D1 da plataforma, com o cache do isolate. `key` é o binding do D1
 * (estável durante a vida do isolate); `db` é a vista assíncrona sobre ele.
 */
export function aiGateFor(key: object, db: AsyncAdminDb, tenantId: string): AiGate {
  let cache = caches.get(key)
  if (!cache) {
    cache = new AiSwitchCache(db)
    caches.set(key, cache)
  }
  return cache.gate(tenantId)
}

/**
 * Envolve o adaptador pago: com o interruptor desligado a chamada ao provedor não sai.
 * Fica por fora do medidor, por isso uma chamada bloqueada não entra na razão de uso.
 */
export class GatedAiAdapter implements AiProviderAdapter {
  readonly providerId: string
  readonly mode: 'synthetic' | 'gateway'
  #inner: AiProviderAdapter
  #gate: AiGate

  constructor(inner: AiProviderAdapter, gate: AiGate) {
    this.#inner = inner
    this.#gate = gate
    this.providerId = inner.providerId
    this.mode = inner.mode
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#inner.lastInspection()
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    const decision = await this.#gate()
    if (decision.allowed) return this.#inner.generate(input)
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'ai.switch.blocked',
        scope: decision.scope,
        purpose: input.profile ?? input.kind,
      }),
    )
    return {
      ok: false,
      code: 'switched_off',
      message: 'Modelo desligado pelo interruptor de emergência.',
      retryable: false,
      latencyMs: 0,
      provider: this.providerId,
      model: input.model ?? 'none',
    }
  }
}

export class AiSwitchInputError extends Error {}

export function validateAiSwitchInput(body: unknown): { level: AiSwitchLevel; reason: string | null } {
  const v = (body ?? {}) as { level?: unknown; reason?: unknown }
  if (!isLevel(v.level)) throw new AiSwitchInputError('level tem de ser «on» ou «off».')
  if (v.reason != null && typeof v.reason !== 'string') throw new AiSwitchInputError('reason tem de ser texto.')
  const reason = typeof v.reason === 'string' ? v.reason.trim() : ''
  if (reason.length > AI_SWITCH_REASON_MAX) {
    throw new AiSwitchInputError(`reason tem no máximo ${AI_SWITCH_REASON_MAX} caracteres.`)
  }
  // Desligar pede o motivo: é o que a auditoria e quem vier a seguir vão ler.
  if (v.level === 'off' && !reason) throw new AiSwitchInputError('Diga o motivo para desligar o modelo.')
  return { level: v.level, reason: reason || null }
}

/**
 * Grava o nível de um âmbito e audita. `scope` é `platform` ou o id de uma clínica que existe
 * (quem chama confirma). Gravar o mesmo nível outra vez não audita.
 */
export async function setAiSwitch(
  db: AsyncAdminDb,
  input: {
    scope: string
    level: AiSwitchLevel
    reason: string | null
    actorClerkUserId: string
    nowMs: number
    newId: () => string
  },
): Promise<{ row: AiSwitchRow; changed: boolean }> {
  const before = await db.get<{ level: string }>('SELECT level FROM ai_switches WHERE scope = ?', input.scope)
  const beforeLevel: AiSwitchLevel = before ? (isLevel(before.level) ? before.level : 'off') : 'on'
  const row: AiSwitchRow = {
    scope: input.scope,
    level: input.level,
    reason: input.reason,
    actorClerkUserId: input.actorClerkUserId,
    updatedAt: input.nowMs,
  }
  if (beforeLevel === input.level) {
    const current = await db.get<DbRow>(
      'SELECT scope, level, reason, actor_clerk_user_id, updated_at FROM ai_switches WHERE scope = ?',
      input.scope,
    )
    return { row: current ? toRow(current) : row, changed: false }
  }
  await db.run(
    `INSERT INTO ai_switches (scope, level, reason, actor_clerk_user_id, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(scope) DO UPDATE SET
       level = excluded.level, reason = excluded.reason,
       actor_clerk_user_id = excluded.actor_clerk_user_id, updated_at = excluded.updated_at`,
    input.scope,
    input.level,
    input.reason,
    input.actorClerkUserId,
    input.nowMs,
  )
  const isPlatform = input.scope === AI_SWITCH_PLATFORM_SCOPE
  const audit = centralAuditInsert({
    id: input.newId(),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    tenantId: isPlatform ? null : input.scope,
    action: 'ai_switch.set',
    objectType: isPlatform ? 'platform' : 'tenant',
    objectId: input.scope,
    outcome: 'success',
    metadataJson: JSON.stringify({ before: beforeLevel, after: input.level, reason: input.reason }),
  })
  await db.run(audit.sql, ...audit.params)
  return { row, changed: true }
}
