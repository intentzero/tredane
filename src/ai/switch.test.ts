/**
 * DEC-285 (Proposto, fase 1) — interruptor de emergência do modelo.
 *
 * A prova é da classe, não de um caso: para qualquer combinação de medidor e porta, e para
 * qualquer nível da plataforma e da clínica, o provedor só é chamado quando a chamada é medida,
 * tem porta e os dois níveis estão ligados.
 */
import { describe, expect, it } from 'vitest'
import { buildAiAdapter } from './index'
import {
  AI_SWITCH_CACHE_MS,
  AI_SWITCH_PLATFORM_SCOPE,
  AiSwitchCache,
  AiSwitchInputError,
  GatedAiAdapter,
  listAiSwitches,
  readAiGateDecision,
  setAiSwitch,
  validateAiSwitchInput,
  type AiSwitchLevel,
} from './switch'
import type { AiProviderAdapter } from './contract'
import type { AiGenerateInput, AiGenerateResult } from './types'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync, type AsyncAdminDb } from '../db/admin/async-store'
import { costLedgerDeletes } from '../costs/archive'
import { createApp } from '../worker/app'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { createControllableClock } from '../db/clock'

const TENANT_A = 'clinic-demo-a'
const TENANT_B = 'clinic-demo-b'
const ACTOR = 'user_synth_superadmin'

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

class CountingAdapter implements AiProviderAdapter {
  readonly providerId = 'p'
  readonly mode = 'gateway' as const
  calls = 0
  lastInspection() {
    return null
  }
  async generate(): Promise<AiGenerateResult> {
    this.calls += 1
    return { ok: true, text: 'oi', provider: 'p', model: 'm', latencyMs: 1, inputTokens: 1, outputTokens: 1 }
  }
}

let seq = 0
const set = (db: AsyncAdminDb, scope: string, level: AiSwitchLevel, nowMs = 1_000) =>
  setAiSwitch(db, {
    scope,
    level,
    reason: level === 'off' ? 'pico de gasto' : null,
    actorClerkUserId: ACTOR,
    nowMs,
    newId: () => `audit_${++seq}`,
  })

describe('nível efetivo (DEC-285)', () => {
  it('sem linha fica ligado; vale o mais restritivo entre a plataforma e a clínica', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      const levels: AiSwitchLevel[] = ['on', 'off']
      expect(await readAiGateDecision(db, TENANT_A)).toEqual({ allowed: true })
      for (const platform of levels) {
        for (const tenant of levels) {
          await set(db, AI_SWITCH_PLATFORM_SCOPE, platform)
          await set(db, TENANT_A, tenant)
          const a = await readAiGateDecision(db, TENANT_A)
          expect(a.allowed, `plataforma ${platform}, clínica ${tenant}`).toBe(platform === 'on' && tenant === 'on')
          if (!a.allowed) expect(a.scope).toBe(platform === 'off' ? 'platform' : 'tenant')
          // A linha de uma clínica nunca toca outra.
          expect((await readAiGateDecision(db, TENANT_B)).allowed).toBe(platform === 'on')
        }
      }
    } finally {
      boot.close()
    }
  })

  it('gravar o mesmo nível não muda nem audita; a mudança fica na auditoria com o motivo', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      expect((await set(db, AI_SWITCH_PLATFORM_SCOPE, 'on')).changed).toBe(false)
      expect((await set(db, AI_SWITCH_PLATFORM_SCOPE, 'off')).changed).toBe(true)
      expect((await set(db, AI_SWITCH_PLATFORM_SCOPE, 'off')).changed).toBe(false)
      expect((await set(db, TENANT_A, 'off')).changed).toBe(true)
      const audits = await db.all<{ tenant_id: string | null; object_id: string; metadata_json: string }>(
        `SELECT tenant_id, object_id, metadata_json FROM central_audit_events WHERE action = 'ai_switch.set' ORDER BY object_id`,
      )
      expect(audits.map((a) => [a.tenant_id, a.object_id, JSON.parse(a.metadata_json)])).toEqual([
        [TENANT_A, TENANT_A, { before: 'on', after: 'off', reason: 'pico de gasto' }],
        [null, 'platform', { before: 'on', after: 'off', reason: 'pico de gasto' }],
      ])
      expect((await listAiSwitches(db)).map((r) => [r.scope, r.level])).toEqual([
        [TENANT_A, 'off'],
        ['platform', 'off'],
      ])
    } finally {
      boot.close()
    }
  })

  it('a purga da clínica apaga a linha dela e deixa a da plataforma', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      await set(db, AI_SWITCH_PLATFORM_SCOPE, 'off')
      await set(db, TENANT_A, 'off')
      for (const st of costLedgerDeletes(TENANT_A)) await db.run(st.sql, ...st.params)
      expect((await listAiSwitches(db)).map((r) => r.scope)).toEqual(['platform'])
    } finally {
      boot.close()
    }
  })

  it('desligar pede motivo; nível fora da lista e motivo longo são recusados', () => {
    expect(validateAiSwitchInput({ level: 'off', reason: '  pico  ' })).toEqual({ level: 'off', reason: 'pico' })
    expect(validateAiSwitchInput({ level: 'on' })).toEqual({ level: 'on', reason: null })
    for (const body of [null, {}, { level: 'pause' }, { level: 'off' }, { level: 'off', reason: ' ' }, { level: 'on', reason: 3 }, { level: 'off', reason: 'x'.repeat(201) }]) {
      expect(() => validateAiSwitchInput(body), JSON.stringify(body)).toThrow(AiSwitchInputError)
    }
  })
})

describe('cache por isolate (DEC-285)', () => {
  it('a mudança vale, no máximo, AI_SWITCH_CACHE_MS depois', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      let now = 0
      const cache = new AiSwitchCache(db, { now: () => now })
      expect((await cache.decide(TENANT_A)).allowed).toBe(true)
      await set(db, AI_SWITCH_PLATFORM_SCOPE, 'off')
      now = AI_SWITCH_CACHE_MS - 1
      expect((await cache.decide(TENANT_A)).allowed).toBe(true)
      now = AI_SWITCH_CACHE_MS
      expect((await cache.decide(TENANT_A)).allowed).toBe(false)
      // Uma clínica que este isolate ainda não leu vê o nível novo de imediato.
      expect((await cache.decide(TENANT_B)).allowed).toBe(false)
    } finally {
      boot.close()
    }
  })

  it('falha de leitura mantém o último nível conhecido; sem nenhum, segue ligado', async () => {
    let fail = false
    let level: 'on' | 'off' = 'off'
    const db = {
      all: async () => {
        if (fail) throw new Error('D1 fora')
        return [{ scope: AI_SWITCH_PLATFORM_SCOPE, level }]
      },
    } as unknown as AsyncAdminDb
    let now = 0
    const cache = new AiSwitchCache(db, { now: () => now })
    expect((await cache.decide(TENANT_A)).allowed).toBe(false)
    fail = true
    level = 'on'
    now = AI_SWITCH_CACHE_MS * 10
    expect((await cache.decide(TENANT_A)).allowed).toBe(false)
    expect((await new AiSwitchCache(db).decide(TENANT_A)).allowed).toBe(true)
  })
})

describe('adaptador com porta (DEC-285)', () => {
  it('desligado, o provedor não é chamado e a falha é switched_off sem nova tentativa', async () => {
    const inner = new CountingAdapter()
    let allowed = false
    const gated = new GatedAiAdapter(inner, async () => (allowed ? { allowed: true } : { allowed: false, scope: 'platform' }))
    const res = await gated.generate(input({ model: 'claude-haiku-5-5' }))
    expect(res).toMatchObject({ ok: false, code: 'switched_off', retryable: false, model: 'claude-haiku-5-5' })
    expect(inner.calls).toBe(0)
    allowed = true
    expect((await gated.generate(input())).ok).toBe(true)
    expect(inner.calls).toBe(1)
  })

  it('matriz: o gateway real só chama o provedor medido, com porta e com os dois níveis ligados', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      const levels: AiSwitchLevel[] = ['on', 'off']
      for (const withMeter of [true, false]) {
        for (const withGate of [true, false]) {
          for (const platform of levels) {
            for (const tenant of levels) {
              await set(db, AI_SWITCH_PLATFORM_SCOPE, platform)
              await set(db, TENANT_A, tenant)
              let fetches = 0
              let metered = 0
              const adapter = buildAiAdapter({
                mode: 'gateway',
                gateway: {
                  accountId: 'account',
                  gatewayId: 'gateway',
                  gatewayToken: 'token-de-teste',
                  fetchImpl: async () => {
                    fetches += 1
                    return new Response(
                      JSON.stringify({
                        content: [{ type: 'text', text: '{"mensagem":"oi","notas":"","tipo":"resposta"}' }],
                        usage: { input_tokens: 10, output_tokens: 2 },
                        model: 'claude-haiku-5-5',
                      }),
                      { status: 200, headers: { 'content-type': 'application/json' } },
                    )
                  },
                },
                ...(withMeter ? { meter: () => void (metered += 1) } : {}),
                ...(withGate ? { gate: new AiSwitchCache(db, { ttlMs: 0 }).gate(TENANT_A) } : {}),
              })
              const res = await adapter.generate(input())
              const expected = withMeter && withGate && platform === 'on' && tenant === 'on'
              const label = `meter=${withMeter} gate=${withGate} plataforma=${platform} clínica=${tenant}`
              expect(fetches, label).toBe(expected ? 1 : 0)
              expect(metered, label).toBe(expected ? 1 : 0)
              if (!expected) expect(res.ok, label).toBe(false)
            }
          }
        }
      }
    } finally {
      boot.close()
    }
  })
})

describe('rotas /api/platform/ai-switch (DEC-285)', () => {
  function testApp() {
    const boot = bootAdminDb()
    const clock = createControllableClock(1_800_000_000_000)
    const services: AuthServices = {
      sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
      authority: createSyntheticAuthorityReader(),
      adminDb: asyncFromSync(boot.db),
    }
    const app = createApp({ authServicesFactory: () => services, syncAdminDbFactory: () => boot.db, clockFactory: () => clock })
    const call = (user: string, path: string, body?: unknown) =>
      app.request(`http://localhost${path}`, {
        method: body === undefined ? 'GET' : 'PUT',
        headers: { Authorization: synthAuthHeader(user), 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    return { boot, call, db: asyncFromSync(boot.db) }
  }

  it('o superadmin desliga e religa a plataforma e uma clínica', async () => {
    const t = testApp()
    try {
      const first = (await (await t.call(ACTOR, '/api/platform/ai-switch')).json()) as { platform: { level: string }; tenants: unknown[]; appliesWithinMs: number }
      expect(first).toMatchObject({ platform: { level: 'on' }, tenants: [], appliesWithinMs: AI_SWITCH_CACHE_MS })

      expect((await t.call(ACTOR, '/api/platform/ai-switch', { level: 'off' })).status).toBe(400)
      const off = await t.call(ACTOR, '/api/platform/ai-switch', { level: 'off', reason: 'pico de gasto' })
      expect(off.status).toBe(200)
      expect(await off.json()).toMatchObject({ level: 'off', changed: true, actorClerkUserId: ACTOR })
      expect((await readAiGateDecision(t.db, TENANT_A)).allowed).toBe(false)

      await t.call(ACTOR, '/api/platform/ai-switch', { level: 'on' })
      const tenant = await t.db.get<{ id: string }>('SELECT id FROM tenants LIMIT 1')
      expect(tenant).toBeTruthy()
      const res = await t.call(ACTOR, `/api/platform/tenants/${tenant!.id}/ai-switch`, { level: 'off', reason: 'clínica em ciclo' })
      expect(res.status).toBe(200)
      expect(await readAiGateDecision(t.db, tenant!.id)).toEqual({ allowed: false, scope: 'tenant' })
      expect((await t.call(ACTOR, '/api/platform/tenants/tenant_nao_existe/ai-switch', { level: 'off', reason: 'x' })).status).toBe(404)

      const list = (await (await t.call(ACTOR, '/api/platform/ai-switch')).json()) as { platform: { level: string }; tenants: Array<{ tenantId: string; level: string }> }
      expect(list.platform.level).toBe('on')
      expect(list.tenants).toMatchObject([{ tenantId: tenant!.id, level: 'off' }])
    } finally {
      t.boot.close()
    }
  })

  it('quem não é superadmin não lê nem muda', async () => {
    const t = testApp()
    try {
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/ai-switch')).status)
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/ai-switch', { level: 'off', reason: 'x' })).status)
      expect(await listAiSwitches(t.db)).toEqual([])
    } finally {
      t.boot.close()
    }
  })
})
