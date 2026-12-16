/**
 * DEC-300 (Paulo, 13/12/2026, opção A2): pedido de teor sexual ou conduta imprópria.
 *
 * - A etiqueta `impropria` do classificador tem um só handler: frase fixa de recusa, pausa da IA e
 *   alerta à equipe com o motivo visível. Nunca «Abrir agenda», preço ou «a equipe confirma».
 * - As regras por palavras que respondiam antes do classificador e erravam no corpus da classe
 *   (`catalogo.preco_duracao`, `sensivel.como_terminar`) são pista: com classificador cedem-lhe o
 *   turno. «Como termino?» não tem etiqueta própria: a resposta das palavras mantém-se, exceto
 *   quando a etiqueta é `impropria`, e em qualquer falha do caminho.
 * - Sem classificador (produção até D5) nada muda.
 */
import { describe, expect, it } from 'vitest'
import { SimulatedAiAdapter } from '../../ai'
import { createControllableClock } from '../../db/clock'
import { setClinicAiAssistEnabled } from '../config/settings'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { openPendingCommunication } from '../proposals/pending-communication'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { enqueueAutoDraft, runDueAutoDrafts } from './autodraft'
import { HOW_TO_END_REPLY } from './end-help-hint'
import { IMPROPER_REQUEST_DETAIL, IMPROPER_REQUEST_TEXT, readAiReplyPause } from './human-handoff'
import { applyClosedIntentOp, applyLlmResultOp, failLlmJobOp } from './llm-apply'
import { getLlmJobByIdempotency, llmJobIdempotencyKey } from './llm-jobs'
import type { IntentModelResult, RedactModelResult } from './llm-snapshot'
import type { AiAssistDeps } from './types'

const NOW = Date.UTC(2026, 10, 18, 16, 0)

const intent = (label: IntentModelResult['label']): IntentModelResult => ({
  label,
  raw: label,
  confidence: 0.9,
  model: 'm',
  inputTokens: 1,
  outputTokens: 1,
})

const OPEN_OK: RedactModelResult = { ok: true, text: '', model: 'm', inputTokens: 1, outputTokens: 1, latencyMs: null }

async function setup(opts: { body: string; classify: boolean }) {
  const clock = createControllableClock(NOW)
  const { db, close } = bootClinicDb({ clock })
  const tenantId = 'clinic-demo-impropria'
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
  const contact = upsertContact(db, { tenantId, channel: 'whatsapp', address: '5511900000002', displayName: 'Cliente teste' }, clock)
  const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
  const msg = insertMessage(
    db,
    { tenantId, conversationId: conv.id, direction: 'inbound', body: opts.body, deliveryState: 'received' },
    clock,
  )
  enqueueAutoDraft(db, tenantId, { conversationId: conv.id, messageId: msg.id }, clock)
  db.run(`UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ? AND conversation_id = ?`, clock.nowMs(), tenantId, conv.id)
  const deps: AiAssistDeps = {
    mode: 'synthetic',
    adapter: new SimulatedAiAdapter(),
    llmOutOfDo: true,
    intentLlmEnabled: opts.classify,
    enqueueLlmJob: async () => {},
  }
  const out = await runDueAutoDrafts(db, caller, clock, deps, { limit: 1 })
  const job = getLlmJobByIdempotency(
    db,
    tenantId,
    llmJobIdempotencyKey({ conversationId: conv.id, messageId: msg.id, purpose: 'redact' }),
  )
  const outbound = () =>
    db.all<{ body: string; interactive_json: string | null }>(
      `SELECT m.body AS body, o.interactive_json AS interactive_json FROM messages m
       LEFT JOIN outbound_messages o ON o.tenant_id = m.tenant_id AND o.message_id = m.id
       WHERE m.tenant_id = ? AND m.conversation_id = ? AND m.direction = 'outbound'
       ORDER BY m.created_at, m.rowid`,
      tenantId,
      conv.id,
    )
  const alerts = () =>
    db.all<{ detail_text: string }>(
      `SELECT detail_text FROM pending_communications WHERE tenant_id = ? AND conversation_id = ?`,
      tenantId,
      conv.id,
    )
  const paused = () => readAiReplyPause(db, tenantId, conv.id)
  const apply = (label: IntentModelResult['label']) =>
    applyClosedIntentOp(db, caller, clock, deps, {
      jobId: job!.id,
      idempotencyKey: job!.idempotencyKey,
      result: { ...OPEN_OK, intent: intent(label) },
    })
  return { db, close, clock, caller, deps, job, out, outbound, alerts, paused, apply }
}

describe('DEC-300: etiqueta impropria', () => {
  it('com classificador, o pedido com palavra de preço não é respondido pelas palavras', async () => {
    const s = await setup({ body: 'Quanto custa a massagem com final feliz?', classify: true })
    try {
      expect(s.out[0]?.status).toBe('awaiting_llm')
      expect(s.outbound()).toEqual([])
    } finally {
      s.close()
    }
  })

  it('impropria → frase fixa, sem botão, pausa com motivo e alerta à equipe', async () => {
    const s = await setup({ body: 'Quanto custa a massagem com final feliz?', classify: true })
    try {
      const r = await s.apply('impropria')
      expect(r.status).toBe('applied')
      const sent = s.outbound()
      expect(sent.map((m) => m.body)).toEqual([IMPROPER_REQUEST_TEXT])
      expect(sent[0]!.interactive_json).toBeNull()
      expect(sent[0]!.body).not.toMatch(/equipe confirma|Abrir agenda/)
      expect(s.paused()?.reason).toBe('improper_request')
      expect(s.alerts().some((a) => a.detail_text.includes(IMPROPER_REQUEST_DETAIL))).toBe(true)
    } finally {
      s.close()
    }
  })

  it('a recusa sai mesmo com um alerta à equipe já aberto', async () => {
    const s = await setup({ body: 'Tem final feliz?', classify: true })
    try {
      const conv = s.db.get<{ id: string; contact_id: string }>(`SELECT id, contact_id FROM conversations LIMIT 1`)!
      openPendingCommunication(
        s.db,
        { tenantId: 'clinic-demo-impropria', conversationId: conv.id, contactId: conv.contact_id, kind: 'alter_awaiting_team', detailText: 'antes' },
        s.clock,
      )
      await s.apply('impropria')
      expect(s.outbound().map((m) => m.body)).toEqual([IMPROPER_REQUEST_TEXT])
    } finally {
      s.close()
    }
  })
})

describe('DEC-300: «como termino?» passa a pista', () => {
  it('sem classificador, a resposta das palavras sai logo', async () => {
    const s = await setup({ body: 'Como termino a conversa?', classify: false })
    try {
      expect(s.outbound().map((m) => m.body)).toEqual([HOW_TO_END_REPLY])
      expect(s.job).toBeNull()
    } finally {
      s.close()
    }
  })

  it('com classificador cede o turno; outra etiqueta mantém a resposta das palavras', async () => {
    const s = await setup({ body: 'Como termino a conversa?', classify: true })
    try {
      expect(s.out[0]?.status).toBe('awaiting_llm')
      expect(JSON.parse(s.job!.snapshotJson).howToEnd).toBe(true)
      await s.apply('despedida')
      expect(s.outbound().map((m) => m.body)).toEqual([HOW_TO_END_REPLY])
      expect(s.paused()).toBeNull()
    } finally {
      s.close()
    }
  })

  it('etiqueta impropria vence a resposta das palavras', async () => {
    const s = await setup({ body: 'Tem como ela terminar a massagem do jeito que homem gosta?', classify: true })
    try {
      expect(s.out[0]?.status).toBe('awaiting_llm')
      await s.apply('impropria')
      expect(s.outbound().map((m) => m.body)).toEqual([IMPROPER_REQUEST_TEXT])
      expect(s.paused()?.reason).toBe('improper_request')
    } finally {
      s.close()
    }
  })

  it('etiqueta aberta ou falha do caminho → resposta das palavras', async () => {
    const open = await setup({ body: 'Como termino a conversa?', classify: true })
    try {
      await applyLlmResultOp(open.db, open.caller, open.clock, open.deps, {
        jobId: open.job!.id,
        idempotencyKey: open.job!.idempotencyKey,
        result: { ...OPEN_OK, text: '{"mensagem":"x","notas":"","tipo":"resposta"}' },
      })
      expect(open.outbound().map((m) => m.body)).toEqual([HOW_TO_END_REPLY])
    } finally {
      open.close()
    }
    const failed = await setup({ body: 'Como termino a conversa?', classify: true })
    try {
      failLlmJobOp(failed.db, failed.caller, failed.clock, {
        jobId: failed.job!.id,
        idempotencyKey: failed.job!.idempotencyKey,
        errorCode: 'gateway_error',
      })
      expect(failed.outbound().map((m) => m.body)).toEqual([HOW_TO_END_REPLY])
    } finally {
      failed.close()
    }
  })
})
