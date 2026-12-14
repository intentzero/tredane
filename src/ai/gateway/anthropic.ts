import type { AiProviderAdapter } from '../contract'
import { AI_PROVIDER_ANTHROPIC, AI_TIMEOUT_MS } from '../budgets'
import { findModel } from '../models'
import { DEFAULT_ROLE_MODELS } from '../roles'
import { GATEWAY_PRIVACY_HEADERS, gatewayHeaders } from './headers'
import { buildSystemPrompt, buildUserContent } from '../prompt'
import type {
  AiGenerateInput,
  AiGenerateResult,
  AiGatewayRequestInspection,
  AiUsage,
} from '../types'
import { defaultFetch } from '../../worker/default-fetch'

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
 * ADR-0021 §4.3: traduz o pedido neutro. Saída estruturada → ferramenta (+ `tool_choice`
 * quando forçada); prefixo guardável → `cache_control` no system e na ferramenta (CA-05),
 * só se o registo disser que o modelo tem cache.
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
      ...gatewayHeaders(this.#cfg),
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
      structuredOutput: input.structuredOutput,
      cacheStablePrefix: input.cacheStablePrefix,
      headers: {
        ...GATEWAY_PRIVACY_HEADERS,
        'anthropic-version': '2023-06-01',
        'x-tredane-ai-mode': 'gateway',
      },
      context: input.context,
    }

    // Cache é só economia: modelo do registo sem ela segue sem `cache_control`.
    const cache = input.cacheStablePrefix === true && findModel(model)?.capabilities.promptCache !== false
    const systemPayload = cache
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
    const out = input.structuredOutput
    if (out) {
      const tool: Record<string, unknown> = {
        name: out.name,
        description: out.description,
        input_schema: out.schema,
      }
      if (cache) tool.cache_control = { type: 'ephemeral' }
      body.tools = [tool]
      if (out.forced) body.tool_choice = { type: 'tool', name: out.name }
    }

    const started = Date.now()
    const timeoutMs = Math.min(input.timeoutMs, AI_TIMEOUT_MS)
    const controller = new AbortController()

    try {
      const fetchImpl = this.#cfg.fetchImpl ?? defaultFetch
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
      // DEC-269: o provedor cobra a chamada mesmo quando a resposta não serve.
      const usage = extractUsage(data)
      if (!text) {
        return {
          ok: false,
          code: 'invalid_response',
          message: 'Resposta sem texto',
          retryable: false,
          latencyMs,
          provider: this.providerId,
          model,
          ...(usage ? { usage } : {}),
        }
      }

      return {
        ok: true,
        text,
        provider: this.providerId,
        model,
        latencyMs,
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        ...(usage ? { usage } : {}),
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

/**
 * Lê o bloco `usage` da Messages API. A entrada sem cache, a escrita e a leitura
 * de cache vêm em campos separados e têm preço próprio (DEC-269).
 */
export function extractUsage(data: unknown): AiUsage | null {
  if (!data || typeof data !== 'object') return null
  const usage = (data as { usage?: unknown }).usage
  if (!usage || typeof usage !== 'object') return null
  const u = usage as Record<string, unknown>
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return {
    inputTokens: num(u.input_tokens),
    outputTokens: num(u.output_tokens),
    cacheWriteTokens: num(u.cache_creation_input_tokens),
    cacheReadTokens: num(u.cache_read_input_tokens),
  }
}
