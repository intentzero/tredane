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
import { deleteAllPushSubscriptionsForTenant } from '../retention/d1-purge'
import { isMemberPreference } from './member-preferences'

const clock = createControllableClock(1_700_000_000_100)

function testApp() {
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
  const env = { ENVIRONMENT: 'development', AUTH_MODE: 'synthetic' } as never
  const call = (tenant: string, user: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', synthAuthHeader(user))
    headers.set('Origin', 'http://localhost:5173')
    if (init.body) headers.set('Content-Type', 'application/json')
    return app.request(`http://localhost/api/tenants/${tenant}/me/preferences`, { ...init, headers }, env)
  }
  const put = (tenant: string, user: string, key: string, value: string) =>
    call(tenant, user, { method: 'PUT', body: JSON.stringify({ key, value }) })
  const get = async (tenant: string, user: string) =>
    ((await (await call(tenant, user)).json()) as { preferences: Record<string, string> }).preferences
  return { boot, call, put, get }
}

describe('DEC-264 — vista da Agenda guardada na conta', () => {
  it('chaves fechadas: só a vista do Dia e da Semana, só «lines» ou «grid»', () => {
    expect(isMemberPreference('agenda.layout.day', 'lines')).toBe(true)
    expect(isMemberPreference('agenda.layout.week', 'grid')).toBe(true)
    expect(isMemberPreference('agenda.layout.day', 'cards')).toBe(false)
    expect(isMemberPreference('theme', 'dark')).toBe(false)
  })

  it('grava e lê a própria escolha; a última escrita ganha', async () => {
    const t = testApp()
    try {
      expect(await t.get('clinic-demo-a', 'user_synth_owner_a')).toEqual({})
      expect((await t.put('clinic-demo-a', 'user_synth_owner_a', 'agenda.layout.day', 'lines')).status).toBe(200)
      expect((await t.put('clinic-demo-a', 'user_synth_owner_a', 'agenda.layout.week', 'grid')).status).toBe(200)
      expect((await t.put('clinic-demo-a', 'user_synth_owner_a', 'agenda.layout.day', 'grid')).status).toBe(200)
      expect(await t.get('clinic-demo-a', 'user_synth_owner_a')).toEqual({
        'agenda.layout.day': 'grid',
        'agenda.layout.week': 'grid',
      })
    } finally {
      t.boot.close()
    }
  })

  it('recusa chave ou valor fora da lista', async () => {
    const t = testApp()
    try {
      expect((await t.put('clinic-demo-a', 'user_synth_owner_a', 'agenda.layout.day', 'cards')).status).toBe(400)
      expect((await t.put('clinic-demo-a', 'user_synth_owner_a', 'theme', 'dark')).status).toBe(400)
    } finally {
      t.boot.close()
    }
  })

  it('nunca mostra a escolha de outra pessoa nem de outra clínica', async () => {
    const t = testApp()
    try {
      await t.put('clinic-demo-a', 'user_synth_multi', 'agenda.layout.day', 'lines')
      expect(await t.get('clinic-demo-a', 'user_synth_owner_a')).toEqual({})
      expect(await t.get('clinic-demo-b', 'user_synth_multi')).toEqual({})
      expect(await t.get('clinic-demo-a', 'user_synth_multi')).toEqual({ 'agenda.layout.day': 'lines' })
      // Sem acesso à clínica: nem lê nem grava.
      expect((await t.call('clinic-demo-b', 'user_synth_attendant_a')).status).toBe(403)
      expect((await t.put('clinic-demo-b', 'user_synth_attendant_a', 'agenda.layout.day', 'lines')).status).toBe(403)
      expect((await t.call('clinic-demo-a', 'user_synth_no_access')).status).toBe(403)
    } finally {
      t.boot.close()
    }
  })

  it('a purga da clínica apaga as preferências dos membros', async () => {
    const t = testApp()
    try {
      await t.put('clinic-demo-a', 'user_synth_owner_a', 'agenda.layout.day', 'lines')
      await t.put('clinic-demo-b', 'user_synth_owner_b', 'agenda.layout.day', 'lines')
      deleteAllPushSubscriptionsForTenant(t.boot.db, 'clinic-demo-a')
      const n = (tenant: string) =>
        t.boot.raw.prepare('SELECT COUNT(*) AS n FROM member_preferences WHERE tenant_id = ?').get(tenant) as { n: number }
      expect(n('clinic-demo-a').n).toBe(0)
      expect(n('clinic-demo-b').n).toBe(1)
    } finally {
      t.boot.close()
    }
  })
})
