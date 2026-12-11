/**
 * DEC-272 — a despedida dita por outras palavras encerra a conversa, venha do classificador
 * (etiqueta `despedida`, staging) ou do redator (`tipo` `despedida`, produção sem classificador).
 *
 * Caso de origem (staging, 10/12/2026): «Posso ajudar em algo mais?» → «nao obrigado» → o redator
 * despediu-se em texto com «Abrir agenda» e a conversa ficou «Em atendimento». A prova cobre a
 * classe (paráfrases da recusa) e os negativos que começam igual mas pedem alguma coisa.
 */
import { describe, expect, it } from 'vitest'
import { SimulatedAiAdapter } from '../../ai'
import {
  classifierUserContent,
  closedIntentLabel,
  lastClinicMessageOf,
  parseClassification,
  vetoFarewellLabel,
} from '../../ai/intent-classifier'
import { guardRedactorOutput } from '../../ai/reply-output'
import { createControllableClock } from '../../db/clock'
import { setClinicAiAssistEnabled } from '../config/settings'
import { upsertContact } from '../contacts'
import { POST_BOOKING_BODY } from '../followup/post-booking'
import { terminarFarewellCandidates } from '../followup/terminar-farewell'
import { workerCaller } from '../index'
import { createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { enqueueAutoDraft, runDueAutoDrafts } from './autodraft'
import { applyClosedIntentOp, applyLlmResultOp } from './llm-apply'
import { getLlmJobByIdempotency, llmJobIdempotencyKey } from './llm-jobs'
import { farewellVetoedByQuestion } from './turn-handlers'
import type { IntentModelResult } from './llm-snapshot'
import type { AiAssistDeps } from './types'

const NOW = Date.UTC(2026, 11, 10, 2, 55)

/** Recusas educadas à pergunta de fecho (mesmas do corpus de intenção, DEC-272). */
const FAREWELLS = [
  'nao obrigado',
  'Não, obrigada.',
  'não precisa, obrigada',
  'tá ótimo assim, valeu',
  'nada não, obrigada 😊',
  'tô bem, obrigado',
  'Não, era isso mesmo. Obrigada!',
  'não, tudo certo por aqui',
  'nao mais nada obg',
]

/** Começam como recusa ou agradecimento, mas perguntam: nunca encerram. */
const NOT_FAREWELL_QUESTIONS = [
  'Obrigada! E quanto custa a limpeza de pele?',
  'não, obrigada. vocês recomendam algum creme pra usar em casa?',
  'nao obrigado, mas dá pra ir de maquiagem na sessão?',
]

describe('classe despedida (DEC-272): peças puras', () => {
  it('`despedida` é etiqueta fechada e o veto por pergunta a devolve ao redator', () => {
    const parsed = parseClassification(JSON.stringify({ classe: 'despedida', confianca: 0.9 }))!
    expect(parsed.label).toBe('despedida')
    expect(closedIntentLabel(parsed)).toBe('despedida')
    for (const text of FAREWELLS) {
      expect(vetoFarewellLabel(parsed, text).label, text).toBe('despedida')
      expect(farewellVetoedByQuestion(text), text).toBe(false)
    }
    for (const text of NOT_FAREWELL_QUESTIONS) {
      expect(vetoFarewellLabel(parsed, text).label, text).toBe('nenhum')
      expect(farewellVetoedByQuestion(text), text).toBe(true)
    }
    // O veto só impede a despedida; nunca mexe noutra etiqueta.
    const price = parseClassification(JSON.stringify({ classe: 'price', confianca: 0.9 }))!
    expect(vetoFarewellLabel(price, 'quanto custa?').label).toBe('price')
  })

  it('o classificador recebe a última mensagem da clínica, cercada como dado', () => {
    const context = {
      messages: [
        { direction: 'inbound', body: 'quanto custa a limpeza?' },
        { direction: 'outbound', body: POST_BOOKING_BODY },
        { direction: 'inbound', body: 'nao obrigado' },
      ],
    }
    expect(lastClinicMessageOf(context)).toBe(POST_BOOKING_BODY)
    expect(lastClinicMessageOf({ messages: [{ direction: 'inbound', body: 'oi' }] })).toBeNull()
    expect(lastClinicMessageOf(null)).toBeNull()
    const content = classifierUserContent('nao obrigado', [], POST_BOOKING_BODY)
    expect(content).toContain('<<<DADOS última mensagem da clínica (contexto)\nPosso ajudar em algo mais?\nDADOS>>>')
    expect(content.indexOf('última mensagem da clínica')).toBeLessThan(content.indexOf('mensagem da cliente'))
    // Sem contexto, o pedido fica igual ao de antes.
    expect(classifierUserContent('nao obrigado')).not.toContain('clínica')
  })

  it('o redator pode declarar `tipo` despedida', () => {
    const out = guardRedactorOutput(
      JSON.stringify({ mensagem: 'Tudo bem! Até breve.', notas: '', tipo: 'despedida', fatos_usados: [] }),
      [],
    )
    expect(out.ok && out.kind).toBe('despedida')
  })
})

async function setup(opts: { classify: boolean; body: string }) {
  const clock = createControllableClock(NOW)
  const { db, close } = bootClinicDb({ clock })
  const tenantId = 'clinic-demo-farewell'
  const caller = workerCaller(tenantId)
  syncWhatsappChannel(
    db,
    tenantId,
    {
      status: 'connected',
      bindingId: 'b',
      phoneNumberId: 'p',
      wabaId: 'w',
      displayPhone: '+5511900000002',
      displayName: 'Demo',
      action: 'channel_connected',
    },
    clock,
  )
  setClinicAiAssistEnabled(db, tenantId, true, clock)
  const contact = upsertContact(db, { tenantId, waId: '5511900000002', displayName: 'Cliente Teste' }, clock)
  const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
  insertMessage(
    db,
    {
      tenantId,
      conversationId: conv.id,
      direction: 'outbound',
      body: POST_BOOKING_BODY,
      deliveryState: 'accepted',
      createdAt: NOW - 60_000,
    },
    clock,
  )
  const msg = insertMessage(
    db,
    { tenantId, conversationId: conv.id, direction: 'inbound', body: opts.body, deliveryState: 'received' },
    clock,
  )
  enqueueAutoDraft(db, tenantId, { conversationId: conv.id, messageId: msg.id }, clock)
  db.run(
    `UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ? AND conversation_id = ?`,
    clock.nowMs(),
    tenantId,
    conv.id,
  )
  const deps: AiAssistDeps = {
    mode: 'synthetic',
    adapter: new SimulatedAiAdapter(),
    llmOutOfDo: true,
    intentLlmEnabled: opts.classify,
    enqueueLlmJob: async () => {},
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
  )
  const state = () =>
    db.get<{ status: string; closed_reason: string | null }>(
      'SELECT status, closed_reason FROM conversations WHERE tenant_id = ? AND id = ?',
      tenantId,
      conv.id,
    )!
  const lastOutbound = () =>
    db.get<{ body: string; interactive_json: string | null }>(
      `SELECT m.body AS body, o.interactive_json AS interactive_json FROM messages m
       LEFT JOIN outbound_messages o ON o.tenant_id = m.tenant_id AND o.message_id = m.id
       WHERE m.tenant_id = ? AND m.conversation_id = ? AND m.direction = 'outbound'
       ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`,
      tenantId,
      conv.id,
    )!
  return { db, close, clock, caller, deps, job, state, lastOutbound }
}

const intent = (label: IntentModelResult['label']): IntentModelResult => ({
  label,
  raw: label,
  confidence: 0.9,
  model: 'm',
  inputTokens: 1,
  outputTokens: 1,
})

const base = { ok: true, model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null } as const

function expectClosedWithFixedFarewell(s: Awaited<ReturnType<typeof setup>>) {
  expect(s.state()).toEqual({ status: 'closed', closed_reason: 'client' })
  const last = s.lastOutbound()
  expect(terminarFarewellCandidates('America/Sao_Paulo', s.clock.nowMs())).toContain(last.body)
  expect(last.interactive_json ?? '').not.toMatch(/ctaUrl|Abrir agenda/)
}

describe('classe despedida (DEC-272): o turno encerra a conversa', () => {
  it('o léxico não decide a recusa fora de contexto: o turno vai ao modelo', async () => {
    for (const text of FAREWELLS) {
      const s = await setup({ classify: true, body: text })
      try {
        expect(s.job, text).toBeTruthy()
        expect(s.state().status, text).toBe('open')
      } finally {
        s.close()
      }
    }
  }, 60_000)

  it('etiqueta `despedida` do classificador → adeus fixo, sem «Abrir agenda», conversa encerrada', async () => {
    for (const text of FAREWELLS) {
      const s = await setup({ classify: true, body: text })
      try {
        const out = await applyClosedIntentOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result: { ...base, text: '', intent: intent('despedida') },
        })
        expect(out.status, text).toBe('applied')
        expect(out.reason, text).toBe('post_booking_farewell')
        expectClosedWithFixedFarewell(s)
      } finally {
        s.close()
      }
    }
  }, 60_000)

  it('`tipo` despedida do redator (produção, sem classificador) → o mesmo fecho; a prosa do modelo não sai', async () => {
    for (const text of FAREWELLS) {
      const s = await setup({ classify: false, body: text })
      try {
        await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result: {
            ...base,
            text: JSON.stringify({
              mensagem: 'Tudo bem! Qualquer dúvida é só chamar aqui. Tenha um ótimo fim de noite!',
              notas: '',
              tipo: 'despedida',
              fatos_usados: [],
            }),
          },
        })
        expectClosedWithFixedFarewell(s)
      } finally {
        s.close()
      }
    }
  }, 60_000)

  it('veto: `tipo` despedida num turno com pergunta não encerra e sai como resposta', async () => {
    for (const text of NOT_FAREWELL_QUESTIONS) {
      const s = await setup({ classify: false, body: text })
      try {
        expect(s.job, `${text}: o turno devia ir ao redator`).toBeTruthy()
        await applyLlmResultOp(s.db, s.caller, s.clock, s.deps, {
          jobId: s.job!.id,
          idempotencyKey: s.job!.idempotencyKey,
          result: {
            ...base,
            text: JSON.stringify({
              mensagem: 'Claro! Me conta um pouco mais do que você precisa.',
              notas: '',
              tipo: 'despedida',
              fatos_usados: [],
            }),
          },
        })
        expect(s.state().status, text).toBe('open')
        expect(s.lastOutbound().body, text).toBe('Claro! Me conta um pouco mais do que você precisa.')
      } finally {
        s.close()
      }
    }
  }, 60_000)
})
