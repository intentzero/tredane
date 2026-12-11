import type { AiProviderAdapter } from '../contract'
import { AI_PROVIDER_ANTHROPIC, AI_TIMEOUT_MS } from '../budgets'
import { DEFAULT_ROLE_MODELS } from '../roles'
import { buildSystemPrompt, buildUserContent } from '../prompt'
import type {
  AiGenerateInput,
  AiGenerateResult,
  AiGatewayRequestInspection,
} from '../types'

export type AiGatewayConfig = {
  accountId: string
  gatewayId: string
  /** Token do AI Gateway / Unified Billing (nunca logar). */
  gatewayToken: string
  /** BYOK Anthropic opcional; se ausente, Unified Billing. */
  anthropicApiKey?: string
  /**
   * Alias da chave Anthropic guardada no gateway (BYOK). Sem alias o gateway usa `default`.
   * Omisso = comportamento anterior (nenhum cabeçalho).
   */
  byokAlias?: string
  fetchImpl?: typeof fetch
  /** Papel `sugestao_painel` quando o pedido não nomeia modelo (ADR-0021). */
  replyModel?: string
  /** Papel `resumo` quando o pedido não nomeia modelo. */
  summaryModel?: string
}

/**
 * Claude via Cloudflare AI Gateway (DEC-011 / S8 #179).
 * `cf-aig-collect-log-payload: false` + `cf-aig-skip-cache: true`.
 * #416: tool use (extrator) + cache_control no bloco estável (CA-05).
 * Evidência dashboard / contrato = GATE-06 Em aberto.
 */
export class AiGatewayAnthropicAdapter implements AiProviderAdapter {
  readonly providerId = AI_PROVIDER_ANTHROPIC
  readonly mode = 'gateway' as const

  #cfg: AiGatewayConfig
  #last: AiGatewayRequestInspection | null = null

  constructor(cfg: AiGatewayConfig) {
    this.#cfg = cfg
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#last
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    const model =
      input.model ??
      (input.kind === 'summary'
        ? (this.#cfg.summaryModel ?? DEFAULT_ROLE_MODELS.resumo)
        : (this.#cfg.replyModel ?? DEFAULT_ROLE_MODELS.sugestao_painel))
    const systemPrompt = input.systemPromptOverride ?? buildSystemPrompt(input)
    const userContent = input.userContentOverride ?? buildUserContent(input)
    const urlPath = `/v1/${this.#cfg.accountId}/${this.#cfg.gatewayId}/anthropic/v1/messages`
    const url = `https://gateway.ai.cloudflare.com${urlPath}`

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'cf-aig-authorization': `Bearer ${this.#cfg.gatewayToken}`,
      // Confirmado como intenção de produto (DEC-011); evidência GATE-06 Em aberto.
      'cf-aig-collect-log-payload': 'false',
      // S8 (#179): respostas personalizadas não devem ser reutilizadas entre pedidos.
      // Prompt caching Anthropic (cache_control) é independente deste header.
      'cf-aig-skip-cache': 'true',
      'anthropic-version': '2023-06-01',
    }
    if (this.#cfg.anthropicApiKey) {
      headers['x-api-key'] = this.#cfg.anthropicApiKey
    }
    if (this.#cfg.byokAlias) {
      headers['cf-aig-byok-alias'] = this.#cfg.byokAlias
    }

    this.#last = {
      urlPath,
      model: `${AI_PROVIDER_ANTHROPIC}/${model}`,
      systemPrompt,
      userContent,
      maxTokens: input.maxOutputTokens,
      profile: input.profile,
      tools: input.tools,
      promptCache: input.promptCache,
      headers: {
        'cf-aig-collect-log-payload': 'false',
        'cf-aig-skip-cache': 'true',
        'anthropic-version': '2023-06-01',
        'x-tredane-ai-mode': 'gateway',
      },
      context: input.context,
    }

    const systemPayload = input.promptCache
      ? [
          {
            type: 'text',
            text: systemPrompt,
            cache_control: { type: 'ephemeral' },
          },
        ]
      : systemPrompt

    const body: Record<string, unknown> = {
      model,
      max_tokens: input.maxOutputTokens,
      system: systemPayload,
      messages: [{ role: 'user', content: userContent }],
    }
    if (input.tools && input.tools.length > 0) {
      const tools: Array<Record<string, unknown>> = input.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.input_schema,
      }))
      if (input.promptCache) {
        const last = tools[tools.length - 1]!
        last.cache_control = { type: 'ephemeral' }
      }
      body.tools = tools
      if (input.toolChoice) body.tool_choice = input.toolChoice
    }

    const started = Date.now()
    const timeoutMs = Math.min(input.timeoutMs, AI_TIMEOUT_MS)
    const controller = new AbortController()

    try {
      const fetchImpl = this.#cfg.fetchImpl ?? fetch
      // O abort do fetch nem sempre rejeita a promise (subrequest do DO que fica
      // preso depois de o gateway já ter respondido). O race larga o rascunho
      // na mesma, senão o job fica em `generating` e o spinner não sai.
      const res = await raceFetch(
        fetchImpl(url, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify(body),
        }),
        timeoutMs,
        controller,
      )
      const latencyMs = Date.now() - started

      if (res.status === 429) {
        return {
          ok: false,
          code: 'rate_limit',
          message: 'AI Gateway rate limit',
          retryable: true,
          latencyMs,
          provider: this.providerId,
          model,
        }
      }
      if (!res.ok) {
        return {
          ok: false,
          code: 'provider_error',
          message: `AI Gateway HTTP ${res.status}`,
          httpStatus: res.status,
          retryable: res.status >= 500,
          latencyMs,
          provider: this.providerId,
          model,
        }
      }

      const data: unknown = await res.json()
      const tool = extractAnthropicToolUse(data)
      const text = tool?.inputJson ?? extractAnthropicText(data)
      if (!text) {
        return {
          ok: false,
          code: 'invalid_response',
          message: 'Resposta sem texto',
          retryable: false,
          latencyMs,
          provider: this.providerId,
          model,
        }
      }

      const usage = extractUsage(data)
      return {
        ok: true,
        text,
        provider: this.providerId,
        model,
        latencyMs,
        inputTokens: usage.input,
        outputTokens: usage.output,
        cacheReadTokens: usage.cacheRead,
        cacheWriteTokens: usage.cacheWrite,
        toolName: tool?.name ?? null,
      }
    } catch (err) {
      const latencyMs = Date.now() - started
      const aborted = err instanceof Error && err.name === 'AbortError'
      return {
        ok: false,
        code: aborted ? 'timeout' : 'provider_error',
        message: aborted ? 'AI Gateway timeout' : 'AI Gateway network error',
        retryable: true,
        latencyMs,
        provider: this.providerId,
        model,
      }
    }
  }
}

/**
 * Resolve com a resposta ou rejeita `AbortError` ao fim de `timeoutMs`,
 * mesmo que o `fetch` ignore o abort.
 */
function raceFetch(
  pending: Promise<Response>,
  timeoutMs: number,
  controller: AbortController,
): Promise<Response> {
  let settled = false
  return new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      controller.abort()
      const err = new Error('AI Gateway timeout')
      err.name = 'AbortError'
      reject(err)
    }, timeoutMs)
    pending.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

function extractAnthropicText(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const content = (data as { content?: unknown }).content
  if (!Array.isArray(content)) return null
  const parts: string[] = []
  for (const block of content) {
    if (
      block &&
      typeof block === 'object' &&
      (block as { type?: string }).type === 'text' &&
      typeof (block as { text?: unknown }).text === 'string'
    ) {
      parts.push((block as { text: string }).text)
    }
  }
  const joined = parts.join('\n').trim()
  return joined.length > 0 ? joined : null
}

function extractAnthropicToolUse(
  data: unknown,
): { name: string; inputJson: string } | null {
  if (!data || typeof data !== 'object') return null
  const content = (data as { content?: unknown }).content
  if (!Array.isArray(content)) return null
  for (const block of content) {
    if (
      block &&
      typeof block === 'object' &&
      (block as { type?: string }).type === 'tool_use' &&
      typeof (block as { name?: unknown }).name === 'string'
    ) {
      const input = (block as { input?: unknown }).input
      try {
        return {
          name: (block as { name: string }).name,
          inputJson: JSON.stringify(input ?? {}),
        }
      } catch {
        return null
      }
    }
  }
  return null
}

type UsageCounts = {
  input: number | null
  output: number | null
  /** `cache_read_input_tokens`: fora de `input_tokens`, cobrado à taxa de leitura. */
  cacheRead: number | null
  /** `cache_creation_input_tokens`: fora de `input_tokens`, cobrado à taxa de escrita. */
  cacheWrite: number | null
}

function extractUsage(data: unknown): UsageCounts {
  const none: UsageCounts = { input: null, output: null, cacheRead: null, cacheWrite: null }
  if (!data || typeof data !== 'object') return none
  const usage = (data as { usage?: Record<string, unknown> }).usage
  if (!usage || typeof usage !== 'object') return none
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)
  return {
    input: num(usage.input_tokens),
    output: num(usage.output_tokens),
    cacheRead: num(usage.cache_read_input_tokens),
    cacheWrite: num(usage.cache_creation_input_tokens),
  }
}
