/**
 * Medidor de uso do modelo por clínica (DEC-269, passo 1).
 *
 * Envolve o adaptador do gateway: cada chamada cobrada gera um evento com os
 * tokens por tipo (entrada, saída, escrita e leitura de cache), o modelo e o
 * propósito. Só quantidades: nunca texto, telefone, nome nem id de conversa.
 *
 * Um evento por chamada ao provedor, com id próprio. Uma mensagem da fila
 * reentregue que volta a chamar o modelo gasta de novo e conta de novo; a
 * gravação do mesmo evento duas vezes não conta (chave `call_id`).
 */
import type { AiProviderAdapter } from './contract'
import type { AiRole } from './roles'
import type { AiGenerateInput, AiGenerateResult, AiGatewayRequestInspection, AiUsage } from './types'

export type AiUsageSource = 'worker_queue' | 'clinic_do'

export type AiUsageEvent = {
  callId: string
  occurredAt: number
  model: string
  /** `profile` do pedido (extract, exception…) ou, sem ele, o `kind` (reply, summary). */
  purpose: string
  /** Papel do pedido (ADR-0021; DEC-271 revista, Paulo 13/12/2026). `null` se o local não o disse. */
  role: AiRole | null
  ok: boolean
} & AiUsage

export type AiUsageSink = (event: AiUsageEvent) => void

/** Tokens cobrados por um resultado, ou `null` se o provedor não cobrou nada visível. */
export function usageOf(result: AiGenerateResult): AiUsage | null {
  const usage: AiUsage | undefined = result.usage
  if (usage) return hasTokens(usage) ? usage : null
  if (!result.ok) return null
  const legacy: AiUsage = {
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cacheWriteTokens: null,
    cacheReadTokens: null,
  }
  return hasTokens(legacy) ? legacy : null
}

function hasTokens(u: AiUsage): boolean {
  return [u.inputTokens, u.outputTokens, u.cacheWriteTokens, u.cacheReadTokens].some(
    (n) => typeof n === 'number' && n > 0,
  )
}

export function purposeOf(input: AiGenerateInput): string {
  return input.profile ?? input.kind
}

export class MeteredAiAdapter implements AiProviderAdapter {
  readonly providerId: string
  readonly mode: 'synthetic' | 'gateway'
  #inner: AiProviderAdapter
  #sink: AiUsageSink
  #now: () => number
  #newId: () => string

  constructor(
    inner: AiProviderAdapter,
    sink: AiUsageSink,
    opts: { now?: () => number; newId?: () => string } = {},
  ) {
    this.#inner = inner
    this.#sink = sink
    this.providerId = inner.providerId
    this.mode = inner.mode
    this.#now = opts.now ?? (() => Date.now())
    this.#newId = opts.newId ?? (() => crypto.randomUUID())
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#inner.lastInspection()
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    const result = await this.#inner.generate(input)
    const usage = usageOf(result)
    if (usage) {
      try {
        this.#sink({
          callId: this.#newId(),
          occurredAt: this.#now(),
          model: result.model,
          purpose: purposeOf(input),
          role: input.call?.role ?? null,
          ok: result.ok,
          ...usage,
        })
      } catch (err) {
        // Medir nunca pode partir o atendimento.
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'ai.usage.sink_failed',
            message: err instanceof Error ? err.message : 'erro',
          }),
        )
      }
    }
    return result
  }
}
