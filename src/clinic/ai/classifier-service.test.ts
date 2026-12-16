/**
 * DEC-246: nome de serviço que não é o do cadastro.
 *
 * - (2) Sem serviço reconhecido pelo léxico, o snapshot leva a lista dos serviços ativos; com
 *   serviço reconhecido, não leva (o léxico ganha).
 * - (3) O classificador devolve uma posição; o DO traduz para o id do snapshot e volta a validar
 *   (ativo). A resposta sai do cadastro, com o nome do cadastro; o link só pré-escolhe o serviço.
 * - (4) O termo sobe ao cartão da owner com o serviço pré-escolhido; nada é gravado como sinónimo.
 * - Posição fora da lista, serviço desativado entretanto, ou sem posição → nada é escolhido.
 */
import { createClientWebHarness } from './evals/dialogs/clientweb-driver'
import { describe, expect, it } from 'vitest'
import { SimulatedAiAdapter } from '../../ai'
import { parseClassification, serviceChoicesBlock } from '../../ai/intent-classifier'
import { createControllableClock } from '../../db/clock'
import { listServices, upsertServiceOp } from '../config'
import { setClinicAiAssistEnabled } from '../config/settings'
import { listUnmatchedTermSuggestions } from '../config/unmatched-terms'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { createConversation } from '../inbox/conversations'
import { insertMessage, listMessages } from '../inbox/messages'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { enqueueAutoDraft, runDueAutoDrafts } from './autodraft'
import { applyClosedIntentOp, classifierServiceIdFor } from './llm-apply'
import { getLlmJobByIdempotency, llmJobIdempotencyKey } from './llm-jobs'
import { serviceChoicesFor, type IntentModelResult, type RedactModelResult } from './llm-snapshot'
import type { AiAssistDeps } from './types'

const NOW = Date.UTC(2026, 10, 18, 16, 0)

const OPEN_OK: RedactModelResult = { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null }

const intent = (label: IntentModelResult['label'], serviceIndex: number | null): IntentModelResult => ({
  label,
  raw: label,
  confidence: 0.9,
  serviceIndex,
  model: 'm',
  inputTokens: 1,
  outputTokens: 1,
})

async function setup(body: string) {
  const clock = createControllableClock(NOW)
  const { db, close } = bootClinicDb({ clock })
  const tenantId = 'clinic-demo-dec246'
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
  const base = { durationMinutes: 30, bufferMinutes: 0, professionalIds: [], roomRequirement: { mode: 'none' as const } }
  upsertServiceOp(db, caller, { ...base, name: 'Limpeza de pele', priceCents: 18000 }, clock)
  const toxina = upsertServiceOp(
    db,
    caller,
    { ...base, name: 'Toxina botulínica (3 regiões)', priceCents: 120000, clientExplanation: 'Testa, glabela e pés de galinha.' },
    clock,
  )
  const contact = upsertContact(db, { tenantId, channel: 'whatsapp', address: '5511900000001', displayName: 'Bia' }, clock)
  const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
  const msg = insertMessage(
    db,
    { tenantId, conversationId: conv.id, direction: 'inbound', body, deliveryState: 'received' },
    clock,
  )
  enqueueAutoDraft(db, tenantId, { conversationId: conv.id, messageId: msg.id }, clock)
  db.run(`UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ? AND conversation_id = ?`, clock.nowMs(), tenantId, conv.id)
  const web = createClientWebHarness()
  const deps: AiAssistDeps = {
    mode: 'synthetic',
    prepareClientWebOffer: web.prepareOffer,
    clinicName: 'Clínica Fictícia',
    adapter: new SimulatedAiAdapter(),
    llmOutOfDo: true,
    intentLlmEnabled: true,
    enqueueLlmJob: async () => {},
  }
  const out = await runDueAutoDrafts(db, caller, clock, deps, { limit: 1 })
  const job = getLlmJobByIdempotency(
    db,
    tenantId,
    llmJobIdempotencyKey({ conversationId: conv.id, messageId: msg.id, purpose: 'redact' }),
  )
  const outbound = () =>
    listMessages(db, tenantId, { conversationId: conv.id, limit: 20 })
      .messages.filter((m) => m.direction === 'outbound')
      .map((m) => m.body)
  const apply = (label: IntentModelResult['label'], serviceIndex: number | null) =>
    applyClosedIntentOp(db, caller, clock, deps, {
      jobId: job!.id,
      idempotencyKey: job!.idempotencyKey,
      result: { ...OPEN_OK, intent: intent(label, serviceIndex) },
    })
  return { db, close, clock, caller, tenantId, toxina, out, job, outbound, apply, web }
}

function choiceIndexOf(snapshotJson: string, serviceId: string): number {
  const snap = JSON.parse(snapshotJson) as { serviceChoices?: Array<{ id: string }> }
  return (snap.serviceChoices ?? []).findIndex((c) => c.id === serviceId)
}

describe('DEC-246: o classificador escolhe o serviço numa lista fechada', () => {
  it('parse: posição 1-based dentro da lista; «nenhum», fora da lista ou sem lista → null', () => {
    const ok = (servico: unknown, n: number) =>
      parseClassification(JSON.stringify({ classe: 'price', confianca: 0.9, servico }), n)?.serviceIndex
    expect(ok('2', 3)).toBe(1)
    expect(ok(1, 3)).toBe(0)
    expect(ok('nenhum', 3)).toBeNull()
    expect(ok('4', 3)).toBeNull()
    expect(ok('0', 3)).toBeNull()
    expect(ok('1', 0)).toBeNull()
    expect(ok(undefined, 3)).toBeNull()
    expect(serviceChoicesBlock([{ name: 'A' }, { name: 'B' }])).toBe('Serviços da clínica:\n1. A\n2. B')
  })

  it('a lista só vai quando o léxico não reconheceu nenhum serviço', () => {
    const services = [
      { id: 's1', name: 'Limpeza de pele', active: true, synonyms: [], zones: [] },
      { id: 's2', name: 'Toxina botulínica', active: true, synonyms: [], zones: [] },
      { id: 's3', name: 'Peeling', active: false, synonyms: [], zones: [] },
    ]
    expect(serviceChoicesFor(services, 'Quanto custa o botox?').map((c) => c.id)).toEqual(['s1', 's2'])
    expect(serviceChoicesFor(services, 'Quanto custa a limpeza de pele?')).toEqual([])
  })

  it('validação no DO: posição fora da lista ou serviço desativado → nada escolhido', () => {
    const snapshot = { serviceChoices: [{ id: 's1', name: 'A' }, { id: 's2', name: 'B' }] }
    const services = [
      { id: 's1', active: true, name: 'Toxina botulínica' },
      { id: 's2', active: false, name: 'Peeling químico' },
    ]
    const q = 'Vocês fazem botox?'
    expect(classifierServiceIdFor(snapshot, { serviceIndex: 0 }, services, q)).toBe('s1')
    expect(classifierServiceIdFor(snapshot, { serviceIndex: 1 }, services, q)).toBeNull()
    expect(classifierServiceIdFor(snapshot, { serviceIndex: 5 }, services, q)).toBeNull()
    expect(classifierServiceIdFor(snapshot, { serviceIndex: null }, services, q)).toBeNull()
    expect(classifierServiceIdFor({}, { serviceIndex: 0 }, services, q)).toBeNull()
  })

  it('validação no DO: mesma família com qualificador que o serviço não tem → recusado', () => {
    const snapshot = { serviceChoices: [{ id: 'p', name: 'Peeling químico' }] }
    const services = [{ id: 'p', active: true, name: 'Peeling químico' }]
    expect(classifierServiceIdFor(snapshot, { serviceIndex: 0 }, services, 'fazem peeling de cristal?')).toBeNull()
    expect(classifierServiceIdFor(snapshot, { serviceIndex: 0 }, services, 'fazem peeling químico?')).toBe('p')
  })

  it('preço: «Quanto custa o botox?» responde o preço da toxina e sobe «botox» ao cartão da owner', async () => {
    const s = await setup('Quanto custa o botox?')
    try {
      expect(s.out[0]?.status).toBe('awaiting_llm')
      const index = choiceIndexOf(s.job!.snapshotJson, s.toxina.id)
      expect(index).toBeGreaterThanOrEqual(0)
      const r = await s.apply('price', index)
      expect(r.status).toBe('applied')
      expect(s.outbound().join('\n')).toMatch(/(?:Aqui temos|No nosso cadastro está) toxina botulínica \(3 regiões\)\.[^\n]*1\.200/i)
      // Mesmo caminho que o léxico (DEC-239): a frase de encaminhamento nomeia o serviço inferido.
      // O link abre a home sem serviço (DEC-220); a pré-escolha está Em aberto (DEC-239(b)).
      expect(s.outbound().join('\n')).toMatch(/Para agendar toxina botulínica \(3 regiões\), toque em «Abrir agenda»/i)
      expect(s.web.issued().at(-1)).toMatchObject({ purpose: 'home', serviceId: null })
      const card = listUnmatchedTermSuggestions(s.db, s.tenantId)
      expect(card.map((c) => [c.term.toLowerCase(), c.suggestedServiceId])).toContainEqual(['botox', s.toxina.id])
      // Só a owner grava: o sinónimo não foi acrescentado ao serviço.
      expect(listServices(s.db, s.tenantId).find((x) => x.id === s.toxina.id)?.synonyms ?? []).toEqual([])
    } finally {
      s.close()
    }
  })

  // ADR-0020 §5.4: com a etiqueta, a descrição vai ao redator como facto (o código não sabe se ela
  // responde ao que foi perguntado). O facto leva o nome do cadastro e pede que o redator o diga.
  it('oferta: «Vocês fazem botox?» → o redator recebe o nome do cadastro e a explicação, e o pedido de dizer o nome', async () => {
    const s = await setup('Vocês fazem botox?')
    try {
      const index = choiceIndexOf(s.job!.snapshotJson, s.toxina.id)
      const applied = await s.apply('faq_catalog', index)
      expect(applied.reason).toBe('open_reply')
      expect(s.outbound()).toHaveLength(0)
      expect(applied.computedFacts).toContain('Toxina botulínica (3 regiões)')
      expect(applied.computedFacts).toContain('«Testa, glabela e pés de galinha.»')
      expect(applied.computedFacts).toMatch(/diga o nome do cadastro/)
    } finally {
      s.close()
    }
  })

  it('sem posição, a mesma pergunta não responde da toxina (o modelo não escolheu)', async () => {
    const s = await setup('Quanto custa o botox?')
    try {
      await s.apply('price', null)
      expect(s.outbound().join('\n')).not.toMatch(/1\.200/)
      expect(listUnmatchedTermSuggestions(s.db, s.tenantId).some((c) => c.suggestedServiceId === s.toxina.id)).toBe(false)
    } finally {
      s.close()
    }
  })
})
