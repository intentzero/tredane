/**
 * DEC-285 (fase 3) — PA-31 «Custos agora», leitura do servidor. Dados fictícios.
 *
 * Prova: a lista junta as clínicas com gasto e as desligadas sem gasto (é aí que se religa), pelo
 * maior gasto; o estado do interruptor diz quem desligou; a Cloudflare sai do que o cron gravou,
 * com a mesma estimativa do aviso; os avisos de hoje vêm da auditoria, os de ontem não.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { insertAiUsageEvent } from '../ai/usage-store'
import type { AiUsageEvent } from '../ai/usage-meter'
import { setAiSwitch } from '../ai/switch'
import { centralAuditInsert } from '../db/admin/central-audit'
import { zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { getCostsNow } from './now'
import { setCostRates } from './rates'
import { DEFAULT_SPEND_THRESHOLDS, SPEND_WATCH_ACTOR } from './spend-watch'

const NOW = zonedCivilToUtc('America/Sao_Paulo', 2026, 12, 12, 15, 0, 0)
let seq = 0
const newId = () => `now_${++seq}`

function usage(at: number, input: number): AiUsageEvent {
  return {
    callId: newId(),
    occurredAt: at,
    model: 'claude-haiku-5-5',
    purpose: 'classify',
    role: null,
    ok: true,
    inputTokens: input,
    outputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
  }
}

async function boot() {
  const db = asyncFromSync(bootAdminDb().db)
  for (const [id, name, test] of [
    ['t_ipe', 'Studio Ipê', 0],
    ['t_lume', 'Espaço Lume', 0],
    ['t_off', 'Casa Jacarandá', 0],
    ['t_lab', 'Laboratório', 1],
  ] as const) {
    await db.run(`INSERT INTO tenants (id, name, status, is_test, created_at, updated_at) VALUES (?, ?, 'active', ?, 0, 0)`, id, name, test)
  }
  await setCostRates(db, {
    actorClerkUserId: 'user_synth_superadmin',
    validFrom: '2026-12-01',
    today: '2026-12-01',
    nowMs: 1,
    newId,
    rates: [
      { metric: 'ai_input', model: 'claude-haiku-5-5', value: 1 },
      { metric: 'ai_output', model: 'claude-haiku-5-5', value: 0 },
      { metric: 'ai_cache_write', model: 'claude-haiku-5-5', value: 0 },
      { metric: 'ai_cache_read', model: 'claude-haiku-5-5', value: 0 },
    ],
  })
  return db
}

const opts = { thresholds: DEFAULT_SPEND_THRESHOLDS, cfWarnUsd: 5, cfConfigured: true }

describe('getCostsNow', () => {
  it('clínicas por maior gasto, com as desligadas sem gasto e quem as desligou', async () => {
    const db = await boot()
    await insertAiUsageEvent(db, 't_lume', 'worker_queue', usage(NOW - 3_600_000, 400_000))
    for (let i = 0; i < 3; i++) await insertAiUsageEvent(db, 't_ipe', 'worker_queue', usage(NOW - 60_000 * (i + 1), 500_000))
    await insertAiUsageEvent(db, 't_lab', 'worker_queue', usage(NOW - 60_000, 100_000))
    // Ontem não conta.
    await insertAiUsageEvent(db, 't_lume', 'worker_queue', usage(NOW - 24 * 3_600_000, 9_000_000))
    await setAiSwitch(db, { scope: 't_ipe', level: 'off', reason: 'Teto automático: 412 chamadas', actorClerkUserId: SPEND_WATCH_ACTOR, nowMs: NOW - 1_000, newId })
    await setAiSwitch(db, { scope: 't_off', level: 'off', reason: 'Teste da Paula', actorClerkUserId: 'user_synth_superadmin', nowMs: NOW - 2_000, newId })

    const { body } = await getCostsNow(db, NOW, opts)
    expect(body.day).toBe('2026-12-12')
    expect(body.ai.clinics.map((c) => [c.name, c.todayUsd, c.calls10m, c.switch.level])).toEqual([
      ['Studio Ipê', 1.5, 3, 'off'],
      ['Espaço Lume', 0.4, 0, 'on'],
      ['Laboratório', 0.1, 1, 'on'],
      ['Casa Jacarandá', 0, 0, 'off'],
    ])
    expect(body.ai.clinics[0]!.switch.actorClerkUserId).toBe(SPEND_WATCH_ACTOR)
    expect(body.ai.clinics.find((c) => c.name === 'Laboratório')!.isTest).toBe(true)
    expect(body.ai.todayUsd).toBeCloseTo(2, 6)
    expect(body.platformSwitch.level).toBe('on')
  })

  it('Cloudflare a partir do que o cron gravou, só o mês UTC corrente; sem leitura hoje = readAt nulo', async () => {
    const db = await boot()
    const utc = new Date(NOW).toISOString().slice(0, 10)
    expect((await getCostsNow(db, NOW, opts)).body.cloudflare.readAt).toBeNull()
    for (const [day, metric, q] of [
      ['2026-11-30', 'workers_requests', 99_000_000],
      ['2026-12-01', 'workers_requests', 8_000_000],
      [utc, 'workers_requests', 4_000_000],
      [utc, 'd1_rows_read', 10],
    ] as const) {
      await db.run('INSERT INTO platform_usage_daily (day, metric, quantity, read_at) VALUES (?, ?, ?, ?)', day, metric, q, NOW - 5_000)
    }
    const cf = (await getCostsNow(db, NOW, opts)).body.cloudflare
    expect(cf.readAt).toBe(NOW - 5_000)
    // Hoje: (4M − 10M/31) × US$ 0,30 por milhão; mês: (12M − 10M) × 0,30.
    expect(cf.todayOverQuotaUsd).toBeCloseTo(((4_000_000 - 10_000_000 / 31) * 0.3) / 1_000_000, 3)
    expect(cf.monthToDateUsd).toBeCloseTo(0.6, 6)
    expect(cf.metrics[0]!.metric).toBe('workers_requests')
    expect(cf.metrics.find((m) => m.metric === 'do_gb_s')!.today).toBeNull()
    expect(cf.daysInMonth).toBe(31)
  })

  it('avisos de hoje da IA e da Cloudflare, mais recentes primeiro; os de ontem ficam de fora', async () => {
    const db = await boot()
    const add = async (at: number, action: 'ai_spend.alert' | 'cf_spend.alert', tenantId: string | null, meta: object) => {
      const a = centralAuditInsert({
        id: newId(),
        occurredAt: at,
        actorClerkUserId: 'system:test',
        tenantId,
        action,
        objectType: tenantId ? 'tenant' : 'platform',
        objectId: tenantId ?? 'cloudflare',
        outcome: 'success',
        metadataJson: JSON.stringify(meta),
      })
      await db.run(a.sql, ...a.params)
    }
    await add(NOW - 24 * 3_600_000, 'ai_spend.alert', 't_ipe', { level: 'warn', reasons: ['ontem'], emailed: 'sent' })
    await add(NOW - 3_600_000, 'cf_spend.alert', null, { reasons: ['US$ 6,00 hoje'], emailed: 'no_recipient' })
    await add(NOW - 60_000, 'ai_spend.alert', 't_ipe', { level: 'cut', reasons: ['412 chamadas'], cutApplied: true, emailed: 'sent' })
    const { alerts } = (await getCostsNow(db, NOW, opts)).body
    expect(alerts.map((a) => [a.source, a.tenantName, a.level, a.cutApplied, a.emailed, a.reasons])).toEqual([
      ['ai', 'Studio Ipê', 'cut', true, 'sent', ['412 chamadas']],
      ['cloudflare', null, 'warn', false, 'no_recipient', ['US$ 6,00 hoje']],
    ])
  })
})
