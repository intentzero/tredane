/**
 * DEC-252 / REQ-122 / AC-103 — «Foi fácil marcar?» na página web: quando aparece e o que se guarda.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { ingestContactMessage, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import {
  CLIENT_FEEDBACK_ANSWER_WINDOW_MS,
  CLIENT_FEEDBACK_COMMENT_TTL_MS,
  CLIENT_FEEDBACK_INTERVAL_MS,
  answerClientFeedback,
  isStopRequested,
  markStopRequested,
  offerClientFeedback,
  readClientFeedbackOverviewOp,
  updateClientFeedbackSettingsOp,
} from './client-feedback'

const TENANT = 'clinic-demo-a'
const T0 = Date.UTC(2026, 11, 9, 15)
const DAY = 24 * 60 * 60 * 1000

function boot() {
  const clock = createControllableClock(T0)
  const { db, close } = bootClinicDb({ clock })
  const owner = workerCaller(TENANT, 'user_synth_owner_a')
  const contact = (n: number) => {
    const r = ingestContactMessage(
      db,
      owner,
      { providerEventKey: `wa:fb:${n}`, channel: 'whatsapp', address: `55119870010${n}`, body: 'oi' },
      clock,
    )
    return { contactId: r.contact!.id, conversationId: r.conversation!.id }
  }
  const offer = (s: { contactId: string; conversationId: string }, purpose: unknown = 'book') =>
    offerClientFeedback(db, { tenantId: TENANT, ...s, purpose }, clock)
  return { db, close, clock, owner, contact, offer }
}

describe('quando a pergunta aparece', () => {
  it('aparece por defeito e no máximo uma vez a cada 30 dias por contato', () => {
    const t = boot()
    const a = t.contact(1)
    expect(t.offer(a)).toMatchObject({ ask: true, purpose: 'book' })
    // Não respondeu: conta igual (desde a última mostrada).
    expect(t.offer(a, 'reschedule')).toEqual({ ask: false, reason: 'recent' })
    t.clock.advance(CLIENT_FEEDBACK_INTERVAL_MS - 1)
    expect(t.offer(a, 'cancel')).toEqual({ ask: false, reason: 'recent' })
    t.clock.advance(1)
    expect(t.offer(a, 'cancel')).toMatchObject({ ask: true, purpose: 'cancel' })
    // Outro contato não é afetado.
    expect(t.offer(t.contact(2))).toMatchObject({ ask: true })
    t.close()
  })

  it('não aparece com a pergunta desligada pela responsável', () => {
    const t = boot()
    updateClientFeedbackSettingsOp(t.db, t.owner, { enabled: false }, t.clock)
    expect(t.offer(t.contact(1))).toEqual({ ask: false, reason: 'disabled' })
    t.close()
  })

  it('não aparece a quem pediu para parar as automações (DEC-114), mesmo depois de a IA voltar', () => {
    const t = boot()
    const a = t.contact(1)
    expect(isStopRequested(t.db, TENANT, a.conversationId)).toBe(false)
    markStopRequested(t.db, TENANT, a.conversationId, t.clock)
    expect(isStopRequested(t.db, TENANT, a.conversationId)).toBe(true)
    // A DEC-225 limpa a pausa da IA; o pedido para parar fica.
    t.db.run(`UPDATE conversations SET ai_reply_paused_at = NULL, ai_reply_pause_reason = NULL WHERE id = ?`, a.conversationId)
    expect(t.offer(a)).toEqual({ ask: false, reason: 'stop_requested' })
    t.close()
  })

  it('não aparece a contato bloqueado', () => {
    const t = boot()
    const a = t.contact(1)
    t.db.run(`UPDATE contacts SET blocked_at = ? WHERE id = ?`, T0, a.contactId)
    expect(t.offer(a)).toEqual({ ask: false, reason: 'blocked' })
    t.close()
  })

  it('propósito fora da lista não regista nada', () => {
    const t = boot()
    const a = t.contact(1)
    expect(t.offer(a, 'pay')).toEqual({ ask: false, reason: 'invalid' })
    expect(t.offer(a)).toMatchObject({ ask: true })
    t.close()
  })
})

describe('resposta', () => {
  it('guarda escolha e comentário sem nome nem telefone; nada muda na conversa', () => {
    const t = boot()
    const a = t.contact(1)
    const before = t.db.get(`SELECT ai_reply_paused_at, ai_reply_pause_reason FROM conversations WHERE id = ?`, a.conversationId)
    const offered = t.offer(a)
    if (!offered.ask) throw new Error('esperava pergunta')
    const id = offered.feedbackId
    expect(answerClientFeedback(t.db, { tenantId: TENANT, contactId: a.contactId, feedbackId: id, choice: 'medium' }, t.clock)).toMatchObject({
      status: 'saved',
      feedback: { choice: 'medium', comment: null },
    })
    // Pode mudar de escolha até mandar o comentário.
    const saved = answerClientFeedback(
      t.db,
      { tenantId: TENANT, contactId: a.contactId, feedbackId: id, choice: 'hard', comment: '  Não achei a Gi  ' },
      t.clock,
    )
    expect(saved).toMatchObject({ status: 'saved', feedback: { choice: 'hard', comment: 'Não achei a Gi' } })
    expect(answerClientFeedback(t.db, { tenantId: TENANT, contactId: a.contactId, feedbackId: id, choice: 'easy' }, t.clock)).toEqual({
      status: 'closed',
    })
    const row = t.db.get<Record<string, unknown>>(`SELECT * FROM client_feedback WHERE id = ?`, id)!
    expect(Object.keys(row).some((k) => /name|phone|wa_id/.test(k) && k !== 'service_name')).toBe(false)
    expect(t.db.get(`SELECT ai_reply_paused_at, ai_reply_pause_reason FROM conversations WHERE id = ?`, a.conversationId)).toEqual(before)
    expect(t.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM pending_communications`)!.n).toBe(0)
    t.close()
  })

  it('recusa comentário em «Fácil», texto longo, outro contato e resposta fora de prazo', () => {
    const t = boot()
    const a = t.contact(1)
    const b = t.contact(2)
    const offered = t.offer(a)
    if (!offered.ask) throw new Error('esperava pergunta')
    const base = { tenantId: TENANT, contactId: a.contactId, feedbackId: offered.feedbackId }
    expect(answerClientFeedback(t.db, { ...base, choice: 'easy', comment: 'tudo bem' }, t.clock).status).toBe('invalid')
    expect(answerClientFeedback(t.db, { ...base, choice: 'hard', comment: 'x'.repeat(501) }, t.clock).status).toBe('invalid')
    expect(answerClientFeedback(t.db, { ...base, choice: 'meh' }, t.clock).status).toBe('invalid')
    expect(answerClientFeedback(t.db, { ...base, contactId: b.contactId, choice: 'hard' }, t.clock).status).toBe('not_found')
    t.clock.advance(CLIENT_FEEDBACK_ANSWER_WINDOW_MS + 1)
    expect(answerClientFeedback(t.db, { ...base, choice: 'hard' }, t.clock).status).toBe('expired')
    t.close()
  })
})

describe('o que a responsável vê (M-107, M-108)', () => {
  it('conta 30 dias, só mostra a percentagem com 5 respostas e apaga o texto aos 90 dias', () => {
    const t = boot()
    const answer = (n: number, choice: 'easy' | 'medium' | 'hard', comment?: string) => {
      const s = t.contact(n)
      const o = t.offer(s)
      if (!o.ask) throw new Error('esperava pergunta')
      answerClientFeedback(t.db, { tenantId: TENANT, contactId: s.contactId, feedbackId: o.feedbackId, choice, comment }, t.clock)
    }
    answer(1, 'hard', 'Não achei o serviço')
    t.clock.advance(60 * DAY)
    answer(2, 'easy')
    answer(3, 'medium', 'Demorei a achar a hora')
    let v = readClientFeedbackOverviewOp(t.db, t.owner, t.clock)
    // A resposta de há 60 dias já não conta; o comentário dela ainda aparece.
    expect(v).toMatchObject({ enabled: true, total: 2, counts: { easy: 1, medium: 1, hard: 0 }, minForRate: 5 })
    expect(v.comments.map((c) => c.comment)).toEqual(['Demorei a achar a hora', 'Não achei o serviço'])
    t.clock.advance(CLIENT_FEEDBACK_COMMENT_TTL_MS - 60 * DAY + 1)
    v = readClientFeedbackOverviewOp(t.db, t.owner, t.clock)
    expect(v.comments.map((c) => c.comment)).toEqual(['Demorei a achar a hora'])
    expect(t.db.get<{ choice: string; comment: string | null }>(`SELECT choice, comment FROM client_feedback WHERE choice = 'hard'`)).toEqual({
      choice: 'hard',
      comment: null,
    })
    t.close()
  })

  it('o interruptor fica na auditoria operacional', () => {
    const t = boot()
    updateClientFeedbackSettingsOp(t.db, t.owner, { enabled: false }, t.clock)
    expect(() => updateClientFeedbackSettingsOp(t.db, t.owner, { enabled: 'no' }, t.clock)).toThrow()
    const audit = t.db.get<{ detail_json: string }>(
      `SELECT detail_json FROM operational_audit WHERE action = 'config.client_feedback_updated'`,
    )
    expect(JSON.parse(audit!.detail_json)).toEqual({ before: true, after: false })
    expect(readClientFeedbackOverviewOp(t.db, t.owner, t.clock).enabled).toBe(false)
    t.close()
  })
})
