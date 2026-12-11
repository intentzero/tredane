/**
 * Evento `ai.call` (ADR-0021 §4.4, DEC-271, passo 3).
 *
 * Um evento por chamada ao modelo, sem texto: clínica, papel, modelo, fornecedor, tokens
 * (entrada, saída, cache lida e escrita), latência, resultado e custo calculado pelo registo.
 * O desfecho do turno continua em `ai.turn_decided` e `ai.intent_llm`; liga-se por
 * `messageId` / `jobId`. O uso soma-se só nos logs (DEC-271 (4)): `npm run report:ai-call`.
 */
import type { AiProviderAdapter } from './contract'
import { callCostUsd, findModel } from './models'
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
  /** USD pelo registo. `null` sem tokens (falha) ou com modelo fora do registo. */
  costUsd: number | null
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
  const cacheReadTokens = ok ? (result.cacheReadTokens ?? null) : null
  const cacheWriteTokens = ok ? (result.cacheWriteTokens ?? null) : null
  let costUsd: number | null = null
  if (ok && inputTokens != null && outputTokens != null && findModel(result.model)) {
    costUsd = callCostUsd({
      model: result.model,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
    })
  }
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
    costUsd,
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
