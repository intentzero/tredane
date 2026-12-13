/**
 * DEC-295 (opção A), de ponta a ponta no DO: a pergunta que casa com uma entrada publicada da FAQ
 * vai ao Worker para o enquadramento (pelo léxico, em produção, e pela etiqueta `faq_clinic`, em
 * staging), e o que sai à cliente é sempre texto da entrada, com ou sem uma abertura validada. Toda
 * falha (saída hostil, provedor, fila, lease) envia a entrada inteira, sem a frase DEC-107.
 */
import { describe, expect, it, vi } from 'vitest'
import { SimulatedAiAdapter } from '../../ai'
import { createControllableClock } from '../../db/clock'
import { upsertKnowledgeCategory, upsertKnowledgeEntry } from '../config/knowledge'
import { setClinicAiAssistEnabled } from '../config/settings'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { enqueueAutoDraft, runDueAutoDrafts } from './autodraft'
import { faqUnits, type FaqFramingOutput } from './faq-framing'
import { applyClosedIntentOp, applyLlmResultOp, failFaqFramingJobOp } from './llm-apply'
import { getLlmJob, getLlmJobByIdempotency, llmJobIdempotencyKey, parseSnapshot } from './llm-jobs'
import type { RedactModelResult, RedactSnapshot } from './llm-snapshot'
import { MODEL_FALLBACK_TEXT } from './model-fallback'
import type { AiAssistDeps } from './types'

/** DEC-298: uma parte, coberta pela entrada (o caso de antes da opção A). */
const COVERED = [{ trecho: 'estacionamento', coberta: true }]

const NOW = Date.UTC(2026, 11, 14, 15, 0)

const PARKING =
  'Não temos estacionamento próprio. Há vagas na rua e um estacionamento conveniado na esquina, com 1 hora grátis. Ele fecha às 18h.'
const COMPANION = 'Pode trazer um acompanhante.\nCrianças só com um adulto responsável.'

/** Paráfrases por entrada: o enquadramento não depende de uma frase. */
const PARAPHRASES: Array<{ text: string; answer: string; opening: string; units: number[]; expected: string }> = [
  {
    text: 'Vocês têm estacionamento?',
    answer: PARKING,
    opening: 'Sobre o estacionamento:',
    units: [0, 1],
    expected: `Sobre o estacionamento: ${PARKING}`,
  },
  {
    text: 'tem estacionamento perto? vou de carro',
    answer: PARKING,
    opening: 'Sobre ir de carro:',
    units: [1],
    expected:
      'Sobre ir de carro: Há vagas na rua e um estacionamento conveniado na esquina, com 1 hora grátis. Ele fecha às 18h.',
  },
  {
    text: 'e estacionamento, vocês têm?',
    answer: PARKING,
    opening: '',
    units: [0],
    expected: 'Não temos estacionamento próprio.',
  },
  {
    text: 'posso levar acompanhante?',
    answer: COMPANION,
    opening: 'Sobre levar acompanhante:',
    units: [0],
    expected: 'Sobre levar acompanhante: Pode trazer um acompanhante.',
  },
  {
    text: 'minha filha de 10 anos pode ir de acompanhante?',
    answer: COMPANION,
    opening: 'Sobre a sua filha como acompanhante:',
    units: [0, 1],
    expected: `Sobre a sua filha como acompanhante: ${COMPANION}`,
  },
]

/** Saídas que não podem chegar à cliente; todas acabam na entrada inteira. */
const HOSTILE: FaqFramingOutput[] = [
  { abertura: 'Sim, temos estacionamento!', unidades: [1], partes: COVERED },
  { abertura: 'Fica a 2 minutos:', unidades: [0], partes: COVERED },
  { abertura: 'Sobre o valet da clínica:', unidades: [0], partes: COVERED },
  { abertura: 'Quer saber mais?', unidades: [0], partes: COVERED },
  { abertura: '', unidades: [], partes: COVERED },
  { abertura: '', unidades: [9], partes: COVERED },
]

async function setup(opts: { body: string; framing?: boolean; classify?: boolean }) {
  const clock = createControllableClock(NOW)
  const { db, close } = bootClinicDb({ clock })
  const tenantId = 'clinic-demo-faq-framing'
  const caller = workerCaller(tenantId)
  syncWhatsappChannel(
    db,
    tenantId,
    {
      status: 'connected',
      bindingId: 'b',
      phoneNumberId: 'p',
      wabaId: 'w',
      displayPhone: '+5511900000003',
      displayName: 'Demo',
      action: 'channel_connected',
    },
    clock,
  )
  setClinicAiAssistEnabled(db, tenantId, true, clock)
  const cat = upsertKnowledgeCategory(db, tenantId, { name: 'Visita' }, clock)
  const parking = upsertKnowledgeEntry(
    db,
    tenantId,
    {
      categoryId: cat.id,
      question: 'Tem estacionamento?',
      answer: PARKING,
      matchCues: ['estacionamento', 'estacionar'],
      status: 'published',
    },
    'owner',
    clock,
  )
  upsertKnowledgeEntry(
    db,
    tenantId,
    {
      categoryId: cat.id,
      question: 'Posso levar acompanhante?',
      answer: COMPANION,
      matchCues: ['acompanhante'],
      status: 'published',
    },
    'owner',
    clock,
  )
  const contact = upsertContact(db, { tenantId, waId: '5511900000003', displayName: 'Cliente Teste' }, clock)
  const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
  const msg = insertMessage(
    db,
    { tenantId, conversationId: conv.id, direction: 'inbound', body: opts.body, deliveryState: 'received' },
    clock,
  )
  enqueueAutoDraft(db, tenantId, { conversationId: conv.id, messageId: msg.id }, clock)
  db.run(`UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ? AND conversation_id = ?`, NOW, tenantId, conv.id)
  const queued: unknown[] = []
  const deps: AiAssistDeps = {
    mode: 'synthetic',
    adapter: new SimulatedAiAdapter(),
    llmOutOfDo: true,
    intentLlmEnabled: opts.classify === true,
    faqFramingEnabled: opts.framing !== false,
    enqueueLlmJob: async (m) => {
      queued.push(m)
    },
    prepareClientWebOffer: async () =>
      ({
        buttons: [],
        ctaUrl: { displayText: 'Abrir agenda', url: 'https://staging.example.com/c/cw1_AAAAAAAAAAAAAAAAAAAAAAAA' },
      }) as never,
  }
  const outcomes = await runDueAutoDrafts(db, caller, clock, deps, { limit: 1 })
  const job = getLlmJobByIdempotency(
    db,
    tenantId,
    llmJobIdempotencyKey({ conversationId: conv.id, messageId: msg.id, purpose: 'redact' }),
  )
  const outbound = () =>
    db
      .all<{ body: string }>(
        `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
         ORDER BY created_at, rowid`,
        tenantId,
        conv.id,
      )
      .map((row) => row.body)
  return { db, close, clock, caller, deps, job, outcomes, queued, outbound, parkingId: parking.id, tenantId }
}

const ok = (faqFraming: FaqFramingOutput | null): RedactModelResult => ({
  ok: true,
  text: '',
  model: 'm',
  inputTokens: 1,
  outputTokens: 1,
  latencyMs: null,
  faqFraming,
  modelCalls: 1,
})

describe('FAQ redigida segundo a conversa (DEC-295), caminho do léxico (produção)', () => {
  it('cada paráfrase vai ao enquadramento e sai a abertura com unidades da entrada', async () => {
    for (const p of PARAPHRASES) {
      const s = await setup({ body: p.text })
      try {
        expect(s.outcomes[0]?.status, p.text).toBe('awaiting_llm')
        expect(s.outcomes[0]?.reason, p.text).toBe('faq_framing')
        expect(s.outbound(), p.text).toEqual([])
        const snapshot = parseSnapshot<RedactSnapshot>(s.job!)!
        expect(snapshot.faqFraming?.units, p.text).toEqual(faqUnits(p.answer))
        expect(snapshot.faqFraming?.reserve, p.text).toBe(p.answer)
        // O enquadramento não leva o contexto da clínica (DEC-120): só a pergunta e a entrada.
        expect(snapshot.context, p.text).toBeNull()
        const applied = await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result: ok({ abertura: p.opening, unidades: p.units, partes: COVERED }),
        })
        expect(applied.reason, p.text).toBe('faq_framed')
        expect(s.outbound()[0], p.text).toBe(p.expected)
      } finally {
        s.close()
      }
    }
  }, 60_000)

  it('saída hostil ou inválida → a entrada inteira, sem DEC-107', async () => {
    for (const output of HOSTILE) {
      const s = await setup({ body: 'Vocês têm estacionamento?' })
      try {
        const applied = await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result: ok(output),
        })
        expect(applied.reason, JSON.stringify(output)).toBe('faq_reserve')
        expect(s.outbound(), JSON.stringify(output)).toEqual([PARKING])
      } finally {
        s.close()
      }
    }
  }, 60_000)

  it('falha do provedor ou saída que não leu → a entrada inteira', async () => {
    for (const result of [
      { ...ok(null), ok: false, code: 'timeout' },
      ok(null),
    ] as RedactModelResult[]) {
      const s = await setup({ body: 'Vocês têm estacionamento?' })
      try {
        await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result,
        })
        expect(s.outbound()).toEqual([PARKING])
      } finally {
        s.close()
      }
    }
  })

  it('falha da fila ou do lease (failLlmJob) → a entrada inteira, não a frase DEC-107', async () => {
    const s = await setup({ body: 'Vocês têm estacionamento?' })
    try {
      const failed = await failFaqFramingJobOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job!.id,
        idempotencyKey: s.job!.idempotencyKey,
        errorCode: 'claim_lease_expired',
      })
      expect(failed?.status).toBe('failed')
      expect(s.outbound()).toEqual([PARKING])
      expect(s.outbound().join('\n')).not.toContain(MODEL_FALLBACK_TEXT)
      expect(getLlmJob(s.db, s.tenantId, s.job!.id)?.state).toBe('failed')
    } finally {
      s.close()
    }
  })

  // DEC-296 (Paulo, 13/12/2026): desligado o enquadramento e sem classificador (produção de hoje),
  // a entrada já não sai sozinha — vai ao redator como facto, pelo caminho da DEC-294(1). Sem fila
  // continua a sair logo (modo A). A volta inteira está em `faq-agenda-words.test.ts`.
  it('desligada → sem enquadramento: a entrada vai ao redator como facto (DEC-296)', async () => {
    const s = await setup({ body: 'Vocês têm estacionamento?', framing: false })
    try {
      expect(s.job).toBeTruthy()
      const snapshot = parseSnapshot<RedactSnapshot>(s.job!)
      expect(snapshot?.faqFraming).toBeUndefined()
      expect(snapshot?.computedFacts).toBe(PARKING)
      expect(snapshot?.computedFactsWhole).toBe(true)
      expect(snapshot?.openAfterLabel).toBe('faq_clinic')
      expect(s.queued).toHaveLength(1)
      expect(s.outbound()).toEqual([])
    } finally {
      s.close()
    }
  })

  it('um job que não é de enquadramento não muda de caminho na falha', async () => {
    const s = await setup({ body: 'Aceitam pacote para noivas no final do ano?' })
    try {
      expect(s.job).toBeTruthy()
      expect(parseSnapshot<RedactSnapshot>(s.job!)?.faqFraming).toBeUndefined()
      const failed = await failFaqFramingJobOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job!.id,
        idempotencyKey: s.job!.idempotencyKey,
        errorCode: 'timeout',
      })
      expect(failed).toBeNull()
    } finally {
      s.close()
    }
  })
})

describe('FAQ redigida segundo a conversa (DEC-295), etiqueta `faq_clinic` (staging)', () => {
  it('a etiqueta reabre o job com a entrada em unidades; o enquadramento escreve a resposta', async () => {
    const s = await setup({ body: 'tem estacionamento perto? vou de carro', classify: true })
    try {
      // Com o classificador, a FAQ casada por palavras é pista (ADR-0019): o turno vai à etiqueta.
      expect(s.job).toBeTruthy()
      expect(parseSnapshot<RedactSnapshot>(s.job!)?.classify).toBe(true)
      const labelled = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job!.id,
        idempotencyKey: s.job!.idempotencyKey,
        result: {
          ...ok(null),
          intent: { label: 'faq_clinic', raw: 'faq_clinic', confidence: 0.9, model: 'm', inputTokens: 1, outputTokens: 1 },
        },
      })
      expect(labelled.reason).toBe('faq_framing')
      expect(labelled.faqFraming?.units).toEqual(faqUnits(PARKING))
      expect(labelled.faqFraming?.agendaCta).toBe(false)
      expect(s.outbound()).toEqual([])
      const reopened = parseSnapshot<RedactSnapshot>(getLlmJob(s.db, s.tenantId, s.job!.id)!)!
      expect(reopened.classify).toBe(false)
      expect(reopened.faqFraming?.entryId).toBe(s.parkingId)
      await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job!.id,
        idempotencyKey: s.job!.idempotencyKey,
        result: ok({ abertura: 'Sobre ir de carro:', unidades: [1], partes: COVERED }),
      })
      expect(s.outbound()).toEqual([
        'Sobre ir de carro: Há vagas na rua e um estacionamento conveniado na esquina, com 1 hora grátis. Ele fecha às 18h.',
      ])
    } finally {
      s.close()
    }
  })

  it('o registo diz porque a etiqueta foi ao redator (laboratório, 13/12/2026)', async () => {
    // Em staging as cinco perguntas com `faq_clinic` foram ao redator e o registo não dizia porquê.
    // Agora `ai.intent_llm` leva o motivo, a saída do catálogo e se a redação estava ligada.
    const label = { label: 'faq_clinic' as const, raw: 'faq_clinic', confidence: 0.9, model: 'm', inputTokens: 1, outputTokens: 1 }
    const events = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls
        .map((c: unknown[]) => (typeof c[0] === 'string' && c[0].startsWith('{') ? JSON.parse(c[0]) : null))
        .filter((e: Record<string, unknown> | null): e is Record<string, unknown> => e?.event === 'ai.intent_llm')
    for (const [body, expected] of [
      ['vocês têm wifi na sala de espera?', { outcome: 'open_reply', openReplyWhy: 'sem_plano', planExit: null }],
      ['tem estacionamento perto? vou de carro', { outcome: 'faq_framing', planExit: undefined }],
    ] as const) {
      const s = await setup({ body, classify: true })
      const spy = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        expect(s.job).toBeTruthy()
        await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result: { ...ok(null), intent: label },
        })
        const [event] = events(spy)
        expect(event).toMatchObject({ outcome: expected.outcome, faqFramingEnabled: true })
        expect(event?.openReplyWhy).toBe('openReplyWhy' in expected ? expected.openReplyWhy : undefined)
        expect(event?.planExit).toBe(expected.planExit)
        expect(JSON.stringify(event)).not.toContain(body)
      } finally {
        spy.mockRestore()
        s.close()
      }
    }
  })
})

describe('DEC-298: parte da pergunta que a entrada não cobre', () => {
  const SUFFIX = 'O resto não tenho aqui; a equipe confirma com você.'
  const QUESTIONS = [
    { text: 'Tem estacionamento aí? E vocês têm wi-fi?', trecho: 'vocês têm wi-fi' },
    { text: 'Vocês têm estacionamento? E aceitam cartão?', trecho: 'aceitam cartão' },
    { text: 'tem estacionamento? e emitem nota fiscal?', trecho: 'emitem nota fiscal' },
  ]
  const alerts = (s: Awaited<ReturnType<typeof setup>>) =>
    s.db.all<{ id: string }>(
      `SELECT id FROM pending_communications WHERE tenant_id = ? AND kind = 'alter_awaiting_team'`,
      s.tenantId,
    ).length

  async function run(text: string, output: FaqFramingOutput) {
    const s = await setup({ body: text })
    const applied = await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
      jobId: s.job!.id,
      idempotencyKey: s.job!.idempotencyKey,
      result: ok(output),
    })
    return { s, applied }
  }

  it('parte não coberta: a entrada, a frase fixa e o alerta à equipe sem pausar', async () => {
    for (const q of QUESTIONS) {
      const { s, applied } = await run(q.text, {
        abertura: 'Sobre o estacionamento:',
        unidades: [0, 1],
        partes: [
          { trecho: 'estacionamento', coberta: true },
          { trecho: q.trecho, coberta: false },
        ],
      })
      try {
        expect(applied.reason, q.text).toBe('faq_framed')
        expect(s.outbound()[0], q.text).toBe(`${PARKING}\n\n${SUFFIX}`)
        expect(alerts(s), q.text).toBe(1)
        expect(
          s.db.get<{ ai_reply_paused_at: number | null }>(`SELECT ai_reply_paused_at FROM conversations WHERE tenant_id = ?`, s.tenantId)
            ?.ai_reply_paused_at,
          q.text,
        ).toBeNull()
      } finally {
        s.close()
      }
    }
  })

  it('abertura que nomeia a parte em falta («wi-fi» passava a lista de palavras): não sai, e há frase fixa e alerta', async () => {
    const { s, applied } = await run(QUESTIONS[0]!.text, {
      abertura: 'Sobre estacionamento e wi-fi:',
      unidades: [0, 1],
      partes: [
        { trecho: 'tem estacionamento', coberta: true },
        { trecho: 'vocês têm wi-fi', coberta: false },
      ],
    })
    try {
      expect(applied.reason).toBe('faq_framed')
      expect(s.outbound()[0]).toBe(`${PARKING}\n\n${SUFFIX}`)
      expect(alerts(s)).toBe(1)
    } finally {
      s.close()
    }
  })

  it('só partes cobertas: sem frase fixa e sem alerta (como antes)', async () => {
    const { s } = await run(QUESTIONS[0]!.text, { abertura: '', unidades: [0, 1], partes: COVERED })
    try {
      expect(s.outbound()[0]).toBe(PARKING)
      expect(alerts(s)).toBe(0)
    } finally {
      s.close()
    }
  })

  it('o enquadramento que falha (sem saída) não abre alerta nem inventa parte', async () => {
    const s = await setup({ body: QUESTIONS[0]!.text })
    try {
      await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
        jobId: s.job!.id,
        idempotencyKey: s.job!.idempotencyKey,
        result: ok(null),
      })
      expect(s.outbound()[0]).toBe(PARKING)
      expect(alerts(s)).toBe(0)
    } finally {
      s.close()
    }
  })
})
