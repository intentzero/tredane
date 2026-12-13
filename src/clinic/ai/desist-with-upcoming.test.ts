import { describe, expect, it } from 'vitest'
import { classifierUserContent, upcomingVisitLine } from '../../ai/intent-classifier'
import { zonedCivilToUtc } from '../scheduling'
import { enqueueAutoDraft, runDueAutoDrafts } from './autodraft'
import { createClientWebHarness } from './evals/dialogs/clientweb-driver'
import { GU_TZ, seedFutureAppointment } from './evals/dialogs/gu-cases'
import { bootDialogScenario } from './evals/dialogs/scenario'
import { applyClosedIntentOp } from './llm-apply'
import { getLlmJobByIdempotency, llmJobIdempotencyKey } from './llm-jobs'
import type { IntentModelResult } from './llm-snapshot'

/**
 * Desistir de um serviço lê-se pela marcação futura (12/12/2026): com ela, «deixa quieto a
 * limpeza, não quero mais» é desistir da visita (cancelar), não só da conversa. O léxico de
 * desistência deixa de decidir com marcação (`ordem.despedida.com_marcacao` é pista) e o
 * classificador recebe só «Marcação futura: sim|não».
 */
describe('desistência com e sem marcação futura', () => {
  async function turn(text: string, opts: { upcoming: boolean; classifier: boolean }) {
    const s = bootDialogScenario()
    const clientWeb = createClientWebHarness()
    s.prepareClientWebOffer = clientWeb.prepareOffer
    if (opts.upcoming) {
      seedFutureAppointment(s, {
        id: 'apt_desist',
        serviceId: s.ids.peeling,
        professionalId: s.ids.bia,
        startsAt: zonedCivilToUtc(GU_TZ, 2026, 11, 25, 10, 0),
      })
    }
    const before = s.outboundBodies().length
    const messageId = s.sayInbound(text)
    enqueueAutoDraft(s.db, s.tenantId, { conversationId: s.conversationId, messageId }, s.clock)
    s.clock.advance(7_000)
    const deps = {
      mode: 'synthetic' as const,
      adapter: s.adapter,
      prepareClientWebOffer: clientWeb.prepareOffer,
      llmOutOfDo: true,
      intentLlmEnabled: opts.classifier,
      enqueueLlmJob: async () => {},
    }
    const out = await runDueAutoDrafts(s.db, s.caller, s.clock, deps)
    const job = getLlmJobByIdempotency(
      s.db,
      s.tenantId,
      llmJobIdempotencyKey({ conversationId: s.conversationId, messageId, purpose: 'redact' }),
    )
    return { s, deps, out: out[0]!, job, replies: () => s.outboundBodies().slice(before) }
  }

  const label = (l: IntentModelResult['label']): IntentModelResult => ({
    label: l,
    raw: l,
    confidence: 0.9,
    model: 'm',
    inputTokens: 1,
    outputTokens: 1,
  })

  it('com marcação, a desistência vai ao classificador com «Marcação futura: sim», e `cancelar` envia o link de cancelar', async () => {
    const t = await turn('deixa quieto a limpeza, não quero mais', { upcoming: true, classifier: true })
    try {
      expect(t.out.status).toBe('awaiting_llm')
      expect(t.out.decisionPoint).toBe('modelo←ordem.despedida.com_marcacao')
      expect(t.replies()).toEqual([])
      expect(JSON.parse(t.job!.snapshotJson).hasUpcomingVisit).toBe(true)
      const applied = await applyClosedIntentOp(t.s.db, t.s.caller, t.s.clock, t.deps as never, {
        jobId: t.job!.id,
        idempotencyKey: t.job!.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: label('cancelar') },
      })
      expect(applied.status).toBe('applied')
      const link = t.s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbound_messages WHERE tenant_id = ? AND client_request_id LIKE 'ai-web-%'`,
        t.s.tenantId,
      )!.n
      expect(link).toBe(1)
      expect(t.replies().join('\n')).not.toMatch(/até a sua visita|Até lá/)
    } finally {
      t.s.close()
    }
  })

  it('sem marcação, a mesma frase continua a fechar com a despedida, sem chamar o modelo', async () => {
    const t = await turn('deixa quieto a limpeza, não quero mais', { upcoming: false, classifier: true })
    try {
      expect(t.out.reason).toBe('post_booking_farewell')
      expect(t.out.decisionPoint).toBe('ordem.despedida')
    } finally {
      t.s.close()
    }
  })

  it('o comando «Terminar» com marcação continua a fechar a conversa, sem passar pelo modelo', async () => {
    const t = await turn('Terminar', { upcoming: true, classifier: true })
    try {
      expect(t.out.reason).toBe('post_booking_farewell')
      expect(t.out.decisionPoint).toBe('ordem.despedida')
    } finally {
      t.s.close()
    }
  })

  it('sem classificador (produção de hoje), a pista decide como antes', async () => {
    const t = await turn('deixa quieto a limpeza, não quero mais', { upcoming: true, classifier: false })
    try {
      expect(t.out.reason).toBe('post_booking_farewell')
    } finally {
      t.s.close()
    }
  })

  it('o classificador recebe só o sim ou o não, antes da mensagem; sem o dado, o pedido fica como antes', () => {
    expect(upcomingVisitLine(true)).toBe('Marcação futura: sim')
    expect(upcomingVisitLine(false)).toBe('Marcação futura: não')
    expect(upcomingVisitLine(undefined)).toBe('')
    const content = classifierUserContent('desisti, não vou mais', [], null, true)
    expect(content.indexOf('Marcação futura: sim')).toBeLessThan(content.indexOf('mensagem da cliente'))
    expect(classifierUserContent('desisti, não vou mais')).not.toContain('Marcação futura')
  })
})
