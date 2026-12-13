/**
 * DEC-188 / DEC-202: o consumer da fila só trata o redator de exceção (`redact`).
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { processLlmJob, type LlmClinicStub } from './llm-queue-consumer'
import type { LlmQueueMessage } from '../clinic/ai/llm-queue-types'
import type { WorkerBindings } from '../worker/bindings'
import * as intentClassifier from './intent-classifier'
import * as faqFraming from './faq-framing'

/** DEC-298: uma parte, coberta pela entrada (o caso de antes da opção A). */
const COVERED = [{ trecho: 'estacionamento', coberta: true }]

describe('processLlmJob (redator de exceção)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('aplica o resultado do redator e não retoma o autodraft', async () => {
    const conversationId = 'cnv_redact_1'
    const msg: LlmQueueMessage = {
      source: 'llm_job',
      tenantId: 'tenant_dec0de000000000000000001',
      jobId: 'llm_2',
      conversationId,
      messageId: 'msg_2',
      purpose: 'redact',
      idempotencyKey: 'ik_2',
    }

    const runAutoDrafts = vi.fn().mockResolvedValue([])
    const stub: LlmClinicStub = {
      claimLlmJob: vi.fn().mockResolvedValue({
        status: 'claimed',
        job: {
          id: 'llm_2',
          purpose: 'redact',
          state: 'claimed',
          snapshotJson: JSON.stringify({
            purpose: 'redact',
            conversationId,
            messageId: 'msg_2',
            question: 'x',
            frameVersion: 0,
            context: {
              contactFirstName: null,
              stage: null,
              services: [],
              messages: [],
              hasClinicOutbound: false,
              clinicOutboundCount: 0,
            },
          }),
        },
      }),
      applyLlmResult: vi.fn().mockResolvedValue({
        status: 'applied',
        resumeAutodraft: false,
        conversationId,
      }),
      failLlmJob: vi.fn().mockResolvedValue({ status: 'failed' }),
      runAutoDrafts,
    }

    const env = {
      AI_MODE: 'synthetic',
    } as unknown as WorkerBindings

    await processLlmJob(msg, { env, clinicStub: () => stub })
    expect(runAutoDrafts).not.toHaveBeenCalled()
    // Sem classificador: uma chamada ao modelo (o redator) conta no teto diário.
    const applied = vi.mocked(stub.applyLlmResult).mock.calls[0]?.[1]
    expect(applied?.result.modelCalls).toBe(1)
  })

  it('ADR-0020 §5.2: etiqueta de informação sem facto → o DO reabre o job e o redator responde, sem classificador', async () => {
    const conversationId = 'cnv_open_1'
    const msg: LlmQueueMessage = {
      source: 'llm_job',
      tenantId: 'tenant_dec0de000000000000000001',
      jobId: 'llm_open',
      conversationId,
      messageId: 'msg_open',
      purpose: 'redact',
      idempotencyKey: 'ik_open',
    }
    const classify = vi.spyOn(intentClassifier, 'classifyIntentWithLlm').mockResolvedValue({
      result: { label: 'faq_catalog', confidence: 0.9, raw: 'faq_catalog', serviceIndex: null, aspect: null },
      inputTokens: 10,
      outputTokens: 5,
      model: 'test-model',
    })
    const applyLlmResult = vi
      .fn()
      .mockResolvedValueOnce({ status: 'applied', resumeAutodraft: false, conversationId, reason: 'open_reply' })
      .mockResolvedValueOnce({ status: 'applied', resumeAutodraft: false, conversationId })
    const stub: LlmClinicStub = {
      claimLlmJob: vi.fn().mockResolvedValue({
        status: 'claimed',
        job: {
          id: 'llm_open',
          purpose: 'redact',
          state: 'claimed',
          snapshotJson: JSON.stringify({
            purpose: 'redact',
            conversationId,
            messageId: 'msg_open',
            question: 'Qual é o nome da clínica?',
            frameVersion: 0,
            classify: true,
            context: {
              contactFirstName: null,
              stage: null,
              services: [],
              messages: [],
              hasClinicOutbound: false,
              clinicOutboundCount: 0,
            },
          }),
        },
      }),
      applyLlmResult,
      failLlmJob: vi.fn().mockResolvedValue({ status: 'failed' }),
      runAutoDrafts: vi.fn(),
    }
    vi.spyOn(console, 'info').mockImplementation(() => {})
    await processLlmJob(msg, { env: { AI_MODE: 'synthetic' } as unknown as WorkerBindings, clinicStub: () => stub })
    // Classificador uma vez; dois applies: a etiqueta e, a seguir, o redator (sem etiqueta).
    expect(classify).toHaveBeenCalledTimes(1)
    expect(applyLlmResult).toHaveBeenCalledTimes(2)
    const first = applyLlmResult.mock.calls[0]![1].result
    const second = applyLlmResult.mock.calls[1]![1].result
    expect(first.intent?.label).toBe('faq_catalog')
    expect(second.intent).toBeNull()
    expect(second.modelCalls).toBe(1)
  })

  it('sombra: classifica fechado, loga shadow_would_close e ainda redige (não desvia)', async () => {
    const conversationId = 'cnv_shadow_1'
    const msg: LlmQueueMessage = {
      source: 'llm_job',
      tenantId: 'tenant_dec0de000000000000000001',
      jobId: 'llm_shadow',
      conversationId,
      messageId: 'msg_shadow',
      purpose: 'redact',
      idempotencyKey: 'ik_shadow',
    }
    vi.spyOn(intentClassifier, 'classifyIntentWithLlm').mockResolvedValue({
      result: { label: 'faq_catalog', confidence: 0.95, raw: 'faq_catalog', serviceIndex: null, aspect: null },
      inputTokens: 10,
      outputTokens: 5,
      model: 'test-model',
    })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const applyLlmResult = vi.fn().mockResolvedValue({
      status: 'applied',
      resumeAutodraft: false,
      conversationId,
    })
    const stub: LlmClinicStub = {
      claimLlmJob: vi.fn().mockResolvedValue({
        status: 'claimed',
        job: {
          id: 'llm_shadow',
          purpose: 'redact',
          state: 'claimed',
          snapshotJson: JSON.stringify({
            purpose: 'redact',
            conversationId,
            messageId: 'msg_shadow',
            question: 'Fazem depilação íntima?',
            frameVersion: 0,
            classify: true,
            classifyShadow: true,
            context: {
              contactFirstName: null,
              stage: null,
              services: [],
              messages: [],
              hasClinicOutbound: false,
              clinicOutboundCount: 0,
            },
          }),
        },
      }),
      applyLlmResult,
      failLlmJob: vi.fn().mockResolvedValue({ status: 'failed' }),
      runAutoDrafts: vi.fn(),
    }
    await processLlmJob(msg, {
      env: { AI_MODE: 'synthetic' } as unknown as WorkerBindings,
      clinicStub: () => stub,
    })
    const shadowLog = info.mock.calls
      .map((c) => {
        try {
          return JSON.parse(String(c[0]))
        } catch {
          return null
        }
      })
      .find((r) => r?.event === 'ai.intent_llm')
    expect(shadowLog?.mode).toBe('shadow')
    expect(shadowLog?.outcome).toBe('shadow_would_close')
    expect(shadowLog?.label).toBe('faq_catalog')
    expect(applyLlmResult).toHaveBeenCalled()
    const applied = applyLlmResult.mock.calls[0]?.[1] as {
      result: { text: string; intent?: { label: string } | null }
    }
    // Sombra não devolve texto vazio de handler — o redator synthetic ainda corre.
    expect(applied.result.intent?.label).toBe('faq_catalog')
    expect(typeof applied.result.text).toBe('string')
    // Classificador e redator correram: duas chamadas contam no teto diário (#491).
    expect((applied.result as { modelCalls?: number }).modelCalls).toBe(2)
  })
  describe('FAQ da clínica redigida segundo a conversa (DEC-295)', () => {
    const conversationId = 'cnv_faq_1'
    const msg: LlmQueueMessage = {
      source: 'llm_job',
      tenantId: 'tenant_dec0de000000000000000001',
      jobId: 'llm_faq',
      conversationId,
      messageId: 'msg_faq',
      purpose: 'redact',
      idempotencyKey: 'ik_faq',
    }
    const framing = {
      entryId: 'kn_1',
      reserve: 'Não temos estacionamento próprio. Há vagas na rua.',
      units: ['Não temos estacionamento próprio.', 'Há vagas na rua.'],
      agendaCta: true,
    }
    const stubWith = (snapshot: Record<string, unknown>, applyLlmResult: LlmClinicStub['applyLlmResult']): LlmClinicStub => ({
      claimLlmJob: vi.fn().mockResolvedValue({
        status: 'claimed',
        job: {
          id: 'llm_faq',
          purpose: 'redact',
          state: 'claimed',
          snapshotJson: JSON.stringify({
            purpose: 'redact',
            conversationId,
            messageId: 'msg_faq',
            question: 'tem estacionamento? vou de carro',
            frameVersion: 0,
            context: null,
            ...snapshot,
          }),
        },
      }),
      applyLlmResult,
      failLlmJob: vi.fn().mockResolvedValue({ status: 'failed' }),
      runAutoDrafts: vi.fn(),
    })

    it('com a entrada no snapshot: só o enquadramento, uma chamada, sem classificador nem redator', async () => {
      const classify = vi.spyOn(intentClassifier, 'classifyIntentWithLlm')
      const frame = vi.spyOn(faqFraming, 'frameFaqWithLlm').mockResolvedValue({
        output: { abertura: 'Sobre ir de carro:', unidades: [1], partes: COVERED },
        model: 'test-model',
        inputTokens: 10,
        outputTokens: 5,
        latencyMs: 100,
      })
      const applyLlmResult = vi.fn().mockResolvedValue({ status: 'applied', resumeAutodraft: false, conversationId })
      vi.spyOn(console, 'info').mockImplementation(() => {})
      await processLlmJob(msg, {
        env: { AI_MODE: 'synthetic' } as unknown as WorkerBindings,
        clinicStub: () => stubWith({ classify: true, faqFraming: framing }, applyLlmResult),
      })
      expect(classify).not.toHaveBeenCalled()
      expect(frame).toHaveBeenCalledTimes(1)
      expect(frame.mock.calls[0]![1]).toBe('tem estacionamento? vou de carro')
      expect(frame.mock.calls[0]![2]).toEqual(framing.units)
      expect(applyLlmResult).toHaveBeenCalledTimes(1)
      const result = applyLlmResult.mock.calls[0]![1].result
      expect(result.faqFraming).toEqual({ abertura: 'Sobre ir de carro:', unidades: [1], partes: COVERED })
      expect(result.ok).toBe(true)
      expect(result.text).toBe('')
      expect(result.modelCalls).toBe(1)
    })

    it('falha do provedor no enquadramento chega ao DO como `ok: false` (o DO envia a entrada)', async () => {
      vi.spyOn(faqFraming, 'frameFaqWithLlm').mockResolvedValue({
        output: null,
        model: 'test-model',
        inputTokens: null,
        outputTokens: null,
        latencyMs: 25_000,
        code: 'timeout',
        failure: 'timeout',
      })
      const applyLlmResult = vi.fn().mockResolvedValue({ status: 'applied', resumeAutodraft: false, conversationId })
      vi.spyOn(console, 'info').mockImplementation(() => {})
      await processLlmJob(msg, {
        env: { AI_MODE: 'synthetic' } as unknown as WorkerBindings,
        clinicStub: () => stubWith({ faqFraming: framing }, applyLlmResult),
      })
      const result = applyLlmResult.mock.calls[0]![1].result
      expect(result.ok).toBe(false)
      expect(result.code).toBe('timeout')
      expect(result.faqFraming).toBeNull()
    })

    it('etiqueta `faq_clinic`: o DO devolve a entrada e o consumer faz o enquadramento uma vez', async () => {
      vi.spyOn(intentClassifier, 'classifyIntentWithLlm').mockResolvedValue({
        result: { label: 'faq_clinic', confidence: 0.9, raw: 'faq_clinic', serviceIndex: null, aspect: null },
        inputTokens: 10,
        outputTokens: 5,
        model: 'test-model',
      })
      const frame = vi.spyOn(faqFraming, 'frameFaqWithLlm').mockResolvedValue({
        output: { abertura: '', unidades: [0, 1], partes: COVERED },
        model: 'test-model',
        inputTokens: 10,
        outputTokens: 5,
        latencyMs: 100,
      })
      const applyLlmResult = vi
        .fn()
        .mockResolvedValueOnce({
          status: 'applied',
          resumeAutodraft: false,
          conversationId,
          reason: 'faq_framing',
          faqFraming: framing,
        })
        .mockResolvedValueOnce({ status: 'applied', resumeAutodraft: false, conversationId })
      vi.spyOn(console, 'info').mockImplementation(() => {})
      await processLlmJob(msg, {
        env: { AI_MODE: 'synthetic' } as unknown as WorkerBindings,
        clinicStub: () => stubWith({ classify: true }, applyLlmResult),
      })
      expect(frame).toHaveBeenCalledTimes(1)
      expect(applyLlmResult).toHaveBeenCalledTimes(2)
      expect(applyLlmResult.mock.calls[0]![1].result.intent?.label).toBe('faq_clinic')
      expect(applyLlmResult.mock.calls[1]![1].result.faqFraming).toEqual({ abertura: '', unidades: [0, 1], partes: COVERED })
    })
  })
})

describe('modelo por papel (ADR-0021, passo 2)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('ADR-0021: o redator e o classificador usam o modelo do seu papel, lido do ambiente', async () => {
    const conversationId = 'cnv_roles'
    const msg: LlmQueueMessage = {
      source: 'llm_job',
      tenantId: 'tenant_dec0de000000000000000001',
      jobId: 'llm_roles',
      conversationId,
      messageId: 'msg_roles',
      purpose: 'redact',
      idempotencyKey: 'ik_roles',
    }
    const classify = vi.spyOn(intentClassifier, 'classifyIntentWithLlm').mockResolvedValue({
      result: null,
      inputTokens: null,
      outputTokens: null,
      model: null,
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const applyLlmResult = vi.fn().mockResolvedValue({ status: 'applied', resumeAutodraft: false, conversationId })
    const stub: LlmClinicStub = {
      claimLlmJob: vi.fn().mockResolvedValue({
        status: 'claimed',
        job: {
          id: 'llm_roles',
          purpose: 'redact',
          state: 'claimed',
          snapshotJson: JSON.stringify({
            purpose: 'redact',
            conversationId,
            messageId: 'msg_roles',
            question: 'Tem estacionamento?',
            frameVersion: 0,
            classify: true,
            context: {
              contactFirstName: null,
              stage: null,
              services: [],
              messages: [],
              hasClinicOutbound: false,
              clinicOutboundCount: 0,
            },
          }),
        },
      }),
      applyLlmResult,
      failLlmJob: vi.fn().mockResolvedValue({ status: 'failed' }),
      runAutoDrafts: vi.fn(),
    }
    await processLlmJob(msg, {
      env: {
        AI_MODE: 'synthetic',
        // Os dois recusados: o Sonnet 5.5 não aceita ferramenta forçada, e o classificador e o
        // redator (ADR-0020 §3.4) forçam-na. Fica o Haiku, com um aviso por papel.
        AI_MODEL_REDATOR: 'claude-sonnet-5-5',
        AI_MODEL_CLASSIFICADOR: 'claude-sonnet-5-5',
      } as unknown as WorkerBindings,
      clinicStub: () => stub,
    })
    expect(classify.mock.calls[0]?.[5]).toBe('claude-haiku-5-5')
    // ADR-0021 §4.4: o evento ai.call liga-se ao turno por estes ids.
    expect(classify.mock.calls[0]?.[6]).toEqual({
      tenantId: 'tenant_dec0de000000000000000001',
      conversationId,
      messageId: 'msg_roles',
      jobId: 'llm_roles',
    })
    const applied = applyLlmResult.mock.calls[0]?.[1] as { result: { model?: string } }
    expect(applied.result.model).toBe('claude-haiku-5-5')
    const rejected = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('ai.role_model_rejected'))
    expect(rejected.map((l) => JSON.parse(l).role).sort()).toEqual(['classificador', 'redator'])
  })
})
