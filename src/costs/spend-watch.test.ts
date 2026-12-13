/**
 * DEC-285 (fase 2) — vigia do gasto com o modelo.
 *
 * Prova da classe: para qualquer combinação de gasto do dia e chamadas em 10 minutos à volta dos
 * limiares, o nível sai do maior limiar passado; o teto desliga só a clínica que o passou; o aviso
 * repete no máximo uma vez por hora e nível; um religar manual é respeitado até ao fim do dia.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync, type AsyncAdminDb } from '../db/admin/async-store'
import { insertAiUsageEvent } from '../ai/usage-store'
import type { AiUsageEvent } from '../ai/usage-meter'
import { readAiGateDecision, setAiSwitch } from '../ai/switch'
import { zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { createSimulatedEmailTransport } from '../email/simulated'
import { setCostRates } from './rates'
import {
  DEFAULT_SPEND_THRESHOLDS,
  SPEND_ALERT_REPEAT_MS,
  SPEND_WATCH_ACTOR,
  assessSpend,
  measureSpend,
  runSpendWatch,
  spendThresholdsFromEnv,
  type SpendMeasure,
} from './spend-watch'

const TZ = 'America/Sao_Paulo'
const NOW = zonedCivilToUtc(TZ, 2026, 12, 12, 15, 0, 0)
const A = 'tenant_spend_a'
const B = 'tenant_spend_b'
let seq = 0
const newId = () => `id_${++seq}`

async function boot() {
  const b = bootAdminDb()
  const db = asyncFromSync(b.db)
  for (const id of [A, B]) {
    await db.run(
      `INSERT INTO tenants (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)`,
      id,
      `Clínica ${id.slice(-1).toUpperCase()}`,
    )
  }
  // US$ 1 por milhão de tokens de entrada e o resto a zero: 1M de entrada = US$ 1.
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
  return { b, db }
}

const call = (over: Partial<AiUsageEvent>): AiUsageEvent => ({
  callId: `c_${++seq}`,
  occurredAt: NOW - 60_000,
  model: 'claude-haiku-5-5',
  purpose: 'exception',
  role: null,
  ok: true,
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  ...over,
})

/** Gasta `usd` hoje (uma chamada, há 2 h) e faz `calls10m` chamadas sem custo nos últimos 10 min. */
async function spend(db: AsyncAdminDb, tenantId: string, usd: number, calls10m: number) {
  if (usd > 0) {
    await insertAiUsageEvent(db, tenantId, 'worker_queue', call({ occurredAt: NOW - 2 * 3_600_000, inputTokens: Math.round(usd * 1_000_000) }))
  }
  for (let i = 0; i < calls10m; i++) await insertAiUsageEvent(db, tenantId, 'worker_queue', call({ occurredAt: NOW - 1_000 - i }))
}

const run = (db: AsyncAdminDb, nowMs = NOW, email = createSimulatedEmailTransport()) =>
  runSpendWatch({
    db,
    nowMs,
    thresholds: DEFAULT_SPEND_THRESHOLDS,
    email,
    toEmails: ['ops@exemplo.test'],
    appBaseUrl: 'https://staging.exemplo.test',
    newId,
  }).then((out) => ({ out, email }))

describe('limiares (DEC-285)', () => {
  it('padrões são os escolhidos; variáveis válidas substituem; inválidas e teto abaixo do aviso voltam ao padrão', () => {
    expect(spendThresholdsFromEnv({})).toEqual({ thresholds: DEFAULT_SPEND_THRESHOLDS, invalid: [] })
    expect(DEFAULT_SPEND_THRESHOLDS).toEqual({ clinicWarnUsd: 1, clinicCutUsd: 5, clinicWarnCalls10m: 60, clinicCutCalls10m: 300, platformWarnUsd: 10 })
    expect(spendThresholdsFromEnv({ AI_SPEND_CLINIC_CUT_USD: '8', AI_SPEND_PLATFORM_WARN_USD: '20' }).thresholds).toMatchObject({ clinicCutUsd: 8, platformWarnUsd: 20 })
    const bad = spendThresholdsFromEnv({ AI_SPEND_CLINIC_WARN_USD: 'abc', AI_SPEND_CLINIC_WARN_CALLS_10M: '-1', AI_SPEND_CLINIC_CUT_CALLS_10M: '10' })
    expect(bad.thresholds).toEqual(DEFAULT_SPEND_THRESHOLDS)
    expect(bad.invalid.sort()).toEqual(['AI_SPEND_CLINIC_CUT_CALLS_10M', 'AI_SPEND_CLINIC_WARN_CALLS_10M', 'AI_SPEND_CLINIC_WARN_USD'])
  })

  it('matriz: o nível é o do maior limiar passado, por gasto ou por chamadas', () => {
    const t = DEFAULT_SPEND_THRESHOLDS
    const usds = [0, t.clinicWarnUsd - 0.01, t.clinicWarnUsd, t.clinicCutUsd - 0.01, t.clinicCutUsd]
    const calls = [0, t.clinicWarnCalls10m - 1, t.clinicWarnCalls10m, t.clinicCutCalls10m - 1, t.clinicCutCalls10m]
    for (const usd of usds) {
      for (const c of calls) {
        const m: SpendMeasure = { dayStartMs: 0, clinics: [{ tenantId: A, todayUsd: usd, calls10m: c, unpricedModels: [] }], platformUsd: usd, unpricedModels: [] }
        const v = assessSpend(m, t).find((x) => x.scope === 'tenant')
        const expected = usd >= t.clinicCutUsd || c >= t.clinicCutCalls10m ? 'cut' : usd >= t.clinicWarnUsd || c >= t.clinicWarnCalls10m ? 'warn' : null
        expect(v?.level ?? null, `usd=${usd} calls=${c}`).toBe(expected)
      }
    }
    const platform = (usd: number) => assessSpend({ dayStartMs: 0, clinics: [], platformUsd: usd, unpricedModels: [] }, t)
    expect(platform(t.platformWarnUsd - 0.01)).toEqual([])
    expect(platform(t.platformWarnUsd)).toMatchObject([{ scope: 'platform', level: 'warn' }])
  })
})

describe('medida do dia (DEC-285)', () => {
  it('conta só o dia de São Paulo e só os últimos 10 minutos; modelo sem preço aparece', async () => {
    const { b, db } = await boot()
    try {
      await spend(db, A, 2, 3)
      // Ontem às 23h em São Paulo: fora do dia.
      await insertAiUsageEvent(db, A, 'worker_queue', call({ occurredAt: zonedCivilToUtc(TZ, 2026, 12, 11, 23, 0, 0), inputTokens: 9_000_000 }))
      // Há 11 minutos: no dia, fora da janela.
      await insertAiUsageEvent(db, B, 'clinic_do', call({ occurredAt: NOW - 11 * 60_000, model: 'claude-sonnet-5-5', inputTokens: 1_000 }))
      const m = await measureSpend(db, NOW)
      expect(m.clinics).toEqual([
        { tenantId: A, todayUsd: 2, calls10m: 3, unpricedModels: [] },
        { tenantId: B, todayUsd: 0, calls10m: 0, unpricedModels: ['claude-sonnet-5-5'] },
      ])
      expect(m.platformUsd).toBe(2)
      expect(m.unpricedModels).toEqual(['claude-sonnet-5-5'])
    } finally {
      b.close()
    }
  })
})

describe('vigia (DEC-285)', () => {
  it('o teto desliga só a clínica que o passou, audita e avisa por e-mail', async () => {
    const { b, db } = await boot()
    try {
      await spend(db, A, 6, 0)
      await spend(db, B, 0.5, 0)
      const { out, email } = await run(db)
      expect(out.cut).toEqual([A])
      expect(await readAiGateDecision(db, A)).toEqual({ allowed: false, scope: 'tenant' })
      expect((await readAiGateDecision(db, B)).allowed).toBe(true)
      const sw = await db.get<{ actor_clerk_user_id: string; reason: string }>(`SELECT actor_clerk_user_id, reason FROM ai_switches WHERE scope = ?`, A)
      expect(sw).toMatchObject({ actor_clerk_user_id: SPEND_WATCH_ACTOR })
      expect(sw!.reason).toContain('Teto automático')
      expect(email.mailbox).toHaveLength(1)
      expect(email.mailbox[0]).toMatchObject({ template: 'ai_spend_alert', toEmail: 'ops@exemplo.test', tenantId: A })
      expect(email.mailbox[0]!.subject).toContain('Modelo desligado')
      const audit = await db.all<{ action: string; actor_clerk_user_id: string }>(
        `SELECT action, actor_clerk_user_id FROM central_audit_events WHERE action IN ('ai_switch.set', 'ai_spend.alert') ORDER BY action`,
      )
      expect(audit).toEqual([
        { action: 'ai_spend.alert', actor_clerk_user_id: SPEND_WATCH_ACTOR },
        { action: 'ai_switch.set', actor_clerk_user_id: SPEND_WATCH_ACTOR },
      ])
    } finally {
      b.close()
    }
  })

  it('o aviso repete no máximo uma vez por hora; a subida de aviso para teto passa logo', async () => {
    const { b, db } = await boot()
    try {
      await spend(db, A, 1.5, 0)
      const email = createSimulatedEmailTransport()
      expect((await run(db, NOW, email)).out.alerted).toBe(1)
      expect((await run(db, NOW + 10 * 60_000, email)).out.alerted).toBe(0)
      await spend(db, A, 4, 0)
      const up = await run(db, NOW + 20 * 60_000, email)
      expect(up.out).toMatchObject({ alerted: 1, cut: [A] })
      // Desligada, não volta a avisar.
      expect((await run(db, NOW + SPEND_ALERT_REPEAT_MS + 1, email)).out.alerted).toBe(0)
      expect(email.mailbox.map((m) => m.subject.includes('desligado'))).toEqual([false, true])
    } finally {
      b.close()
    }
  })

  it('religada à mão hoje, o teto não volta a desligar: só avisa', async () => {
    const { b, db } = await boot()
    try {
      await spend(db, A, 6, 0)
      await run(db)
      await setAiSwitch(db, { scope: A, level: 'on', reason: null, actorClerkUserId: 'user_synth_superadmin', nowMs: NOW + 60_000, newId })
      const { out, email } = await run(db, NOW + SPEND_ALERT_REPEAT_MS + 120_000)
      expect(out.cut).toEqual([])
      expect((await readAiGateDecision(db, A)).allowed).toBe(true)
      const msg = email.mailbox[0]
      expect(msg?.template === 'ai_spend_alert' ? msg.text : '').toContain('Religada à mão hoje')
    } finally {
      b.close()
    }
  })

  it('com vários destinatários, cada um recebe o aviso; um que falha não impede os outros', async () => {
    const { b, db } = await boot()
    try {
      await spend(db, A, 6, 0)
      const email = createSimulatedEmailTransport()
      const send = email.sendSpendAlert.bind(email)
      email.sendSpendAlert = async (p) => (p.toEmail === 'quebrado@exemplo.test' ? { ok: false as const, error: 'rejeitado', retryable: false } : send(p))
      const out = await runSpendWatch({
        db,
        nowMs: NOW,
        thresholds: DEFAULT_SPEND_THRESHOLDS,
        email,
        toEmails: ['ops@exemplo.test', 'quebrado@exemplo.test', 'paulo@exemplo.test'],
        appBaseUrl: 'https://staging.exemplo.test',
        newId,
      })
      expect(out.emailed).toBe(1)
      expect(email.mailbox.map((m) => m.toEmail)).toEqual(['ops@exemplo.test', 'paulo@exemplo.test'])
      const row = await db.get<{ metadata_json: string }>(`SELECT metadata_json FROM central_audit_events WHERE action = 'ai_spend.alert'`)
      expect(JSON.parse(row!.metadata_json)).toMatchObject({ emailed: 'sent' })
    } finally {
      b.close()
    }
  })

  it('aviso da plataforma e sem destino: fica na auditoria sem e-mail', async () => {
    const { b, db } = await boot()
    try {
      await spend(db, A, 0.9, 0)
      await spend(db, B, 0.9, 0)
      const quiet = await runSpendWatch({
        db,
        nowMs: NOW,
        thresholds: { ...DEFAULT_SPEND_THRESHOLDS, platformWarnUsd: 1.5 },
        email: null,
        toEmails: [],
        appBaseUrl: '',
        newId,
      })
      expect(quiet.verdicts.map((v) => v.scope)).toEqual(['platform'])
      expect(quiet).toMatchObject({ alerted: 1, emailed: 0, cut: [] })
      const row = await db.get<{ metadata_json: string; object_id: string }>(`SELECT metadata_json, object_id FROM central_audit_events WHERE action = 'ai_spend.alert'`)
      expect(row!.object_id).toBe('platform')
      expect(JSON.parse(row!.metadata_json)).toMatchObject({ level: 'warn', emailed: 'no_recipient' })
    } finally {
      b.close()
    }
  })
})
