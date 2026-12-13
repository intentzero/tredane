/**
 * DEC-269, passo 5 (Q-PA-08, opção a): plano da clínica com vigência, preço dos planos na
 * tabela de preços e mensalidade do mês.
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
import { CostRateError, RateBook, type CostRateRow } from './rates'
import { computeRevenueMonth, planOn, validatePlanInput, type TenantPlanRow } from './plans'

const TZ = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12) => zonedCivilToUtc(TZ, y, m, d, h, 0, 0)

let seq = 0
const rate = (metric: CostRateRow['metric'], model: string, value: number, validFrom: string): CostRateRow => ({
  id: `r_${++seq}`,
  metric,
  model,
  valueMicros: Math.round(value * 1_000_000),
  validFrom,
  source: null,
  createdAt: seq,
  actorClerkUserId: 'agent:test',
})
const plan = (over: Partial<TenantPlanRow>): TenantPlanRow => ({
  id: `p_${++seq}`,
  tenantId: 'clinic-a',
  plan: 'clinica',
  cycle: 'mensal',
  validFrom: '2026-11-01',
  createdAt: seq,
  actorClerkUserId: 'user_synth_superadmin',
  ...over,
})

describe('regras do plano da clínica', () => {
  const ctx = { today: '2026-12-11', createdDay: '2026-10-05', hasPlanBeforeToday: false }
  const code = (body: unknown, c = ctx) => {
    try {
      validatePlanInput(body, c)
      return 'ok'
    } catch (err) {
      return err instanceof CostRateError ? err.code : 'other'
    }
  }

  it('aceita plano e ciclo fechados; sem mensalidade não leva ciclo', () => {
    expect(validatePlanInput({ plan: 'casa', cycle: 'anual', validFrom: '2026-12-11' }, ctx)).toEqual({
      plan: 'casa',
      cycle: 'anual',
      validFrom: '2026-12-11',
    })
    expect(validatePlanInput({ plan: 'none', cycle: 'mensal', validFrom: '2026-12-11' }, ctx)).toEqual({
      plan: 'none',
      cycle: null,
      validFrom: '2026-12-11',
    })
    expect(code({ plan: 'premium', cycle: 'mensal', validFrom: '2026-12-11' })).toBe('invalid_plan')
    expect(code({ plan: 'casa', validFrom: '2026-12-11' })).toBe('invalid_cycle')
    expect(code({ plan: 'casa', cycle: 'mensal', validFrom: '2026-02-30' })).toBe('invalid_date')
    expect(code({ plan: 'casa', cycle: 'mensal', validFrom: '2028-01-01' })).toBe('date_too_far')
  })

  it('a primeira definição recua até à criação da clínica; depois, só de hoje em diante', () => {
    expect(code({ plan: 'casa', cycle: 'mensal', validFrom: '2026-10-05' })).toBe('ok')
    expect(code({ plan: 'casa', cycle: 'mensal', validFrom: '2026-10-04' })).toBe('day_before_clinic')
    expect(code({ plan: 'casa', cycle: 'mensal', validFrom: '2026-11-01' }, { ...ctx, hasPlanBeforeToday: true })).toBe(
      'date_in_past',
    )
    expect(code({ plan: 'casa', cycle: 'mensal', validFrom: '2026-12-11' }, { ...ctx, hasPlanBeforeToday: true })).toBe('ok')
  })

  it('vale o plano de maior data até ao dia; no mesmo dia, o último gravado', () => {
    const rows = [
      plan({ validFrom: '2026-11-01', plan: 'estudio' }),
      plan({ validFrom: '2026-12-01', plan: 'clinica' }),
      plan({ validFrom: '2026-12-01', plan: 'casa' }),
    ]
    expect(planOn(rows, '2026-10-31')).toBeNull()
    expect(planOn(rows, '2026-11-30')?.plan).toBe('estudio')
    expect(planOn(rows, '2026-12-01')?.plan).toBe('casa')
  })
})

describe('mensalidade do mês', () => {
  const book = new RateBook([
    rate('plan_fee_brl', 'clinica:mensal', 247, '2026-11-19'),
    rate('plan_fee_brl', 'casa:anual', 331, '2026-11-19'),
    rate('invoice_tax', '', 0.06, '2026-11-01'),
  ])

  it('usa o plano, o preço e a alíquota do dia de referência', () => {
    const out = computeRevenueMonth(book, {
      refDay: '2026-11-30',
      plans: [
        plan({ tenantId: 'clinic-a', plan: 'clinica', cycle: 'mensal', validFrom: '2026-11-10' }),
        plan({ tenantId: 'clinic-b', plan: 'casa', cycle: 'anual', validFrom: '2026-10-01' }),
        // Mudou de plano depois do mês: não conta em novembro.
        plan({ tenantId: 'clinic-a', plan: 'casa', cycle: 'mensal', validFrom: '2026-12-01' }),
        // Começa a pagar só em dezembro.
        plan({ tenantId: 'clinic-c', plan: 'clinica', cycle: 'mensal', validFrom: '2026-12-01' }),
      ],
    })
    expect(out.tenants).toEqual([
      expect.objectContaining({ tenantId: 'clinic-a', plan: 'clinica', feeBrl: 247, invoiceTaxBrl: 14.82 }),
      expect.objectContaining({ tenantId: 'clinic-b', plan: 'casa', cycle: 'anual', feeBrl: 331, invoiceTaxBrl: 19.86 }),
    ])
    expect(out.totals).toEqual({ feeBrl: 578, invoiceTaxBrl: 34.68 })
    expect(out.complete).toBe(true)
  })

  it('sem mensalidade não entra; sem preço ou sem alíquota o mês fica incompleto', () => {
    const out = computeRevenueMonth(book, {
      refDay: '2026-12-11',
      plans: [
        plan({ tenantId: 'clinic-demo', plan: 'none', cycle: null, validFrom: '2026-11-01' }),
        plan({ tenantId: 'clinic-a', plan: 'estudio', cycle: 'mensal', validFrom: '2026-11-01' }),
      ],
    })
    expect(out.tenants).toEqual([expect.objectContaining({ tenantId: 'clinic-a', feeBrl: null, invoiceTaxBrl: null })])
    expect(out.missing).toEqual([{ metric: 'plan_fee_brl', model: 'estudio:mensal', firstDay: '2026-12-11' }])

    const noTax = computeRevenueMonth(new RateBook([rate('plan_fee_brl', 'clinica:mensal', 247, '2026-11-19')]), {
      refDay: '2026-11-30',
      plans: [plan({})],
    })
    expect(noTax.tenants[0]).toMatchObject({ feeBrl: 247, invoiceTaxBrl: null })
    expect(noTax.missing).toEqual([{ metric: 'invoice_tax', model: null, firstDay: '2026-11-30' }])
    expect(noTax.complete).toBe(false)
  })
})

describe('rotas do plano (DEC-269, passo 5)', () => {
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

  it('a migração traz as mensalidades de referência; muda-se uma pela tabela de preços', async () => {
    const t = testApp()
    try {
      const rates = (await (await t.call(SUPER, '/api/platform/cost-rates')).json()) as {
        plans: Array<{ plan: string; cycle: string; fee: { value: number; validFrom: string } | null }>
      }
      expect(rates.plans.map((p) => [p.plan, p.cycle, p.fee?.value])).toEqual([
        ['estudio', 'mensal', 149],
        ['estudio', 'anual', 124],
        ['clinica', 'mensal', 247],
        ['clinica', 'anual', 206],
        ['casa', 'mensal', 397],
        ['casa', 'anual', 331],
      ])

      const changed = await t.call(SUPER, '/api/platform/cost-rates/plans', 'POST', {
        plan: 'estudio',
        cycle: 'mensal',
        value: 159,
        validFrom: '2027-01-01',
      })
      expect(changed.status).toBe(201)
      const past = await t.call(SUPER, '/api/platform/cost-rates/plans', 'POST', {
        plan: 'estudio',
        cycle: 'mensal',
        value: 159,
        validFrom: '2026-12-01',
      })
      expect(await past.json()).toMatchObject({ error: 'date_in_past' })
      const bad = await t.call(SUPER, '/api/platform/cost-rates/plans', 'POST', { plan: 'estudio', cycle: 'mensal', value: 0, validFrom: '2027-01-01' })
      expect(await bad.json()).toMatchObject({ error: 'invalid_value' })
    } finally {
      t.boot.close()
    }
  })

  it('define e muda o plano; a mensalidade do mês segue; tudo fica na auditoria', async () => {
    const t = testApp()
    try {
      await t.call(SUPER, '/api/platform/cost-rates/values', 'POST', { metric: 'invoice_tax', value: 0.06, validFrom: '2026-12-11' })

      const first = await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/plan', 'POST', {
        plan: 'clinica',
        cycle: 'mensal',
        validFrom: '2026-11-19',
      })
      expect(first.status).toBe(201)
      // Já há plano antes de hoje: a mudança começa hoje ou depois.
      const back = await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/plan', 'POST', {
        plan: 'casa',
        cycle: 'mensal',
        validFrom: '2026-12-01',
      })
      expect(await back.json()).toMatchObject({ error: 'date_in_past' })
      expect(
        (await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/plan', 'POST', { plan: 'casa', cycle: 'mensal', validFrom: '2027-01-01' })).status,
      ).toBe(201)
      expect((await t.call(SUPER, '/api/platform/tenants/nao-existe/plan', 'POST', { plan: 'none', validFrom: '2026-12-11' })).status).toBe(404)

      const current = (await (await t.call(SUPER, '/api/platform/tenants/clinic-demo-a/plan')).json()) as {
        current: { plan: string; feeBrl: number }
        history: Array<{ plan: string; validFrom: string }>
      }
      expect(current.current).toMatchObject({ plan: 'clinica', feeBrl: 247 })
      expect(current.history.map((h) => [h.plan, h.validFrom])).toEqual([
        ['casa', '2027-01-01'],
        ['clinica', '2026-11-19'],
      ])

      const dec = (await (await t.call(SUPER, '/api/platform/revenue?month=2026-12')).json()) as {
        refDay: string
        tenants: Array<{ tenantId: string; feeBrl: number; invoiceTaxBrl: number }>
        complete: boolean
      }
      expect(dec.refDay).toBe('2026-12-11')
      expect(dec.tenants).toEqual([expect.objectContaining({ tenantId: 'clinic-demo-a', feeBrl: 247, invoiceTaxBrl: 14.82 })])
      expect(dec.complete).toBe(true)
      // Novembro fecha no dia 30: o imposto da nota só começou a 11/12, por isso falta.
      const nov = (await (await t.call(SUPER, '/api/platform/revenue?month=2026-11')).json()) as { missing: unknown[] }
      expect(nov.missing).toEqual([{ metric: 'invoice_tax', model: null, firstDay: '2026-11-30' }])

      const audit = await t.db.all<{ action: string; tenant_id: string; metadata_json: string }>(
        `SELECT action, tenant_id, metadata_json FROM central_audit_events WHERE action = 'tenant.plan_set' ORDER BY occurred_at, rowid`,
      )
      expect(audit.map((a) => a.tenant_id)).toEqual(['clinic-demo-a', 'clinic-demo-a'])
      expect(JSON.parse(audit[1]!.metadata_json)).toEqual({
        validFrom: '2027-01-01',
        after: { plan: 'casa', cycle: 'mensal' },
        before: { plan: 'clinica', cycle: 'mensal' },
      })
    } finally {
      t.boot.close()
    }
  })

  it('quem não é superadmin não lê nem muda o plano', async () => {
    const t = testApp()
    try {
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/revenue')).status)
      expect([403, 404]).toContain((await t.call('user_synth_owner_a', '/api/platform/tenants/clinic-demo-a/plan')).status)
      const post = await t.call('user_synth_owner_a', '/api/platform/tenants/clinic-demo-a/plan', 'POST', {
        plan: 'casa',
        cycle: 'mensal',
        validFrom: '2026-12-11',
      })
      expect([403, 404]).toContain(post.status)
      const fee = await t.call('user_synth_owner_a', '/api/platform/cost-rates/plans', 'POST', {
        plan: 'casa',
        cycle: 'mensal',
        value: 1,
        validFrom: '2026-12-11',
      })
      expect([403, 404]).toContain(fee.status)
      expect(await t.db.all(`SELECT id FROM tenant_plans`)).toHaveLength(0)
    } finally {
      t.boot.close()
    }
  })
})
