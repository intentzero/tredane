/**
 * DEC-254 — matriz dos caminhos de fim de atendimento.
 *
 * A classe do defeito: um caminho diz à cliente «encerramos» mas deixa a conversa aberta,
 * e o painel continua a mostrar «IA atendendo». Cada caminho de fim conhecido é exercitado
 * aqui e tem de terminar com `status = closed`, o motivo certo e o mesmo selo no servidor
 * (`serializeConversation().attendance`) e no painel (`attendanceOf`).
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { serializeConversation } from '../../inbox/serialize'
import { AI_ACTOR_ID } from '../ai-actor'
import { CONVERSATION_CLOSED_REASONS, CONVERSATION_STATUSES } from '../constants'
import { handlePriceFollowupButtonClick, PRICE_FOLLOWUP_BUTTONS } from '../followup/post-booking'
import {
  handleIdleButtonClick,
  idleButtonId,
  IDLE_TIMEOUT_MS,
  rescheduleConversationIdle,
  sweepDueIdleConversations,
} from '../followup/idle'
import { ingestContactMessage, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import {
  attendanceLabel,
  attendanceOf,
  isClosedAttendance,
  type AttendanceKind,
} from './attendance'
import { getConversationWithContact } from './conversations'
import { assignConversationOp, blockContactOp, closeConversationOp } from './operations'

const T = 'clinic-demo-a'

describe('attendanceOf (DEC-254) — propriedades sobre todas as combinações', () => {
  const assignees = [null, AI_ACTOR_ID, 'user_synth_attendant_a']
  const reasons = [null, ...CONVERSATION_CLOSED_REASONS]
  const combos = CONVERSATION_STATUSES.flatMap((status) =>
    reasons.flatMap((closedReason) =>
      assignees.flatMap((assigneeClerkUserId) =>
        [false, true].map((needsPerson) => ({
          status,
          closedReason,
          assigneeClerkUserId,
          needsPerson,
        })),
      ),
    ),
  )

  it('encerrada nunca é «IA atendendo» e diz sempre o motivo quando há', () => {
    for (const c of combos) {
      const kind = attendanceOf(c)
      expect(isClosedAttendance(kind)).toBe(c.status === 'closed')
      if (c.status === 'closed') {
        expect(kind).toBe(c.closedReason ? `closed_${c.closedReason}` : 'closed')
      }
    }
  })

  it('«IA atendendo» só com a IA responsável, aberta e sem pedido de equipe', () => {
    for (const c of combos) {
      const isAi = attendanceOf(c) === 'ai'
      expect(isAi).toBe(
        c.status !== 'closed' && c.assigneeClerkUserId === AI_ACTOR_ID && !c.needsPerson,
      )
    }
  })

  it('cada estado tem um texto próprio', () => {
    const kinds = new Set(combos.map((c) => attendanceOf(c)))
    const labels = [...kinds].map((k) => attendanceLabel(k))
    expect(new Set(labels).size).toBe(kinds.size)
  })
})

function setup() {
  const clock = createControllableClock(Date.UTC(2026, 11, 9, 14))
  const booted = bootClinicDb({ clock })
  syncWhatsappChannel(
    booted.db,
    T,
    {
      status: 'connected',
      bindingId: 'b1',
      phoneNumberId: 'pn1',
      wabaId: 'w1',
      displayPhone: '+1555',
      action: 'channel_connected',
    },
    clock,
  )
  const caller = workerCaller(T, 'user_synth_attendant_a')
  let n = 0
  const say = (waId: string, body: string) => {
    n += 1
    return ingestContactMessage(
      booted.db,
      caller,
      { providerEventKey: `wa:att:${n}`, channel: 'whatsapp', address: waId, body },
      clock,
    )
  }
  const state = (conversationId: string): { status: string; attendance: AttendanceKind } => {
    const item = getConversationWithContact(booted.db, T, conversationId)!
    const wire = serializeConversation(item)
    // Servidor e painel derivam do mesmo cálculo.
    expect(wire.attendance).toBe(attendanceOf(item))
    return { status: item.status, attendance: wire.attendance }
  }
  const assign = (conversationId: string, who: string | null) =>
    assignConversationOp(
      booted.db,
      caller,
      {
        conversationId,
        assigneeClerkUserId: who,
        assigneeDisplayName: who === AI_ACTOR_ID ? 'IA' : 'Ana',
        actorClerkUserId: 'user_synth_attendant_a',
        actorDisplayName: 'Ana',
      },
      clock,
    )
  return { ...booted, clock, caller, say, state, assign }
}

describe('caminhos de fim de atendimento (DEC-254)', () => {
  it('inatividade com a IA: encerrada · sem resposta; a cliente volta e reabre com a IA', () => {
    const s = setup()
    try {
      const cnv = s.say('5511987009001', 'oi').conversation!.id
      s.assign(cnv, AI_ACTOR_ID)
      expect(s.state(cnv).attendance).toBe('ai')
      rescheduleConversationIdle(s.db, T, cnv, s.clock, { progressAt: s.clock.nowMs() })
      s.clock.advance(IDLE_TIMEOUT_MS + 1)
      const swept = sweepDueIdleConversations(s.db, T, s.clock)
      expect(swept.some((r) => r.action === 'closed' && r.conversationId === cnv)).toBe(true)
      expect(s.state(cnv)).toEqual({ status: 'closed', attendance: 'closed_idle' })

      s.clock.advance(60_000)
      s.say('5511987009001', 'voltei')
      expect(s.state(cnv)).toEqual({ status: 'open', attendance: 'ai' })
      expect(
        s.db.get<{ r: string | null }>(`SELECT closed_reason AS r FROM conversations WHERE id = ?`, cnv)?.r,
      ).toBeNull()
    } finally {
      s.close()
    }
  })

  it('inatividade depois de Assumir também encerra (DEC-208)', () => {
    const s = setup()
    try {
      const cnv = s.say('5511987009002', 'oi').conversation!.id
      s.assign(cnv, 'user_synth_attendant_a')
      expect(s.state(cnv).attendance).toBe('staff')
      rescheduleConversationIdle(s.db, T, cnv, s.clock, { progressAt: s.clock.nowMs() })
      s.clock.advance(IDLE_TIMEOUT_MS + 1)
      sweepDueIdleConversations(s.db, T, s.clock)
      expect(s.state(cnv)).toEqual({ status: 'closed', attendance: 'closed_idle' })
    } finally {
      s.close()
    }
  })

  it('Terminar (idle) com a IA: encerrada pela cliente', () => {
    const s = setup()
    try {
      const cnv = s.say('5511987009003', 'oi').conversation!.id
      s.assign(cnv, AI_ACTOR_ID)
      handleIdleButtonClick(
        s.db,
        { tenantId: T, conversationId: cnv, buttonId: idleButtonId(cnv, 'end'), providerEventKey: 'k3' },
        s.clock,
      )
      expect(s.state(cnv)).toEqual({ status: 'closed', attendance: 'closed_client' })
    } finally {
      s.close()
    }
  })

  it('Terminar com uma pessoa da equipe como responsável não encerra (regra de 17/11/2026)', () => {
    const s = setup()
    try {
      const cnv = s.say('5511987009004', 'oi').conversation!.id
      s.assign(cnv, 'user_synth_attendant_a')
      handleIdleButtonClick(
        s.db,
        { tenantId: T, conversationId: cnv, buttonId: idleButtonId(cnv, 'end'), providerEventKey: 'k4' },
        s.clock,
      )
      expect(s.state(cnv)).toEqual({ status: 'open', attendance: 'staff' })
    } finally {
      s.close()
    }
  })

  it('Terminar depois do preço: encerrada pela cliente', () => {
    const s = setup()
    try {
      const cnv = s.say('5511987009005', 'oi').conversation!.id
      s.assign(cnv, AI_ACTOR_ID)
      handlePriceFollowupButtonClick(
        s.db,
        { tenantId: T, conversationId: cnv, buttonId: PRICE_FOLLOWUP_BUTTONS.end.id, providerEventKey: 'k5' },
        s.clock,
      )
      expect(s.state(cnv)).toEqual({ status: 'closed', attendance: 'closed_client' })
    } finally {
      s.close()
    }
  })

  it('Encerrar no painel: encerrada pela equipe', () => {
    const s = setup()
    try {
      const cnv = s.say('5511987009006', 'oi').conversation!.id
      closeConversationOp(
        s.db,
        s.caller,
        { conversationId: cnv, actorClerkUserId: 'user_synth_attendant_a', actorDisplayName: 'Ana' },
        s.clock,
      )
      expect(s.state(cnv)).toEqual({ status: 'closed', attendance: 'closed_staff' })
    } finally {
      s.close()
    }
  })

  it('Bloquear o contato: contato bloqueado', () => {
    const s = setup()
    try {
      const ing = s.say('5511987009007', 'oi')
      blockContactOp(
        s.db,
        s.caller,
        { contactId: ing.contact!.id, actorClerkUserId: 'user_synth_attendant_a', actorDisplayName: 'Ana' },
        s.clock,
      )
      expect(s.state(ing.conversation!.id)).toEqual({ status: 'closed', attendance: 'closed_blocked' })
    } finally {
      s.close()
    }
  })
})
