/**
 * OpenAI pelo Cloudflare AI Gateway — só em avaliação (ADR-0021 passo 6, DEC-271 (2)).
 *
 * Traduz o pedido neutro para as Chat Completions:
 * - system e utilizador → `messages`;
 * - saída estruturada → `tools` de função (+ `tool_choice` quando forçada);
 * - `reasoning_effort: 'none'`: a página do modelo Luna diz que as Chat Completions só fazem
 *   chamadas de função com raciocínio a `none`, e o Tredane quer a mesma latência curta;
 * - `cacheStablePrefix` não tem tradução: a OpenAI guarda o prefixo sozinha.
 *
 * O roteador só chega aqui com um modelo do registo de fornecedor `openai`, e esses são todos
 * `status: 'avaliacao'`: em produção ele recusa antes. A forma exata de `tool_choice`, de
 * `max_completion_tokens` e dos campos de uso não foi lida na referência da API (página em 404
 * a 11/12/2026); vem da forma estável das Chat Completions e confirma-se na primeira corrida live.
 */
import type { AiProviderAdapter } from '../contract'
import { AI_TIMEOUT_MS } from '../budgets'
import { buildSystemPrompt, buildUserContent } from '../prompt'
import type { AiGatewayRequestInspection, AiGenerateInput, AiGenerateResult } from '../types'
import type { AiGatewayConfig } from './anthropic'
import { raceFetch } from './fetch'
import { GATEWAY_PRIVACY_HEADERS, gatewayHeaders } from './headers'

export const AI_PROVIDER_OPENAI = 'openai'

export class AiGatewayOpenAiAdapter implements AiProviderAdapter {
  readonly providerId = AI_PROVIDER_OPENAI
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
    const model = input.model
    if (!model) {
      // Sem modelo por omissão: a OpenAI não serve nenhum papel de produção.
      return {
        ok: false,
        code: 'provider_error',
        message: 'Pedido à OpenAI sem modelo',
        retryable: false,
        latencyMs: 0,
        provider: this.providerId,
        model: 'none',
      }
    }
    const systemPrompt = input.systemPromptOverride ?? buildSystemPrompt(input)
    const userContent = input.userContentOverride ?? buildUserContent(input)
    const urlPath = `/v1/${this.#cfg.accountId}/${this.#cfg.gatewayId}/openai/chat/completions`
    const url = `https://gateway.ai.cloudflare.com${urlPath}`

    const headers: Record<string, string> = { ...gatewayHeaders(this.#cfg) }
    if (this.#cfg.openaiApiKey) headers.authorization = `Bearer ${this.#cfg.openaiApiKey}`
    const alias = this.#cfg.openaiByokAlias ?? this.#cfg.byokAlias
    if (alias) headers['cf-aig-byok-alias'] = alias

    this.#last = {
      urlPath,
      model: `${AI_PROVIDER_OPENAI}/${model}`,
      systemPrompt,
      userContent,
      maxTokens: input.maxOutputTokens,
      profile: input.profile,
      structuredOutput: input.structuredOutput,
      cacheStablePrefix: input.cacheStablePrefix,
      headers: { ...GATEWAY_PRIVACY_HEADERS, 'x-tredane-ai-mode': 'gateway' },
      context: input.context,
    }

    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      max_completion_tokens: input.maxOutputTokens,
      reasoning_effort: 'none',
    }
    const out = input.structuredOutput
    if (out) {
      body.tools = [
        {
          type: 'function',
          function: { name: out.name, description: out.description, parameters: out.schema },
        },
      ]
      if (out.forced) body.tool_choice = { type: 'function', function: { name: out.name } }
    }

    const started = Date.now()
    const controller = new AbortController()
    try {
      const fetchImpl = this.#cfg.fetchImpl ?? fetch
      const res = await raceFetch(
        fetchImpl(url, { method: 'POST', headers, signal: controller.signal, body: JSON.stringify(body) }),
        Math.min(input.timeoutMs, AI_TIMEOUT_MS),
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
      const message = firstMessage(data)
      const call = message?.tool_calls?.find((c) => c?.function?.name)
      const text = call?.function?.arguments ?? (typeof message?.content === 'string' ? message.content : null)
      if (!text || !text.trim()) {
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
      const usage = extractOpenAiUsage(data)
      return {
        ok: true,
        text,
        provider: this.providerId,
        model,
        latencyMs,
        inputTokens: usage.input,
        outputTokens: usage.output,
        // DEC-269: o mesmo formato do adaptador Anthropic; a OpenAI não reporta escrita de cache.
        usage: { inputTokens: usage.input, outputTokens: usage.output, cacheReadTokens: usage.cacheRead, cacheWriteTokens: null },
        toolName: call?.function?.name ?? null,
      }
    } catch (err) {
      const aborted = err instanceof Error && err.name === 'AbortError'
      return {
        ok: false,
        code: aborted ? 'timeout' : 'provider_error',
        message: aborted ? 'AI Gateway timeout' : 'AI Gateway network error',
        retryable: true,
        latencyMs: Date.now() - started,
        provider: this.providerId,
        model,
      }
    }
  }
}

type ChatMessage = {
  content?: unknown
  tool_calls?: Array<{ function?: { name?: string; arguments?: string } } | null>
}

function firstMessage(data: unknown): ChatMessage | null {
  const choices = (data as { choices?: unknown } | null)?.choices
  if (!Array.isArray(choices) || choices.length === 0) return null
  const message = (choices[0] as { message?: unknown } | null)?.message
  return message && typeof message === 'object' ? (message as ChatMessage) : null
}

/**
 * `prompt_tokens` inclui os lidos da cache (`prompt_tokens_details.cached_tokens`); o registo
 * conta a entrada sem cache, por isso subtrai-se. O raciocínio já vem em `completion_tokens`.
 */
export function extractOpenAiUsage(data: unknown): {
  input: number | null
  output: number | null
  cacheRead: number | null
} {
  const u = (data as { usage?: Record<string, unknown> } | null)?.usage
  if (!u) return { input: null, output: null, cacheRead: null }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const prompt = num(u.prompt_tokens)
  const cached = num((u.prompt_tokens_details as Record<string, unknown> | undefined)?.cached_tokens) ?? 0
  return {
    input: prompt == null ? null : Math.max(0, prompt - cached),
    output: num(u.completion_tokens),
    cacheRead: prompt == null ? null : cached,
  }
}
