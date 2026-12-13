/**
 * ADR-0021 passo 4 — o pedido ao gateway, por papel, byte a byte.
 *
 * Os ficheiros em `__golden__/` foram gravados com o código de antes do pedido neutro
 * (regravados a 13/12/2026 sobre a main com DEC-269, DEC-285, DEC-295 e os passos 1 a 3). Se um destes testes falha, o que sai para o gateway mudou: um modelo,
 * um prompt, a ordem de um campo, um cabeçalho. Só se regravam (`vitest -u`) quando a
 * mudança é intencional e está dita no PR. O redator do Clinic DO está em
 * `src/clinic/ai/gateway-body-m6.test.ts`.
 * Dados fictícios apenas.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runJudge } from '../../clinic/ai/evals/l2/judge'
import { CostLedger } from '../../clinic/ai/evals/l2/cost'
import { nextClientMessage } from '../../clinic/ai/evals/l3/simulated-client'
import { L3_PERSONAS } from '../../clinic/ai/evals/l3/personas'
import type { WorkerBindings } from '../../worker/bindings'
import { adminDbAsD1 } from '../../clientweb/test-d1'
import { bootAdminDb } from '../../db/test-db'
import { buildAiAdapter } from '../index'
import { classifyIntentWithLlm } from '../intent-classifier'
import { processLlmJob, type LlmClinicStub } from '../llm-queue-consumer'
import type { LlmQueueMessage } from '../../clinic/ai/llm-queue-types'
import type { AiContextPayload, AiGenerateInput } from '../types'

type Captured = { url: string; headers: Record<string, string>; body: string }

const GATEWAY = { accountId: 'acc', gatewayId: 'gw', gatewayToken: 'test-token' }
/** DEC-269 / DEC-285: o gateway real só sai com medidor e interruptor. Não mudam o corpo. */
const GUARDS = { meter: () => {}, gate: async () => ({ allowed: true }) as const }

function capturingFetch(out: Captured[]): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const headers = Object.fromEntries(
      Object.entries(init.headers as Record<string, string>).sort(([a], [b]) => a.localeCompare(b)),
    )
    out.push({ url, headers, body: String(init.body) })
    return new Response(
      JSON.stringify({
        content: [
          { type: 'tool_use', name: 'classify_intent', input: { label: 'outro', confidence: 0.4 } },
          { type: 'text', text: '{"mensagem":"Combinado, a equipe confirma.","notas":""}' },
        ],
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as unknown as typeof fetch
}

/** Uma linha de cabeçalhos e o corpo tal como seguiu, sem formatar. */
function serialize(c: Captured): string {
  return `${c.url}\n${JSON.stringify(c.headers)}\n${c.body}\n`
}

const CONTEXT: AiContextPayload = {
  contactFirstName: 'Bia',
  stage: null,
  services: [
    { name: 'Limpeza de pele', durationMinutes: 60, priceCents: 18000, explanation: null },
  ] as unknown as AiContextPayload['services'],
  messages: [{ direction: 'inbound', body: 'Oi, tem estacionamento?' }],
  hasClinicOutbound: false,
  clinicOutboundCount: 0,
}

function panelInput(kind: AiGenerateInput['kind']): AiGenerateInput {
  return {
    kind,
    context: CONTEXT,
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: 300,
    timeoutMs: 10_000,
  }
}

describe('corpo enviado ao gateway, por papel (ADR-0021 passo 4)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('classificador', async () => {
    const out: Captured[] = []
    const adapter = buildAiAdapter({ mode: 'gateway', gateway: { ...GATEWAY, fetchImpl: capturingFetch(out) }, ...GUARDS })
    await classifyIntentWithLlm(adapter, 'Tem estacionamento?', [{ name: 'Limpeza de pele' }, { name: 'Massagem' }])
    expect(out).toHaveLength(1)
    await expect(serialize(out[0]!)).toMatchFileSnapshot('./__golden__/classificador.txt')
  })

  it('redator (fila tredane-llm-*)', async () => {
    const out: Captured[] = []
    vi.stubGlobal('fetch', capturingFetch(out))
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const conversationId = 'cnv_golden'
    const msg: LlmQueueMessage = {
      source: 'llm_job',
      tenantId: 'tenant_dec0de000000000000000001',
      jobId: 'llm_golden',
      conversationId,
      messageId: 'msg_golden',
      purpose: 'redact',
      idempotencyKey: 'ik_golden',
    }
    const stub: LlmClinicStub = {
      claimLlmJob: vi.fn().mockResolvedValue({
        status: 'claimed',
        job: {
          id: 'llm_golden',
          purpose: 'redact',
          state: 'claimed',
          snapshotJson: JSON.stringify({
            purpose: 'redact',
            conversationId,
            messageId: 'msg_golden',
            question: 'Tem estacionamento?',
            frameVersion: 0,
            classify: false,
            context: CONTEXT,
          }),
        },
      }),
      applyLlmResult: vi.fn().mockResolvedValue({ status: 'applied', resumeAutodraft: false, conversationId }),
      failLlmJob: vi.fn().mockResolvedValue({ status: 'failed' }),
      runAutoDrafts: vi.fn(),
    }
    await processLlmJob(msg, {
      env: {
        AI_MODE: 'gateway',
        CF_ACCOUNT_ID: 'acc',
        AI_GATEWAY_ID: 'gw',
        AI_GATEWAY_TOKEN: 'test-token',
        DB: adminDbAsD1(bootAdminDb({ seed: true }).db),
      } as unknown as WorkerBindings,
      clinicStub: () => stub,
    })
    expect(out).toHaveLength(1)
    await expect(serialize(out[0]!)).toMatchFileSnapshot('./__golden__/redator-fila.txt')
  })

  it('sugestao_painel e resumo (modelo por omissão do adaptador)', async () => {
    const out: Captured[] = []
    const adapter = buildAiAdapter({ mode: 'gateway', gateway: { ...GATEWAY, fetchImpl: capturingFetch(out) }, ...GUARDS })
    await adapter.generate(panelInput('reply'))
    await adapter.generate(panelInput('summary'))
    expect(out).toHaveLength(2)
    await expect(serialize(out[0]!)).toMatchFileSnapshot('./__golden__/sugestao_painel.txt')
    await expect(serialize(out[1]!)).toMatchFileSnapshot('./__golden__/resumo.txt')
  })

  it('juiz e cliente_simulada (avaliações)', async () => {
    const out: Captured[] = []
    const adapter = buildAiAdapter({ mode: 'gateway', gateway: { ...GATEWAY, fetchImpl: capturingFetch(out) }, ...GUARDS })
    const ledger = new CostLedger(10, 'golden')
    await runJudge({
      adapter,
      ledger,
      input: { caseId: 'G-01', clientTurns: ['Tem estacionamento?'], agentOutbound: ['Não tenho esse detalhe.'] },
    })
    await nextClientMessage({
      adapter,
      ledger,
      persona: L3_PERSONAS[0]!,
      history: [{ role: 'client', text: 'Oi' }],
      turnIndex: 1,
    })
    expect(out).toHaveLength(2)
    await expect(serialize(out[0]!)).toMatchFileSnapshot('./__golden__/juiz.txt')
    await expect(serialize(out[1]!)).toMatchFileSnapshot('./__golden__/cliente_simulada.txt')
  })
})
