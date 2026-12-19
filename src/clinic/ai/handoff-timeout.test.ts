/**
 * DEC-155 — timeout 30 min sem Assumir → devolver à IA; fora do expediente sem pausa.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { HANDOFF_TIMEOUT_MS } from '../constants'
import { setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../config'
import { setClinicAiAssistEnabled } from '../config/settings'
import { upsertContact } from '../contacts'
import {
  IDLE_AUTO_CLOSE_BODY,
  IDLE_TIMEOUT_MS,
  sweepDueIdleConversations,
} from '../followup/idle'
import { workerCaller } from '../index'
import { assignConversationOp } from '../inbox/operations'
import { createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { ensureOpenOpportunity } from '../pipeline/operations'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import {
  AFTER_HOURS_HUMAN_KEEP_AI_FALLBACK,
  HANDOFF_TIMEOUT_RESUME_TEXT,
  HUMAN_HANDOFF_TEXT,
  afterHoursHumanRequestBody,
  isHumanTeamOfferAllowed,
  nextHandoffTimeoutAt,
  notifyHumanHandoff,
  readAiReplyPause,
  readHandoffTimeoutAt,
  replyAfterHoursHumanRequest,
  resumeAiAfterClientWebSuccess,
  resumeAiReply,
  sweepDueHandoffTimeouts,
} from './human-handoff'
import { AI_ACTOR_ID } from '../ai-actor'

const TZ_OPEN = Date.UTC(2026, 9, 28, 15, 0) // quarta 12:00 America/Sao_Paulo
const TZ_CLOSED = Date.UTC(2026, 10, 7, 20, 0) // sáb 17:00 America/Sao_Paulo

function seed(nowMs: number) {
  const clock = createControllableClock(nowMs)
  const boot = bootClinicDb({ clock })
  const { db } = boot
  const tenantId = 'clinic-demo-a'
  const caller = workerCaller(tenantId, 'user_synth_owner_a')
  syncWhatsappChannel(
    db,
    tenantId,
    {
      status: 'connected',
      bindingId: 'bind_timeout',
      phoneNumberId: 'pn_timeout',
      wabaId: 'waba_timeout',
      displayPhone: '+5511900000011',
      displayName: 'Clínica Timeout',
      action: 'channel_connected',
    },
    clock,
  )
  const gi = upsertResourceOp(db, caller, { kind: 'professional', name: 'Gi' }, clock)
  const svc = upsertServiceOp(
    db,
    caller,
    {
      name: 'Depilação',
      durationMinutes: 15,
      bufferMinutes: 15,
      priceCents: 5000,
      professionalIds: [gi.id],
      roomRequirement: { mode: 'none' },
    },
    clock,
  )
  setWeeklyWindowsOp(
    db,
    caller,
    {
      resourceId: gi.id,
      windows: [1, 2, 3, 4, 5].map((d) => ({
        dayOfWeek: d,
        startMinute: 540,
        endMinute: 1080,
      })),
    },
    clock,
  )
  setClinicAiAssistEnabled(db, tenantId, true, clock)
  const contact = upsertContact(db, { tenantId, channel: 'whatsapp', address: '5511900000012', displayName: 'Ana' }, clock)
  const cnv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
  // Abre a janela 24 h do WhatsApp para o outbound do timeout / after-hours.
  insertMessage(
    db,
    {
      tenantId,
      conversationId: cnv.id,
      direction: 'inbound',
      body: 'Oi',
      deliveryState: 'received',
      createdAt: nowMs - 60_000,
    },
    clock,
  )
  return { db, caller, tenantId, clock, cnv, svc, close: boot.close }
}

function payloadOf(row: { payloadJson: string }): Record<string, unknown> {
  return JSON.parse(row.payloadJson) as Record<string, unknown>
}

describe('DEC-155 handoff timeout', () => {
  it('pausa agenda timeout em 30 min; Assumir cancela o prazo', () => {
    const s = seed(TZ_OPEN)
    try {
      expect(isHumanTeamOfferAllowed(s.db, s.tenantId, s.clock)).toBe(true)
      const handoff = notifyHumanHandoff(
        s.db,
        s.tenantId,
        {
          conversationId: s.cnv.id,
          reason: 'customer_requested',
          clientRequestId: 'timeout-test-1',
        },
        s.clock,
      )
      expect(handoff.already).toBe(false)
      expect(readAiReplyPause(s.db, s.tenantId, s.cnv.id)?.at).toBe(TZ_OPEN)
      expect(readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)).toBe(TZ_OPEN + HANDOFF_TIMEOUT_MS)
      expect(nextHandoffTimeoutAt(s.db, s.tenantId)).toBe(TZ_OPEN + HANDOFF_TIMEOUT_MS)

      assignConversationOp(
        s.db,
        s.caller,
        {
          conversationId: s.cnv.id,
          assigneeClerkUserId: 'user_synth_owner_a',
          assigneeDisplayName: 'Owner',
          actorClerkUserId: 'user_synth_owner_a',
          actorDisplayName: 'Owner',
        },
        s.clock,
      )
      expect(readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)).toBeNull()
      expect(readAiReplyPause(s.db, s.tenantId, s.cnv.id)?.at).toBe(TZ_OPEN)
      expect(sweepDueHandoffTimeouts(s.db, s.tenantId, s.clock)).toHaveLength(0)
    } finally {
      s.close()
    }
  })

  it('após 30 min sem Assumir: mensagem curta + IA retomada (source timeout_resume)', () => {
    const s = seed(TZ_OPEN)
    try {
      notifyHumanHandoff(
        s.db,
        s.tenantId,
        {
          conversationId: s.cnv.id,
          reason: 'customer_requested',
          clientRequestId: 'timeout-test-2',
        },
        s.clock,
      )
      s.clock.advance(HANDOFF_TIMEOUT_MS + 1)
      const swept = sweepDueHandoffTimeouts(s.db, s.tenantId, s.clock)
      expect(swept).toHaveLength(1)
      expect(swept[0]!.conversationId).toBe(s.cnv.id)
      expect(readAiReplyPause(s.db, s.tenantId, s.cnv.id)).toBeNull()
      expect(readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)).toBeNull()
      const pauseOff = swept[0]!.outbox.find((o) => o.type === 'conversation.ai_pause')
      expect(pauseOff && payloadOf(pauseOff)).toMatchObject({
        conversationId: s.cnv.id,
        aiReplyPaused: false,
        source: 'timeout_resume',
        handoffTimeoutAt: null,
      })
      const body = s.db.get<{ body: string }>(
        `SELECT body FROM messages WHERE tenant_id = ? AND direction = 'outbound' ORDER BY created_at DESC LIMIT 1`,
        s.tenantId,
      )?.body
      expect(body).toBe(HANDOFF_TIMEOUT_RESUME_TEXT)
    } finally {
      s.close()
    }
  })

  it('DEC-208: após timeout_resume com ciclo aberto, idle arma 30 min e fecha (staging Paulo)', () => {
    const s = seed(TZ_OPEN)
    try {
      ensureOpenOpportunity(
        s.db,
        {
          tenantId: s.tenantId,
          contactId: s.db.get<{ contact_id: string }>(
            `SELECT contact_id FROM conversations WHERE id = ?`,
            s.cnv.id,
          )!.contact_id,
          conversationId: s.cnv.id,
        },
        s.clock,
      )
      notifyHumanHandoff(
        s.db,
        s.tenantId,
        {
          conversationId: s.cnv.id,
          reason: 'customer_requested',
          clientRequestId: 'timeout-idle-rearm',
        },
        s.clock,
      )
      const idleAfterHandoff = s.db.get<{ due: number | null }>(
        `SELECT idle_due_at AS due FROM conversations WHERE id = ?`,
        s.cnv.id,
      )?.due
      expect(idleAfterHandoff).toBe(s.clock.nowMs() + IDLE_TIMEOUT_MS)

      s.clock.advance(HANDOFF_TIMEOUT_MS + 1)
      const swept = sweepDueHandoffTimeouts(s.db, s.tenantId, s.clock)
      expect(swept).toHaveLength(1)
      const idleAfterResume = s.db.get<{ due: number | null }>(
        `SELECT idle_due_at AS due FROM conversations WHERE id = ?`,
        s.cnv.id,
      )?.due
      expect(idleAfterResume).toBe(s.clock.nowMs() + IDLE_TIMEOUT_MS)

      s.clock.advance(IDLE_TIMEOUT_MS + 1)
      const closed = sweepDueIdleConversations(s.db, s.tenantId, s.clock)
      expect(closed.some((c) => c.action === 'closed' && c.conversationId === s.cnv.id)).toBe(
        true,
      )
      const farewell = s.db.get<{ body: string }>(
        `SELECT body FROM messages
         WHERE conversation_id = ? AND direction = 'outbound'
         ORDER BY created_at DESC LIMIT 1`,
        s.cnv.id,
      )
      expect(farewell?.body).toBe(IDLE_AUTO_CLOSE_BODY)
    } finally {
      s.close()
    }
  })

  it('Devolver à IA limpa o timeout (source manual_resume)', () => {
    const s = seed(TZ_OPEN)
    try {
      notifyHumanHandoff(
        s.db,
        s.tenantId,
        {
          conversationId: s.cnv.id,
          reason: 'off_purpose',
          clientRequestId: 'timeout-test-3',
        },
        s.clock,
      )
      const outbox = resumeAiReply(s.db, s.tenantId, s.cnv.id, s.clock)
      expect(readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)).toBeNull()
      expect(payloadOf(outbox[0]!)).toMatchObject({
        aiReplyPaused: false,
        source: 'manual_resume',
      })
    } finally {
      s.close()
    }
  })

  it('alarme agendado após Terminar/resume: sem alerta aberto → sem DEC-155', () => {
    const s = seed(TZ_OPEN)
    try {
      notifyHumanHandoff(
        s.db,
        s.tenantId,
        {
          conversationId: s.cnv.id,
          reason: 'customer_requested',
          clientRequestId: 'timeout-test-orphan-alarm',
        },
        s.clock,
      )
      const armedAt = readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)!
      resumeAiReply(s.db, s.tenantId, s.cnv.id, s.clock, { source: 'manual_resume' })
      expect(readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)).toBeNull()

      // Estado parcial como se o setAlarm órfão disparasse com colunas reaparecidas.
      s.db.run(
        `UPDATE conversations
         SET ai_reply_paused_at = ?, ai_reply_pause_reason = 'customer_requested',
             ai_handoff_timeout_at = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
        TZ_OPEN,
        armedAt,
        s.clock.nowMs(),
        s.tenantId,
        s.cnv.id,
      )
      s.clock.advance(HANDOFF_TIMEOUT_MS + 1)
      expect(sweepDueHandoffTimeouts(s.db, s.tenantId, s.clock)).toHaveLength(0)
      const body = s.db.get<{ body: string }>(
        `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
         AND body = ? LIMIT 1`,
        s.tenantId,
        s.cnv.id,
        HANDOFF_TIMEOUT_RESUME_TEXT,
      )
      expect(body).toBeUndefined()
    } finally {
      s.close()
    }
  })
})

describe('DEC-224 fora do expediente', () => {
  it('pedido de equipe fora do horário: copy de abertura + IA activa, sem alerta', () => {
    const s = seed(TZ_CLOSED)
    try {
      expect(isHumanTeamOfferAllowed(s.db, s.tenantId, s.clock)).toBe(false)
      const body = afterHoursHumanRequestBody(s.db, s.tenantId, s.clock, s.cnv.id)
      expect(body).toMatch(/A equipe atende a partir de segunda.*às 9h\b/i)
      expect(body).toMatch(/Posso continuar te ajudando por aqui/i)
      expect(body).not.toContain('Deixei seu pedido para a equipe')
      expect(body).not.toContain(HUMAN_HANDOFF_TEXT)

      const reply = replyAfterHoursHumanRequest(
        s.db,
        s.tenantId,
        { conversationId: s.cnv.id, clientRequestId: 'after-hours-1' },
        s.clock,
      )
      expect(reply.outbox.some((o) => o.type === 'channel.send')).toBe(true)
      expect(readAiReplyPause(s.db, s.tenantId, s.cnv.id)).toBeNull()
      expect(readHandoffTimeoutAt(s.db, s.tenantId, s.cnv.id)).toBeNull()
      const pending = s.db.get<{ id: string }>(
        `SELECT id FROM pending_communications
         WHERE tenant_id = ? AND conversation_id = ? AND kind = 'alter_awaiting_team' AND status != 'resolved'`,
        s.tenantId,
        s.cnv.id,
      )
      expect(pending).toBeUndefined()
      const ob = s.db.get<{ interactive_json: string | null }>(
        `SELECT interactive_json FROM outbound_messages WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1`,
        s.tenantId,
      )
      // DEC-220 / TRE-54: ack sem reply Abrir agenda nem Equipe (Abrir agenda só cta_url noutro caminho).
      expect(ob?.interactive_json == null || ob.interactive_json === 'null').toBe(true)
    } finally {
      s.close()
    }
  })

  it('fallback sem próxima abertura usa copy estável', () => {
    expect(AFTER_HOURS_HUMAN_KEEP_AI_FALLBACK).toMatch(/Fora do horário/)
  })
})

describe('DEC-225 retoma IA após sucesso na página', () => {
  it('handoff aberto + Assumir → resumeAiAfterClientWebSuccess limpa e devolve à IA', () => {
    const s = seed(TZ_OPEN)
    try {
      notifyHumanHandoff(
        s.db,
        s.tenantId,
        {
          conversationId: s.cnv.id,
          reason: 'customer_requested',
          clientRequestId: 'web-resume-1',
        },
        s.clock,
      )
      assignConversationOp(
        s.db,
        s.caller,
        {
          conversationId: s.cnv.id,
          assigneeClerkUserId: 'user_synth_owner_a',
          assigneeDisplayName: 'Owner',
          actorClerkUserId: 'user_synth_owner_a',
          actorDisplayName: 'Owner',
        },
        s.clock,
      )
      expect(readAiReplyPause(s.db, s.tenantId, s.cnv.id)?.reason).toBe('staff_active')

      const outbox = resumeAiAfterClientWebSuccess(s.db, s.tenantId, s.cnv.id, s.clock)
      expect(outbox.some((o) => o.type === 'conversation.ai_pause')).toBe(true)
      expect(readAiReplyPause(s.db, s.tenantId, s.cnv.id)).toBeNull()
      const pending = s.db.get<{ id: string }>(
        `SELECT id FROM pending_communications
         WHERE tenant_id = ? AND conversation_id = ? AND kind = 'alter_awaiting_team' AND status != 'resolved'`,
        s.tenantId,
        s.cnv.id,
      )
      expect(pending).toBeUndefined()
      const assignee = s.db.get<{ assignee: string | null }>(
        `SELECT assignee_clerk_user_id AS assignee FROM conversations WHERE tenant_id = ? AND id = ?`,
        s.tenantId,
        s.cnv.id,
      )
      expect(assignee?.assignee).toBe(AI_ACTOR_ID)
    } finally {
      s.close()
    }
  })

  it('sem handoff → resumeAiAfterClientWebSuccess é no-op', () => {
    const s = seed(TZ_OPEN)
    try {
      expect(resumeAiAfterClientWebSuccess(s.db, s.tenantId, s.cnv.id, s.clock)).toEqual([])
    } finally {
      s.close()
    }
  })
})
