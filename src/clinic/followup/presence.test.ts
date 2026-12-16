/**
 * DEC-234 / REQ-121 — confirmação de presença por WhatsApp.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { ingestContactMessage, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import { SYNTHETIC_WHATSAPP_TEMPLATES, seedSyntheticWhatsappTemplates } from '../whatsapp/templates'
import { loadPresenceView, planPresenceAsk } from '../scheduling/presence-plan'
import { WHATSAPP_PRE_APPROVED } from '../whatsapp/render'

const PRESENCE_TEMPLATE_NAME = WHATSAPP_PRE_APPROVED.confirmar_presenca!
import {
  handlePresenceButtonClick,
  nextPresenceWakeAt,
  parsePresenceButtonId,
  presenceButtonId,
  setPresenceByTeamOp,
  sweepPresence,
  syncPresencePlans,
  updatePresenceSettingsOp,
} from './presence'

const TENANT = 'clinic-demo-a'
const TZ = 'America/Sao_Paulo'
/** Hora de São Paulo (UTC−3) → instante UTC. Dezembro de 2026: 7 = segunda … 11 = sexta. */
const sp = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour + 3, minute)

const plan = (startsAt: number, bookedAt: number, over: Partial<Parameters<typeof planPresenceAsk>[0]> = {}) =>
  planPresenceAsk({
    startsAt,
    bookedAt,
    cancelWindowMinutes: 24 * 60,
    responseMinutes: 24 * 60,
    timezone: TZ,
    ...over,
  })

describe('regra de envio (planPresenceAsk)', () => {
  const friday14 = sp(11, 14)

  it('marcado com muita antecedência: pergunta 48 h antes, prazo 24 h antes', () => {
    const p = plan(friday14, sp(1, 10))
    expect(p.deadlineAt).toBe(sp(10, 14))
    expect(p.askAt).toBe(sp(9, 14))
  })

  it('marcado terça 18:00: espera 24 h e pergunta quarta 18:00', () => {
    expect(plan(friday14, sp(8, 18)).askAt).toBe(sp(9, 18))
  })

  it('marcado quarta 16:00: não sobram 4 h antes do prazo, não pergunta', () => {
    expect(plan(friday14, sp(9, 16))).toMatchObject({ askAt: null, skipReason: 'recent' })
  })

  it('marcado dentro do prazo de cancelar: não pergunta', () => {
    expect(plan(friday14, sp(10, 20))).toMatchObject({ askAt: null, skipReason: 'recent' })
  })

  it('o prazo de cancelar vem da janela do sinal: 48 h → pergunta 72 h antes', () => {
    const p = plan(friday14, sp(1, 10), { cancelWindowMinutes: 48 * 60 })
    expect(p.deadlineAt).toBe(sp(9, 14))
    expect(p.askAt).toBe(sp(8, 14))
  })

  it('só envia entre 8h e 20h: horário às 06:00 pergunta às 08:00', () => {
    expect(plan(sp(11, 6), sp(1, 10)).askAt).toBe(sp(9, 8))
  })

  it('envio à noite passa para as 8h seguintes quando ainda cabe', () => {
    expect(plan(sp(11, 22), sp(1, 10)).askAt).toBe(sp(10, 8))
  })

  it('envio à noite que não cabe de manhã é antecipado para antes das 20h', () => {
    // Resposta de 12 h: envio pedido qui 21:00, limite sex 05:00 → antecipa para qui 19:59.
    const p = plan(sp(12, 9), sp(1, 10), { responseMinutes: 12 * 60 })
    expect(p.askAt).toBe(sp(10, 19, 59))
  })
})

function boot(nowMs: number) {
  const clock = createControllableClock(nowMs)
  const { db, close } = bootClinicDb({ clock })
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
  const owner = workerCaller(TENANT, 'user_synth_owner_a')
  const ingested = ingestContactMessage(
    db,
    owner,
    { providerEventKey: 'wa:rsvp:1', channel: 'whatsapp', address: '5511987001777', body: 'oi' },
    clock,
  )
  const conversationId = ingested.conversation!.id
  const contactId = ingested.contact!.id
  const book = (id: string, startsAt: number, opts: { conversation?: boolean } = {}) => {
    db.run(
      `INSERT INTO appointments (
         id, tenant_id, service_id, professional_id, starts_at, ends_at, status,
         created_at, contact_id, conversation_id, contact_label
       ) VALUES (?, ?, 'svc_fake', 'pro_fake', ?, ?, 'confirmed', ?, ?, ?, 'Carla Mendes')`,
      id,
      TENANT,
      startsAt,
      startsAt + 60 * 60_000,
      clock.nowMs(),
      contactId,
      opts.conversation === false ? null : conversationId,
    )
  }
  const state = (id: string) =>
    db.get<{ s: string | null; r: string | null }>(
      `SELECT presence_state AS s, presence_skip_reason AS r FROM appointments WHERE id = ?`,
      id,
    )!
  const lastOutbound = () =>
    db.get<{ body: string }>(
      `SELECT body FROM messages WHERE tenant_id = ? AND direction = 'outbound'
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      TENANT,
    )?.body ?? null
  return { clock, db, close, owner, conversationId, book, state, lastOutbound }
}

describe('confirmação de presença (DEC-234)', () => {
  it('parseia os botões da mensagem e os do modelo aprovado', () => {
    expect(parsePresenceButtonId(presenceButtonId('apt_1', 'yes'))).toEqual({
      appointmentId: 'apt_1',
      action: 'yes',
    })
    expect(parsePresenceButtonId('Confirmo presença')).toEqual({ appointmentId: null, action: 'yes' })
    expect(parsePresenceButtonId('Remarcar ou cancelar')).toEqual({
      appointmentId: null,
      action: 'change',
    })
    expect(parsePresenceButtonId('fu:post:apt_1:end')).toBeNull()
  })

  it('DEC-311: com uma v2 que muda os botões, reconhece os textos das duas versões pela posição', () => {
    const entry = SYNTHETIC_WHATSAPP_TEMPLATES.find((t) => t.name === PRESENCE_TEMPLATE_NAME)!
    const original = { ...entry }
    try {
      Object.assign(entry, {
        version: 2,
        quickReplies: ['Vou sim', 'Preciso mudar'],
        previousVersions: [
          {
            version: 1,
            bodyPreview: original.bodyPreview,
            paramKeys: original.paramKeys,
            quickReplies: original.quickReplies,
          },
        ],
      })
      expect(parsePresenceButtonId('Vou sim')).toEqual({ appointmentId: null, action: 'yes' })
      expect(parsePresenceButtonId('Preciso mudar')).toEqual({ appointmentId: null, action: 'change' })
      expect(parsePresenceButtonId('Confirmo presença')).toEqual({ appointmentId: null, action: 'yes' })
      expect(parsePresenceButtonId('Remarcar ou cancelar')).toEqual({
        appointmentId: null,
        action: 'change',
      })
      // O payload vale seja qual for o texto.
      expect(parsePresenceButtonId(presenceButtonId('apt_9', 'change'))).toEqual({
        appointmentId: 'apt_9',
        action: 'change',
      })
    } finally {
      for (const k of Object.keys(entry)) delete (entry as Record<string, unknown>)[k]
      Object.assign(entry, original)
    }
  })

  it('desligada por defeito: nada é enviado e a marcação fica «não perguntamos»', () => {
    const t = boot(sp(1, 10))
    try {
      t.book('apt_off', sp(11, 14))
      t.clock.set(sp(9, 14))
      const swept = sweepPresence(t.db, TENANT, t.clock, { clinicName: 'Clínica Aurora' })
      expect(swept.outbox).toEqual([])
      expect(t.state('apt_off')).toEqual({ s: 'skipped', r: 'disabled' })
      expect(nextPresenceWakeAt(t.db, TENANT, t.clock.nowMs())).toBeNull()
    } finally {
      t.close()
    }
  })

  it('agenda o envio, envia pelo modelo fora da janela e marca «sem resposta» no prazo', () => {
    const t = boot(sp(1, 10))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.book('apt_a', sp(11, 14))
      expect(syncPresencePlans(t.db, TENANT, t.clock)).toEqual(['apt_a'])
      expect(syncPresencePlans(t.db, TENANT, t.clock)).toEqual([])
      expect(nextPresenceWakeAt(t.db, TENANT, t.clock.nowMs())).toBe(sp(9, 14))

      // Antes da hora: nada sai.
      t.clock.set(sp(9, 13))
      expect(sweepPresence(t.db, TENANT, t.clock, { clinicName: 'Clínica Aurora' }).changed).toEqual([])
      expect(t.state('apt_a').s).toBe('scheduled')

      // Na hora (janela de 24 h fechada → modelo aprovado).
      t.clock.set(sp(9, 14))
      const swept = sweepPresence(t.db, TENANT, t.clock, { clinicName: 'Clínica Aurora' })
      expect(swept.changed).toEqual(['apt_a'])
      expect(swept.outbox.length).toBeGreaterThan(0)
      expect(t.state('apt_a').s).toBe('asked')
      expect(t.lastOutbound()).toContain('Você confirma presença?')
      expect(t.lastOutbound()).toContain('quinta 10/12 às 14:00')
      // DEC-311: o modelo leva o payload de cada botão, para o clique não depender do texto.
      const quickReplies = swept.outbox
        .map((o) => JSON.parse(o.payloadJson) as { templateQuickReplies?: unknown })
        .find((p) => p.templateQuickReplies != null)?.templateQuickReplies
      expect(quickReplies).toEqual([
        presenceButtonId('apt_a', 'yes'),
        presenceButtonId('apt_a', 'change'),
      ])
      expect(nextPresenceWakeAt(t.db, TENANT, t.clock.nowMs())).toBe(sp(10, 14))

      // Repetir o alarme não reenvia.
      expect(sweepPresence(t.db, TENANT, t.clock, { clinicName: 'Clínica Aurora' }).outbox).toEqual([])

      // Prazo passou: sem resposta; o horário continua confirmado.
      t.clock.set(sp(10, 14))
      expect(sweepPresence(t.db, TENANT, t.clock, { clinicName: null }).changed).toEqual(['apt_a'])
      expect(t.state('apt_a').s).toBe('no_reply')
      expect(
        t.db.get<{ status: string }>(`SELECT status FROM appointments WHERE id = 'apt_a'`)?.status,
      ).toBe('confirmed')
    } finally {
      t.close()
    }
  })

  it('dentro da janela de 24 h envia botões; «Confirmo presença» só regista a resposta', () => {
    const t = boot(sp(9, 13))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      // Marcado há mais de 24 h (created_at recuado), cliente falou há 1 h.
      t.book('apt_b', sp(11, 14))
      t.db.run(`UPDATE appointments SET created_at = ? WHERE id = 'apt_b'`, sp(1, 10))
      t.clock.set(sp(9, 14))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: 'Clínica Aurora' })
      expect(t.state('apt_b').s).toBe('asked')
      expect(t.lastOutbound()).toContain('Oi, Carla! Seu horário na Clínica Aurora está chegando.')

      const before = t.db.get<{ starts_at: number; status: string; version: number | null }>(
        `SELECT starts_at, status, version FROM appointments WHERE id = 'apt_b'`,
      )
      // A cliente responde depois da pergunta: mensagens com a mesma hora não têm ordem fixa.
      t.clock.set(sp(9, 15))
      const click = handlePresenceButtonClick(
        t.db,
        {
          tenantId: TENANT,
          conversationId: t.conversationId,
          buttonId: presenceButtonId('apt_b', 'yes'),
          providerEventKey: 'wa:rsvp:click1',
        },
        t.clock,
      )
      expect(click).toMatchObject({ handled: true, action: 'confirmed', appointmentId: 'apt_b' })
      expect(t.lastOutbound()).toBe('Presença confirmada. Até sexta 11/12 às 14:00, Carla!')
      expect(
        t.db.get(`SELECT starts_at, status, version FROM appointments WHERE id = 'apt_b'`),
      ).toEqual(before)
      expect(loadPresenceView(t.db, TENANT, 'apt_b')).toMatchObject({
        state: 'confirmed',
        confirmedBy: 'client',
      })

      // O prazo passa: quem confirmou não vira «sem resposta».
      t.clock.set(sp(10, 15))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: null })
      expect(t.state('apt_b').s).toBe('confirmed')
    } finally {
      t.close()
    }
  })

  it('botão do modelo (sem id) resolve o compromisso pela conversa; «Remarcar ou cancelar» não altera nada', () => {
    const t = boot(sp(1, 10))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.book('apt_c', sp(11, 14))
      t.clock.set(sp(9, 14))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: null })

      const change = handlePresenceButtonClick(
        t.db,
        { tenantId: TENANT, conversationId: t.conversationId, buttonId: 'Remarcar ou cancelar' },
        t.clock,
      )
      expect(change).toMatchObject({ handled: true, action: 'change', appointmentId: 'apt_c' })
      expect(t.state('apt_c').s).toBe('asked')

      const yes = handlePresenceButtonClick(
        t.db,
        { tenantId: TENANT, conversationId: t.conversationId, buttonId: 'Confirmo presença' },
        t.clock,
      )
      expect(yes).toMatchObject({ handled: true, action: 'confirmed', appointmentId: 'apt_c' })
      expect(t.state('apt_c').s).toBe('confirmed')
    } finally {
      t.close()
    }
  })

  it('compromisso cancelado: o clique não confirma e devolve o link da página', () => {
    const t = boot(sp(1, 10))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.book('apt_d', sp(11, 14))
      t.clock.set(sp(9, 14))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: null })
      t.db.run(`UPDATE appointments SET status = 'cancelled' WHERE id = 'apt_d'`)
      const click = handlePresenceButtonClick(
        t.db,
        {
          tenantId: TENANT,
          conversationId: t.conversationId,
          buttonId: presenceButtonId('apt_d', 'yes'),
        },
        t.clock,
      )
      expect(click).toMatchObject({ handled: true, action: 'change', appointmentId: null })
      expect(t.state('apt_d').s).toBe('asked')
    } finally {
      t.close()
    }
  })

  it('marcação recente e marcação sem conversa não recebem pergunta', () => {
    const t = boot(sp(9, 16))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.book('apt_recent', sp(11, 14))
      t.book('apt_noconv', sp(20, 14), { conversation: false })
      syncPresencePlans(t.db, TENANT, t.clock)
      expect(t.state('apt_recent')).toEqual({ s: 'skipped', r: 'recent' })
      expect(t.state('apt_noconv')).toEqual({ s: 'skipped', r: 'no_conversation' })
    } finally {
      t.close()
    }
  })

  it('DEC-114: conversa com stop_requested_at não agenda nem envia pergunta de presença', () => {
    const t = boot(sp(1, 10))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.db.run(
        `UPDATE conversations SET stop_requested_at = ? WHERE tenant_id = ? AND id = ?`,
        t.clock.nowMs(),
        TENANT,
        t.conversationId,
      )
      t.book('apt_stop', sp(11, 14))
      expect(syncPresencePlans(t.db, TENANT, t.clock)).toEqual(['apt_stop'])
      expect(t.state('apt_stop')).toEqual({ s: 'skipped', r: 'stop_requested' })
      t.clock.set(sp(9, 14))
      const swept = sweepPresence(t.db, TENANT, t.clock, { clinicName: 'Clínica Aurora' })
      expect(swept.outbox).toEqual([])
      expect(t.lastOutbound()).toBeNull()
    } finally {
      t.close()
    }
  })

  it('remarcar refaz o plano e apaga a resposta anterior', () => {
    const t = boot(sp(1, 10))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.book('apt_e', sp(11, 14))
      t.clock.set(sp(9, 14))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: null })
      handlePresenceButtonClick(
        t.db,
        { tenantId: TENANT, conversationId: t.conversationId, buttonId: 'Confirmo presença' },
        t.clock,
      )
      expect(t.state('apt_e').s).toBe('confirmed')

      // Remarcada para a sexta seguinte.
      t.db.run(
        `UPDATE appointments SET starts_at = ?, ends_at = ?, updated_at = ? WHERE id = 'apt_e'`,
        sp(18, 14),
        sp(18, 15),
        t.clock.nowMs(),
      )
      expect(loadPresenceView(t.db, TENANT, 'apt_e')).toBeNull()
      expect(syncPresencePlans(t.db, TENANT, t.clock)).toEqual(['apt_e'])
      expect(loadPresenceView(t.db, TENANT, 'apt_e')).toMatchObject({
        state: 'scheduled',
        askAt: sp(16, 14),
        deadlineAt: sp(17, 14),
        answeredAt: null,
      })
    } finally {
      t.close()
    }
  })

  it('equipe: «confirmou por outro meio» e «perguntar de novo» depois do prazo', () => {
    const t = boot(sp(1, 10))
    try {
      updatePresenceSettingsOp(t.db, t.owner, { enabled: true }, t.clock)
      t.book('apt_f', sp(11, 14))
      t.clock.set(sp(9, 14))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: null })
      t.clock.set(sp(10, 15))
      sweepPresence(t.db, TENANT, t.clock, { clinicName: null })
      expect(t.state('apt_f').s).toBe('no_reply')

      const again = setPresenceByTeamOp(
        t.db,
        t.owner,
        { appointmentId: 'apt_f', action: 'reask' },
        t.clock,
        { clinicName: 'Clínica Aurora' },
      )
      // Depois do prazo a resposta vale até ao início; a mensagem não promete o sinal.
      expect(again.presence).toMatchObject({ state: 'asked', deadlineAt: sp(11, 14) })
      // O modelo não pode omitir a frase do prazo: diz a hora do início, que é até quando a
      // resposta vale, e nunca um prazo vago.
      expect(t.lastOutbound()).not.toContain('o quanto antes')
      expect(t.lastOutbound()).toContain('Clínica Aurora')
      expect(t.lastOutbound()).toMatch(/faça isso até \S/)

      const confirmed = setPresenceByTeamOp(
        t.db,
        t.owner,
        { appointmentId: 'apt_f', action: 'confirm' },
        t.clock,
      )
      expect(confirmed.presence).toMatchObject({ state: 'confirmed', confirmedBy: 'team' })
    } finally {
      t.close()
    }
  })

  it('recusa tempo para responder fora de 12/24/48 h', () => {
    const t = boot(sp(1, 10))
    try {
      expect(() =>
        updatePresenceSettingsOp(t.db, t.owner, { responseMinutes: 90 }, t.clock),
      ).toThrow(/12 h, 24 h ou 48 h/)
      expect(
        updatePresenceSettingsOp(t.db, t.owner, { responseMinutes: 48 * 60 }, t.clock),
      ).toMatchObject({ enabled: false, responseMinutes: 48 * 60, cancelWindowMinutes: 24 * 60 })
    } finally {
      t.close()
    }
  })
})
