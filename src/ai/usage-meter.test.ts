/**
 * DEC-269 (passo 1) — uso do modelo por clínica: leitura dos tokens de cache,
 * medidor do adaptador, gravação no D1 central, rota do superadmin e purga.
 */
import { describe, expect, it } from 'vitest'
import { AiGatewayAnthropicAdapter, extractUsage } from './gateway/anthropic'
import { MeteredAiAdapter, usageOf, type AiUsageEvent } from './usage-meter'
import {
  D1AiUsageRecorder,
  aiUsageMonthBounds,
  insertAiUsageEvent,
  sumAiUsageByTenant,
} from './usage-store'
import { buildAiAdapter, GatedAiAdapter, UnguardedAiAdapter } from './index'
import { SimulatedAiAdapter } from './simulated/adapter'
import type { AiProviderAdapter } from './contract'
import type { AiGenerateInput, AiGenerateResult } from './types'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createApp } from '../worker/app'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { createControllableClock } from '../db/clock'
import { deleteAllPushSubscriptionsForTenant } from '../retention/d1-purge'
import { zonedCivilToUtc } from '../clinic/scheduling/timezone'

function input(over: Partial<AiGenerateInput> = {}): AiGenerateInput {
  return {
    kind: 'reply',
    context: {
      contactFirstName: 'Cliente',
      stage: null,
      services: [],
      messages: [{ direction: 'inbound', body: 'Quanto custa?' }],
      hasClinicOutbound: true,
      clinicOutboundCount: 1,
    },
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: 64,
    timeoutMs: 1_000,
    ...over,
  }
}

function gatewayReturning(body: unknown, status = 200): AiGatewayAnthropicAdapter {
  return new AiGatewayAnthropicAdapter({
    accountId: 'account',
    gatewayId: 'gateway',
    gatewayToken: 'token-de-teste',
    fetchImpl: async () =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  })
}

class FixedAdapter implements AiProviderAdapter {
  readonly providerId = 'fixed'
  readonly mode = 'gateway' as const
  constructor(private readonly result: AiGenerateResult) {}
  async generate(): Promise<AiGenerateResult> {
    return this.result
  }
  lastInspection() {
    return null
  }
}

const FULL_USAGE = {
  input_tokens: 120,
  output_tokens: 40,
  cache_creation_input_tokens: 900,
  cache_read_input_tokens: 3_000,
}

describe('extractUsage (DEC-269)', () => {
  it('lê entrada, saída, escrita e leitura de cache em campos separados', () => {
    expect(extractUsage({ usage: FULL_USAGE })).toEqual({
      inputTokens: 120,
      outputTokens: 40,
      cacheWriteTokens: 900,
      cacheReadTokens: 3_000,
    })
  })

  it('campo ausente ou inválido fica null, nunca zero inventado', () => {
    expect(extractUsage({ usage: { input_tokens: 5, output_tokens: 'x' } })).toEqual({
      inputTokens: 5,
      outputTokens: null,
      cacheWriteTokens: null,
      cacheReadTokens: null,
    })
    expect(extractUsage({})).toBeNull()
    expect(extractUsage(null)).toBeNull()
  })

  it('o adaptador devolve o uso completo no sucesso e no invalid_response', async () => {
    const ok = await gatewayReturning({ content: [{ type: 'text', text: 'Oi' }], usage: FULL_USAGE }).generate(input())
    expect(ok.ok).toBe(true)
    expect(ok.usage).toEqual({ inputTokens: 120, outputTokens: 40, cacheWriteTokens: 900, cacheReadTokens: 3_000 })
    if (ok.ok) expect(ok.inputTokens).toBe(120)

    const empty = await gatewayReturning({ content: [], usage: FULL_USAGE }).generate(input())
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.code).toBe('invalid_response')
    expect(empty.usage?.cacheReadTokens).toBe(3_000)
  })
})

describe('MeteredAiAdapter (DEC-269)', () => {
  const run = async (result: AiGenerateResult, req: AiGenerateInput = input()) => {
    const events: AiUsageEvent[] = []
    let n = 0
    const metered = new MeteredAiAdapter(new FixedAdapter(result), (e) => events.push(e), {
      now: () => 1_000,
      newId: () => `call_${++n}`,
    })
    const out = await metered.generate(req)
    return { out, events }
  }

  it('regista uma chamada com modelo, propósito e os quatro contadores', async () => {
    const { out, events } = await run(
      {
        ok: true,
        text: 'x',
        provider: 'p',
        model: 'claude-haiku-5-5',
        latencyMs: 1,
        inputTokens: 120,
        outputTokens: 40,
        usage: { inputTokens: 120, outputTokens: 40, cacheWriteTokens: 900, cacheReadTokens: 3_000 },
      },
      input({ profile: 'exception' }),
    )
    expect(out.ok).toBe(true)
    expect(events).toEqual([
      {
        callId: 'call_1',
        occurredAt: 1_000,
        model: 'claude-haiku-5-5',
        purpose: 'exception',
        role: null,
        ok: true,
        inputTokens: 120,
        outputTokens: 40,
        cacheWriteTokens: 900,
        cacheReadTokens: 3_000,
      },
    ])
  })

  it('sem perfil, o propósito é o kind', async () => {
    const { events } = await run(
      { ok: true, text: 'x', provider: 'p', model: 'm', latencyMs: 1, inputTokens: 3, outputTokens: 4 },
      input({ kind: 'summary' }),
    )
    expect(events[0]?.purpose).toBe('summary')
    expect(events[0]?.cacheReadTokens).toBeNull()
  })

  it('falha cobrada conta; falha sem resposta do provedor não conta', async () => {
    const charged = await run({
      ok: false,
      code: 'invalid_response',
      message: 'm',
      retryable: false,
      latencyMs: 1,
      provider: 'p',
      model: 'm',
      usage: { inputTokens: 50, outputTokens: 0, cacheWriteTokens: null, cacheReadTokens: null },
    })
    expect(charged.events).toHaveLength(1)
    expect(charged.events[0]?.ok).toBe(false)

    const timeout = await run({
      ok: false,
      code: 'timeout',
      message: 'm',
      retryable: true,
      latencyMs: 1,
      provider: 'p',
      model: 'm',
    })
    expect(timeout.events).toHaveLength(0)
  })

  it('um sink que falha não parte a chamada ao modelo', async () => {
    const metered = new MeteredAiAdapter(
      new FixedAdapter({ ok: true, text: 'x', provider: 'p', model: 'm', latencyMs: 1, inputTokens: 1, outputTokens: 1 }),
      () => {
        throw new Error('D1 em baixo')
      },
    )
    const out = await metered.generate(input())
    expect(out.ok).toBe(true)
  })

  it('usageOf ignora resultados sem nenhum token', () => {
    expect(
      usageOf({ ok: true, text: 'x', provider: 'p', model: 'm', latencyMs: 1, inputTokens: 0, outputTokens: null }),
    ).toBeNull()
  })
})

describe('buildAiAdapter com medidor (DEC-269)', () => {
  const gateway = { accountId: 'a', gatewayId: 'g', gatewayToken: 't' }
  const meter = () => {}

  it('o gateway real só sai medido e com interruptor (DEC-285)', () => {
    const gate = async () => ({ allowed: true as const })
    expect(buildAiAdapter({ mode: 'gateway', gateway, meter, gate })).toBeInstanceOf(GatedAiAdapter)
    expect(buildAiAdapter({ mode: 'gateway', gateway, meter })).toBeInstanceOf(UnguardedAiAdapter)
    expect(buildAiAdapter({ mode: 'gateway', gateway, gate })).toBeInstanceOf(UnguardedAiAdapter)
    expect(buildAiAdapter({ mode: 'gateway', gateway })).toBeInstanceOf(UnguardedAiAdapter)
  })

  it('não mede o simulado nem o override de testes', () => {
    expect(buildAiAdapter({ mode: 'synthetic', meter })).toBeInstanceOf(SimulatedAiAdapter)
    expect(buildAiAdapter({ mode: 'gateway', meter })).toBeInstanceOf(SimulatedAiAdapter)
    const override = new FixedAdapter({ ok: true, text: '', provider: 'p', model: 'm', latencyMs: 0, inputTokens: 0, outputTokens: 0 })
    expect(buildAiAdapter({ mode: 'gateway', gateway, meter, override })).toBe(override)
  })
})

const event = (over: Partial<AiUsageEvent> = {}): AiUsageEvent => ({
  callId: 'call_a',
  occurredAt: 0,
  model: 'claude-haiku-5-5',
  purpose: 'exception',
  role: null,
  ok: true,
  inputTokens: 100,
  outputTokens: 20,
  cacheWriteTokens: 0,
  cacheReadTokens: 500,
  ...over,
})

const NOV_START = zonedCivilToUtc('America/Sao_Paulo', 2026, 11, 1, 0, 0, 0)
const DEC_START = zonedCivilToUtc('America/Sao_Paulo', 2026, 12, 1, 0, 0, 0)

describe('razão de uso no D1 (DEC-269)', () => {
  it('soma por clínica e modelo dentro do mês; a mesma chamada gravada duas vezes conta uma', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      const inNov = NOV_START + 3_600_000
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', event({ callId: 'c1', occurredAt: inNov }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'worker_queue', event({ callId: 'c1', occurredAt: inNov }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'clinic_do', event({ callId: 'c2', occurredAt: inNov, cacheReadTokens: null }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'clinic_do', event({ callId: 'c3', occurredAt: inNov, model: 'claude-sonnet-5-5', purpose: 'reply' }))
      // Fora do mês: 1 ms antes do início e no início de dezembro.
      await insertAiUsageEvent(db, 'clinic-demo-a', 'clinic_do', event({ callId: 'c4', occurredAt: NOV_START - 1 }))
      await insertAiUsageEvent(db, 'clinic-demo-a', 'clinic_do', event({ callId: 'c5', occurredAt: DEC_START }))

      const rows = await sumAiUsageByTenant(db, NOV_START, DEC_START)
      expect(rows).toEqual([
        { tenantId: 'clinic-demo-a', model: 'claude-haiku-5-5', calls: 2, inputTokens: 200, outputTokens: 40, cacheWriteTokens: 0, cacheReadTokens: 500 },
        { tenantId: 'clinic-demo-a', model: 'claude-sonnet-5-5', calls: 1, inputTokens: 100, outputTokens: 20, cacheWriteTokens: 0, cacheReadTokens: 500 },
      ])
    } finally {
      boot.close()
    }
  })

  it('o recorder grava pelo sink e o flush espera as escritas; erro de escrita não propaga', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      const rec = new D1AiUsageRecorder(db, 'clinic-demo-a', 'worker_queue')
      rec.sink(event({ callId: 'r1', occurredAt: NOV_START + 1 }))
      rec.sink(event({ callId: 'r2', occurredAt: NOV_START + 2 }))
      await rec.flush()
      expect((await sumAiUsageByTenant(db, NOV_START, DEC_START))[0]?.calls).toBe(2)

      const broken = new D1AiUsageRecorder(
        { run: async () => { throw new Error('D1 em baixo') }, get: async () => undefined, all: async () => [] },
        'clinic-demo-a',
        'clinic_do',
      )
      broken.sink(event())
      await expect(broken.flush()).resolves.toBeUndefined()
    } finally {
      boot.close()
    }
  })

  it('a purga da clínica apaga o uso dela e só o dela', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      await insertAiUsageEvent(db, 'clinic-demo-a', 'clinic_do', event({ callId: 'p1', occurredAt: NOV_START + 1 }))
      await insertAiUsageEvent(db, 'clinic-demo-b', 'clinic_do', event({ callId: 'p2', occurredAt: NOV_START + 1 }))
      await deleteAllPushSubscriptionsForTenant(boot.db, 'clinic-demo-a')
      const rows = await sumAiUsageByTenant(db, NOV_START, DEC_START)
      expect(rows.map((r) => r.tenantId)).toEqual(['clinic-demo-b'])
    } finally {
      boot.close()
    }
  })

  it('aiUsageMonthBounds aceita só YYYY-MM e vira o ano em dezembro', () => {
    const toUtc = (y: number, m: number, d: number) => zonedCivilToUtc('America/Sao_Paulo', y, m, d, 0, 0, 0)
    expect(aiUsageMonthBounds('2026-11', toUtc)).toEqual({ fromMs: NOV_START, toMs: DEC_START })
    expect(aiUsageMonthBounds('2026-12', toUtc)?.toMs).toBe(toUtc(2027, 1, 1))
    expect(aiUsageMonthBounds('2026-13', toUtc)).toBeNull()
    expect(aiUsageMonthBounds('novembro', toUtc)).toBeNull()
  })
})

describe('GET /api/platform/ai-usage (DEC-269)', () => {
  const SUPER = 'user_synth_superadmin'
  const NOW = DEC_START + 10 * 86_400_000

  function testApp() {
    const boot = bootAdminDb()
    const clock = createControllableClock(NOW)
    const services: AuthServices = {
      sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
      authority: createSyntheticAuthorityReader(),
      adminDb: asyncFromSync(boot.db),
    }
    const app = createApp({ authServicesFactory: () => services, syncAdminDbFactory: () => boot.db, clockFactory: () => clock })
    const call = (user: string, path: string) =>
      app.request(`http://localhost${path}`, { headers: { Authorization: synthAuthHeader(user) } })
    return { boot, call, db: asyncFromSync(boot.db) }
  }

  it('devolve só quantidades por clínica e modelo, e diz se o mês fechou', async () => {
    const t = testApp()
    try {
      await insertAiUsageEvent(t.db, 'clinic-demo-a', 'clinic_do', event({ callId: 'h1', occurredAt: NOV_START + 5 }))
      const res = await t.call(SUPER, '/api/platform/ai-usage?month=2026-11')
      expect(res.status).toBe(200)
      const body = (await res.json()) as { month: string; closed: boolean; rows: unknown[]; clinicalAccess: boolean }
      expect(body.month).toBe('2026-11')
      expect(body.closed).toBe(true)
      expect(body.clinicalAccess).toBe(false)
      expect(body.rows).toEqual([
        { tenantId: 'clinic-demo-a', model: 'claude-haiku-5-5', calls: 1, inputTokens: 100, outputTokens: 20, cacheWriteTokens: 0, cacheReadTokens: 500 },
      ])

      const current = (await (await t.call(SUPER, '/api/platform/ai-usage')).json()) as { month: string; closed: boolean }
      expect(current).toMatchObject({ month: '2026-12', closed: false })

      expect((await t.call(SUPER, '/api/platform/ai-usage?month=2026-13')).status).toBe(400)
    } finally {
      t.boot.close()
    }
  })

  it('quem não é superadmin não vê a rota', async () => {
    const t = testApp()
    try {
      const res = await t.call('user_synth_owner_a', '/api/platform/ai-usage?month=2026-11')
      expect([403, 404]).toContain(res.status)
    } finally {
      t.boot.close()
    }
  })
})
