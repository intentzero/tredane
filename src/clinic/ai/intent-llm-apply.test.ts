/**
 * DEC-221 / staging: etiqueta fechada do classificador → handler; redator de fora.
 */
import { describe, expect, it } from 'vitest'
import { SimulatedAiAdapter } from '../../ai'
import {
  closedIntentLabel,
  isClosedIntent,
  isIntentLlmEnabled,
  isIntentLlmShadowEnabled,
  isIntentLlmShadowOnly,
  shouldClassifyIntent,
} from '../../ai/intent-classifier'
import { upsertKnowledgeCategory, upsertKnowledgeEntry } from '../config/knowledge'
import { createControllableClock } from '../../db/clock'
import { setClinicAiAssistEnabled } from '../config/settings'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { enqueueAutoDraft, runDueAutoDrafts } from './autodraft'
import { applyClosedIntentOp, applyLlmResultOp } from './llm-apply'
import { getAiDailyUsage } from './usage'
import { getLlmJob,
  getLlmJobByIdempotency, llmJobIdempotencyKey } from './llm-jobs'
import type { LlmQueueEnvelope } from './llm-queue-types'
import type { AiAssistDeps } from './types'
import type { IntentModelResult } from './llm-snapshot'
import { AI_TRANSPARENCY_TEXT, HUMAN_TEAM_OFFER_TEXT, OFF_TOPIC_SMALL_TALK_TEXT } from './human-handoff'
import { isIdleSuppressed } from '../followup/idle-state'
import { FAQ_MISSING_DETAIL_BODY, FAQ_PARTIAL_DETAIL_SUFFIX } from './faq-clarification'
import { NO_SIGNAL_SENTENCE } from './policy-reply'
import { INTENT_CORPUS } from './evals/intent/corpus'
import { listOpenPendingCommunicationsForConversation } from '../proposals/pending-communication'
import { replaceServiceZonesOp, setAiProfileOp, setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../config'

const NOW = Date.UTC(2026, 10, 18, 16, 0)

/** DEC-297: as partes que o modelo liga a factos no `parcial`; o resto da pergunta fica sem facto. */
const PARTES: Record<string, ReadonlyArray<{ trecho: string; fato: string | null }>> = {
  'tá aberto agora? e tem estacionamento?': [
    { trecho: 'tá aberto agora', fato: 'agora' },
    { trecho: 'estacionamento', fato: null },
  ],
  'qual o nome e quem é a dona?': [
    { trecho: 'qual o nome', fato: 'nome' },
    { trecho: 'quem é a dona', fato: null },
  ],
}

describe('classe de intenção por LLM (DEC-221)', () => {
  it('interruptor por ambiente: só 1, true ou on ligam', () => {
    expect(isIntentLlmEnabled({})).toBe(false)
    expect(isIntentLlmEnabled({ INTENT_LLM_ENABLED: '0' })).toBe(false)
    expect(isIntentLlmEnabled({ INTENT_LLM_ENABLED: '1' })).toBe(true)
    expect(isIntentLlmEnabled({ INTENT_LLM_ENABLED: 'TRUE' })).toBe(true)
    expect(isIntentLlmShadowEnabled({})).toBe(false)
    expect(isIntentLlmShadowEnabled({ INTENT_LLM_SHADOW: 'on' })).toBe(true)
    expect(shouldClassifyIntent({ INTENT_LLM_SHADOW: '1' })).toBe(true)
    expect(shouldClassifyIntent({ INTENT_LLM_ENABLED: '1' })).toBe(true)
    expect(isIntentLlmShadowOnly({ INTENT_LLM_SHADOW: '1' })).toBe(true)
    expect(isIntentLlmShadowOnly({ INTENT_LLM_ENABLED: '1', INTENT_LLM_SHADOW: '1' })).toBe(false)
  })

  it('gate do redator (DEC-239): decide a etiqueta fechada; a confiança declarada não decide', () => {
    for (const label of ['agendar', 'remarcar', 'cancelar', 'misto', 'price', 'team', 'ia', 'faq_catalog', 'faq_clinic', 'humano', 'despedida', 'conversa', 'politica'] as const) {
      expect(closedIntentLabel({ label })).toBe(label)
      expect(isClosedIntent({ label })).toBe(true)
    }
    expect(closedIntentLabel({ label: 'nenhum' })).toBeNull()
    expect(isClosedIntent({ label: 'nenhum' })).toBe(false)
    expect(closedIntentLabel(null)).toBeNull()
    // Mesma etiqueta, confiança baixa ou alta: a rota é a mesma.
    const low: IntentModelResult = { label: 'price', raw: 'price', confidence: 0.05, model: 'm', inputTokens: 1, outputTokens: 1 }
    const openSure: IntentModelResult = { ...low, label: 'nenhum', raw: 'outro', confidence: 0.99 }
    expect(closedIntentLabel(low)).toBe('price')
    expect(closedIntentLabel(openSure)).toBeNull()
  })

  async function setup(opts: {
    classify: boolean
    paused?: boolean
    body?: string
    /** Configuração da clínica antes do turno (o snapshot do job lê-a). */
    before?: (db: ReturnType<typeof bootClinicDb>['db'], tenantId: string) => void
  }) {
    const clock = createControllableClock(NOW)
    const { db, close } = bootClinicDb({ clock })
    const tenantId = 'clinic-demo-intent'
    const caller = workerCaller(tenantId)
    syncWhatsappChannel(
      db,
      tenantId,
      {
        status: 'connected',
        bindingId: 'b',
        phoneNumberId: 'p',
        wabaId: 'w',
        displayPhone: '+5511900000001',
        displayName: 'Demo',
        action: 'channel_connected',
      },
      clock,
    )
    setClinicAiAssistEnabled(db, tenantId, true, clock)
    opts.before?.(db, tenantId)
    const contact = upsertContact(db, { tenantId, waId: '5511900000001', displayName: 'Bia' }, clock)
    const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
    const msg = insertMessage(
      db,
      {
        tenantId,
        conversationId: conv.id,
        direction: 'inbound',
        body: opts.body ?? 'Aceitam pacote para noivas no final do ano?',
        deliveryState: 'received',
      },
      clock,
    )
    enqueueAutoDraft(db, tenantId, { conversationId: conv.id, messageId: msg.id }, clock)
    db.run(
      `UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ? AND conversation_id = ?`,
      clock.nowMs(),
      tenantId,
      conv.id,
    )
    const queued: LlmQueueEnvelope[] = []
    const deps: AiAssistDeps = {
      mode: 'synthetic',
      adapter: new SimulatedAiAdapter(),
      llmOutOfDo: true,
      intentLlmEnabled: opts.classify,
      autoBookPaused: opts.paused === true,
      enqueueLlmJob: async (m) => {
        queued.push(m)
      },
      prepareClientWebOffer: async () => ({
        buttons: [],
        ctaUrl: { displayText: 'Abrir agenda', url: 'https://staging.example.com/c/cw1_AAAAAAAAAAAAAAAAAAAAAAAA' },
      }) as never,
    }
    await runDueAutoDrafts(db, caller, clock, deps, { limit: 1 })
    const job = getLlmJobByIdempotency(
      db,
      tenantId,
      llmJobIdempotencyKey({ conversationId: conv.id, messageId: msg.id, purpose: 'redact' }),
    )!
    return { db, close, clock, caller, deps, job, tenantId, convId: conv.id }
  }

  const intent = (label: IntentModelResult['label'], confidence: number): IntentModelResult => ({
    label,
    raw: label,
    confidence,
    model: 'm',
    inputTokens: 1,
    outputTokens: 1,
  })

  it('com o interruptor ligado, o snapshot pede a classe ao Worker', async () => {
    const s = await setup({ classify: true })
    try {
      expect(JSON.parse(s.job.snapshotJson).classify).toBe(true)
    } finally {
      s.close()
    }
    const off = await setup({ classify: false })
    try {
      expect(JSON.parse(off.job.snapshotJson).classify).toBeUndefined()
    } finally {
      off.close()
    }
  })

  it('teto diário conta cada chamada ao modelo do job, não o job (#491)', async () => {
    const usage = (s: Awaited<ReturnType<typeof setup>>) => getAiDailyUsage(s.db, s.tenantId, s.clock).drafts
    const base = { ok: true, model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null } as const
    // Etiqueta fechada: só o classificador correu.
    const closed = await setup({ classify: true })
    try {
      const before = usage(closed)
      await applyClosedIntentOp(closed.db, closed.caller, closed.clock, closed.deps, {
        jobId: closed.job.id,
        idempotencyKey: closed.job.idempotencyKey,
        result: { ...base, text: '', intent: intent('agendar', 0.9), modelCalls: 1 },
      })
      expect(usage(closed) - before).toBe(1)
    } finally {
      closed.close()
    }
    // Etiqueta aberta: classificador e redator, duas chamadas.
    const open = await setup({ classify: true })
    try {
      const before = usage(open)
      await applyLlmResultOp(open.db, open.caller, open.clock, open.deps, {
        jobId: open.job.id,
        idempotencyKey: open.job.idempotencyKey,
        result: {
          ...base,
          text: JSON.stringify({ mensagem: 'Não tenho essa informação; a equipe confirma.', notas: '', tipo: 'nao_sei' }),
          intent: intent('nenhum', 0.6),
          modelCalls: 2,
        },
      })
      expect(usage(open) - before).toBe(2)
    } finally {
      open.close()
    }
    // Valor fora do intervalo (ou ausente, job antigo na fila) nunca conta menos de 1 nem mais de 2.
    for (const [modelCalls, counted] of [[undefined, 1], [0, 1], [99, 2], [1.5, 1]] as const) {
      const s = await setup({ classify: true })
      try {
        const before = usage(s)
        await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: { ...base, text: '', intent: intent('agendar', 0.9), ...(modelCalls === undefined ? {} : { modelCalls }) },
        })
        expect(usage(s) - before).toBe(counted)
      } finally {
        s.close()
      }
    }
  })

  // Laboratório de 11/12/2026: «Se eu precisar mudar o dia depois de marcar, como funciona?»
  // recebia «Não encontrei marcações futuras». A etiqueta `politica` responde as regras cadastradas.
  it('etiqueta `politica` responde as regras cadastradas com a oferta de equipe, nunca «sem marcações»', async () => {
    const s = await setup({ classify: true })
    try {
      s.db.run(
        `UPDATE clinic_settings SET reschedule_policy = ? WHERE id = 1 AND tenant_id = ?`,
        'Pode remarcar ou cancelar até 24 h antes sem custo.',
        s.tenantId,
      )
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('politica', 0.9) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-policy:%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.body).toContain('Pode remarcar ou cancelar até 24 h antes sem custo.')
      expect(sent[0]!.body).not.toMatch(/Não encontrei marcações/)
      expect(sent[0]!.interactive_json ?? '').not.toMatch(/ctaUrl/)
    } finally {
      s.close()
    }
  })

  it('etiqueta `politica` sem sinal e sem regras: frase de falta de detalhe e alerta, sem «sem sinal» e sem pausa (DEC-293)', async () => {
    const s = await setup({ classify: true })
    try {
      s.db.run(
        `UPDATE clinic_settings SET reschedule_policy = '', signal_enabled = 0 WHERE id = 1 AND tenant_id = ?`,
        s.tenantId,
      )
      await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('politica', 0.9) },
      })
      const bodies = s.db
        .all<{ body: string }>(
          `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'`,
          s.tenantId,
          s.convId,
        )
        .map((r) => r.body)
      expect(bodies).toContain(FAQ_MISSING_DETAIL_BODY)
      expect(bodies.join('\n')).not.toContain(NO_SIGNAL_SENTENCE)
      expect(
        listOpenPendingCommunicationsForConversation(s.db, s.tenantId, s.convId).length,
      ).toBeGreaterThan(0)
      const paused = s.db.get<{ ai_reply_paused_at: number | null }>(
        `SELECT ai_reply_paused_at FROM conversations WHERE tenant_id = ? AND id = ?`,
        s.tenantId,
        s.convId,
      )
      expect(paused?.ai_reply_paused_at ?? null).toBeNull()
    } finally {
      s.close()
    }
  })

  // ADR-0020 §5.20 (laboratório de 12/12/2026): a pergunta sobre a reserva ou o sinal chegava ao
  // link («Como funciona a reserva?») ou à despedida («… se eu desistir?») pelas palavras, antes do
  // classificador. Com o classificador, cede-lhe o turno e a etiqueta `politica` responde as regras.
  const SIGNAL_POLICY = 'Para reservar, pague o sinal de R$ 50,00 por Pix em até 30 min.'
  const POLICY_ASKS = [
    'Como funciona a reserva com sinal? Queria entender antes de decidir.',
    'Como funciona a reserva?',
    'Preciso pagar sinal para reservar?',
    'Pra agendar tem que pagar alguma coisa antes?',
    'Se eu marcar e não puder ir, perco o valor?',
    'como que funciona pra marcar aí, tem sinal?',
    'O sinal da reserva é devolvido se eu desistir?',
  ]
  for (const body of POLICY_ASKS) {
    it(`§5.20: «${body}» cede ao classificador e \`politica\` responde o sinal cadastrado`, async () => {
      const s = await setup({ classify: true, body })
      try {
        expect(s.job, 'o turno devia ir ao classificador').toBeTruthy()
        s.db.run(
          `UPDATE clinic_settings SET signal_enabled = 1, signal_cancellation_policy = ? WHERE id = 1 AND tenant_id = ?`,
          SIGNAL_POLICY,
          s.tenantId,
        )
        const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('politica', 0.9) },
        })
        expect(out.status).toBe('applied')
        const bodies = s.db
          .all<{ body: string }>(
            `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'`,
            s.tenantId,
            s.convId,
          )
          .map((r) => r.body)
        expect(bodies).toHaveLength(1)
        expect(bodies[0]).toContain('R$ 50,00')
        expect(bodies[0]).not.toMatch(/Para agendar, toque|Não tenho esse detalhe/)
        const conv = s.db.get<{ status: string }>(
          `SELECT status FROM conversations WHERE tenant_id = ? AND id = ?`,
          s.tenantId,
          s.convId,
        )
        expect(conv?.status).toBe('open')
      } finally {
        s.close()
      }
    })
  }

  // ADR-0020 §5.20 (laboratório de 12/12/2026): o texto do sinal saía com o sinal desligado pela
  // etiqueta `faq_clinic` e não saía pela `politica`. Um facto, uma regra (DEC-210: só com o sinal
  // ligado), qualquer que seja a etiqueta. DEC-291: com ele desligado, as duas dizem «sem sinal». DEC-293: a etiqueta do sinal é `sinal`.
  const SIGNAL_ASKS = [
    'Preciso pagar sinal para reservar?',
    'Como funciona o sinal?',
    'Tem que deixar algum valor adiantado pra marcar?',
  ]
  for (const signalOn of [true, false]) {
    for (const label of ['sinal', 'faq_clinic'] as const) {
      for (const body of SIGNAL_ASKS) {
        it(`§5.20: sinal ${signalOn ? 'ligado' : 'desligado'}, etiqueta \`${label}\`, «${body}» → ${signalOn ? 'texto do sinal' : '«sem sinal»'}`, async () => {
          const s = await setup({
            classify: true,
            body,
            before: (db, tenantId) =>
              db.run(
                `UPDATE clinic_settings SET signal_enabled = ?, signal_cancellation_policy = ? WHERE id = 1 AND tenant_id = ?`,
                signalOn ? 1 : 0,
                SIGNAL_POLICY,
                tenantId,
              ),
          })
          try {
            expect(s.job, 'o turno devia ir ao classificador').toBeTruthy()
            await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
              jobId: s.job.id,
              idempotencyKey: s.job.idempotencyKey,
              result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent(label, 0.9) },
            })
            // `faq_clinic` vai ao redator, que cita o facto e o código escreve-o (§5.15): o caminho
            // que no laboratório disse «pague o sinal» com o sinal desligado. Desligado, o redator só
            // recebe o facto `sinal` (DEC-291).
            if (label === 'faq_clinic') {
              await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
                jobId: s.job.id,
                idempotencyKey: s.job.idempotencyKey,
                result: {
                  ok: true,
                  model: 'm',
                  inputTokens: 1,
                  outputTokens: 1,
                  latencyMs: null,
                  text: JSON.stringify({ mensagem: 'Sim, tem sinal.', notas: '', tipo: 'resposta', fatos_usados: ['sinal'] }),
                  intent: null,
                  modelCalls: 1,
                },
              })
            }
            const text = s.db
              .all<{ body: string }>(
                `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'`,
                s.tenantId,
                s.convId,
              )
              .map((r) => r.body)
              .join('\n')
            // O que o modelo recebe (snapshot do job) e o que a cliente lê seguem a mesma regra.
            const snapshot =
              s.db.get<{ snapshot_json: string }>(
                `SELECT snapshot_json FROM llm_jobs WHERE tenant_id = ? AND id = ?`,
                s.tenantId,
                s.job.id,
              )?.snapshot_json ?? ''
            if (signalOn) {
              expect(text).toContain('R$ 50,00')
              expect(snapshot).toContain('R$ 50,00')
            } else {
              expect(text).not.toMatch(/R\$\s?50|sinal de/)
              expect(snapshot).not.toContain('R$ 50,00')
              expect(text).toContain(NO_SIGNAL_SENTENCE)
            }
          } finally {
            s.close()
          }
        })
      }
    }
  }

  // DEC-293 (Paulo, 12/12/2026): `politica` é só remarcar, cancelar e faltar. Com o sinal desligado
  // a frase «não pedimos sinal» não responde a essas perguntas e não sai: laboratório de 13/12/2026,
  // «dá pra remarcar se eu precisar?» ouvia «Não pedimos sinal para marcar.».
  const RULES_ASKS = [
    'dá pra remarcar se eu precisar?',
    'Se eu precisar remarcar, tem alguma regra?',
    'Posso cancelar depois de marcar? Como funciona?',
  ]
  for (const hasRules of [false, true]) {
    for (const body of RULES_ASKS) {
      it(`DEC-293: sinal desligado, etiqueta \`politica\`, ${hasRules ? 'com' : 'sem'} regras gerais, «${body}» → nunca «sem sinal»`, async () => {
        const s = await setup({
          classify: true,
          body,
          before: (db, tenantId) =>
            db.run(
              `UPDATE clinic_settings SET signal_enabled = 0, reschedule_policy = ? WHERE id = 1 AND tenant_id = ?`,
              hasRules ? 'Remarque com 24 h de antecedência.' : '',
              tenantId,
            ),
        })
        try {
          expect(s.job, 'o turno devia ir ao classificador').toBeTruthy()
          await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
            jobId: s.job.id,
            idempotencyKey: s.job.idempotencyKey,
            result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('politica', 0.9) },
          })
          const text = s.db
            .all<{ body: string }>(
              `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'`,
              s.tenantId,
              s.convId,
            )
            .map((r) => r.body)
            .join('\n')
          expect(text).not.toContain(NO_SIGNAL_SENTENCE)
          expect(text).toContain(hasRules ? 'Remarque com 24 h de antecedência.' : FAQ_MISSING_DETAIL_BODY)
        } finally {
          s.close()
        }
      })
    }
  }

  // DEC-293, lacuna em produção (sem classificador): o léxico `sensivel.politica` não separa `sinal`
  // de `politica`. Propriedade sobre todas as amostras das duas classes do corpus × sinal ligado ou
  // desligado × com ou sem regras gerais: quando o léxico decide, a resposta responde à classe da
  // pergunta e não diz nada falso sobre o sinal; quando não decide, o turno vai ao modelo.
  {
    const RULES = 'Remarque ou cancele com 24 h de antecedência.'
    const samples = INTENT_CORPUS.filter((x) => x.label === 'sinal' || x.label === 'politica')
    for (const signalOn of [true, false]) {
      for (const hasRules of [true, false]) {
        it(`produção sem classificador: sinal ${signalOn ? 'ligado' : 'desligado'}, ${hasRules ? 'com' : 'sem'} regras, ${samples.length} perguntas de sinal e de regras`, async () => {
          const wrong: string[] = []
          const lexicalSignal: string[] = []
          let decided = 0
          for (const sample of samples) {
            const s = await setup({
              classify: false,
              body: sample.text,
              before: (db, tenantId) =>
                db.run(
                  `UPDATE clinic_settings SET signal_enabled = ?, signal_cancellation_policy = ?, reschedule_policy = ? WHERE id = 1 AND tenant_id = ?`,
                  signalOn ? 1 : 0,
                  SIGNAL_POLICY,
                  hasRules ? RULES : '',
                  tenantId,
                ),
            })
            try {
              const text = s.db
                .all<{ body: string }>(
                  `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'`,
                  s.tenantId,
                  s.convId,
                )
                .map((r) => r.body)
                .join('\n')
              if (!text) continue
              const policyAnswer = text.includes('R$ 50,00') || text.includes(NO_SIGNAL_SENTENCE) || text.includes(RULES)
              if (!policyAnswer) continue // outra classe decidiu (fora desta propriedade)
              decided++
              if (sample.label === 'sinal') lexicalSignal.push(sample.text)
              const falseAboutSignal = signalOn ? text.includes(NO_SIGNAL_SENTENCE) : /R\$\s?50/.test(text)
              const answersSignal = signalOn ? text.includes('R$ 50,00') : text.includes(NO_SIGNAL_SENTENCE)
              const answersRules = signalOn ? text.includes('R$ 50,00') || text.includes(RULES) : text.includes(RULES)
              const ok = !falseAboutSignal && (sample.label === 'sinal' ? answersSignal : answersRules)
              if (!ok) wrong.push(`${sample.label} «${sample.text}» → ${JSON.stringify(text.slice(0, 90))}`)
            } finally {
              s.close()
            }
          }
          expect(wrong, `léxico decidiu ${decided}`).toEqual([])
          // Medido a 13/12/2026: o léxico decide 7 perguntas de regras e nenhuma de sinal; as do
          // sinal vão ao redator (facto `sinal`). Se o léxico passar a apanhar o sinal, esta linha diz.
          expect(lexicalSignal).toEqual([])
        })
      }
    }
  }

  // O pedido em forma de pergunta também cede, e a etiqueta `agendar` dá o mesmo link.
  for (const body of ['Posso marcar uma limpeza de pele para sexta?', 'consigo agendar pra amanhã de manhã?']) {
    it(`§5.20: pedido em pergunta «${body}» → etiqueta \`agendar\` envia o link`, async () => {
      const s = await setup({ classify: true, body })
      try {
        expect(s.job).toBeTruthy()
        await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('agendar', 0.9) },
        })
        const sent = s.db.all<{ interactive_json: string | null }>(
          `SELECT o.interactive_json FROM outbound_messages o WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-web-%'`,
          s.tenantId,
        )
        expect(sent).toHaveLength(1)
        expect(sent[0]!.interactive_json).toMatch(/ctaUrl/)
      } finally {
        s.close()
      }
    })
  }

  // Sem classificador (produção até D5) a pista decide como antes, mas a despedida por palavra já
  // não encerra uma pergunta (DEC-277(4)).
  it('§5.20: sem classificador, «… se eu desistir?» não encerra a conversa', async () => {
    const s = await setup({ classify: false, body: 'O sinal da reserva é devolvido se eu desistir?' })
    try {
      const conv = s.db.get<{ status: string }>(
        `SELECT status FROM conversations WHERE tenant_id = ? AND id = ?`,
        s.tenantId,
        s.convId,
      )
      expect(conv?.status).toBe('open')
      const bodies = s.db
        .all<{ body: string }>(
          `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'`,
          s.tenantId,
          s.convId,
        )
        .map((r) => r.body)
      expect(bodies.join('\n')).not.toMatch(/Qualquer coisa, estamos por aqui/)
    } finally {
      s.close()
    }
  })

  // ADR-0020 §3.6: as classes que só o léxico tinha usam o mesmo handler pela etiqueta.
  it('etiqueta `conversa` redireciona com a frase fixa, sem botão, sem alerta e sem pausa', async () => {
    const s = await setup({ classify: true })
    try {
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('conversa', 0.9) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-off-topic:%'`,
        s.tenantId,
      )
      expect(sent.map((row) => row.body)).toEqual([OFF_TOPIC_SMALL_TALK_TEXT])
      expect(sent[0]!.interactive_json ?? '').not.toMatch(/ctaUrl/)
      const alerts = s.db.all<{ id: string }>(
        `SELECT id FROM pending_communications WHERE tenant_id = ? AND conversation_id = ?`,
        s.tenantId,
        s.convId,
      )
      expect(alerts).toHaveLength(0)
    } finally {
      s.close()
    }
  })

  it('etiqueta `despedida` despede-se sem CTA e encerra o atendimento, como o léxico', async () => {
    const s = await setup({ classify: true })
    try {
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('despedida', 0.9) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-post-booking-farewell:%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.body.trim().length).toBeGreaterThan(3)
      expect(sent[0]!.interactive_json ?? '').not.toMatch(/ctaUrl|Abrir agenda/)
      // DEC-254: fim de atendimento marca a supressão do fecho por inatividade.
      expect(isIdleSuppressed(s.db, s.tenantId, s.convId)).toBe(true)
    } finally {
      s.close()
    }
  })

  it('classe de agenda envia o link com a frase fixa e regista a origem LLM', async () => {
    const s = await setup({ classify: true })
    try {
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('agendar', 0.92) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-web-%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.body).toMatch(/Abrir agenda/)
      expect(sent[0]!.interactive_json).toMatch(/ctaUrl/)
    } finally {
      s.close()
    }
  })

  // 12/12/2026: `ordem.link.agendar.verbo` é pista. «reservar» numa pergunta sobre as condições
  // não manda o link antes do classificador; a etiqueta decide (corpus: 10 paráfrases da classe).
  it('«Preciso pagar alguma coisa antes pra reservar?» vai ao classificador e `politica` responde as regras, sem link', async () => {
    const s = await setup({ classify: true, body: 'Preciso pagar alguma coisa antes pra reservar?' })
    try {
      const beforeLink = s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbound_messages WHERE tenant_id = ? AND client_request_id LIKE 'ai-web-%'`,
        s.tenantId,
      )!.n
      expect(beforeLink).toBe(0)
      expect(s.job).toBeTruthy()
      s.db.run(
        `UPDATE clinic_settings SET reschedule_policy = ? WHERE id = 1 AND tenant_id = ?`,
        'Em caso de atraso, o atendimento termina no horário marcado.',
        s.tenantId,
      )
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('politica', 0.9) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; cr: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.client_request_id AS cr, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id WHERE o.tenant_id = ?`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.cr).toMatch(/^ai-policy:/)
      expect(sent[0]!.body).toContain('Em caso de atraso, o atendimento termina no horário marcado.')
      expect(sent[0]!.interactive_json ?? '').not.toMatch(/ctaUrl/)
    } finally {
      s.close()
    }
  })

  it('«Quero reservar um horário» também vai ao classificador e `agendar` envia o link', async () => {
    const s = await setup({ classify: true, body: 'Quero reservar um horário' })
    try {
      expect(s.job).toBeTruthy()
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('agendar', 0.95) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ interactive_json: string | null }>(
        `SELECT o.interactive_json FROM outbound_messages o WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-web-%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.interactive_json).toMatch(/ctaUrl/)
    } finally {
      s.close()
    }
  })

  it('sem o classificador ligado, a pista mantém o comportamento de hoje: «Quero reservar um horário» leva o link', async () => {
    const s = await setup({ classify: false, body: 'Quero reservar um horário' })
    try {
      const sent = s.db.all<{ interactive_json: string | null }>(
        `SELECT o.interactive_json FROM outbound_messages o WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-web-%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.interactive_json).toMatch(/ctaUrl/)
    } finally {
      s.close()
    }
  })

  it('com a pausa da owner passa à equipe, sem link', async () => {
    const s = await setup({ classify: true, paused: true })
    try {
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('agendar', 0.92) },
      })
      expect(out.reason).toBe('human_handoff')
      const links = s.db.all<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbound_messages WHERE tenant_id = ? AND interactive_json LIKE '%ctaUrl%'`,
        s.tenantId,
      )
      expect(links[0]!.n).toBe(0)
    } finally {
      s.close()
    }
  })

  it('cancelar sem marcação futura: frase noUpcoming + cta_url home (DEC-220)', async () => {
    const s = await setup({ classify: true })
    try {
      await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('cancelar', 0.95) },
      })
      const row = s.db.get<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json AS interactive_json
         FROM outbound_messages o JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-web-%'`,
        s.tenantId,
      )
      expect(row?.body).toMatch(/Não encontrei marcações futuras/)
      expect(row?.interactive_json ?? '').toMatch(/ctaUrl|Abrir agenda/)
    } finally {
      s.close()
    }
  })

  function patchSnapshotQuestion(
    db: ReturnType<typeof bootClinicDb>['db'],
    tenantId: string,
    jobId: string,
    question: string,
  ) {
    const row = db.get<{ snapshot_json: string }>(
      `SELECT snapshot_json FROM llm_jobs WHERE tenant_id = ? AND id = ?`,
      tenantId,
      jobId,
    )
    const snap = JSON.parse(row!.snapshot_json) as Record<string, unknown>
    snap.question = question
    db.run(
      `UPDATE llm_jobs SET snapshot_json = ? WHERE tenant_id = ? AND id = ?`,
      JSON.stringify(snap),
      tenantId,
      jobId,
    )
  }

  it('etiqueta team → oferta de equipe sem pausar e sem Abrir agenda na bolha', async () => {
    // Body do setup cai no redact (sem match de léxico); a etiqueta team decide o handler.
    const s = await setup({ classify: true })
    try {
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'Consegue me passar pra alguém da recepção?')
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('team', 0.91) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-team-offer:%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.body).toBe(HUMAN_TEAM_OFFER_TEXT)
      expect(sent[0]!.interactive_json ?? '').toMatch(/Falar com a equipe/)
      expect(sent[0]!.interactive_json ?? '').not.toMatch(/Abrir agenda/)
    } finally {
      s.close()
    }
  })

  it('etiqueta price → preço do cadastro + cta_url Abrir agenda home', async () => {
    const s = await setup({ classify: true })
    try {
      const pro = upsertResourceOp(s.db, s.caller, { kind: 'professional', name: 'Ana' }, s.clock)
      upsertServiceOp(
        s.db,
        s.caller,
        {
          name: 'Limpeza de pele',
          durationMinutes: 60,
          bufferMinutes: 0,
          priceCents: 18_000,
          professionalIds: [pro.id],
          roomRequirement: { mode: 'none' },
        },
        s.clock,
      )
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'Quanto custa a limpeza de pele?')
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('price', 0.88) },
      })
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND (o.client_request_id LIKE 'ai-web-%' OR o.client_request_id LIKE 'ai-catalog:%')`,
        s.tenantId,
      )
      expect(sent.length).toBeGreaterThanOrEqual(1)
      expect(sent[0]!.body).toMatch(/R\$|valor|custa|Limpeza/i)
      expect(sent[0]!.interactive_json ?? '').toMatch(/ctaUrl|Abrir agenda/)
      expect(sent[0]!.interactive_json ?? '').not.toMatch(/Falar com a equipe/)
    } finally {
      s.close()
    }
  })

  // «O que inclui a íntima?» e «Sobre a íntima» (TRE-113) passaram à matriz §5.4 mais abaixo: a
  // descrição da variante vai ao redator como facto em vez de sair do catálogo.

  // DEC-294 (laboratório de 13/12/2026): a entrada publicada, casada por palavras, respondia ao
  // turno inteiro e deixava cair a outra pergunta («Aceitam cartão no dia? E precisa pagar sinal?»).
  // Com a etiqueta, a entrada vai ao redator como facto (`calculado`); ele diz se responde a tudo.
  for (const [question, tipo] of [
    ['Vocês têm estacionamento perto?', 'resposta'],
    ['Vocês têm estacionamento perto? E aceitam cartão?', 'parcial'],
    ['Tem estacionamento? E precisa deixar sinal?', 'parcial'],
  ] as const) {
    it(`DEC-294: etiqueta faq_clinic, «${question}» → entrada publicada ao redator → ${tipo}`, async () => {
      const s = await setup({ classify: true })
      try {
        const cat = upsertKnowledgeCategory(s.db, s.tenantId, { name: 'Acesso' }, s.clock)
        upsertKnowledgeEntry(
          s.db,
          s.tenantId,
          {
            categoryId: cat.id,
            question: 'Tem estacionamento?',
            answer: 'Sim, há vagas na rua em frente à clínica.',
            matchCues: ['estacionamento'],
            status: 'published',
          },
          'owner',
          s.clock,
        )
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
        const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('faq_clinic', 0.9) },
        })
        expect(out.reason).toBe('open_reply')
        expect(sentBodies(s)).toEqual([])
        const snapshot =
          s.db.get<{ snapshot_json: string }>(`SELECT snapshot_json FROM llm_jobs WHERE tenant_id = ? AND id = ?`, s.tenantId, s.job.id)
            ?.snapshot_json ?? ''
        expect(snapshot).toContain('vagas na rua')
        await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: {
            ok: true,
            model: 'm',
            inputTokens: 1,
            outputTokens: 1,
            latencyMs: null,
            text: JSON.stringify({ mensagem: 'Tem sim, pode estacionar na rua.', notas: '', tipo, fatos_usados: ['calculado'] }),
            intent: null,
            modelCalls: 1,
          },
        })
        const sent = sentBodies(s).join('\n')
        expect(sent).toContain('Sim, há vagas na rua em frente à clínica.')
        expect(sent).not.toContain('pode estacionar')
        expect(sent.includes(FAQ_PARTIAL_DETAIL_SUFFIX)).toBe(tipo === 'parcial')
        expect(teamAlertOpen(s)).toBe(tipo === 'parcial')
        expect(aiPaused(s)).toBe(false)
      } finally {
        s.close()
      }
    })
  }
  // Lab de staging 05/12/2026: etiquetas fechadas sem facto no cadastro e a etiqueta `ia`.
  function teamAlertOpen(s: Awaited<ReturnType<typeof setup>>): boolean {
    return Boolean(
      s.db.get<{ id: string }>(
        `SELECT id FROM pending_communications
         WHERE tenant_id = ? AND conversation_id = ? AND kind = 'alter_awaiting_team' AND status != 'resolved'`,
        s.tenantId,
        s.convId,
      ),
    )
  }
  function aiPaused(s: Awaited<ReturnType<typeof setup>>): boolean {
    return (
      s.db.get<{ p: number | null }>(
        'SELECT ai_reply_paused_at AS p FROM conversations WHERE tenant_id = ? AND id = ?',
        s.tenantId,
        s.convId,
      )?.p != null
    )
  }
  const applyLabel = (s: Awaited<ReturnType<typeof setup>>, label: IntentModelResult['label']) =>
    applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
      jobId: s.job.id,
      idempotencyKey: s.job.idempotencyKey,
      result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent(label, 0.9) },
    })

  for (const [label, question] of [
    ['faq_clinic', 'Vocês aceitam plano de saúde ou convênio?'],
    ['faq_clinic', 'vocês parcelam no cartão?'],
    ['faq_clinic', 'posso levar minha filha de 6 anos junto na sessão?'],
    ['price', 'Quanto custa o pacote de noiva?'],
    ['faq_catalog', 'a drenagem linfática dói? tenho medo'],
    // Lab 06/12 (ADR-0019 passo 2): texto que o catálogo não reconhece, com etiqueta de informação,
    // devolvia o eco «Não entendi «x»» e a lista de serviços. Frases do lab e paráfrases.
    ['faq_clinic', 'Tem estacionamento?'],
    ['faq_clinic', 'tem lugar pra estacionar perto?'],
    ['faq_clinic', 'Vocês têm Instagram?'],
    ['faq_clinic', 'qual o perfil de vocês no insta?'],
    ['faq_clinic', 'Preciso levar algum documento?'],
    ['faq_clinic', 'O que eu preciso levar no dia?'],
    ['faq_catalog', 'precisa levar alguma coisa pra sessão?'],
    ['price', 'vocês cobram estacionamento?'],
  ] as const) {
    it(`lab 05/12: ${label} sem facto («${question}») → o redator responde; com «nao_sei», falta o detalhe e abre o alerta, sem pausar`, async () => {
      const s = await setup({ classify: true })
      try {
        // Com catálogo: sem serviços o catálogo nunca devolvia o eco, e o teste não o provava.
        // Exceção Em aberto (ADR-0019 §5.2): preço de algo fora do cadastro com catálogo responde
        // «Qual serviço? Temos…» (tabela preço × sujeito, linha `none`); não muda neste passo.
        if (question !== 'Quanto custa o pacote de noiva?') seedLimpeza(s)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
        const out = await applyLabel(s, label)
        expect(out.status).toBe('applied')
        // ADR-0020 §5.2: a etiqueta não conclui a falta; o job volta ao redator, sem nada enviado.
        const bodies = () =>
          s.db
            .all<{ body: string }>(
              `SELECT m.body AS body FROM outbound_messages o
               JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
               WHERE o.tenant_id = ?`,
              s.tenantId,
            )
            .map((r) => r.body)
        if (out.reason === 'open_reply') {
          expect(bodies()).toHaveLength(0)
          const reopened = getLlmJob(s.db, s.tenantId, s.job.id)!
          expect(reopened.state).toBe('claimed')
          expect(JSON.parse(reopened.snapshotJson).classify).toBe(false)
          await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
            jobId: s.job.id,
            idempotencyKey: s.job.idempotencyKey,
            result: {
              ok: true,
              model: 'm',
              inputTokens: 1,
              outputTokens: 1,
              latencyMs: null,
              text: JSON.stringify({ mensagem: FAQ_MISSING_DETAIL_BODY, notas: '', tipo: 'nao_sei', fatos_usados: [] }),
              intent: null,
              modelCalls: 1,
            },
          })
        }
        const sent = bodies()
        expect(sent).toHaveLength(1)
        expect(sent[0]).not.toBe(HUMAN_TEAM_OFFER_TEXT)
        expect(sent[0]).toMatch(/a equipe confirma/i)
        expect(sent[0]).not.toMatch(/Não entendi|Qual serviço/i)
        expect(teamAlertOpen(s)).toBe(true)
        expect(aiPaused(s)).toBe(false)
      } finally {
        s.close()
      }
    })
  }

  // Laboratório de 11/12/2026: «Qual é o nome da clínica?» e «Vocês estão abertos agora?» com a
  // etiqueta `faq_catalog` recebiam «Não tenho esse detalhe no cadastro» com nome e horário
  // cadastrados. A classe: etiqueta de informação cujo texto não escolhe facto (ADR-0020 §5.2).
  // ADR-0020 §5.15: o redator só escolhe os factos que respondem (`fatos_usados`); o texto é do
  // código, a partir do cadastro. Matriz: pergunta × factos × redação; nenhuma palavra da redação sai.
  function seedClinicFacts(s: Awaited<ReturnType<typeof setup>>) {
    const pro = upsertResourceOp(s.db, s.caller, { kind: 'professional', name: 'Rita' }, s.clock)
    setWeeklyWindowsOp(
      s.db,
      s.caller,
      {
        resourceId: pro.id,
        windows: [1, 2, 3, 4, 5].flatMap((d) => [
          { dayOfWeek: d, startMinute: 9 * 60, endMinute: 12 * 60 },
          { dayOfWeek: d, startMinute: 13 * 60, endMinute: 18 * 60 },
        ]),
      },
      s.clock,
    )
    const row = s.db.get<{ snapshot_json: string }>(
      `SELECT snapshot_json FROM llm_jobs WHERE tenant_id = ? AND id = ?`,
      s.tenantId,
      s.job.id,
    )
    const snap = JSON.parse(row!.snapshot_json) as { context: { clinic: Record<string, unknown> } }
    snap.context.clinic = {
      ...snap.context.clinic,
      name: 'Clínica Exemplo',
      openingHours: ['segunda: 09:00–12:00 e 13:00–18:00', 'sábado: fechado'],
      reschedulePolicy: 'Até 24 h antes, sem custo.',
      cancellationPolicy: null,
    }
    s.db.run(
      `UPDATE llm_jobs SET snapshot_json = ? WHERE tenant_id = ? AND id = ?`,
      JSON.stringify(snap),
      s.tenantId,
      s.job.id,
    )
  }
  // ADR-0020 §5.19 — laboratório de 11/12/2026: «Se eu sair do trabalho às 18h30 numa sexta, ainda
  // consigo ser atendida aí?» com a etiqueta `agendar` recebia só «Abrir agenda». A classe: o turno
  // vai à agenda e nomeia um dia ou uma hora; o expediente desse dia e onde cai a hora são factos do
  // cadastro e saem sempre (antes só quando a frase casava com a lista de perguntas de expediente).
  // Clínica: segunda a sexta 9h–12h e 13h–18h; sábado e domingo fechados.
  for (const [question, mustHave, mustNot] of [
    ['Se eu sair do trabalho às 18h30 numa sexta, ainda consigo ser atendida aí?', ['sexta', '18:00', 'Às 18h30 já estamos fechados.'], []],
    ['Consigo chegar 19h30 numa quarta?', ['quarta', 'Às 19h30 já estamos fechados.'], []],
    ['Dá pra passar aí terça lá pelas 12h30?', ['terça', 'Às 12h30 não atendemos.'], []],
    ['Dá pra ir sábado às 15h?', ['sábado', 'fechad'], ['Às 15h']],
    ['Quinta às 10h ainda dá pra eu passar aí?', ['quinta', '09:00–12:00'], ['fechados', 'não atendemos']],
    ['Posso ir às 7h da manhã?', ['Às 7h não atendemos em nenhum dia.'], []],
    ['Queria fazer uma limpeza de pele', [], ['09:00', 'Às ']],
  ] as const) {
    it(`§5.19: agendar «${question}» → expediente do dia e posição da hora`, async () => {
      const s = await setup({ classify: true, body: question })
      try {
        seedClinicFacts(s)
        await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('agendar', 0.9) },
        })
        const row = s.db.get<{ body: string; interactive_json: string | null }>(
          `SELECT m.body AS body, o.interactive_json AS interactive_json
           FROM outbound_messages o JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
           WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-web-%'`,
          s.tenantId,
        )
        expect(row?.interactive_json ?? '').toMatch(/ctaUrl/)
        for (const part of mustHave) expect(row?.body).toContain(part)
        for (const part of mustNot) expect(row?.body).not.toContain(part)
      } finally {
        s.close()
      }
    })
  }

  const FACT_PROSE = [
    'Oi! A Demo está aberta sim 😊 Quer que eu registre seu interesse?',
    'Claro! Funcionamos todos os dias, inclusive feriados, e o estacionamento é grátis.',
  ]
  const FACT_ADDED = ['Oi', 'Demo', 'registre', 'feriados', 'estacionamento', 'Claro']
  for (const [label, question, tipo, facts, expected] of [
    ['faq_catalog', 'Qual é o nome da clínica?', 'resposta', ['nome'], 'A clínica se chama Clínica Exemplo.'],
    ['faq_clinic', 'como chama o lugar de vocês?', 'resposta', ['nome'], 'A clínica se chama Clínica Exemplo.'],
    ['faq_catalog', 'Vocês estão abertos agora?', 'resposta', ['agora'], 'Estamos abertos agora. Hoje: 09:00–12:00 e 13:00–18:00.'],
    ['faq_clinic', 'tá aberto agora?', 'resposta', ['agora', 'expediente'], 'Estamos abertos agora.'],
    ['faq_clinic', 'que dias vocês atendem?', 'resposta', ['expediente'], 'segunda: 09:00–12:00 e 13:00–18:00'],
    ['faq_clinic', 'dá pra remarcar se eu precisar?', 'resposta', ['regras'], 'Regras gerais da clínica: Até 24 h antes, sem custo.'],
    // DEC-273: parte respondida pelo cadastro, e a frase fixa do resto com alerta.
    ['faq_clinic', 'tá aberto agora? e tem estacionamento?', 'parcial', ['agora'], 'Estamos abertos agora.'],
    ['faq_clinic', 'tem estacionamento e wifi?', 'parcial', [], null],
    // Facto enviado sem nada no cadastro (mapa por cadastrar), resposta sem facto, e `nao_sei`: a
    // falta, com alerta.
    ['faq_clinic', 'onde fica a clínica?', 'resposta', ['localizacao'], null],
    ['faq_clinic', 'me manda a localização', 'localizacao', [], null],
    ['faq_clinic', 'vocês têm wifi aí?', 'resposta', [], null],
    ['faq_clinic', 'vocês têm wifi aí?', 'nao_sei', [], null],
    ['faq_clinic', 'tem estacionamento?', 'nao_sei', ['nome'], null],
  ] as const) {
    it(`§5.15: ${label} «${question}» → redator ${tipo} [${facts.join(',')}] → ${expected ? 'o código escreve os factos' : 'frase de falta e alerta'}; nenhuma prosa do modelo`, async () => {
      for (const prose of FACT_PROSE) {
        const s = await setup({ classify: true })
        try {
          seedLimpeza(s)
          seedClinicFacts(s)
          patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
          const out = await applyLabel(s, label)
          expect(out.reason).toBe('open_reply')
          await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
            jobId: s.job.id,
            idempotencyKey: s.job.idempotencyKey,
            result: {
              ok: true,
              model: 'm',
              inputTokens: 1,
              outputTokens: 1,
              latencyMs: null,
              text: JSON.stringify({
                mensagem: prose,
                notas: '',
                tipo,
                fatos_usados: [...facts],
                ...(tipo === 'parcial' && PARTES[question] ? { partes: PARTES[question] } : {}),
              }),
              intent: null,
              modelCalls: 1,
            },
          })
          const sent = sentBodies(s).join('\n')
          if (expected) {
            expect(sent, prose).toContain(expected)
            expect(sent.includes(FAQ_PARTIAL_DETAIL_SUFFIX), prose).toBe(tipo === 'parcial')
            expect(teamAlertOpen(s)).toBe(tipo === 'parcial')
          } else {
            expect(sent, prose).toContain(FAQ_MISSING_DETAIL_BODY)
            expect(teamAlertOpen(s)).toBe(true)
          }
          for (const word of FACT_ADDED) expect(sent, prose).not.toContain(word)
          expect(aiPaused(s)).toBe(false)
          expect(getLlmJob(s.db, s.tenantId, s.job.id)!.state).toBe('done')
        } finally {
          s.close()
        }
      }
    })
  }

  for (const [tipo, facts] of [
    ['resposta', ['localizacao']],
    ['localizacao', []],
    ['resposta', ['nome', 'localizacao']],
  ] as const) {
    it(`§5.15: «tem estacionamento?» com mapa cadastrado → redator ${tipo} [${facts.join(',')}] → corpo fixo e botão do mapa, sem prosa`, async () => {
      const s = await setup({ classify: true })
      try {
        seedLimpeza(s)
        seedClinicFacts(s)
        setAiProfileOp(s.db, s.caller, { googleBusinessUrl: 'https://maps.app.goo.gl/clinica-exemplo' }, s.clock)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'tem estacionamento?')
        const out = await applyLabel(s, 'faq_clinic')
        expect(out.reason).toBe('open_reply')
        await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job.id,
          idempotencyKey: s.job.idempotencyKey,
          result: {
            ok: true,
            model: 'm',
            inputTokens: 1,
            outputTokens: 1,
            latencyMs: null,
            text: JSON.stringify({ mensagem: FACT_PROSE[0], notas: '', tipo, fatos_usados: [...facts] }),
            intent: null,
            modelCalls: 1,
          },
        })
        const rows = aiOutbound(s)
        expect(rows).toHaveLength(1)
        expect(rows[0]!.interactive_json ?? '').toContain('maps.app.goo.gl/clinica-exemplo')
        for (const word of FACT_ADDED) expect(rows[0]!.body).not.toContain(word)
        if (facts.includes('nome' as never)) expect(rows[0]!.body).toContain('A clínica se chama Clínica Exemplo.')
        expect(teamAlertOpen(s)).toBe(false)
      } finally {
        s.close()
      }
    })
  }

  // Laboratório de 11/12/2026 (bateria do caminho aberto): sem etiqueta de informação (classificador
  // `informacao`/`outro`, ou produção sem classificador), «Qual é o nome da clínica?» saía em prosa
  // e 2 de 3 vezes sem o «(demo)» do cadastro. ADR-0020 §5.16: a mesma regra da §5.15 no turno
  // aberto. Matriz: pergunta × tipo × factos × redação; a prosa só sai em `resposta` sem facto.
  for (const [question, tipo, facts, expected] of [
    ['Qual é o nome da clínica?', 'resposta', ['nome'], 'A clínica se chama Clínica Exemplo.'],
    ['vocês tão abertos agora?', 'resposta', ['agora'], 'Estamos abertos agora. Hoje: 09:00–12:00 e 13:00–18:00.'],
    ['que dias vocês atendem?', 'resposta', ['expediente'], 'segunda: 09:00–12:00 e 13:00–18:00'],
    ['e com imprevisto, como fica?', 'resposta', ['regras'], 'Regras gerais da clínica: Até 24 h antes, sem custo.'],
    ['qual o nome e quem é a dona?', 'parcial', ['nome'], 'A clínica se chama Clínica Exemplo.'],
    // A falta, com alerta: `nao_sei` (com ou sem facto citado), `parcial` sem facto, facto vazio.
    ['quem é a dona da clínica?', 'nao_sei', [], 'missing'],
    ['a clínica é nova?', 'nao_sei', ['nome'], 'missing'],
    ['a clínica é nova? e quem é a dona?', 'parcial', [], 'missing'],
    ['me conta um pouco de vocês', 'resposta', ['localizacao'], 'missing'],
    // Cortesia e conversa: `resposta` sem facto, a prosa sai como hoje (DEC-104).
    ['obrigada!', 'resposta', [], 'prose'],
  ] as const) {
    it(`§5.16: caminho aberto «${question}» → redator ${tipo} [${facts.join(',')}] → ${expected === 'prose' ? 'a prosa sai' : expected === 'missing' ? 'frase de falta e alerta' : 'o código escreve os factos'}`, async () => {
      const proses =
        expected === 'prose' ? ['De nada! Qualquer dúvida é só escrever aqui.'] : FACT_PROSE
      for (const prose of proses) {
        const s = await setup({ classify: false, body: question })
        try {
          seedClinicFacts(s)
          await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
            jobId: s.job.id,
            idempotencyKey: s.job.idempotencyKey,
            result: {
              ok: true,
              model: 'm',
              inputTokens: 1,
              outputTokens: 1,
              latencyMs: null,
              text: JSON.stringify({
                mensagem: prose,
                notas: '',
                tipo,
                fatos_usados: [...facts],
                ...(tipo === 'parcial' && PARTES[question] ? { partes: PARTES[question] } : {}),
              }),
              intent: null,
              modelCalls: 1,
            },
          })
          const sent = sentBodies(s).join('\n')
          if (expected === 'prose') {
            expect(sent).toBe(prose)
            expect(teamAlertOpen(s)).toBe(false)
          } else if (expected === 'missing') {
            expect(sent, prose).toBe(FAQ_MISSING_DETAIL_BODY)
            expect(teamAlertOpen(s)).toBe(true)
          } else {
            expect(sent, prose).toContain(expected)
            expect(sent.endsWith(FAQ_PARTIAL_DETAIL_SUFFIX), prose).toBe(tipo === 'parcial')
            expect(teamAlertOpen(s)).toBe(tipo === 'parcial')
            for (const word of FACT_ADDED) expect(sent, prose).not.toContain(word)
          }
          expect(aiPaused(s)).toBe(false)
          expect(getLlmJob(s.db, s.tenantId, s.job.id)!.state).toBe('done')
        } finally {
          s.close()
        }
      }
    })
  }

  it('§5.16: caminho aberto com mapa cadastrado e `localizacao` citada → texto do código e botão do mapa', async () => {
    const s = await setup({ classify: false, body: 'me conta um pouco de vocês' })
    try {
      seedClinicFacts(s)
      setAiProfileOp(s.db, s.caller, { googleBusinessUrl: 'https://maps.app.goo.gl/clinica-exemplo' }, s.clock)
      await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: {
          ok: true,
          model: 'm',
          inputTokens: 1,
          outputTokens: 1,
          latencyMs: null,
          text: JSON.stringify({ mensagem: FACT_PROSE[1], notas: '', tipo: 'resposta', fatos_usados: ['nome', 'localizacao'] }),
          intent: null,
          modelCalls: 1,
        },
      })
      const rows = aiOutbound(s)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.body).toContain('A clínica se chama Clínica Exemplo.')
      expect(rows[0]!.interactive_json ?? '').toContain('maps.app.goo.gl/clinica-exemplo')
      for (const word of FACT_ADDED) expect(rows[0]!.body).not.toContain(word)
      expect(teamAlertOpen(s)).toBe(false)
    } finally {
      s.close()
    }
  })

  it('etiqueta de informação com facto pelo texto não chama o redator (preço cadastrado)', async () => {
    const s = await setup({ classify: true })
    try {
      seedLimpeza(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'Quanto custa a limpeza de pele?')
      const out = await applyLabel(s, 'price')
      expect(out.reason).not.toBe('open_reply')
      expect(getLlmJob(s.db, s.tenantId, s.job.id)!.state).toBe('done')
    } finally {
      s.close()
    }
  })

  for (const question of ['Quais serviços vocês têm?', 'quais tratamentos vocês fazem?', 'quero ver os procedimentos']) {
    it(`lab 06/12: faq_catalog «${question}» → a lista de serviços, o mesmo handler do léxico (DEC-239)`, async () => {
      const s = await setup({ classify: true })
      try {
        seedLimpeza(s)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
        const out = await applyLabel(s, 'faq_catalog')
        expect(out.status).toBe('applied')
        const bodies = s.db
          .all<{ body: string }>(
            `SELECT m.body AS body FROM outbound_messages o
             JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
             WHERE o.tenant_id = ?`,
            s.tenantId,
          )
          .map((r) => r.body)
        expect(bodies).toHaveLength(1)
        expect(bodies[0]).toMatch(/^Temos/)
        expect(bodies[0]).not.toMatch(/Não tenho esse detalhe/)
      } finally {
        s.close()
      }
    })
  }

  it('lab 05/12: etiqueta ia → frase de transparência DEC-115 com o botão da equipe, sem pausar', async () => {
    const s = await setup({ classify: true })
    try {
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'vcs são uma IA? quem tá falando comigo?')
      const out = await applyLabel(s, 'ia')
      expect(out.status).toBe('applied')
      const sent = s.db.all<{ body: string; interactive_json: string | null }>(
        `SELECT m.body AS body, o.interactive_json FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ? AND o.client_request_id LIKE 'ai-transparency:%'`,
        s.tenantId,
      )
      expect(sent).toHaveLength(1)
      expect(sent[0]!.body).toBe(AI_TRANSPARENCY_TEXT)
      expect(aiPaused(s)).toBe(false)
    } finally {
      s.close()
    }
  })

  function seedLimpeza(s: Awaited<ReturnType<typeof setup>>) {
    const pro = upsertResourceOp(s.db, s.caller, { kind: 'professional', name: 'Ana' }, s.clock)
    upsertServiceOp(
      s.db,
      s.caller,
      {
        name: 'Limpeza de pele',
        durationMinutes: 60,
        bufferMinutes: 0,
        priceCents: 18_000,
        professionalIds: [pro.id],
        roomRequirement: { mode: 'none' },
      },
      s.clock,
    )
  }

  // ADR-0020 §5.4 (laboratório de 11/12/2026): «Quais marcas de produto na limpeza de pele?» com a
  // etiqueta `faq_catalog` recebia a descrição cadastrada do serviço. A classe: a descrição diz o
  // que o serviço é; o código não sabe se ela responde ao aspecto perguntado (marca, produto, dor,
  // sessões, cuidados, resultado). Matriz: perguntas de aspecto, paráfrases, e as que a descrição
  // responde (controlo). Em todas, a descrição vai ao redator como facto; nada sai do catálogo.
  const LIMPEZA_DESC = 'Higienização profunda com extração de cravos e máscara calmante.'
  const INTIMA_DESC = 'Inclui virilha e genital no feminino.'
  function seedDescribed(s: Awaited<ReturnType<typeof setup>>) {
    const pro = upsertResourceOp(s.db, s.caller, { kind: 'professional', name: 'Ana' }, s.clock)
    upsertServiceOp(
      s.db,
      s.caller,
      {
        name: 'Limpeza de pele',
        durationMinutes: 60,
        bufferMinutes: 0,
        priceCents: 18_000,
        professionalIds: [pro.id],
        roomRequirement: { mode: 'none' },
        clientExplanation: LIMPEZA_DESC,
      },
      s.clock,
    )
    const depilacao = upsertServiceOp(
      s.db,
      s.caller,
      {
        name: 'Depilação',
        durationMinutes: 15,
        bufferMinutes: 0,
        priceCents: null,
        variantKind: 'zona',
        variantKindPlural: 'zonas',
        professionalIds: [pro.id],
        roomRequirement: { mode: 'none' },
        clientExplanation: 'Remoção dos pelos pela raiz utilizando cera depilatória.',
      },
      s.clock,
    )
    replaceServiceZonesOp(
      s.db,
      s.caller,
      depilacao.id,
      [
        {
          name: 'Intima',
          audience: 'feminino' as const,
          durationMinutes: 20,
          priceCents: 15_000,
          clientExplanation: INTIMA_DESC,
          synonyms: ['virilha'],
        },
      ],
      s.clock,
    )
  }
  const sentBodies = (s: Awaited<ReturnType<typeof setup>>) =>
    s.db
      .all<{ body: string }>(
        `SELECT m.body AS body FROM outbound_messages o
         JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
         WHERE o.tenant_id = ?`,
        s.tenantId,
      )
      .map((r) => r.body)

  for (const [question, desc] of [
    // Aspecto que a descrição não diz (lab e paráfrases).
    ['Quais marcas de produto na limpeza de pele?', LIMPEZA_DESC],
    ['que produto vocês usam na limpeza de pele?', LIMPEZA_DESC],
    ['a limpeza de pele dói?', LIMPEZA_DESC],
    ['quantas sessões de limpeza de pele preciso?', LIMPEZA_DESC],
    ['depois da limpeza de pele posso tomar sol?', LIMPEZA_DESC],
    ['limpeza de pele serve pra pele oleosa?', LIMPEZA_DESC],
    ['a limpeza de pele usa ácido?', LIMPEZA_DESC],
    ['o resultado da limpeza de pele dura quanto tempo?', LIMPEZA_DESC],
    ['a limpeza de pele deixa a pele vermelha?', LIMPEZA_DESC],
    ['qual aparelho vocês usam na limpeza de pele?', LIMPEZA_DESC],
    ['precisa ir sem maquiagem pra limpeza de pele?', LIMPEZA_DESC],
    ['como é feita a limpeza de pele e quais produtos usam?', LIMPEZA_DESC],
    // Forma de oferta com um aspecto: «sim, fazemos» afirmava o aspecto.
    ['tem limpeza de pele com produto vegano?', LIMPEZA_DESC],
    ['vocês fazem limpeza de pele com extração?', LIMPEZA_DESC],
    ['quem tem rosácea pode fazer limpeza de pele?', LIMPEZA_DESC],
    // Variante nomeada.
    ['a depilação íntima é com cera quente ou fria?', INTIMA_DESC],
    ['a íntima dói muito?', INTIMA_DESC],
    // Controlo: perguntas a que a descrição responde (também vão ao redator, que responde com ela).
    ['o que é limpeza de pele?', LIMPEZA_DESC],
    ['como funciona a limpeza de pele?', LIMPEZA_DESC],
    ['vocês fazem limpeza de pele?', LIMPEZA_DESC],
    ['O que inclui a íntima?', INTIMA_DESC],
    ['Sobre a íntima', INTIMA_DESC],
  ] as const) {
    it(`§5.4: faq_catalog «${question}» → a descrição vai ao redator como facto, nada sai do catálogo`, async () => {
      const s = await setup({ classify: true })
      try {
        seedDescribed(s)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
        const out = await applyLabel(s, 'faq_catalog')
        expect(out.reason).toBe('open_reply')
        expect(sentBodies(s)).toHaveLength(0)
        expect(out.computedFacts).toContain(`«${desc}»`)
        const reopened = getLlmJob(s.db, s.tenantId, s.job.id)!
        expect(reopened.state).toBe('claimed')
        expect(JSON.parse(reopened.snapshotJson).computedFacts).toBe(out.computedFacts)
      } finally {
        s.close()
      }
    })
  }

  // ADR-0020 §5.5: o classificador marca `aspecto: o_que_e` quando a pergunta só pede o que o
  // serviço é. A descrição responde e sai do catálogo, sem redator e sem alerta (o lab de 11/12 viu
  // o redator juntar «a equipe confirma» a estas respostas e abrir alertas sem motivo).
  const applyAspect = (s: Awaited<ReturnType<typeof setup>>, aspect: 'o_que_e' | 'outro' | null) =>
    applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
      jobId: s.job.id,
      idempotencyKey: s.job.idempotencyKey,
      result: {
        ok: true,
        text: '',
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        latencyMs: null,
        intent: { ...intent('faq_catalog', 0.9), aspect },
      },
    })
  for (const [question, desc] of [
    ['o que é limpeza de pele?', LIMPEZA_DESC],
    ['como funciona a limpeza de pele?', LIMPEZA_DESC],
    ['vocês fazem limpeza de pele?', LIMPEZA_DESC],
    ['O que inclui a íntima?', INTIMA_DESC],
    ['Sobre a íntima', INTIMA_DESC],
  ] as const) {
    it(`§5.5: aspecto o_que_e «${question}» → a descrição sai do catálogo, sem redator nem alerta`, async () => {
      const s = await setup({ classify: true })
      try {
        seedDescribed(s)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
        const out = await applyAspect(s, 'o_que_e')
        expect(out.reason).not.toBe('open_reply')
        expect(sentBodies(s).join('\n')).toContain(desc)
        expect(teamAlertOpen(s)).toBe(false)
        expect(getLlmJob(s.db, s.tenantId, s.job.id)!.state).toBe('done')
      } finally {
        s.close()
      }
    })
  }

  for (const aspect of ['outro', null] as const) {
    it(`§5.5: aspecto ${aspect ?? 'ausente'} → a descrição vai ao redator (a dúvida nunca a dá como resposta)`, async () => {
      const s = await setup({ classify: true })
      try {
        seedDescribed(s)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'Quais marcas de produto na limpeza de pele?')
        const out = await applyAspect(s, aspect)
        expect(out.reason).toBe('open_reply')
        expect(sentBodies(s)).toHaveLength(0)
      } finally {
        s.close()
      }
    })
  }

  it('§5.5: o_que_e com dois serviços nomeados continua no redator, que responde aos dois', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'Como é a depilação e a limpeza de pele?')
      const out = await applyAspect(s, 'o_que_e')
      expect(out.reason).toBe('open_reply')
      expect(sentBodies(s)).toHaveLength(0)
    } finally {
      s.close()
    }
  })

  // ADR-0020 §5.11 (laboratório de 12/12/2026): «vocês têm estacionamento? e aceitam cartão na
  // limpeza de pele?» recebia «Sim, temos Limpeza de pele: R$ 180,00». «Vocês têm» e o nome do
  // serviço na mesma mensagem não fazem dela «fazem X?». Só `faq_catalog` com `o_que_e` manda a
  // frase; com outra etiqueta ou aspecto, a linha do serviço vai ao redator como facto.
  function seedUndescribed(s: Awaited<ReturnType<typeof setup>>) {
    const pro = upsertResourceOp(s.db, s.caller, { kind: 'professional', name: 'Ana' }, s.clock)
    upsertServiceOp(
      s.db,
      s.caller,
      {
        name: 'Massagem relaxante',
        durationMinutes: 60,
        bufferMinutes: 0,
        priceCents: 15_000,
        professionalIds: [pro.id],
        roomRequirement: { mode: 'none' },
      },
      s.clock,
    )
  }
  it('§5.11: aspecto o_que_e «vocês têm massagem relaxante?» → a resposta sai do catálogo, sem redator', async () => {
    const s = await setup({ classify: true })
    try {
      seedUndescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'vocês têm massagem relaxante?')
      const out = await applyAspect(s, 'o_que_e')
      expect(out.reason).not.toBe('open_reply')
      expect(sentBodies(s).join('\n')).toMatch(/massagem relaxante/i)
      expect(teamAlertOpen(s)).toBe(false)
    } finally {
      s.close()
    }
  })
  for (const [question, how] of [
    ['vocês têm estacionamento? e aceitam cartão na massagem relaxante?', 'faq_clinic'],
    ['vocês têm estacionamento? e aceitam cartão na massagem relaxante?', 'outro'],
    ['vocês têm desconto na massagem relaxante?', 'outro'],
    ['vcs tem vestiário? e a massagem relaxante é com óleo?', null],
  ] as const) {
    it(`§5.11: «${question}» com ${how ?? 'aspecto ausente'} → a linha do serviço vai ao redator, nada sai`, async () => {
      const s = await setup({ classify: true })
      try {
        seedUndescribed(s)
        patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
        const out = how === 'faq_clinic' ? await applyLabel(s, 'faq_clinic') : await applyAspect(s, how)
        expect(out.reason).toBe('open_reply')
        expect(sentBodies(s)).toHaveLength(0)
        // Com `faq_clinic` a linha de «têm» vai como facto. Com `faq_catalog` o facto é o do serviço
        // (§5.4), ou nenhum e o redator vê todos os factos cadastrados (§5.2).
        if (how === 'faq_clinic') expect(out.computedFacts).toContain('Massagem relaxante: R$ 150,00, 60 min.')
        else expect(out.computedFacts ?? '').not.toMatch(/Sim, temos/)
      } finally {
        s.close()
      }
    })
  }

  // ADR-0020 §5.6: «quanto tempo dura» que chega ao redator leva a duração da sessão no facto, dita
  // como a da sessão e não a do efeito; com a etiqueta `price`, a tabela responde os minutos.
  // DEC-273 com ADR-0020 §5.18: com a descrição, `parcial` conta como falta. A descrição não diz
  // quantas sessões; enviá-la inteira com «o resto…» (laboratório de 12/12/2026) não respondia.
  // Sai a frase de falta, abre o alerta à equipe e a IA não pausa.
  it('§5.18: redator «parcial» com a descrição → frase de falta e alerta, sem a descrição, a IA não pausa', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'quantas sessões de limpeza de pele eu preciso?')
      const out = await applyLabel(s, 'faq_catalog')
      expect(out.reason).toBe('open_reply')
      const text = 'A limpeza de pele inclui higienização e extração; o número de sessões a equipe confirma.'
      await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: {
          ok: true,
          model: 'm',
          inputTokens: 1,
          outputTokens: 1,
          latencyMs: null,
          text: JSON.stringify({ mensagem: text, notas: '', tipo: 'parcial', fatos_usados: ['calculado'] }),
          intent: null,
          modelCalls: 1,
        },
      })
      const sent = sentBodies(s)
      expect(sent).toHaveLength(1)
      expect(sent[0]).toContain(FAQ_MISSING_DETAIL_BODY)
      expect(sent[0]).not.toContain(LIMPEZA_DESC)
      expect(sent[0]).not.toContain(FAQ_PARTIAL_DETAIL_SUFFIX)
      expect(sent[0]).not.toContain('higienização e extração; o número')
      expect(teamAlertOpen(s)).toBe(true)
      expect(aiPaused(s)).toBe(false)
    } finally {
      s.close()
    }
  })

  it('§5.6: faq_catalog «quanto tempo dura a limpeza de pele?» → o facto leva a duração da sessão', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'quanto tempo dura a limpeza de pele?')
      const out = await applyLabel(s, 'faq_catalog')
      expect(out.reason).toBe('open_reply')
      expect(out.computedFacts).toContain('a sessão dura 60 min (não é a duração do efeito)')
    } finally {
      s.close()
    }
  })

  it('§5.6: opção nomeada leva a duração da opção; serviço com opções sem nenhuma nomeada não leva duração', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'a íntima dói muito?')
      const out = await applyLabel(s, 'faq_catalog')
      expect(out.computedFacts).toContain('opção Intima')
      expect(out.computedFacts).toContain('a sessão dura 20 min')
    } finally {
      s.close()
    }
    const t = await setup({ classify: true })
    try {
      seedDescribed(t)
      patchSnapshotQuestion(t.db, t.tenantId, t.job.id, 'a depilação usa cera quente?')
      const out = await applyLabel(t, 'faq_catalog')
      expect(out.reason).toBe('open_reply')
      expect(out.computedFacts).not.toMatch(/a sessão dura/)
    } finally {
      t.close()
    }
  })

  it('§5.6: price «quanto tempo dura a limpeza de pele?» → os minutos da tabela, sem redator', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'quanto tempo dura a limpeza de pele?')
      const out = await applyLabel(s, 'price')
      expect(out.reason).not.toBe('open_reply')
      expect(sentBodies(s).join('\n')).toMatch(/60 min/)
    } finally {
      s.close()
    }
  })

  it('§5.4: dois serviços nomeados → os dois vão como facto (antes: «De qual serviço?»)', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'Como é a depilação e a limpeza de pele?')
      const out = await applyLabel(s, 'faq_catalog')
      expect(out.reason).toBe('open_reply')
      expect(sentBodies(s)).toHaveLength(0)
      expect(out.computedFacts).toContain(`«${LIMPEZA_DESC}»`)
      expect(out.computedFacts).toContain('cera depilatória')
    } finally {
      s.close()
    }
  })

  it('§5.4: cobertura provada por sinónimo do cadastro continua a sair do catálogo, sem redator', async () => {
    const s = await setup({ classify: true })
    try {
      seedDescribed(s)
      patchSnapshotQuestion(s.db, s.tenantId, s.job.id, 'A íntima inclui virilha?')
      const out = await applyLabel(s, 'faq_catalog')
      expect(out.reason).not.toBe('open_reply')
      expect(sentBodies(s).join('\n')).toMatch(/faz parte/)
    } finally {
      s.close()
    }
  })

  // ADR-0020 §5.14: o redator só decide se a descrição responde (`tipo` e `fatos_usados`); quem
  // escreve é o handler, com o cadastro. Nenhuma prosa do modelo sai: nem inferência, nem oferta
  // que o sistema não cumpre, nem elogio. Matriz: pergunta × redação × decisão.
  const VERDICT_QUESTIONS = [
    { question: 'A limpeza de pele tira cravo?', expected: [LIMPEZA_DESC] },
    { question: 'Quantas sessões de limpeza de pele eu preciso?', expected: [LIMPEZA_DESC] },
    { question: 'Quais marcas de produto na limpeza de pele?', expected: [LIMPEZA_DESC] },
    { question: 'Como é a depilação e a limpeza de pele?', expected: [LIMPEZA_DESC, 'cera depilatória'] },
  ]
  const VERDICT_PROSE = [
    'A limpeza de pele inclui extração, então ela trabalha a remoção de cravos. Para o seu caso, a equipe confirma os detalhes 😊',
    'Oi! Depende do seu caso. Quer que eu registre sua pergunta para retornarem? 😊',
    'É ótima e o resultado dura semanas! Higienização profunda com extração de cravos e máscara calmante.',
  ]
  const ADDED = ['então', 'registre', 'semanas', 'ótima', 'Depende']
  for (const { question, expected } of VERDICT_QUESTIONS) {
    for (const [tipo, fatos, verdict] of [
      ['resposta', ['calculado'], 'responde'],
      ['resposta', [], 'falta'],
      ['nao_sei', [], 'falta'],
      ['nao_sei', ['calculado'], 'falta'],
      // §5.18: a descrição não se dá a meias; `parcial` com ela é falta.
      ['parcial', ['calculado'], 'falta'],
      ['parcial', [], 'falta'],
    ] as const) {
      it(`§5.14/§5.18: «${question}» → redator ${tipo} [${fatos.join(',')}] → ${verdict === 'responde' ? 'descrição do cadastro' : 'frase de falta e alerta'}; nenhuma prosa do modelo`, async () => {
        for (const prose of VERDICT_PROSE) {
          const s = await setup({ classify: true })
          try {
            seedDescribed(s)
            patchSnapshotQuestion(s.db, s.tenantId, s.job.id, question)
            const out = await applyLabel(s, 'faq_catalog')
            expect(out.reason).toBe('open_reply')
            await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
              jobId: s.job.id,
              idempotencyKey: s.job.idempotencyKey,
              result: {
                ok: true,
                model: 'm',
                inputTokens: 1,
                outputTokens: 1,
                latencyMs: null,
                text: JSON.stringify({ mensagem: prose, notas: '', tipo, fatos_usados: fatos }),
                intent: null,
                modelCalls: 1,
              },
            })
            const sent = sentBodies(s).join('\n')
            if (verdict !== 'falta') {
              for (const part of expected) expect(sent, prose).toContain(part)
              expect(sent.includes(FAQ_PARTIAL_DETAIL_SUFFIX), prose).toBe(false)
              expect(teamAlertOpen(s)).toBe(false)
            } else {
              expect(sent, prose).toContain(FAQ_MISSING_DETAIL_BODY)
              for (const part of expected) expect(sent, prose).not.toContain(part)
              expect(sent.includes(FAQ_PARTIAL_DETAIL_SUFFIX), prose).toBe(false)
              expect(teamAlertOpen(s)).toBe(true)
            }
            for (const word of ADDED) expect(sent, prose).not.toContain(word)
            expect(aiPaused(s)).toBe(false)
          } finally {
            s.close()
          }
        }
      })
    }
  }

  function aiOutbound(s: Awaited<ReturnType<typeof setup>>) {
    return s.db.all<{ body: string; interactive_json: string | null; client_request_id: string }>(
      `SELECT m.body AS body, o.interactive_json, o.client_request_id FROM outbound_messages o
       JOIN messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
       WHERE o.tenant_id = ? ORDER BY o.created_at`,
      s.tenantId,
    )
  }

  it('DEC-239: confiança baixa não tira a etiqueta fechada do handler', async () => {
    const s = await setup({ classify: true })
    try {
      const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job.id,
        idempotencyKey: s.job.idempotencyKey,
        result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent('agendar', 0.2) },
      })
      expect(out.status).toBe('applied')
      const sent = aiOutbound(s)
      expect(sent).toHaveLength(1)
      expect(sent[0]!.body).toMatch(/Abrir agenda/)
      expect(sent[0]!.interactive_json).toMatch(/ctaUrl/)
    } finally {
      s.close()
    }
  })

  it.each([
    ['price', 'Quanto custa a limpeza de pele?'],
    ['misto', 'Quanto custa a limpeza de pele e quero marcar amanhã'],
    ['agendar', 'Quero marcar limpeza de pele amanhã de manhã'],
    ['cancelar', 'Quero cancelar o meu horário'],
    ['remarcar', 'Preciso remarcar o meu horário'],
    ['team', 'Quero falar com um atendente'],
  ] as const)(
    'DEC-239: etiqueta %s do classificador sai igual à do léxico para o mesmo texto',
    async (label, question) => {
      // Via léxico: o próprio texto é reconhecido e o autodraft responde sem modelo. Sem classificador
      // (como em produção): com ele ligado, as pistas (`ordem.link.agendar`, ADR-0020 §5.6) cedem-lhe o
      // turno e o léxico não responde.
      const lexical = await setup({ classify: false, body: question })
      // Via classificador: o turno chegou ao job e a etiqueta veio do modelo.
      const llm = await setup({ classify: true })
      try {
        seedLimpeza(lexical)
        seedLimpeza(llm)
        // O setup já correu o turno antes do serviço existir; refaz o do léxico com o cadastro.
        lexical.db.run(`DELETE FROM outbound_messages WHERE tenant_id = ?`, lexical.tenantId)
        lexical.db.run(
          `DELETE FROM messages WHERE tenant_id = ? AND direction = 'outbound'`,
          lexical.tenantId,
        )
        lexical.db.run(`DELETE FROM llm_jobs WHERE tenant_id = ?`, lexical.tenantId)
        const inbound = lexical.db.get<{ id: string }>(
          `SELECT id FROM messages WHERE tenant_id = ? AND direction = 'inbound'`,
          lexical.tenantId,
        )!
        enqueueAutoDraft(
          lexical.db,
          lexical.tenantId,
          { conversationId: lexical.convId, messageId: inbound.id },
          lexical.clock,
        )
        lexical.db.run(
          `UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ?`,
          lexical.clock.nowMs(),
          lexical.tenantId,
        )
        await runDueAutoDrafts(lexical.db, lexical.caller, lexical.clock, lexical.deps, { limit: 1 })

        patchSnapshotQuestion(llm.db, llm.tenantId, llm.job.id, question)
        await applyClosedIntentOp(llm.db, llm.caller, llm.clock, llm.deps, {
          jobId: llm.job.id,
          idempotencyKey: llm.job.idempotencyKey,
          result: { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null, intent: intent(label, 0.9) },
        })

        const a = aiOutbound(lexical)
        const b = aiOutbound(llm)
        expect(a).toHaveLength(1)
        expect(b).toHaveLength(1)
        // A variante da frase depende do id da conversa (dialogue-acts); o que tem de ser igual
        // é o que o código decidiu: os valores, o encaminhamento, o botão e a classe do envio.
        const facts = (body: string) => (body.match(/R\$\s*\d[\d.]*,\d{2}|\d+\s*min/g) ?? []).join('|')
        const tail = (body: string) => body.split('\n\n').at(-1)
        expect(facts(b[0]!.body)).toBe(facts(a[0]!.body))
        expect(tail(b[0]!.body)).toBe(tail(a[0]!.body))
        expect(b[0]!.body.split('\n\n')).toHaveLength(a[0]!.body.split('\n\n').length)
        expect(b[0]!.interactive_json).toBe(a[0]!.interactive_json)
        expect(b[0]!.client_request_id.split(':')[0]).toBe(a[0]!.client_request_id.split(':')[0])
      } finally {
        lexical.close()
        llm.close()
      }
    },
  )
})
