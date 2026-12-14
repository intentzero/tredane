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
import { createControllableClock } from '../db/clock'
import { refreshTenantHealth } from '../ops/health-summary'

const SUPER = 'user_synth_superadmin'
const T0 = 3_100_000_000_000

const snap = (over: Record<string, unknown> = {}) => ({
  tenantId: 'x',
  schemaVersion: 41,
  schemaReady: true,
  pendingOutbox: 0,
  failedOutbox: 0,
  uncertainOutbound: 0,
  llmJobsOpen: 2,
  llmJobsFailed1h: 0,
  contactCount: 12,
  messageCount: 340,
  appointmentCount: 7,
  attachmentMetaCount: 5,
  ...over,
})

function testApp(
  stub: (tenantId: string) => Promise<unknown> = async () => snap(),
  templateSync: (tenantId: string) => Promise<unknown> = async () => ({
    status: 'synced',
    templates: 7,
    created: 2,
    createFailed: 0,
  }),
) {
  const boot = bootAdminDb()
  const clock = createControllableClock(T0)
  const calls: string[] = []
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(boot.db),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => boot.db,
    clockFactory: () => clock,
    templateSyncFactory: () => async (tenantId) => {
      calls.push(`sync:${tenantId}`)
      return (await templateSync(tenantId)) as never
    },
    ops: {
      clinicStubFactory: (_env, tenantId) => ({
        getOpsSnapshot: async () => {
          calls.push(tenantId)
          return (await stub(tenantId)) as never
        },
        ping: async (tid: string) => ({ ok: true as const, tenantId: tid, value: 'pong' }),
        getWhatsappTemplateStates: async () => {
          calls.push(`templates:${tenantId}`)
          return [
            {
              name: 'tredane_confirmacao_presenca',
              language: 'pt_BR',
              status: 'rejected' as const,
              source: 'meta' as const,
              rejectedReason: 'INVALID_FORMAT',
              createError: null,
              metaPresent: true,
              syncedAt: T0,
              submitToMeta: true,
            },
          ]
        },
      }),
    },
  })
  const call = (user: string, path: string, method = 'GET') =>
    app.request(`http://localhost${path}`, { method, headers: { Authorization: synthAuthHeader(user) } })
  return { app, boot, clock, calls, call, db: asyncFromSync(boot.db), close: boot.close }
}

type Clinic = {
  tenantId: string
  name: string
  situation: string
  stale: boolean
  tenantStatus: string
  alerts: Array<{ kind: string }>
  counts: Record<string, unknown> | null
  readAt: number | null
}
type Overview = {
  summaryAt: number | null
  refreshIntervalMs: number
  totals: Record<string, number>
  clinics: Clinic[]
}

describe('HTTP — saúde na Platform Admin (#833, DEC-193)', () => {
  it('a visão global lê o resumo gravado e não consulta o Durable Object', async () => {
    const ctx = testApp()
    try {
      await refreshTenantHealth(ctx.db, 'clinic-demo-a', async () => snap({ failedOutbox: 2 }), T0)
      ctx.calls.length = 0
      const res = await ctx.call(SUPER, '/api/platform/health')
      expect(res.status).toBe(200)
      const body = (await res.json()) as Overview
      expect(ctx.calls).toEqual([])
      const a = body.clinics.find((c) => c.tenantId === 'clinic-demo-a')!
      expect(a).toMatchObject({ situation: 'attention', stale: false, readAt: T0 })
      expect(a.counts).toMatchObject({ failedOutbox: 2, llmJobsOpen: 2, schemaVersion: 41 })
      // Volume (Q-PA-04): só números.
      expect(a.counts).toMatchObject({ contactCount: 12, messageCount: 340, appointmentCount: 7, attachmentCount: 5 })
      expect(body.summaryAt).toBe(T0)
      expect(body.refreshIntervalMs).toBe(600_000)
      expect(body.totals).toMatchObject({ attention: 1, llmJobsOpen: 2 })
      // Clínicas sem leitura aparecem como «sem dados».
      const others = body.clinics.filter((c) => c.tenantId !== 'clinic-demo-a' && c.tenantStatus === 'active')
      expect(others.length).toBeGreaterThan(0)
      expect(others.every((c) => c.situation === 'no_data' && c.counts === null)).toBe(true)
      expect(JSON.stringify(body)).not.toMatch(/mensagem|message_body|phone|token/i)
    } finally {
      ctx.close()
    }
  })

  it('clínica suspensa aparece «inativa» e não conta nos totais', async () => {
    const ctx = testApp()
    try {
      await refreshTenantHealth(ctx.db, 'clinic-demo-b', async () => snap(), T0)
      ctx.boot.db.run(`UPDATE tenants SET status = 'suspended' WHERE id = 'clinic-demo-b'`)
      const body = (await (await ctx.call(SUPER, '/api/platform/health')).json()) as Overview
      const b = body.clinics.find((c) => c.tenantId === 'clinic-demo-b')!
      expect(b.situation).toBe('inactive')
      expect(b.counts).not.toBeNull()
      expect(body.totals.normal).toBe(0)
    } finally {
      ctx.close()
    }
  })

  it('leitura falhada marca «stale» e conta como sem resposta', async () => {
    const ctx = testApp()
    try {
      await refreshTenantHealth(ctx.db, 'clinic-demo-a', async () => snap(), T0)
      await refreshTenantHealth(ctx.db, 'clinic-demo-a', async () => { throw new Error('x') }, T0 + 600_000)
      const body = (await (await ctx.call(SUPER, '/api/platform/health')).json()) as Overview
      expect(body.clinics.find((c) => c.tenantId === 'clinic-demo-a')).toMatchObject({ stale: true, situation: 'normal' })
      expect(body.totals.unreachable).toBe(1)
    } finally {
      ctx.close()
    }
  })

  it('«atualizar» relê só esta clínica, grava e devolve a saúde', async () => {
    const ctx = testApp(async () => snap({ pendingOutbox: 12 }))
    try {
      const res = await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-a/health/refresh', 'POST')
      expect(res.status).toBe(200)
      const body = (await res.json()) as { health: Clinic }
      expect(ctx.calls).toEqual(['clinic-demo-a'])
      expect(body.health).toMatchObject({ situation: 'attention', readAt: T0 })
      expect(body.health.alerts.map((a) => a.kind)).toEqual(['outbox.stale'])
      // O resumo ficou gravado: a visão global já o mostra sem tocar no DO.
      ctx.calls.length = 0
      const global = (await (await ctx.call(SUPER, '/api/platform/health')).json()) as Overview
      expect(global.clinics.find((c) => c.tenantId === 'clinic-demo-a')?.situation).toBe('attention')
      expect(ctx.calls).toEqual([])
    } finally {
      ctx.close()
    }
  })

  it('«atualizar» com o DO em baixo devolve 200 com a clínica marcada sem resposta', async () => {
    const ctx = testApp(async () => { throw new Error('do_down') })
    try {
      const res = await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-a/health/refresh', 'POST')
      expect(res.status).toBe(200)
      expect(((await res.json()) as { health: Clinic }).health).toMatchObject({ stale: true, situation: 'no_data' })
    } finally {
      ctx.close()
    }
  })

  it('«atualizar» recusa clínica suspensa (403) e inexistente (404) sem tocar no DO', async () => {
    const ctx = testApp()
    try {
      ctx.boot.db.run(`UPDATE tenants SET status = 'suspended' WHERE id = 'clinic-demo-b'`)
      expect((await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-b/health/refresh', 'POST')).status).toBe(403)
      expect((await ctx.call(SUPER, '/api/platform/tenants/nao-existe/health/refresh', 'POST')).status).toBe(404)
      expect(ctx.calls).toEqual([])
    } finally {
      ctx.close()
    }
  })

  it('GET por clínica devolve a saúde; 404 se não existe', async () => {
    const ctx = testApp()
    try {
      await refreshTenantHealth(ctx.db, 'clinic-demo-a', async () => snap({ schemaReady: false }), T0)
      const ok = await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-a/health')
      expect(ok.status).toBe(200)
      expect(((await ok.json()) as { health: Clinic }).health).toMatchObject({ situation: 'critical' })
      expect((await ctx.call(SUPER, '/api/platform/tenants/nao-existe/health')).status).toBe(404)
    } finally {
      ctx.close()
    }
  })

  it('só o superadmin: owners e flags não booleanas recebem 403', async () => {
    const ctx = testApp()
    try {
      for (const user of ['user_synth_owner_a', 'user_synth_string_super', 'user_synth_public_super']) {
        for (const [path, method] of [
          ['/api/platform/health', 'GET'],
          ['/api/platform/tenants/clinic-demo-a/health', 'GET'],
          ['/api/platform/tenants/clinic-demo-a/health/refresh', 'POST'],
          ['/api/platform/tenants/clinic-demo-a/whatsapp-templates', 'GET'],
          ['/api/platform/tenants/clinic-demo-a/whatsapp-templates/sync', 'POST'],
        ] as const) {
          expect((await ctx.call(user, path, method)).status, `${user} ${path}`).toBe(403)
        }
      }
      expect(ctx.calls).toEqual([])
    } finally {
      ctx.close()
    }
  })

  it('modelos do WhatsApp (DEC-311): lê o DO desta clínica, com o motivo da Meta; recusa suspensa e inexistente', async () => {
    const ctx = testApp()
    try {
      const res = await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-a/whatsapp-templates')
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      const body = (await res.json()) as { templates: Array<Record<string, unknown>>; clinicalAccess: boolean }
      expect(body.clinicalAccess).toBe(false)
      expect(body.templates[0]).toMatchObject({ status: 'rejected', rejectedReason: 'INVALID_FORMAT' })
      expect(ctx.calls).toEqual(['templates:clinic-demo-a'])

      ctx.calls.length = 0
      ctx.boot.db.run(`UPDATE tenants SET status = 'suspended' WHERE id = 'clinic-demo-b'`)
      expect((await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-b/whatsapp-templates')).status).toBe(403)
      expect((await ctx.call(SUPER, '/api/platform/tenants/nao-existe/whatsapp-templates')).status).toBe(404)
      expect(ctx.calls).toEqual([])
    } finally {
      ctx.close()
    }
  })
  it('«Sincronizar agora» (DEC-311): corre a sincronização desta clínica, audita só estado e contagens e devolve os modelos', async () => {
    const ctx = testApp()
    try {
      const res = await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-a/whatsapp-templates/sync', 'POST')
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      const body = (await res.json()) as {
        result: Record<string, unknown>
        templates: Array<Record<string, unknown>>
        clinicalAccess: boolean
      }
      expect(body.result).toEqual({ status: 'synced', templates: 7, created: 2, createFailed: 0 })
      expect(body.templates[0]).toMatchObject({ name: 'tredane_confirmacao_presenca', status: 'rejected' })
      expect(body.clinicalAccess).toBe(false)
      expect(ctx.calls).toEqual(['sync:clinic-demo-a', 'templates:clinic-demo-a'])
      const audit = ctx.boot.db.all<{ action: string; tenant_id: string; outcome: string; metadata_json: string; actor_clerk_user_id: string }>(
        `SELECT action, tenant_id, outcome, metadata_json, actor_clerk_user_id FROM central_audit_events WHERE action = 'whatsapp.templates_sync'`,
      )
      expect(audit).toHaveLength(1)
      expect(audit[0]).toMatchObject({ tenant_id: 'clinic-demo-a', outcome: 'success', actor_clerk_user_id: SUPER })
      expect(JSON.parse(audit[0]!.metadata_json)).toEqual({ status: 'synced', templates: 7, created: 2, createFailed: 0 })
    } finally {
      ctx.close()
    }
  })

  it('«Sincronizar agora»: falha ou exceção da sincronização fica na auditoria como erro e não chega ao cliente como 500', async () => {
    const ctx = testApp(undefined, async () => {
      throw new Error('token secreto não pode sair')
    })
    try {
      const res = await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-a/whatsapp-templates/sync', 'POST')
      expect(res.status).toBe(200)
      const text = await res.text()
      expect(text).not.toContain('secreto')
      expect(JSON.parse(text).result).toEqual({ status: 'failed', errorCode: 'sync_threw' })
      const audit = ctx.boot.db.all<{ outcome: string }>(
        `SELECT outcome FROM central_audit_events WHERE action = 'whatsapp.templates_sync'`,
      )
      expect(audit).toEqual([{ outcome: 'error' }])
    } finally {
      ctx.close()
    }
  })

  it('«Sincronizar agora»: recusa clínica suspensa ou inexistente sem chamar a Meta', async () => {
    const ctx = testApp()
    try {
      ctx.boot.db.run(`UPDATE tenants SET status = 'suspended' WHERE id = 'clinic-demo-b'`)
      expect((await ctx.call(SUPER, '/api/platform/tenants/clinic-demo-b/whatsapp-templates/sync', 'POST')).status).toBe(403)
      expect((await ctx.call(SUPER, '/api/platform/tenants/nao-existe/whatsapp-templates/sync', 'POST')).status).toBe(404)
      expect(ctx.calls).toEqual([])
    } finally {
      ctx.close()
    }
  })
})
