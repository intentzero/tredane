/**
 * Evento `ai.call` (ADR-0021 §4.4, DEC-271, passo 3).
 *
 * Uma linha de log por chamada ao modelo, sem texto e **sem custo**: papel, ids para ligar ao
 * desfecho do turno (`ai.turn_decided`, `ai.intent_llm`), modelo, latência, resultado (falhas
 * incluídas) e tokens. Leva o que o medidor da DEC-269 não guarda no D1 de propósito
 * (latência, falhas, ids de conversa). O custo, por clínica, modelo e papel, sai só do D1
 * (`tenant_ai_usage.role`) com a tabela de preços do admin (DEC-271 revista, Paulo 13/12/2026:
 * «Papel no medidor»). Latência e falhas por papel: `npm run report:ai-call`.
 */
import type { AiProviderAdapter } from './contract'
import type { AiRole } from './roles'
import type {
  AiGatewayRequestInspection,
  AiGenerateInput,
  AiGenerateResult,
} from './types'

/** Quem pede a chamada. Ids opcionais: só servem para ligar ao desfecho do turno. */
export type AiCallMeta = {
  role: AiRole
  tenantId?: string | null
  conversationId?: string | null
  messageId?: string | null
  jobId?: string | null
}

export type AiCallEvent = {
  level: 'info'
  event: 'ai.call'
  at: number
  mode: 'synthetic' | 'gateway'
  /** `desconhecido` se o local de chamada não disse o papel. */
  role: AiRole | 'desconhecido'
  tenantId: string | null
  conversationId: string | null
  messageId: string | null
  jobId: string | null
  provider: string
  model: string
  ok: boolean
  /** `ok` ou o código da falha (`timeout`, `rate_limit`, …). */
  code: string
  httpStatus: number | null
  latencyMs: number
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
}

export function buildAiCallEvent(
  mode: 'synthetic' | 'gateway',
  input: AiGenerateInput,
  result: AiGenerateResult,
  at = Date.now(),
): AiCallEvent {
  const call = input.call
  const ok = result.ok
  const inputTokens = ok ? result.inputTokens : null
  const outputTokens = ok ? result.outputTokens : null
  const cacheReadTokens = ok ? (result.usage?.cacheReadTokens ?? null) : null
  const cacheWriteTokens = ok ? (result.usage?.cacheWriteTokens ?? null) : null
  return {
    level: 'info',
    event: 'ai.call',
    at,
    mode,
    role: call?.role ?? 'desconhecido',
    tenantId: call?.tenantId ?? null,
    conversationId: call?.conversationId ?? null,
    messageId: call?.messageId ?? null,
    jobId: call?.jobId ?? null,
    provider: result.provider,
    model: result.model,
    ok,
    code: ok ? 'ok' : result.code,
    httpStatus: ok ? null : (result.httpStatus ?? null),
    latencyMs: result.latencyMs,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
  }
}

/**
 * Envolve um adaptador e emite `ai.call` depois de cada `generate`. O registo nunca
 * altera o resultado nem rebenta a chamada.
 */
export class CallLoggingAdapter implements AiProviderAdapter {
  readonly providerId: string
  readonly mode: 'synthetic' | 'gateway'
  #inner: AiProviderAdapter
  #emit: (event: AiCallEvent) => void

  constructor(inner: AiProviderAdapter, emit: (event: AiCallEvent) => void = emitAiCall) {
    this.#inner = inner
    this.#emit = emit
    this.providerId = inner.providerId
    this.mode = inner.mode
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#inner.lastInspection()
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    const result = await this.#inner.generate(input)
    try {
      this.#emit(buildAiCallEvent(this.mode, input, result))
    } catch {
      // Telemetria nunca derruba o atendimento.
    }
    return result
  }
}

function emitAiCall(event: AiCallEvent): void {
  console.info(JSON.stringify(event))
}
