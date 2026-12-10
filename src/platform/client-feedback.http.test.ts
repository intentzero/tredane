/**
 * DEC-252(11) / REQ-123 / AC-107 — PA-21: avaliações das clientes na Platform Admin.
 */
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
import { copyCentralClientFeedback, setCentralClientFeedbackSetting, type CentralFeedbackCopy } from '../client-feedback/central'

const SUPER = 'user_synth_superadmin'
const NOW = 3_100_000_000_000
const DAY = 86_400_000

function testApp() {
  const boot = bootAdminDb()
  const clock = createControllableClock(NOW)
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(boot.db),
  }
  const app = createApp({ authServicesFactory: () => services, syncAdminDbFactory: () => boot.db, clockFactory: () => clock })
  const call = (user: string, path: string) => app.request(`http://localhost${path}`, { headers: { Authorization: synthAuthHeader(user) } })
  return { boot, call, db: asyncFromSync(boot.db), close: boot.close }
}

const fb = (id: string, over: Partial<CentralFeedbackCopy> = {}): CentralFeedbackCopy => ({
  id,
  conversationId: `cnv_${id}`,
  purpose: 'book',
  serviceName: 'Depilação a laser',
  hadSignal: false,
  pageVersion: '12.08',
  pageVersionAt: NOW - 2 * DAY,
  offeredAt: NOW - DAY,
  choice: 'easy',
  answeredAt: NOW - DAY,
  comment: null,
  commentedAt: null,
  ...over,
})

async function seed(db: ReturnType<typeof asyncFromSync>) {
  const put = (tenantId: string, f: CentralFeedbackCopy) => copyCentralClientFeedback(db, { tenantId, tenantName: tenantId === 'clinic-demo-a' ? 'Clínica Aurora' : 'Espaço Lume', feedback: f, nowMs: NOW })
  await put('clinic-demo-a', fb('f1'))
  await put('clinic-demo-a', fb('f2', { choice: 'hard', comment: '=Não achei a Gi', commentedAt: NOW - DAY, purpose: 'reschedule' }))
  await put('clinic-demo-b', fb('f3', { choice: 'medium', comment: 'Demorei a achar a hora', commentedAt: NOW - 2 * DAY }))
  await put('clinic-demo-b', fb('f4', { answeredAt: NOW - 60 * DAY, choice: 'hard', comment: 'antigo', commentedAt: NOW - 60 * DAY }))
  await setCentralClientFeedbackSetting(db, 'clinic-demo-b', false, NOW)
}

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

describe('HTTP — avaliações das clientes (PA-21)', () => {
  it('só superadmin', async () => {
    const ctx = testApp()
    try {
      expect((await ctx.call('user_synth_owner_a', '/api/platform/client-feedback')).status).toBe(403)
      expect((await ctx.call('user_synth_owner_a', '/api/platform/client-feedback/export.csv')).status).toBe(403)
    } finally {
      ctx.close()
    }
  })

  it('números, comentários e filtros; abrir fica na auditoria', async () => {
    const ctx = testApp()
    try {
      await seed(ctx.db)
      const res = await ctx.call(SUPER, '/api/platform/client-feedback?days=30')
      expect(res.status).toBe(200)
      const body = (await res.json()) as Json
      expect(body.summary).toMatchObject({ total: 3, counts: { easy: 1, medium: 1, hard: 1 }, withComment: 2, tenants: 2, disabledTenants: 1 })
      expect(body.summary.byPurpose.find((p: Json) => p.purpose === 'reschedule')).toMatchObject({ total: 1, hard: 1 })
      expect(body.comments.map((c: Json) => c.comment)).toEqual(['=Não achei a Gi', 'Demorei a achar a hora'])
      expect(JSON.stringify(body)).not.toMatch(/contact|phone|waId/i)
      expect(body.commentCounts).toEqual({ all: 2, medium: 1, hard: 1 })

      const hard = (await (await ctx.call(SUPER, '/api/platform/client-feedback?days=90&choice=hard')).json()) as Json
      expect(hard.comments.map((c: Json) => c.comment)).toEqual(['=Não achei a Gi', 'antigo'])
      const q = (await (await ctx.call(SUPER, '/api/platform/client-feedback?days=30&q=HORA')).json()) as Json
      expect(q.comments.map((c: Json) => c.comment)).toEqual(['Demorei a achar a hora'])
      const one = (await (await ctx.call(SUPER, '/api/platform/client-feedback?tenantId=clinic-demo-a')).json()) as Json
      expect(one.summary).toMatchObject({ total: 2, disabledTenants: 0 })

      const audit = await ctx.db.all<{ action: string; actor_clerk_user_id: string }>(
        `SELECT action, actor_clerk_user_id FROM central_audit_events WHERE action LIKE 'client_feedback.%'`,
      )
      expect(audit).toHaveLength(4)
      expect(audit.every((a) => a.action === 'client_feedback.read' && a.actor_clerk_user_id === SUPER)).toBe(true)
    } finally {
      ctx.close()
    }
  })

  it('exportar CSV: comentários do filtro, sem fórmula a correr, fica na auditoria', async () => {
    const ctx = testApp()
    try {
      await seed(ctx.db)
      const res = await ctx.call(SUPER, '/api/platform/client-feedback/export.csv?days=30')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toMatch(/text\/csv/)
      const csv = await res.text()
      const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n')
      expect(lines[0]).toBe('resposta,comentario,clinica,proposito,servico,sinal,versao,quando_iso')
      expect(lines).toHaveLength(3)
      expect(lines[1]).toContain("'=Não achei a Gi")
      expect(lines[1]).toContain('Remarcar')
      const audit = await ctx.db.get<{ metadata_json: string }>(
        `SELECT metadata_json FROM central_audit_events WHERE action = 'client_feedback.export'`,
      )
      expect(JSON.parse(audit!.metadata_json)).toMatchObject({ days: 30, rows: 2 })
    } finally {
      ctx.close()
    }
  })
})
