/**
 * DEC-304 — a clínica avisa a cliente sobre um horário: um só caminho que escolhe pela janela.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { ingestContactMessage, workerCaller } from '../index'
import { sendOutboundMessageOp } from '../inbox/operations'
import {
  applyMetaTemplateStatusEvent,
  reconcileWhatsappTemplateCatalog,
  seedSyntheticWhatsappTemplates,
} from '../whatsapp/templates'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import {
  deliverAppointmentNotice,
  latestAppointmentNotices,
  noticeButtonId,
  parseNoticeButtonId,
  sendStaffAppointmentNotice,
} from './appointment-notice'

const TENANT = 'clinic-demo-a'
const OWNER = 'user_synth_owner_a'
const ATTENDANT = 'user_synth_attendant_a'
const OTHER = 'user_synth_ana'
const H = 60 * 60_000
/** Hora de São Paulo (UTC−3). Dezembro de 2026. */
const sp = (day: number, hour: number) => Date.UTC(2026, 11, day, hour + 3)

function boot() {
  const clock = createControllableClock(sp(7, 10))
  const { db, close: closeDb } = bootClinicDb({ clock })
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
  let n = 0
  const inbound = (body: string) =>
    ingestContactMessage(
      db,
      caller,
      { providerEventKey: `wa:ntc:${++n}`, channel: 'whatsapp', address: '5511987001888', body },
      clock,
    )
  const first = inbound('oi')
  const conversationId = first.conversation!.id
  const contactId = first.contact!.id
  db.run(
    `INSERT INTO appointments (
       id, tenant_id, service_id, professional_id, starts_at, ends_at, status,
       created_at, contact_id, conversation_id, contact_label
     ) VALUES ('apt_n', ?, 'svc_fake', 'pro_fake', ?, ?, 'confirmed', ?, ?, ?, 'Carla Mendes')`,
    TENANT,
    sp(14, 15),
    sp(14, 16),
    clock.nowMs(),
    contactId,
    conversationId,
  )
  const conv = () =>
    db.get<{ status: string; assignee: string | null; paused: number | null; idle: number | null }>(
      `SELECT status, assignee_clerk_user_id AS assignee, ai_reply_paused_at AS paused,
              idle_due_at AS idle
       FROM conversations WHERE tenant_id = ? AND id = ?`,
      TENANT,
      conversationId,
    )!
  // Encerrar não limpa o responsável: `leftover` é quem fica registado depois.
  const closeConversation = (leftover: string | null = null) =>
    db.run(
      `UPDATE conversations SET status = 'closed', closed_reason = ?,
         assignee_clerk_user_id = ?, assignee_display_name = ?, idle_due_at = NULL
       WHERE tenant_id = ? AND id = ?`,
      leftover ? 'staff' : 'idle',
      leftover,
      leftover ? 'Ana' : null,
      TENANT,
      conversationId,
    )
  const assignOpen = (who: string) =>
    db.run(
      `UPDATE conversations SET status = 'open', closed_reason = NULL,
         assignee_clerk_user_id = ?, assignee_display_name = 'Ana'
       WHERE tenant_id = ? AND id = ?`,
      who,
      TENANT,
      conversationId,
    )
  const notice = (kind: 'reschedule_request' | 'talk', actor = OWNER) =>
    sendStaffAppointmentNotice(
      db,
      TENANT,
      {
        appointmentId: 'apt_n',
        kind,
        clientRequestId: `k-${kind}-${clock.nowMs()}`,
        actorClerkUserId: actor,
        actorDisplayName: actor === OWNER ? 'Paula' : 'Bia',
      },
      { clinicName: 'Clínica Aurora' },
      clock,
    )
  const lastOutbound = () =>
    db.get<{ body: string; author: string }>(
      `SELECT body, author_clerk_user_id AS author FROM messages
       WHERE tenant_id = ? AND direction = 'outbound' ORDER BY created_at DESC, id DESC LIMIT 1`,
      TENANT,
    )!
  return {
    clock,
    db,
    closeDb,
    inbound,
    conv,
    closeConversation,
    assignOpen,
    notice,
    lastOutbound,
    conversationId,
  }
}

const sendPayload = (outbox: Array<{ type: string; payloadJson: string }>) => {
  const row = outbox.find((o) => o.type === 'channel.send')
  return row ? (JSON.parse(row.payloadJson) as Record<string, unknown>) : undefined
}

describe('avisos sobre um horário (DEC-304)', () => {
  it('lê o botão do aviso e recusa outros', () => {
    expect(parseNoticeButtonId(noticeButtonId('ntc_1', 'agenda'))).toEqual({
      noticeId: 'ntc_1',
      action: 'agenda',
    })
    expect(parseNoticeButtonId('notice:ntc_1:talk')).toEqual({ noticeId: 'ntc_1', action: 'talk' })
    expect(parseNoticeButtonId('rsvp:apt_1:yes')).toBeNull()
    expect(parseNoticeButtonId('Abrir agenda')).toBeNull()
  })

  it('dentro da janela, mesmo com a conversa encerrada, sai mensagem com o botão «Abrir agenda»', () => {
    const t = boot()
    try {
      t.closeConversation()
      const r = t.notice('reschedule_request')
      expect(r).toMatchObject({ status: 'sent', channel: 'text' })
      expect(t.lastOutbound().body).toContain('A Clínica Aurora precisa remarcar o seu horário')
      expect(t.lastOutbound().author).toBe('system:appointment-notice')
      const payload = sendPayload(r.outbox as never)
      expect(payload?.kind).toBe('interactive')
      expect(JSON.stringify(payload)).toContain(noticeButtonId((r as { noticeId: string }).noticeId, 'agenda'))
    } finally {
      t.closeDb()
    }
  })

  it('fora da janela sai o modelo, com o payload do botão, e a conversa encerrada não reabre', () => {
    const t = boot()
    try {
      t.closeConversation()
      t.clock.advance(25 * H)
      const r = t.notice('talk')
      expect(r).toMatchObject({ status: 'sent', channel: 'template' })
      const payload = sendPayload(r.outbox as never)
      expect(payload?.templateName).toBe('tredane_falar_sobre_horario')
      expect(payload?.templateQuickReplies).toEqual([
        noticeButtonId((r as { noticeId: string }).noticeId, 'talk'),
      ])
      // Modelo não reabre nem arma o fecho por inatividade (que sairia fora da janela).
      expect(t.conv()).toMatchObject({ status: 'closed', assignee: null, idle: null })
    } finally {
      t.closeDb()
    }
  })

  it('a resposta da cliente passa a conversa a quem avisou e pausa a IA, sem frase automática', () => {
    const t = boot()
    try {
      t.closeConversation()
      t.clock.advance(25 * H)
      t.notice('reschedule_request', ATTENDANT)
      t.clock.advance(H)
      const before = t.lastOutbound().body
      t.inbound('Posso na sexta?')
      expect(t.conv()).toMatchObject({ status: 'open', assignee: ATTENDANT })
      expect(t.conv().paused).not.toBeNull()
      expect(t.lastOutbound().body).toBe(before)
      const view = latestAppointmentNotices(t.db, TENANT, ['apt_n']).get('apt_n')
      expect(view?.answeredAt).toBe(t.clock.nowMs())
      expect(view?.channel).toBe('template')
    } finally {
      t.closeDb()
    }
  })

  it('numa conversa encerrada, o responsável que ficou do encerramento não fica com a resposta', () => {
    // Encerrar mantém o responsável registado; ninguém está a atender, então a
    // resposta passa a quem avisou (como a folha promete), por qualquer motivo.
    for (const kind of ['reschedule_request', 'talk'] as const) {
      const t = boot()
      try {
        t.closeConversation(OTHER)
        t.clock.advance(25 * H)
        t.notice(kind, ATTENDANT)
        t.clock.advance(H)
        t.inbound('Pode ser')
        expect(t.conv()).toMatchObject({ status: 'open', assignee: ATTENDANT })
      } finally {
        t.closeDb()
      }
    }
  })

  it('com a conversa aberta e outra pessoa a atender, a resposta fica com ela', () => {
    const t = boot()
    try {
      t.assignOpen(OTHER)
      t.notice('talk', ATTENDANT)
      t.clock.advance(H)
      t.inbound('Oi, diga')
      expect(t.conv()).toMatchObject({ status: 'open', assignee: OTHER })
      expect(t.conv().paused).not.toBeNull()
    } finally {
      t.closeDb()
    }
  })

  it('não repete o mesmo motivo em 24 h; outro motivo pode sair', () => {
    const t = boot()
    try {
      t.notice('reschedule_request')
      t.clock.advance(H)
      expect(() => t.notice('reschedule_request')).toThrow(expect.objectContaining({ code: 'notice_too_soon' }))
      expect(t.notice('talk').status).toBe('sent')
      t.clock.advance(24 * H)
      expect(t.notice('reschedule_request').status).toBe('sent')
    } finally {
      t.closeDb()
    }
  })

  it('recusa horário passado e contato que pediu para parar', () => {
    const t = boot()
    try {
      t.db.run(
        `UPDATE conversations SET stop_requested_at = ? WHERE tenant_id = ? AND id = ?`,
        t.clock.nowMs(),
        TENANT,
        t.conversationId,
      )
      expect(() => t.notice('talk')).toThrow(expect.objectContaining({ code: 'contact_stopped' }))
      t.clock.set(sp(15, 10))
      expect(() => t.notice('talk')).toThrow(expect.objectContaining({ code: 'notice_not_applicable' }))
    } finally {
      t.closeDb()
    }
  })

  it('a mensagem da equipe numa conversa encerrada reabre-a com quem escreveu', () => {
    const t = boot()
    try {
      t.closeConversation()
      sendOutboundMessageOp(
        t.db,
        workerCaller(TENANT, ATTENDANT),
        {
          conversationId: t.conversationId,
          body: 'Olá, tudo bem?',
          clientRequestId: 'staff-reopen-1',
          authorClerkUserId: ATTENDANT,
          authorDisplayName: 'Bia',
        },
        t.clock,
      )
      expect(t.conv()).toMatchObject({ status: 'open', assignee: ATTENDANT })
    } finally {
      t.closeDb()
    }
  })

  it('fora da janela, sem o modelo aprovado na Meta, o servidor recusa e nada sai (DEC-310)', () => {
    const t = boot()
    try {
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      t.clock.advance(25 * H)
      const before = t.lastOutbound()
      expect(t.notice('talk')).toMatchObject({ status: 'no_template' })
      expect(t.lastOutbound()).toEqual(before)
      // Pausado ou rejeitado também não conta.
      applyMetaTemplateStatusEvent(
        t.db,
        TENANT,
        { name: 'tredane_falar_sobre_horario', language: 'pt_BR', status: 'PAUSED' },
        t.clock,
      )
      expect(t.notice('talk')).toMatchObject({ status: 'no_template' })
      applyMetaTemplateStatusEvent(
        t.db,
        TENANT,
        { name: 'tredane_falar_sobre_horario', language: 'pt_BR', status: 'APPROVED' },
        t.clock,
      )
      expect(t.notice('talk')).toMatchObject({ status: 'sent', channel: 'template' })
    } finally {
      t.closeDb()
    }
  })

  it('dentro da janela nada muda: sai a mensagem mesmo sem modelo aprovado (DEC-310)', () => {
    const t = boot()
    try {
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(t.notice('talk')).toMatchObject({ status: 'sent', channel: 'text' })
    } finally {
      t.closeDb()
    }
  })

  it('cancelamento fora da janela: modelo só quando a equipe agiu pelo painel', () => {
    const t = boot()
    try {
      t.clock.advance(25 * H)
      const input = {
        appointmentId: 'apt_n',
        kind: 'cancelled' as const,
        clientRequestId: 'cancel.notice:apt_n',
        actorClerkUserId: OWNER,
        actorDisplayName: 'Paula',
        clinicName: 'Clínica Aurora',
        inWindowBody: 'Cancelado: Atendimento · domingo.',
      }
      expect(deliverAppointmentNotice(t.db, TENANT, { ...input, allowTemplate: false }, t.clock).status).toBe(
        'window_closed',
      )
      const r = deliverAppointmentNotice(t.db, TENANT, { ...input, allowTemplate: true }, t.clock)
      expect(r.status).toBe('sent')
      expect(sendPayload(r.outbox)?.templateName).toBe('tredane_cancelamento_clinica')
    } finally {
      t.closeDb()
    }
  })
})
