/**
 * ADR-0021 passo 4 — o pedido ao modelo é neutro; só os adaptadores falam a língua do fornecedor.
 * Os corpos por papel, byte a byte, estão em `request-body.golden.test.ts`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AiProviderAdapter } from '../contract'
import type { AiGenerateInput, AiGenerateResult } from '../types'
import { AiGatewayAnthropicAdapter } from './anthropic'
import { VendorRouterAdapter } from './vendor-router'
import { AI_MODELS } from '../models'

const SRC = resolve(__dirname, '../..')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

function input(extra: Partial<AiGenerateInput> = {}): AiGenerateInput {
  return {
    kind: 'reply',
    context: {
      contactFirstName: null,
      stage: null,
      services: [],
      messages: [],
      hasClinicOutbound: false,
      clinicOutboundCount: 0,
    },
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: 64,
    timeoutMs: 1_000,
    systemPromptOverride: 'estável',
    userContentOverride: 'turno',
    ...extra,
  }
}

function capture(bodies: Array<Record<string, unknown>>): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
    return new Response(
      JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as unknown as typeof fetch
}

describe('pedido neutro (ADR-0021, passo 4)', () => {
  it('nenhum ficheiro fora de src/ai/gateway/ escreve campos ou cabeçalhos do fornecedor', () => {
    const wire = /\binput_schema\s*:|\btool_choice\b|\bcache_control\b|['"]anthropic-version['"]|['"]cf-aig-[a-z-]+['"]/
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/')
      if (rel.startsWith('ai/gateway/')) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const code = line.trim()
          if (code.startsWith('*') || code.startsWith('//') || code.startsWith('/*')) return
          if (wire.test(code)) offenders.push(`${rel}:${i + 1}`)
        })
    }
    expect(offenders).toEqual([])
  })

  it('só o painel usa o prompt da assistente: os outros papéis trazem o seu system', () => {
    // 1.ª corrida live (11/12/2026): o juiz e a cliente simulada iam com o prompt do painel e
    // respondiam como a clínica. Um papel sem prompt próprio é o mesmo defeito.
    const panelRoles = new Set(['sugestao_painel', 'resumo'])
    const missing: string[] = []
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/')
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/\.generate\(\{/g)) {
        const start = m.index ?? 0
        const end = text.indexOf('\n  })', start)
        const body = text.slice(start, end === -1 ? undefined : end)
        const role = /\bcall:\s*\{\s*role:\s*'([a-z_]+)'/.exec(body)?.[1]
        if (role && !panelRoles.has(role) && !/\bsystemPromptOverride\s*:/.test(body)) {
          missing.push(`${rel}:${text.slice(0, start).split('\n').length} (${role})`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it('saída estruturada vira ferramenta; só a forçada leva tool_choice', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const adapter = new AiGatewayAnthropicAdapter({ accountId: 'a', gatewayId: 'g', gatewayToken: 't', fetchImpl: capture(bodies) })
    const schema = { type: 'object', properties: {} }
    await adapter.generate(input({ model: 'claude-haiku-5-5', structuredOutput: { name: 'x', description: 'd', schema, forced: true } }))
    await adapter.generate(input({ model: 'claude-haiku-5-5', structuredOutput: { name: 'x', description: 'd', schema, forced: false } }))
    expect(bodies[0]!.tools).toEqual([{ name: 'x', description: 'd', input_schema: schema }])
    expect(bodies[0]!.tool_choice).toEqual({ type: 'tool', name: 'x' })
    expect(bodies[1]!).not.toHaveProperty('tool_choice')
    // Sem cacheStablePrefix: system em texto simples.
    expect(bodies[0]!.system).toBe('estável')
  })

  it('o roteador escolhe o adaptador pelo fornecedor do registo e recusa modelo fora dele sem rede', async () => {
    const ok: AiGenerateResult = { ok: true, text: 'ok', provider: 'anthropic', model: 'm', latencyMs: 1, inputTokens: 1, outputTokens: 1 }
    const anthropic: AiProviderAdapter = {
      providerId: 'anthropic',
      mode: 'gateway',
      generate: vi.fn().mockResolvedValue(ok),
      lastInspection: () => null,
    }
    const router = new VendorRouterAdapter({ anthropic }, 'anthropic')
    expect(await router.generate(input({ model: 'claude-sonnet-5-5' }))).toBe(ok)
    expect(await router.generate(input())).toBe(ok)
    const refused = await router.generate(input({ model: 'gpt-qualquer' }))
    expect(refused).toMatchObject({ ok: false, code: 'provider_error', retryable: false, model: 'gpt-qualquer' })
    expect(anthropic.generate).toHaveBeenCalledTimes(2)
  })

  it('saída forçada num modelo sem essa capacidade não sai, venha de que papel vier', async () => {
    const generate = vi.fn()
    const router = new VendorRouterAdapter(
      { anthropic: { providerId: 'anthropic', mode: 'gateway', generate, lastInspection: () => null } },
      'anthropic',
    )
    const forced = { name: 'f', description: 'd', schema: { type: 'object' }, forced: true }
    const noForced = AI_MODELS.filter((m) => !m.capabilities.forcedToolChoice)
    expect(noForced.length).toBeGreaterThan(0)
    for (const m of noForced) {
      expect(await router.generate(input({ model: m.id, structuredOutput: forced })), m.id).toMatchObject({
        ok: false,
        message: 'Modelo sem saída forçada (src/ai/models.ts)',
      })
      await router.generate(input({ model: m.id, structuredOutput: { ...forced, forced: false } }))
    }
    expect(generate).toHaveBeenCalledTimes(noForced.length)
  })
})
