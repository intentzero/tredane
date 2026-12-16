import { describe, expect, it } from 'vitest'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createControllableClock } from '../db/clock'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  createSyntheticVerifiedEmailReader,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { NAV_VIEWS, parseNavPoint } from './vocab'

const clock = createControllableClock(1_700_000_000_100)

function testApp(withDataset = true) {
  const boot = bootAdminDb()
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(boot.db),
    verifiedEmails: createSyntheticVerifiedEmailReader(),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => boot.db,
    clockFactory: () => clock,
  })
  const points: AnalyticsEngineDataPoint[] = []
  const env = {
    ENVIRONMENT: 'development',
    AUTH_MODE: 'synthetic',
    ...(withDataset ? { NAV_METRICS: { writeDataPoint: (p: AnalyticsEngineDataPoint) => points.push(p) } } : {}),
  } as never
  const post = (tenant: string, user: string, body: unknown) =>
    app.request(
      `http://localhost/api/tenants/${tenant}/nav-events`,
      {
        method: 'POST',
        headers: {
          Authorization: synthAuthHeader(user),
          Origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      env,
    )
  return { post, points }
}

const POINT = { area: 'agenda', view: 'agendar', origin: 'agendar_centro', width: 'celular' }

describe('DEC-338 (4) — medir o uso das abas', () => {
  it('grava um ponto indexado pela clínica, com o papel tirado da membership', async () => {
    const t = testApp()
    expect((await t.post('clinic-demo-a', 'user_synth_owner_a', POINT)).status).toBe(204)
    expect((await t.post('clinic-demo-a', 'user_synth_attendant_a', { ...POINT, origin: 'aba' })).status).toBe(204)
    expect(t.points).toEqual([
      { indexes: ['clinic-demo-a'], blobs: ['agenda', 'agendar', 'agendar_centro', 'celular', 'owner'], doubles: [1] },
      { indexes: ['clinic-demo-a'], blobs: ['agenda', 'agendar', 'aba', 'celular', 'attendant'], doubles: [1] },
    ])
  })

  it('nada no ponto identifica a pessoa: nem id, nem e-mail, nem texto livre', async () => {
    const t = testApp()
    await t.post('clinic-demo-a', 'user_synth_owner_a', POINT)
    expect(JSON.stringify(t.points)).not.toMatch(/user_synth|@/)
  })

  it('recusa campos fora do vocabulário ou a mais (um id de contato, um papel do cliente)', async () => {
    const t = testApp()
    for (const body of [
      { ...POINT, area: 'outra' },
      { ...POINT, view: 'contato_123' },
      { ...POINT, origin: 'push' },
      { ...POINT, width: '390' },
      { ...POINT, contactId: 'c_1' },
      { ...POINT, role: 'owner' },
      null,
    ]) {
      expect((await t.post('clinic-demo-a', 'user_synth_owner_a', body)).status).toBe(400)
    }
    expect(t.points).toEqual([])
  })

  it('quem não é da clínica não grava nada', async () => {
    const t = testApp()
    expect((await t.post('clinic-demo-a', 'user_synth_owner_b', POINT)).status).toBe(403)
    expect((await t.post('clinic-demo-a', 'user_synth_no_access', POINT)).status).toBe(403)
    expect(t.points).toEqual([])
  })

  it('sem o binding (desenvolvimento, produção por agora) aceita e não grava', async () => {
    const t = testApp(false)
    expect((await t.post('clinic-demo-a', 'user_synth_owner_a', POINT)).status).toBe(204)
  })

  it('o vocabulário das vistas cobre as secções das rotas do painel', () => {
    for (const v of ['dia', 'semana', 'agendar', 'thread', 'ficha', 'quadro', 'hub', 'equipe']) {
      expect(NAV_VIEWS).toContain(v)
      expect(parseNavPoint({ ...POINT, view: v })).not.toBeNull()
    }
  })
})
