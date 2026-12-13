import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CallLoggingAdapter, buildAiCallEvent, type AiCallEvent } from './call-log'
import type { AiProviderAdapter } from './contract'
import { buildAiAdapter } from './index'
import { GatedAiAdapter } from './switch'
import { MeteredAiAdapter, type AiUsageEvent } from './usage-meter'
import type { AiGate } from './switch'
import { SimulatedAiAdapter } from './simulated/adapter'
import type { AiGenerateInput, AiGenerateResult } from './types'

const SRC = resolve(__dirname, '..')
const REPORT = resolve(SRC, '../scripts/ai-call-report.mjs')
const SECRET_TEXT = 'Texto da cliente que nunca vai ao log'

function input(extra: Partial<AiGenerateInput> = {}): AiGenerateInput {
  return {
    kind: 'reply',
    context: {
      contactFirstName: 'Ana',
      stage: null,
      services: [],
      messages: [{ direction: 'inbound', body: SECRET_TEXT }],
      hasClinicOutbound: false,
      clinicOutboundCount: 0,
    },
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: 64,
    timeoutMs: 1_000,
    userContentOverride: SECRET_TEXT,
    call: { role: 'redator', tenantId: 'tnt_1', conversationId: 'cnv_1', messageId: 'msg_1', jobId: 'job_1' },
    ...extra,
  }
}

const OK: AiGenerateResult = {
  ok: true,
  text: SECRET_TEXT,
  provider: 'anthropic',
  model: 'claude-haiku-5-5',
  latencyMs: 820,
  inputTokens: 1_000,
  outputTokens: 100,
  usage: { inputTokens: 1_000, outputTokens: 100, cacheReadTokens: 2_000, cacheWriteTokens: 0 },
}

function fixed(result: AiGenerateResult): AiProviderAdapter {
  return {
    providerId: 'anthropic',
    mode: 'gateway',
    generate: async () => result,
    lastInspection: () => null,
  }
}

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

describe('evento ai.call (ADR-0021, passo 3)', () => {
  it('leva papel, ids e tokens com cache, sem texto nem custo (o custo é do D1, DEC-269)', () => {
    const event = buildAiCallEvent('gateway', input(), OK, 1)
    expect(event).toMatchObject({
      event: 'ai.call',
      role: 'redator',
      tenantId: 'tnt_1',
      conversationId: 'cnv_1',
      messageId: 'msg_1',
      jobId: 'job_1',
      model: 'claude-haiku-5-5',
      ok: true,
      code: 'ok',
      latencyMs: 820,
      cacheReadTokens: 2_000,
    })
    expect(event).not.toHaveProperty('costUsd')
    const json = JSON.stringify(event)
    expect(json).not.toContain(SECRET_TEXT)
    expect(json).not.toContain('Ana')
  })

  it('falha: código e estado HTTP, sem tokens', () => {
    const event = buildAiCallEvent('gateway', input(), {
      ok: false,
      code: 'provider_error',
      message: 'AI Gateway HTTP 400',
      httpStatus: 400,
      retryable: false,
      latencyMs: 90,
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
    })
    expect(event).toMatchObject({ ok: false, code: 'provider_error', httpStatus: 400, inputTokens: null })
  })

  it('modelo fora do registo ou papel em falta não rebentam o registo', () => {
    const event = buildAiCallEvent('gateway', input({ call: undefined }), { ...OK, model: 'outro-modelo' })
    expect(event.role).toBe('desconhecido')
    expect(event.model).toBe('outro-modelo')
  })

  it('o adaptador emite um evento por chamada e devolve o resultado intacto', async () => {
    const events: AiCallEvent[] = []
    const adapter = new CallLoggingAdapter(fixed(OK), (e) => events.push(e))
    expect(await adapter.generate(input())).toBe(OK)
    expect(events).toHaveLength(1)

    const broken = new CallLoggingAdapter(fixed(OK), () => {
      throw new Error('log em baixo')
    })
    expect(await broken.generate(input())).toBe(OK)
  })

  it('só o gateway emite, por baixo do medidor e do interruptor (DEC-285)', () => {
    const gateway = buildAiAdapter({
      mode: 'gateway',
      gateway: { accountId: 'a', gatewayId: 'g', gatewayToken: 't' },
      meter: () => {},
      gate: async () => ({ allowed: true }) as Awaited<ReturnType<AiGate>>,
    })
    expect(gateway).toBeInstanceOf(GatedAiAdapter)
    expect(buildAiAdapter({ mode: 'synthetic' })).toBeInstanceOf(SimulatedAiAdapter)
  })

  it('o medidor grava o papel do pedido (DEC-271 revista: custo por papel no D1)', async () => {
    const usage: AiUsageEvent[] = []
    const lines: AiCallEvent[] = []
    const chain = new MeteredAiAdapter(new CallLoggingAdapter(fixed(OK), (e) => lines.push(e)), (e) => usage.push(e))
    await chain.generate(input())
    await chain.generate(input({ call: undefined }))
    expect(usage.map((u) => u.role)).toEqual(['redator', null])
    expect(lines.map((l) => l.role)).toEqual(['redator', 'desconhecido'])
  })

  it('todo pedido ao modelo em src/ diz o papel', () => {
    // Adaptadores que só repassam o pedido de outro não contam.
    const passThrough = new Set([
      'ai/call-log.ts',
      'clinic/ai/evals/l2/tracking-adapter.ts',
      'clinic/ai/evals/dialogs/p0-cases.ts',
    ])
    const missing: string[] = []
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/')
      if (passThrough.has(rel)) continue
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/\.generate\(\{/g)) {
        const start = m.index ?? 0
        const end = text.indexOf('\n  })', start)
        const body = text.slice(start, end === -1 ? undefined : end)
        if (!/\bcall:\s*\{\s*role:/.test(body)) {
          missing.push(`${rel}:${text.slice(0, start).split('\n').length}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})

describe('relatório ai.call (npm run report:ai-call)', () => {
  const rows = [
    { event: 'ai.call', role: 'classificador', model: 'claude-haiku-5-5', tenantId: 't1', mode: 'gateway', ok: true, code: 'ok', latencyMs: 100, inputTokens: 10, outputTokens: 2, messageId: 'm1' },
    { event: 'ai.call', role: 'redator', model: 'claude-haiku-5-5', tenantId: 't1', mode: 'gateway', ok: true, code: 'ok', latencyMs: 300, inputTokens: 20, outputTokens: 5, messageId: 'm1' },
    { event: 'ai.call', role: 'redator', model: 'claude-haiku-5-5', tenantId: 't2', mode: 'gateway', ok: false, code: 'timeout', latencyMs: 25_000, inputTokens: null, outputTokens: null, messageId: 'm2' },
    { event: 'ai.intent_llm', outcome: 'cta' },
  ]

  it('soma por papel, modelo e clínica, com falhas, turnos e percentis, sem custo', async () => {
    const mod = (await import(REPORT)) as {
      summarizeAiCalls: (r: unknown[]) => {
        total: { calls: number; turns: number } & Record<string, unknown>
        byRole: Record<string, { calls: number; failures: Record<string, number>; latencyP95Ms: number }>
        byTenant: Record<string, { calls: number }>
      }
    }
    const s = mod.summarizeAiCalls(rows)
    expect(s.total.calls).toBe(3)
    expect(s.total).not.toHaveProperty('costUsd')
    expect(s.total.turns).toBe(2)
    expect(s.byRole.redator!.calls).toBe(2)
    expect(s.byRole.redator!.failures).toEqual({ timeout: 1 })
    expect(s.byRole.redator!.latencyP95Ms).toBe(25_000)
    expect(s.byTenant.t1!.calls).toBe(2)
  })

  it('lê NDJSON de um ficheiro e imprime o resumo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-call-'))
    const file = join(dir, 'eventos.ndjson')
    writeFileSync(file, [...rows.map((r) => JSON.stringify(r)), 'linha que não é json'].join('\n'))
    const run = spawnSync(process.execPath, [REPORT, file], { encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('ai.call: 3 chamadas')
    expect(run.stdout).toContain('classificador: 1 chamadas')
    expect(run.stdout).toContain('falhas timeout=1')
  })
})
