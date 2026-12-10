/**
 * DEC-252 / REQ-122 / REQ-123 — rotas da avaliação na página web e cópia para o D1 central.
 */
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { asyncFromSync } from '../db/admin/async-store'
import { createControllableClock } from '../db/clock'
import { bootAdminDb } from '../db/test-db'
import {
  deleteCentralClientFeedbackForConversation,
  deleteCentralClientFeedbackForTenant,
  purgeExpiredCentralClientFeedbackComments,
  readCentralClientFeedbackSummary,
} from '../client-feedback/central'
import type { WorkerBindings } from '../worker/bindings'
import { issueClientWebLink, type ClientWebSession } from './links'
import { adminDbAsD1 } from './test-d1'
import { createClientWebRoutes, pageVersionOf } from './routes'

const ORIGIN = 'https://app.test'
const ENV = { CF_VERSION_METADATA: { id: 'abcdef1234', tag: '12.08', timestamp: '2026-12-08T10:00:00Z' } } as unknown as WorkerBindings
const LINK = { tenantId: 'clinic-a', bindingId: 'bind-a', contactId: 'ctc-1', conversationId: 'cnv-1', purpose: 'home' as const }
const NOW = 1_800_000_000_000

function setup(answer: 'saved' | 'expired' = 'saved') {
  const { db, close } = bootAdminDb()
  const clock = createControllableClock(NOW)
  const d1 = adminDbAsD1(db)
  const seen: Array<{ kind: string; session: ClientWebSession; input: unknown }> = []
  const app = new Hono<{ Bindings: WorkerBindings }>().route(
    '/',
    createClientWebRoutes({
      dbFactory: () => d1,
      clockFactory: () => clock,
      stateLookup: async () => ({ clinicName: 'Clínica Aurora', firstName: null, timezone: 'America/Sao_Paulo', appointments: [] }),
      feedbackOfferLookup: async (_e, session, input) => {
        seen.push({ kind: 'offer', session, input })
        return input.purpose === 'cancel' ? { ask: false, reason: 'recent' } : { ask: true, feedbackId: 'cfb-1', purpose: 'book' }
      },
      feedbackAnswerLookup: async (_e, session, input) => {
        seen.push({ kind: 'answer', session, input })
        if (answer === 'expired') return { status: 'expired' }
        return {
          status: 'saved',
          feedback: {
            id: 'cfb-1',
            conversationId: session.conversationId,
            purpose: 'book',
            serviceName: 'Depilação a laser',
            hadSignal: true,
            pageVersion: '12.08',
            pageVersionAt: NOW - 1000,
            offeredAt: NOW - 500,
            choice: 'hard',
            answeredAt: NOW,
            comment: 'Não achei a Gi',
            commentedAt: NOW,
          },
        }
      },
    }),
  )
  const call = (path: string, cookie?: string, body?: unknown) =>
    app.request(
      `${ORIGIN}${path}`,
      { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body ?? {}) },
      ENV,
    )
  const login = async () => {
    const { token } = await issueClientWebLink(d1, clock, LINK)
    const res = await call('/api/c/exchange', undefined, { token })
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  }
  return { db, call, login, seen, close, clock }
}

describe('rotas da avaliação', () => {
  it('sem sessão responde 401', async () => {
    const t = setup()
    try {
      expect((await t.call('/api/c/feedback/offer', undefined, { purpose: 'book' })).status).toBe(401)
      expect((await t.call('/api/c/feedback', undefined, { feedbackId: 'x', choice: 'easy' })).status).toBe(401)
    } finally {
      t.close()
    }
  })

  it('usa só a sessão (nunca tenant ou contato do pedido) e passa a versão da página', async () => {
    const t = setup()
    try {
      const cookie = await t.login()
      const offer = await t.call('/api/c/feedback/offer', cookie, { purpose: 'book', serviceId: 'svc-1', tenantId: 'clinic-evil', contactId: 'ctc-evil' })
      expect(await offer.json()).toEqual({ ask: true, feedbackId: 'cfb-1', purpose: 'book' })
      expect(await (await t.call('/api/c/feedback/offer', cookie, { purpose: 'cancel' })).json()).toEqual({ ask: false })
      for (const s of t.seen) {
        expect(s.session).toMatchObject({ tenantId: 'clinic-a', contactId: 'ctc-1', conversationId: 'cnv-1' })
        expect(JSON.stringify(s.input)).not.toMatch(/evil/)
      }
      expect(t.seen[0]!.input).toMatchObject({ pageVersion: '12.08', pageVersionAt: Date.parse('2026-12-08T10:00:00Z') })
    } finally {
      t.close()
    }
  })

  it('a resposta guardada vai para o D1 central sem nome nem telefone', async () => {
    const t = setup()
    try {
      const cookie = await t.login()
      const res = await t.call('/api/c/feedback', cookie, { feedbackId: 'cfb-1', choice: 'hard', comment: 'Não achei a Gi' })
      expect(await res.json()).toEqual({ status: 'saved' })
      const row = t.db.get(`SELECT * FROM client_feedback WHERE id = 'cfb-1'`) as Record<string, unknown>
      expect(row).toMatchObject({
        tenant_id: 'clinic-a',
        conversation_id: 'cnv-1',
        purpose: 'book',
        service_name: 'Depilação a laser',
        had_signal: 1,
        page_version: '12.08',
        choice: 'hard',
        comment: 'Não achei a Gi',
      })
      expect(Object.keys(row).filter((k) => /contact|phone|wa_id/.test(k))).toEqual([])
    } finally {
      t.close()
    }
  })

  it('resposta recusada pela clínica não é copiada', async () => {
    const t = setup('expired')
    try {
      const cookie = await t.login()
      const res = await t.call('/api/c/feedback', cookie, { feedbackId: 'cfb-1', choice: 'hard' })
      expect(res.status).toBe(409)
      expect(t.db.get(`SELECT COUNT(*) AS n FROM client_feedback`)).toEqual({ n: 0 })
    } finally {
      t.close()
    }
  })
})

describe('cópia central (D1)', () => {
  it('texto some aos 90 dias, a escolha fica; sai com a conversa e com a clínica', async () => {
    const t = setup()
    try {
      const cookie = await t.login()
      await t.call('/api/c/feedback', cookie, { feedbackId: 'cfb-1', choice: 'hard', comment: 'x' })
      const db = asyncFromSync(t.db)
      expect(await purgeExpiredCentralClientFeedbackComments(db, NOW + 89 * 86_400_000)).toBe(0)
      expect(await purgeExpiredCentralClientFeedbackComments(db, NOW + 90 * 86_400_000)).toBe(1)
      expect(t.db.get(`SELECT choice, comment FROM client_feedback`)).toEqual({ choice: 'hard', comment: null })
      const summary = await readCentralClientFeedbackSummary(db, { sinceMs: NOW - 1, nowMs: NOW })
      expect(summary).toMatchObject({ total: 1, counts: { hard: 1 }, withComment: 0, tenants: 1 })
      expect(await deleteCentralClientFeedbackForConversation(db, 'clinic-a', 'cnv-other')).toBe(0)
      expect(await deleteCentralClientFeedbackForConversation(db, 'clinic-a', 'cnv-1')).toBe(1)
      await t.call('/api/c/feedback', cookie, { feedbackId: 'cfb-1', choice: 'hard', comment: 'x' })
      expect(await deleteCentralClientFeedbackForTenant(db, 'clinic-a')).toBe(1)
    } finally {
      t.close()
    }
  })

  it('sem binding de versão, a versão fica nula', () => {
    expect(pageVersionOf({} as WorkerBindings)).toEqual({ version: null, at: null })
    expect(pageVersionOf({ CF_VERSION_METADATA: { id: 'abcdef1234' } } as unknown as WorkerBindings)).toEqual({ version: 'abcdef12', at: null })
  })
})
