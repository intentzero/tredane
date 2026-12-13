/**
 * DEC-269 (passo 4) — tempo de gente: lançamentos à mão (PA-24) e sessões de suporte pela
 * duração, com o custo calculado na leitura à hora interna e à diluição em vigor no dia.
 */
import { describe, expect, it } from 'vitest'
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
import { zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { RateBook, type CostRateRow } from './rates'
import { computePeopleCostMonth, monthStartBefore } from './people-cost'
import { supportSessionMinutes, validateTimeEntry, type SupportSessionTime, type TimeEntryRow } from './time-entries'

const TZ = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12, min = 0) => zonedCivilToUtc(TZ, y, m, d, h, min, 0)

let seq = 0
const rate = (metric: CostRateRow['metric'], value: number, validFrom: string): CostRateRow => ({
  id: `r_${++seq}`,
  metric,
  model: '',
  valueMicros: Math.round(value * 1_000_000),
  validFrom,
  source: null,
  createdAt: seq,
  actorClerkUserId: 'agent:test',
})
const entry = (over: Partial<TimeEntryRow>): TimeEntryRow => ({
  id: `e_${++seq}`,
  tenantId: 'clinic-a',
  day: '2026-11-10',
  kind: 'support_chat',
  minutes: 30,
  note: null,
  createdAt: 1,
  actorClerkUserId: 'user_synth_superadmin',
  updatedAt: null,
  updatedByClerkUserId: null,
  ...over,
})
const session = (over: Partial<SupportSessionTime>): SupportSessionTime => ({
  id: `s_${++seq}`,
  tenantId: 'clinic-a',
  day: '2026-11-12',
  minutes: 20,
  inProgress: false,
  actorClerkUserId: 'user_synth_superadmin',
  ...over,
})

describe('regras do lançamento (PA-24)', () => {
  const bounds = { today: '2026-12-11', createdDay: '2026-10-20' }
  it('aceita dia entre a criação da clínica e hoje, 1 a 600 minutos, tipo fechado e nota curta', () => {
    expect(validateTimeEntry({ day: '2026-12-11', minutes: 40, kind: 'onboarding', note: '  Política de sinal  ' }, bounds)).toEqual({
      day: '2026-12-11',
      minutes: 40,
      kind: 'onboarding',
      note: 'Política de sinal',
    })
    expect(validateTimeEntry({ day: '2026-10-20', minutes: 600, kind: 'support_chat', note: '' }, bounds).note).toBeNull()
  })

  it.each([
    [{ day: '2026-12-12', minutes: 10, kind: 'onboarding' }, 'day_in_future'],
    [{ day: '2026-10-19', minutes: 10, kind: 'onboarding' }, 'day_before_clinic'],
    [{ day: '2026-02-30', minutes: 10, kind: 'onboarding' }, 'invalid_day'],
    [{ day: '2026-11-10', minutes: 0, kind: 'onboarding' }, 'invalid_minutes'],
    [{ day: '2026-11-10', minutes: 601, kind: 'onboarding' }, 'invalid_minutes'],
    [{ day: '2026-11-10', minutes: 1.5, kind: 'onboarding' }, 'invalid_minutes'],
    [{ day: '2026-11-10', minutes: 10, kind: 'support_session' }, 'invalid_kind'],
    [{ day: '2026-11-10', minutes: 10, kind: 'onboarding', note: 'x'.repeat(121) }, 'invalid_note'],
    [{ day: '2026-11-10', minutes: 10, kind: 'onboarding', note: 'duas\nlinhas' }, 'invalid_note'],
  ])('recusa %j com %s', (body, code) => {
    expect(() => validateTimeEntry(body, bounds)).toThrow(expect.objectContaining({ code }))
  })
})

describe('duração da sessão de suporte', () => {
  const s = (over: Record<string, unknown>) => ({
    status: 'ended',
    activated_at: at(2026, 11, 12, 10),
    expires_at: at(2026, 11, 12, 12),
    ended_at: null,
    revoked_at: null,
    last_used_at: null,
    ...over,
  })
  const now = at(2026, 12, 11, 10)
  it('termina quando a operadora termina, é revogada, ou no último uso se expirou', () => {
    expect(supportSessionMinutes(s({ ended_at: at(2026, 11, 12, 10, 28) }), now)).toEqual({ minutes: 28, inProgress: false })
    expect(supportSessionMinutes(s({ status: 'revoked', revoked_at: at(2026, 11, 12, 10, 5) }), now).minutes).toBe(5)
    expect(
      supportSessionMinutes(s({ status: 'expired', ended_at: at(2026, 11, 13, 9), last_used_at: at(2026, 11, 12, 10, 17) }), now).minutes,
    ).toBe(17)
    expect(supportSessionMinutes(s({ status: 'expired' }), now).minutes).toBe(0)
  })
  it('nunca passa do prazo; a sessão ativa conta até agora', () => {
    expect(supportSessionMinutes(s({ ended_at: at(2026, 11, 12, 15) }), now).minutes).toBe(120)
    expect(supportSessionMinutes(s({ status: 'active' }), at(2026, 11, 12, 10, 40))).toEqual({ minutes: 40, inProgress: true })
  })
})

describe('custo de gente no mês', () => {
  const book = new RateBook([
    rate('internal_hour_brl', 80, '2026-10-01'),
    rate('onboarding_dilution_months', 12, '2026-10-01'),
    rate('internal_hour_brl', 120, '2026-11-20'),
  ])

  it('suporte = chat lançado + sessões, à hora de cada dia', () => {
    const out = computePeopleCostMonth(book, {
      month: '2026-11',
      entries: [entry({ day: '2026-11-10', minutes: 30 }), entry({ day: '2026-11-25', minutes: 30 }), entry({ day: '2026-10-10' })],
      sessions: [session({ day: '2026-11-12', minutes: 15 })],
    })
    expect(out.tenants).toHaveLength(1)
    expect(out.tenants[0]!.support).toEqual({
      minutes: 75,
      brl: 40 + 60 + 20,
      sessions: 1,
      sessionMinutes: 15,
      chatEntries: 2,
      chatMinutes: 60,
    })
    expect(out.complete).toBe(true)
  })

  it('onboarding dilui em N meses a partir do mês do dia, com a diluição desse dia', () => {
    const entries = [entry({ kind: 'onboarding', day: '2026-10-20', minutes: 240 })]
    const oct = computePeopleCostMonth(book, { month: '2026-10', entries, sessions: [] })
    const nov = computePeopleCostMonth(book, { month: '2026-11', entries, sessions: [] })
    const sep27 = computePeopleCostMonth(book, { month: '2027-09', entries, sessions: [] })
    const oct27 = computePeopleCostMonth(book, { month: '2027-10', entries, sessions: [] })
    expect(oct.tenants[0]!.onboarding).toEqual({ brl: 26.67, minutesInMonth: 240, sources: [{ month: '2026-10', minutes: 240, months: 12 }] })
    expect(nov.tenants[0]!.onboarding).toMatchObject({ brl: 26.67, minutesInMonth: 0 })
    expect(sep27.tenants[0]!.onboarding.brl).toBe(26.67)
    expect(oct27.tenants).toHaveLength(0)
    expect(nov.totals).toMatchObject({ onboardingBrl: 26.67, brl: 26.67 })
  })

  it('sem hora interna ou sem diluição, o lançamento fica fora e o mês incompleto', () => {
    const out = computePeopleCostMonth(new RateBook([]), {
      month: '2026-11',
      entries: [entry({ day: '2026-11-03' }), entry({ kind: 'onboarding', day: '2026-11-04' })],
      sessions: [session({ day: '2026-11-02', minutes: 10 })],
    })
    expect(out.tenants[0]).toMatchObject({ brl: 0, complete: false, support: { minutes: 40 }, onboarding: { minutesInMonth: 30 } })
    expect(out.missing).toEqual([
      { metric: 'internal_hour_brl', model: null, firstDay: '2026-11-02' },
      { metric: 'onboarding_dilution_months', model: null, firstDay: '2026-11-04' },
    ])
    expect(out.complete).toBe(false)
  })

  it('recua a leitura até ao teto da diluição', () => {
    expect(monthStartBefore('2026-11', 59)).toBe('2021-12-01')
    expect(monthStartBefore('2026-01', 1)).toBe('2025-12-01')
  })
})

describe('rotas de tempo (DEC-269, passo 4)', () => {
  const SUPER = 'user_synth_superadmin'
  const NOW = at(2026, 12, 11, 10)

  function testApp() {
    const boot = bootAdminDb()
    const clock = createControllableClock(NOW)
    const services: AuthServices = {
      sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
      authority: createSyntheticAuthorityReader(),
      adminDb: asyncFromSync(boot.db),
    }
    const app = createApp({ authServicesFactory: () => services, syncAdminDbFactory: () => boot.db, clockFactory: () => clock })
    const call = (user: string, path: string, method = 'GET', body?: unknown) =>
      app.request(`http://localhost${path}`, {
        method,
        headers: {
          Authorization: synthAuthHeader(user),
          ...(method === 'GET' ? {} : { 'content-type': 'application/json', origin: 'http://localhost:5173' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    return { boot, call, db: asyncFromSync(boot.db) }
  }

  it('lança, corrige e apaga tempo; o custo do mês segue; tudo fica na auditoria', async () => {
    const t = testApp()
    try {
      await t.call(SUPER, '/api/platform/cost-rates/values', 'POST', { metric: 'internal_hour_brl', value: 80, validFrom: '2026-11-01' })
      await t.call(SUPER, '/api/platform/cost-rates/values', 'POST', { metric: 'onboarding_dilution_months', value: 12, validFrom: '2026-11-01' })

      // Sessão de suporte de 28 min em novembro (inserida direto: o fluxo de pedido e aprovação tem os seus testes).
      t.boot.raw.exec('PRAGMA foreign_keys = OFF;')
      await t.db.run(
        `INSERT INTO support_sessions (id, support_access_request_id, approved_by_owner_clerk_user_id, token_hash, actor_clerk_user_id,
           actor_clerk_session_id, subject_clerk_user_id, tenant_id, reason, scope, status, created_at, activated_at, expires_at, ended_at)
         VALUES ('sess_1', 'req_1', 'user_synth_owner_a', 'ended:sess_1', ?, 'sess', 'user_synth_owner_a', 'clinic-demo-a', 'x', 'x',
           'ended', ?, ?, ?, ?)`,
        SUPER,
        at(2026, 11, 19, 14),
        at(2026, 11, 19, 14),
        at(2026, 11, 19, 16),
        at(2026, 11, 19, 14, 28),
      )
      t.boot.raw.exec('PRAGMA foreign_keys = ON;')

      const posted = await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/time', 'POST', {
        day: '2026-11-27',
        minutes: 25,
        kind: 'support_chat',
        note: 'Dúvida sobre bloqueio de agenda',
      })
      expect(posted.status).toBe(201)
      const { entry: created } = (await posted.json()) as { entry: { id: string } }
      await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/time', 'POST', { day: '2026-11-03', minutes: 60, kind: 'onboarding' })

      const future = await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/time', 'POST', { day: '2026-12-12', minutes: 5, kind: 'onboarding' })
      expect(future.status).toBe(400)
      expect(await future.json()).toMatchObject({ error: 'day_in_future' })
      expect((await t.call(SUPER, '/api/platform/tenants/nao-existe/time', 'POST', { day: '2026-11-03', minutes: 5, kind: 'onboarding' })).status).toBe(404)

      const time = (await (await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/time?month=2026-11')).json()) as {
        entries: Array<{ minutes: number; kind: string }>
        sessions: Array<{ minutes: number; day: string }>
        rates: { internalHourBrl: Array<{ validFrom: string; value: number }> }
      }
      expect(time.entries.map((e) => [e.kind, e.minutes])).toEqual([
        ['support_chat', 25],
        ['onboarding', 60],
      ])
      expect(time.sessions).toEqual([expect.objectContaining({ minutes: 28, day: '2026-11-19' })])
      expect(time.rates.internalHourBrl).toEqual([{ validFrom: '2026-11-01', value: 80 }])

      const cost = async () =>
        (await (await t.call(SUPER, '/api/platform/people-cost?month=2026-11')).json()) as {
          tenants: Array<{ tenantId: string; brl: number; support: { minutes: number; brl: number }; onboarding: { brl: number } }>
          complete: boolean
        }
      const nov = await cost()
      expect(nov.complete).toBe(true)
      expect(nov.tenants).toEqual([
        expect.objectContaining({ tenantId: 'clinic-demo-a', support: expect.objectContaining({ minutes: 53, brl: 70.67 }), onboarding: expect.objectContaining({ brl: 6.67 }), brl: 77.34 }),
      ])

      const fixed = await t.call(SUPER, `/api/platform/tenants/clinic-demo-a/time/${created.id}`, 'PATCH', {
        day: '2026-11-27',
        minutes: 35,
        kind: 'support_chat',
      })
      expect(fixed.status).toBe(200)
      expect((await cost()).tenants[0]!.support.minutes).toBe(63)
      // Outra clínica não mexe no lançamento.
      expect((await t.call(SUPER, `/api/platform/tenants/clinic-demo-b/time/${created.id}`, 'DELETE')).status).toBe(404)
      expect((await t.call(SUPER, `/api/platform/tenants/clinic-demo-a/time/${created.id}`, 'DELETE')).status).toBe(200)
      expect((await cost()).tenants[0]!.support.minutes).toBe(28)
      expect((await t.call(SUPER, `/api/platform/tenants/clinic-demo-a/time/${created.id}`, 'DELETE')).status).toBe(404)

      const audit = await t.db.all<{ action: string; tenant_id: string; metadata_json: string }>(
        `SELECT action, tenant_id, metadata_json FROM central_audit_events WHERE action LIKE 'cost_time.%' ORDER BY occurred_at, rowid`,
      )
      expect(audit.map((a) => a.action)).toEqual(['cost_time.create', 'cost_time.create', 'cost_time.update', 'cost_time.delete'])
      expect(audit.every((a) => a.tenant_id === 'clinic-demo-a')).toBe(true)
      expect(audit.map((a) => a.metadata_json).join(' ')).not.toContain('bloqueio')
    } finally {
      t.boot.close()
    }
  })

  it('quem não é superadmin não lê nem lança tempo', async () => {
    const t = testApp()
    try {
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/people-cost')).status)
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/tenants/clinic-demo-a/time')).status)
      const post = await t.call('user_synth_owner_a', '/api/platform/tenants/clinic-demo-a/time', 'POST', {
        day: '2026-11-03',
        minutes: 5,
        kind: 'onboarding',
      })
      expect([403, 404]).toContain(post.status)
      expect(await t.db.all(`SELECT id FROM tenant_time_entries`)).toHaveLength(0)
    } finally {
      t.boot.close()
    }
  })
})
