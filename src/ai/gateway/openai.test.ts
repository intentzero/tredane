/**
 * ADR-0021 passo 6 — adaptador OpenAI, só em avaliação (DEC-271 (2)). Sem rede.
 */
import { describe, expect, it, vi } from 'vitest'
import { AI_MODELS } from '../models'
import { costUsd } from '../../clinic/ai/evals/l2/cost'
import { checkRoleModel } from '../roles'
import type { AiGenerateInput } from '../types'
import { buildAiAdapter } from '../index'
import { AiGatewayOpenAiAdapter, extractOpenAiUsage } from './openai'

/** DEC-285: o gateway real exige medidor e interruptor. */
const guards = { meter: () => {}, gate: async () => ({ allowed: true as const }) }

const LUNA = AI_MODELS.find((m) => m.vendor === 'openai')!.id

function input(extra: Partial<AiGenerateInput> = {}): AiGenerateInput {
  return {
    kind: 'reply',
    context: { contactFirstName: null, stage: null, services: [], messages: [], hasClinicOutbound: false, clinicOutboundCount: 0 },
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: 128,
    timeoutMs: 1_000,
    model: LUNA,
    systemPromptOverride: 'instruções estáveis',
    userContentOverride: 'turno da cliente',
    ...extra,
  }
}

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> }

function fake(response: unknown, status = 200, seen: Seen[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) })
    return new Response(JSON.stringify(response), { status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
}

const TEXT_REPLY = {
  choices: [{ message: { role: 'assistant', content: '{"mensagem":"Temos estacionamento.","notas":""}' } }],
  usage: { prompt_tokens: 1200, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 1024 } },
}

describe('adaptador OpenAI (ADR-0021, passo 6)', () => {
  it('traduz o pedido neutro para as Chat Completions, sem raciocínio e sem campos da Anthropic', async () => {
    const seen: Seen[] = []
    const adapter = new AiGatewayOpenAiAdapter({ accountId: 'acc', gatewayId: 'gw', gatewayToken: 't', fetchImpl: fake(TEXT_REPLY, 200, seen) })
    const schema = { type: 'object', properties: { classe: { type: 'string' } } }
    await adapter.generate(input({ cacheStablePrefix: true, structuredOutput: { name: 'classificar', description: 'd', schema, forced: true } }))
    await adapter.generate(input())
    expect(seen[0]!.url).toBe('https://gateway.ai.cloudflare.com/v1/acc/gw/openai/chat/completions')
    expect(seen[0]!.body).toEqual({
      model: LUNA,
      messages: [
        { role: 'system', content: 'instruções estáveis' },
        { role: 'user', content: 'turno da cliente' },
      ],
      max_completion_tokens: 128,
      reasoning_effort: 'none',
      tools: [{ type: 'function', function: { name: 'classificar', description: 'd', parameters: schema } }],
      tool_choice: { type: 'function', function: { name: 'classificar' } },
    })
    expect(seen[1]!.body).not.toHaveProperty('tools')
    expect(seen[1]!.body).not.toHaveProperty('tool_choice')
    expect(JSON.stringify(seen[0]!.body)).not.toMatch(/cache_control|input_schema|anthropic/)
  })

  it('leva os cabeçalhos de privacidade do gateway e a chave OpenAI só quando há', async () => {
    const seen: Seen[] = []
    const base = { accountId: 'a', gatewayId: 'g', gatewayToken: 't', fetchImpl: fake(TEXT_REPLY, 200, seen) }
    await new AiGatewayOpenAiAdapter(base).generate(input())
    await new AiGatewayOpenAiAdapter({ ...base, openaiApiKey: 'sk-teste', byokAlias: 'staging', openaiByokAlias: 'openai-staging' }).generate(input())
    expect(seen[0]!.headers).toMatchObject({ 'cf-aig-collect-log-payload': 'false', 'cf-aig-skip-cache': 'true', 'cf-aig-authorization': 'Bearer t' })
    expect(seen[0]!.headers).not.toHaveProperty('authorization')
    expect(seen[1]!.headers).toMatchObject({ authorization: 'Bearer sk-teste', 'cf-aig-byok-alias': 'openai-staging' })
  })

  it('lê texto, argumentos da função e uso com a cache fora da entrada', async () => {
    const text = await new AiGatewayOpenAiAdapter({ accountId: 'a', gatewayId: 'g', gatewayToken: 't', fetchImpl: fake(TEXT_REPLY) }).generate(input())
    expect(text).toMatchObject({ ok: true, provider: 'openai', model: LUNA, inputTokens: 176, outputTokens: 40, usage: { cacheReadTokens: 1024, cacheWriteTokens: null } })
    const tool = await new AiGatewayOpenAiAdapter({
      accountId: 'a',
      gatewayId: 'g',
      gatewayToken: 't',
      fetchImpl: fake({
        choices: [{ message: { content: null, tool_calls: [{ type: 'function', function: { name: 'classificar', arguments: '{"classe":"price"}' } }] } }],
        usage: { prompt_tokens: 300, completion_tokens: 12 },
      }),
    }).generate(input())
    expect(tool).toMatchObject({ ok: true, text: '{"classe":"price"}', toolName: 'classificar', inputTokens: 300, usage: { cacheReadTokens: 0 } })
    expect(extractOpenAiUsage({})).toEqual({ input: null, output: null, cacheRead: null })
  })

  it('erros: rate limit repete-se, HTTP 400 não, resposta vazia é inválida, sem modelo não sai', async () => {
    const mk = (resp: unknown, status: number) =>
      new AiGatewayOpenAiAdapter({ accountId: 'a', gatewayId: 'g', gatewayToken: 't', fetchImpl: fake(resp, status) })
    expect(await mk({}, 429).generate(input())).toMatchObject({ ok: false, code: 'rate_limit', retryable: true })
    expect(await mk({}, 400).generate(input())).toMatchObject({ ok: false, code: 'provider_error', httpStatus: 400, retryable: false })
    expect(await mk({ choices: [{ message: { content: '' } }] }, 200).generate(input())).toMatchObject({ ok: false, code: 'invalid_response' })
    const net = vi.fn()
    const noModel = await new AiGatewayOpenAiAdapter({ accountId: 'a', gatewayId: 'g', gatewayToken: 't', fetchImpl: net as unknown as typeof fetch }).generate(input({ model: undefined }))
    expect(noModel).toMatchObject({ ok: false, code: 'provider_error' })
    expect(net).not.toHaveBeenCalled()
  })

  it('custo de avaliação (eval-rates), com a cache à taxa de leitura', () => {
    expect(costUsd({ model: LUNA, inputTokens: 176, outputTokens: 40, cacheReadTokens: 1024 })).toBeCloseTo(
      (176 * 0.1 + 40 * 0.5 + 1024 * 0.01) / 1_000_000,
      12,
    )
  })
})

describe('OpenAI só em avaliação (DEC-271 (2) e (6))', () => {
  it('nenhum modelo da OpenAI no registo pode servir produção', () => {
    const openai = AI_MODELS.filter((m) => m.vendor === 'openai')
    expect(openai.length).toBeGreaterThan(0)
    for (const m of openai) expect(m.status, m.id).toBe('avaliacao')
  })

  it('os papéis de produção recusam-no; as avaliações aceitam-no', () => {
    expect(checkRoleModel('redator', LUNA, { allowEvaluation: false })).toMatchObject({ reason: 'so_avaliacao' })
    expect(checkRoleModel('classificador', LUNA, { allowEvaluation: true })).toBeNull()
  })

  it('o adaptador de produção recusa-o sem rede; o das avaliações envia-o à OpenAI', async () => {
    const seen: Seen[] = []
    const gateway = { accountId: 'a', gatewayId: 'g', gatewayToken: 't', fetchImpl: fake(TEXT_REPLY, 200, seen) }
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const prod = await buildAiAdapter({ mode: 'gateway', gateway, ...guards }).generate(input())
    expect(prod).toMatchObject({ ok: false, message: 'Modelo só de avaliação (DEC-271)' })
    expect(seen).toHaveLength(0)
    const evalRun = await buildAiAdapter({ mode: 'gateway', gateway, allowEvaluationModels: true, ...guards }).generate(input())
    expect(evalRun).toMatchObject({ ok: true, provider: 'openai' })
    expect(seen[0]!.url).toContain('/openai/chat/completions')
    vi.restoreAllMocks()
  })
})
