/**
 * DEC-269 (Paulo, 12/12/2026: «Tabela editável», «Já neste passo»): premissa do estudo por plano e linha,
 * com vigência, e volume do mês (conversas e marcações) trazido do DO pelo resumo de saúde.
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
import { refreshTenantHealth } from '../ops/health-summary'
import { listCostRates, RateBook } from './rates'
import { monthlyVolume, premisesOn } from './premise'

const TZ = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12) => zonedCivilToUtc(TZ, y, m, d, h, 0, 0)

describe('premissa do estudo', () => {
  it('a migração traz o piloto do estudo de 18/11/2026 para os três planos', async () => {
    const boot = bootAdminDb()
    try {
      const book = new RateBook(await listCostRates(asyncFromSync(boot.db)))
      const out = premisesOn(book, '2026-11-30')
      expect(out.map((p) => [p.plan, p.total])).toEqual([
        ['estudio', 109.23],
        ['clinica', 158.19],
        ['casa', 256.28],
      ])
      expect(out[1]!.lines).toEqual({ ai: 2.44, infra: 5.4, remittance: 3.68, support: 120, onboarding: 26.67 })
      // Antes da vigência não há premissa: o total fica em branco, não em zero.
      expect(premisesOn(book, '2026-09-30')[0]).toMatchObject({ total: null, lines: { ai: null } })
    } finally {
      boot.close()
    }
  })
})

describe('volume do mês no resumo de saúde', () => {
  it('grava conversas e marcações ao lado das mensagens e aceita um DO que só manda mensagens', async () => {
    const boot = bootAdminDb()
    try {
      const db = asyncFromSync(boot.db)
      await refreshTenantHealth(
        db,
        'clinic-demo-a',
        async () => ({
          tenantId: 'clinic-demo-a',
          messagesByMonth: [
            { month: '2026-11', messages: 300, conversations: 40, bookings: 12 },
            { month: '2026-12', messages: 20, conversations: 3, bookings: 0 },
          ],
        }),
        at(2026, 12, 2),
      )
      await refreshTenantHealth(
        db,
        'clinic-demo-b',
        async () => ({ tenantId: 'clinic-demo-b', messagesByMonth: [{ month: '2026-11', messages: 50 }] }),
        at(2026, 12, 2),
      )
      expect(
        await db.all(`SELECT tenant_id, month, metric, quantity FROM tenant_usage_monthly ORDER BY tenant_id, month, metric`),
      ).toEqual([
        { tenant_id: 'clinic-demo-a', month: '2026-11', metric: 'bookings', quantity: 12 },
        { tenant_id: 'clinic-demo-a', month: '2026-11', metric: 'conversations', quantity: 40 },
        { tenant_id: 'clinic-demo-a', month: '2026-11', metric: 'messages', quantity: 300 },
        { tenant_id: 'clinic-demo-a', month: '2026-12', metric: 'bookings', quantity: 0 },
        { tenant_id: 'clinic-demo-a', month: '2026-12', metric: 'conversations', quantity: 3 },
        { tenant_id: 'clinic-demo-a', month: '2026-12', metric: 'messages', quantity: 20 },
        { tenant_id: 'clinic-demo-b', month: '2026-11', metric: 'messages', quantity: 50 },
      ])
      expect(await monthlyVolume(db, '2026-11')).toEqual([{ tenantId: 'clinic-demo-a', conversations: 40, bookings: 12 }])
    } finally {
      boot.close()
    }
  })
})

describe('rotas da premissa', () => {
  const SUPER = 'user_synth_superadmin'
  const NOW = at(2026, 12, 12, 10)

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

  const values = { ai: 3, infra: 5.4, remittance: 4, support: 100, onboarding: 20 }

  it('muda as cinco linhas de um plano de hoje em diante, audita e não reescreve o mês fechado', async () => {
    const t = testApp()
    try {
      const bad = await t.call(SUPER, '/api/platform/cost-rates/premises', 'POST', {
        plan: 'clinica',
        values: { ...values, support: -1 },
        validFrom: '2026-12-12',
      })
      expect(bad.status).toBe(400)
      const past = await t.call(SUPER, '/api/platform/cost-rates/premises', 'POST', { plan: 'clinica', values, validFrom: '2026-11-01' })
      expect(await past.json()).toMatchObject({ error: 'date_in_past' })
      expect(
        (await t.call(SUPER, '/api/platform/cost-rates/premises', 'POST', { plan: 'clinica', values, validFrom: '2026-12-12' })).status,
      ).toBe(201)

      const nov = (await (await t.call(SUPER, '/api/platform/premise?month=2026-11')).json()) as {
        premises: Array<{ plan: string; total: number }>
        closed: boolean
      }
      expect(nov.closed).toBe(true)
      expect(nov.premises.find((p) => p.plan === 'clinica')!.total).toBe(158.19)
      const dec = (await (await t.call(SUPER, '/api/platform/premise?month=2026-12')).json()) as {
        premises: Array<{ plan: string; total: number }>
        refDay: string
      }
      expect(dec.refDay).toBe('2026-12-12')
      expect(dec.premises.find((p) => p.plan === 'clinica')!.total).toBe(132.4)

      const rates = (await (await t.call(SUPER, '/api/platform/cost-rates')).json()) as {
        premises: Array<{ plan: string; lines: Record<string, { value: number; validFrom: string } | null> }>
      }
      expect(rates.premises.find((p) => p.plan === 'clinica')!.lines.support).toEqual({ value: 100, validFrom: '2026-12-12' })

      const audit = await t.db.all<{ metadata_json: string }>(
        `SELECT metadata_json FROM central_audit_events WHERE action = 'cost_rate.set' ORDER BY occurred_at, rowid`,
      )
      expect(JSON.parse(audit.at(-1)!.metadata_json).rates).toHaveLength(5)
    } finally {
      t.boot.close()
    }
  })

  it('só o superadmin lê e muda', async () => {
    const t = testApp()
    try {
      const owner = 'user_synth_owner_a'
      expect((await t.call(owner, '/api/platform/premise?month=2026-11')).status).toBeGreaterThanOrEqual(401)
      expect(
        (await t.call(owner, '/api/platform/cost-rates/premises', 'POST', { plan: 'clinica', values, validFrom: '2026-12-12' })).status,
      ).toBeGreaterThanOrEqual(401)
    } finally {
      t.boot.close()
    }
  })
})
