/**
 * DEC-274(6) — aviso ao contato quando a conversa muda de mãos (Assumir, transferir,
 * Devolver à IA). Frases fixas, sem género, só com a janela de 24 h aberta.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { ingestContactMessage, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { seedSyntheticWhatsappTemplates } from '../whatsapp/templates'
import { readAiReplyPause, resumeAiReply } from '../ai/human-handoff'
import { enqueueLatestUnansweredInbound, getAutoDraftJob } from '../ai/autodraft'
import {
  assignConversationOp,
  closeConversationOp,
  returnConversationToAiOp,
  sendOutboundMessageOp,
  STAFF_CLOSE_CLIENT_BODY,
} from './operations'
import { getConversationWithContact, listConversations } from './conversations'
import { serializeConversation } from '../../inbox/serialize'
import {
  HANDOVER_NOTICE_ACTOR,
  HANDOVER_RETURNED_TO_AI_TEXT,
  handoverKindForAssignment,
  handoverNoticeText,
} from './handover-notice'
import { isHumanStaffAuthor } from './human-prefix'
import { setClinicAiAssistEnabled } from '../config/settings'

const TENANT = 'clinic-demo-a'
const OWNER = 'user_synth_owner_a'
const ATTENDANT = 'user_synth_attendant_a'

function setup(waId = '5511987000274') {
  const clock = createControllableClock(Date.UTC(2026, 11, 11, 14, 0))
  const booted = bootClinicDb({ clock })
  const { db } = booted
  syncWhatsappChannel(
    db,
    TENANT,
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
  seedSyntheticWhatsappTemplates(db, TENANT, clock)
  const caller = workerCaller(TENANT, OWNER)
  const ingested = ingestContactMessage(
    db,
    caller,
    { providerEventKey: `wa:dec274:${waId}`, channel: 'whatsapp', address: waId, displayName: 'Rafael', body: 'oi' },
    clock,
  )
  return { ...booted, clock, caller, conversationId: ingested.conversation!.id }
}

function outbound(db: ReturnType<typeof setup>['db'], conversationId: string) {
  return db.all<{ body: string; author: string | null }>(
    `SELECT body, author_clerk_user_id AS author FROM messages
     WHERE conversation_id = ? AND direction = 'outbound' ORDER BY created_at, rowid`,
    conversationId,
  )
}

function assign(
  ctx: ReturnType<typeof setup>,
  assignee: { id: string | null; name: string | null },
  actor = { id: OWNER, name: 'Marina Costa' },
) {
  return assignConversationOp(
    ctx.db,
    ctx.caller,
    {
      conversationId: ctx.conversationId,
      assigneeClerkUserId: assignee.id,
      assigneeDisplayName: assignee.name,
      actorClerkUserId: actor.id,
      actorDisplayName: actor.name,
    },
    ctx.clock,
  )
}

describe('handoverNoticeText — frases fixas sem género (DEC-274(6))', () => {
  it('usa só o primeiro nome e nunca artigo antes do nome', () => {
    expect(handoverNoticeText('assumed', 'Marina Costa')).toBe(
      'Oi! Aqui é Marina, da equipe da clínica. Vou continuar seu atendimento por aqui.',
    )
    expect(handoverNoticeText('transferred', 'Gi')).toBe(
      'Gi, da equipe, vai continuar seu atendimento por aqui.',
    )
    expect(handoverNoticeText('returned_to_ai')).toBe(HANDOVER_RETURNED_TO_AI_TEXT)
  })

  it('sem nome útil (papel ou vazio) fala da equipe', () => {
    for (const name of ['Responsável', 'Atendente', '', null]) {
      expect(handoverNoticeText('assumed', name)).toBe(
        'Oi! Aqui é a equipe da clínica. Vamos continuar seu atendimento por aqui.',
      )
      expect(handoverNoticeText('transferred', name)).toBe(
        'Outra pessoa da equipe vai continuar seu atendimento por aqui.',
      )
    }
  })

  it('nenhuma frase traz palavra marcada por género sobre o contato', () => {
    const texts = [
      handoverNoticeText('assumed', 'Marina'),
      handoverNoticeText('assumed', null),
      handoverNoticeText('transferred', 'Ana'),
      handoverNoticeText('transferred', null),
      handoverNoticeText('returned_to_ai'),
    ]
    for (const t of texts) {
      expect(t).not.toMatch(/\b(ela|ele|dela|dele|o cliente|a cliente|obrigad[oa]|bem-vind[oa])\b/i)
    }
  })

  it('matriz de trocas: só avisa quando passa a uma pessoa diferente', () => {
    const kind = (before: string | null, after: string | null, actor: string) =>
      handoverKindForAssignment({
        beforeAssignee: before,
        afterAssignee: after,
        actor,
        isHumanStaff: isHumanStaffAuthor,
      })
    expect(kind(null, OWNER, OWNER)).toBe('assumed')
    expect(kind('system:ai-autodraft', OWNER, OWNER)).toBe('assumed')
    expect(kind(ATTENDANT, OWNER, OWNER)).toBe('assumed')
    expect(kind(null, ATTENDANT, OWNER)).toBe('transferred')
    expect(kind(OWNER, ATTENDANT, OWNER)).toBe('transferred')
    expect(kind(OWNER, OWNER, OWNER)).toBeNull()
    expect(kind(OWNER, null, OWNER)).toBeNull()
    expect(kind(OWNER, 'system:ai-autodraft', OWNER)).toBeNull()
  })
})

describe('assignConversationOp — aviso ao contato', () => {
  it('Assumir envia «Aqui é {nome}» como aviso do sistema, sem prefixo [Nome]', () => {
    const ctx = setup()
    try {
      const res = assign(ctx, { id: OWNER, name: 'Marina Costa' })
      expect(res.value.handoverNotice).toBe('sent')
      const out = outbound(ctx.db, ctx.conversationId)
      expect(out).toHaveLength(1)
      expect(out[0]).toEqual({
        body: 'Oi! Aqui é Marina, da equipe da clínica. Vou continuar seu atendimento por aqui.',
        author: HANDOVER_NOTICE_ACTOR,
      })
      // O aviso não toma o cartão: quem assumiu continua responsável.
      expect(res.value.conversation.assigneeClerkUserId).toBe(OWNER)
      // Não é resposta: a lista continua a mostrar a última mensagem do contato.
      expect(res.value.conversation.lastMessagePreview).toBe('oi')
      expect(res.value.conversation.lastMessageDirection).toBe('inbound')
      expect(readAiReplyPause(ctx.db, TENANT, ctx.conversationId)).not.toBeNull()
    } finally {
      ctx.close()
    }
  })

  it('a lista continua a dar a prévia à IA depois de assumir (o aviso não é autor)', () => {
    const ctx = setup()
    try {
      sendOutboundMessageOp(
        ctx.db,
        workerCaller(TENANT, 'system:ai-autodraft'),
        {
          conversationId: ctx.conversationId,
          body: 'Fazemos limpeza de pele, sim.',
          clientRequestId: 'ai:dec274-preview',
          authorClerkUserId: 'system:ai-autodraft',
          authorDisplayName: 'IA',
        },
        ctx.clock,
      )
      ctx.clock.advance(60_000)
      assign(ctx, { id: OWNER, name: 'Marina Costa' })
      const item = listConversations(ctx.db, TENANT).items.find((c) => c.id === ctx.conversationId)!
      expect(item.lastMessagePreview).toBe('Fazemos limpeza de pele, sim.')
      expect(item.lastOutboundAuthorClerkUserId).toBe('system:ai-autodraft')
      expect(item.lastOutboundAuthorDisplayName).toBe('IA')
      const detail = getConversationWithContact(ctx.db, TENANT, ctx.conversationId)!
      expect(detail.lastOutboundAuthorClerkUserId).toBe('system:ai-autodraft')
      // Chega ao painel: a API serializa campo a campo, e nenhum campo da lista pode ficar pelo caminho.
      const wire = serializeConversation(item) as Record<string, unknown>
      expect(wire.lastOutboundAuthorClerkUserId).toBe('system:ai-autodraft')
      expect(wire.lastOutboundAuthorDisplayName).toBe('IA')
      const dropped = Object.keys(item).filter((k) => !(k in wire))
      expect(dropped).toEqual([])
    } finally {
      ctx.close()
    }
  })

  it('transferir a outra pessoa envia «{nome}, da equipe, vai continuar»', () => {
    const ctx = setup()
    try {
      assign(ctx, { id: OWNER, name: 'Marina' })
      const res = assign(ctx, { id: ATTENDANT, name: 'Gi Souza' })
      expect(res.value.handoverNotice).toBe('sent')
      expect(outbound(ctx.db, ctx.conversationId).map((m) => m.body)).toEqual([
        handoverNoticeText('assumed', 'Marina'),
        'Gi, da equipe, vai continuar seu atendimento por aqui.',
      ])
    } finally {
      ctx.close()
    }
  })

  it('Assumir de novo (mesma pessoa) e remover o responsável não avisam', () => {
    const ctx = setup()
    try {
      assign(ctx, { id: OWNER, name: 'Marina' })
      expect(assign(ctx, { id: OWNER, name: 'Marina' }).value.handoverNotice).toBe('skipped')
      expect(assign(ctx, { id: null, name: null }).value.handoverNotice).toBe('skipped')
      expect(outbound(ctx.db, ctx.conversationId)).toHaveLength(1)
    } finally {
      ctx.close()
    }
  })

  it('janela de 24 h fechada: não envia e devolve window_closed', () => {
    const ctx = setup()
    try {
      ctx.clock.advance(25 * 60 * 60 * 1000)
      const res = assign(ctx, { id: OWNER, name: 'Marina' })
      expect(res.value.handoverNotice).toBe('window_closed')
      expect(outbound(ctx.db, ctx.conversationId)).toHaveLength(0)
      expect(res.value.conversation.assigneeClerkUserId).toBe(OWNER)
    } finally {
      ctx.close()
    }
  })

  it('conversa encerrada ou com pedido para parar: não envia', () => {
    const ctx = setup()
    try {
      closeConversationOp(
        ctx.db,
        ctx.caller,
        { conversationId: ctx.conversationId, actorClerkUserId: OWNER, actorDisplayName: 'Marina' },
        ctx.clock,
      )
      expect(assign(ctx, { id: OWNER, name: 'Marina' }).value.handoverNotice).toBe('skipped')
      expect(outbound(ctx.db, ctx.conversationId).map((m) => m.body)).toEqual([
        STAFF_CLOSE_CLIENT_BODY,
      ])
    } finally {
      ctx.close()
    }
    const ctx2 = setup('5511987000275')
    try {
      ctx2.db.run(
        `UPDATE conversations SET stop_requested_at = ? WHERE id = ?`,
        ctx2.clock.nowMs(),
        ctx2.conversationId,
      )
      expect(assign(ctx2, { id: OWNER, name: 'Marina' }).value.handoverNotice).toBe('skipped')
      expect(outbound(ctx2.db, ctx2.conversationId)).toHaveLength(0)
    } finally {
      ctx2.close()
    }
  })
})

describe('returnConversationToAiOp — Devolver à IA', () => {
  it('avisa com o botão «Falar com a equipe» e retoma a IA', () => {
    const ctx = setup()
    try {
      assign(ctx, { id: OWNER, name: 'Marina' })
      const res = returnConversationToAiOp(ctx.db, ctx.caller, ctx.conversationId, ctx.clock)
      expect(res.handoverNotice).toBe('sent')
      expect(readAiReplyPause(ctx.db, TENANT, ctx.conversationId)).toBeNull()
      const last = outbound(ctx.db, ctx.conversationId).at(-1)!
      expect(last).toEqual({ body: HANDOVER_RETURNED_TO_AI_TEXT, author: HANDOVER_NOTICE_ACTOR })
      const sent = ctx.db.get<{ interactive_json: string | null }>(
        `SELECT interactive_json FROM outbound_messages
         WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        ctx.conversationId,
      )
      expect(sent?.interactive_json ?? '').toContain('Falar com a equipe')
    } finally {
      ctx.close()
    }
  })

  it('a mensagem do contato por responder continua por responder depois do aviso', () => {
    const ctx = setup()
    try {
      setClinicAiAssistEnabled(ctx.db, TENANT, true, ctx.clock)
      assign(ctx, { id: OWNER, name: 'Marina' })
      ctx.clock.advance(60_000)
      ingestContactMessage(
        ctx.db,
        ctx.caller,
        { providerEventKey: 'wa:dec274:pergunta', channel: 'whatsapp', address: '5511987000274', displayName: 'Rafael', body: 'quanto custa?' },
        ctx.clock,
      )
      let jobMessage: string | null = null
      returnConversationToAiOp(ctx.db, ctx.caller, ctx.conversationId, ctx.clock, () => {
        jobMessage = enqueueLatestUnansweredInbound(ctx.db, TENANT, ctx.conversationId, ctx.clock)?.messageId ?? null
      })
      expect(jobMessage).not.toBeNull()
      expect(getAutoDraftJob(ctx.db, TENANT, ctx.conversationId)?.messageId).toBe(jobMessage)
      // O aviso é a última mensagem, mas não responde ao contato (lastMessageDirection o ignora).
      expect(outbound(ctx.db, ctx.conversationId).at(-1)?.author).toBe(HANDOVER_NOTICE_ACTOR)
    } finally {
      ctx.close()
    }
  })

  it('devolver uma conversa que já era da IA não escreve nada', () => {
    const ctx = setup()
    try {
      const res = returnConversationToAiOp(ctx.db, ctx.caller, ctx.conversationId, ctx.clock)
      expect(res.handoverNotice).toBe('skipped')
      expect(outbound(ctx.db, ctx.conversationId)).toHaveLength(0)
    } finally {
      ctx.close()
    }
  })

  it('a mesma frase não sai duas vezes seguidas sem o contato escrever', () => {
    const ctx = setup()
    try {
      assign(ctx, { id: OWNER, name: 'Marina' })
      assign(ctx, { id: null, name: null })
      const again = assign(ctx, { id: OWNER, name: 'Marina' })
      expect(again.value.handoverNotice).toBe('skipped')
      expect(outbound(ctx.db, ctx.conversationId)).toHaveLength(1)
    } finally {
      ctx.close()
    }
  })

  it('a retomada automática (resumeAiReply directo: prazo, Terminar, página) não avisa', () => {
    const ctx = setup()
    try {
      assign(ctx, { id: OWNER, name: 'Marina' })
      resumeAiReply(ctx.db, TENANT, ctx.conversationId, ctx.clock, { source: 'timeout_resume' })
      expect(outbound(ctx.db, ctx.conversationId).map((m) => m.body)).not.toContain(
        HANDOVER_RETURNED_TO_AI_TEXT,
      )
    } finally {
      ctx.close()
    }
  })
})
