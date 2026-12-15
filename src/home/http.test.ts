import { describe, expect, it } from 'vitest'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { bootClinicDb } from '../clinic/test-db'
import { createMemoryHomeRegistry } from './gateway'

function testHomeApp() {
  const admin = bootAdminDb()
  const clinics = new Map<string, ReturnType<typeof bootClinicDb>>()
  const homeRegistry = createMemoryHomeRegistry((tenantId) => {
    let boot = clinics.get(tenantId)
    if (!boot) {
      boot = bootClinicDb()
      clinics.set(tenantId, boot)
    }
    return { db: boot.db, clock: boot.clock }
  })
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({
      authorizedParties: ['http://localhost:5173'],
    }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(admin.db),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => admin.db,
    homeGatewayFactory: (_env, tenantId) => homeRegistry(tenantId),
  })
  return {
    app,
    close: () => {
      for (const c of clinics.values()) c.close()
      admin.close()
    },
    get: (userId: string, tenantId: string) =>
      app.request(`http://localhost/api/tenants/${tenantId}/home`, {
        headers: { Authorization: synthAuthHeader(userId) },
      }),
  }
}

describe('HTTP — Início (TEL-14 / DEC-240)', () => {
  it('owner e atendente leem o resumo; outra clínica recebe 403', async () => {
    const { close, get } = testHomeApp()
    try {
      const owner = await get('user_synth_owner_a', 'clinic-demo-a')
      expect(owner.status).toBe(200)
      const body = (await owner.json()) as {
        needsYou: { pendingPix: number }
        clinic: { whatsapp: string }
      }
      expect(body.needsYou.pendingPix).toBe(0)
      expect(body.clinic.whatsapp).toBe('disconnected')

      // DEC-286: o dinheiro dos indicadores só chega à responsável.
      type Ind = { indicators: { windows: Array<{ arrived: number; revenueCents: number | null }> } }
      expect((body as unknown as Ind).indicators.windows.at(-1)).toMatchObject({ arrived: 0, revenueCents: 0 })

      // DEC-326 (3): os sinais pagos hoje também.
      type Today = { todayPix: { signalsPaidCount: number | null } }
      expect((body as unknown as Today).todayPix.signalsPaidCount).toBe(0)

      const att = await get('user_synth_attendant_a', 'clinic-demo-a')
      expect(att.status).toBe(200)
      const attBody = (await att.json()) as Ind & Today
      expect(attBody.indicators.windows.at(-1)).toMatchObject({
        arrived: 0,
        revenueCents: null,
      })
      expect(attBody.todayPix).toEqual({ signalsPaidCount: null, signalsPaidCents: null })

      const other = await get('user_synth_owner_b', 'clinic-demo-a')
      expect(other.status).toBe(403)

      const anon = await get('user_synth_no_access', 'clinic-demo-a')
      expect(anon.status).toBe(403)
    } finally {
      close()
    }
  })
})
