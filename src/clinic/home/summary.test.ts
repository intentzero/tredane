import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { AI_ACTOR_ID } from '../ai-actor'
import { workerCaller } from '../envelopes'
import { newId } from '../ids'
import { ingestContactMessage } from '../operations'
import { clinicDayBounds } from '../scheduling/timezone'
import { bootClinicDb } from '../test-db'
import { homeSummaryOp, WEB_BOOKED_AUDIT_ACTION, withoutHomeMoney } from './summary'

const TZ = 'America/Sao_Paulo'

/**
 * Caminhos de campos `…Cents` com valor, fora da fila `needsYou`. Para a equipe tem de ser
 * vazio (DEC-286, DEC-326 (3), DEC-338 (1)).
 */
function moneyLeaks(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => moneyLeaks(v, `${path}[${i}]`))
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, v]) => {
    const at = path ? `${path}.${key}` : key
    if (at === 'needsYou') return []
    if (key.endsWith('Cents') && v !== null) return [at]
    return moneyLeaks(v, at)
  })
}
const H = 3_600_000

/** TEL-14 / DEC-240: cada número do Início vem de um registo identificável. */
describe('resumo do Início', () => {
  it('conta só o que é de hoje e da semana corrente no fuso da clínica', () => {
    // Sexta, 11/12/2026, 10:00 em São Paulo; a semana começa na segunda 07/12.
    const friday = clinicDayBounds(TZ, '2026-12-11').dayStartsAt
    const clock = createControllableClock(friday + 10 * H)
    const { db, close } = bootClinicDb({ clock })
    try {
      const tenantId = 'clinic-demo-home-a'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = clock.nowMs()
      const monday = clinicDayBounds(TZ, '2026-12-07').dayStartsAt
      const lastSunday = clinicDayBounds(TZ, '2026-12-06').dayStartsAt

      const empty = homeSummaryOp(db, caller, clock)
      expect(empty.today).toBe('2026-12-11')
      expect(empty.weekStart).toBe('2026-12-07')
      expect(empty.needsYou).toEqual({
        pendingPix: 0,
        nextPix: null,
        presenceAwaiting: 0,
        nextPresence: null,
        queue: [],
        total: 0,
        nonConversationTotal: 0,
        needsPersonCount: 0,
      })
      expect(empty.assistantToday.handlingNow).toBeNull() // IA desligada
      expect(empty.clinic).toEqual({
        whatsapp: 'disconnected',
        pix: 'disconnected',
        presenceAskEnabled: false,
      })

      const ingest = (key: string, waId: string) =>
        ingestContactMessage(
          db,
          caller,
          { providerEventKey: key, channel: 'whatsapp', address: waId, displayName: 'Cliente Fictícia', body: 'Oi' },
          clock,
        )
      ingest('wa:evt:home-1', '5511999990101')
      ingest('wa:evt:home-2', '5511999990102')
      const convs = db.all<{ id: string }>(
        `SELECT id FROM conversations WHERE tenant_id = ? ORDER BY id`,
        tenantId,
      )
      expect(convs).toHaveLength(2)

      const aiMsg = (conversationId: string, at: number, author = AI_ACTOR_ID) =>
        db.run(
          `INSERT INTO messages (id, tenant_id, conversation_id, direction, body,
             delivery_state, author_clerk_user_id, created_at)
           VALUES (?, ?, ?, 'outbound', 'Olá', 'accepted', ?, ?)`,
          newId('msg'),
          tenantId,
          conversationId,
          author,
          at,
        )
      aiMsg(convs[0]!.id, now - H)
      aiMsg(convs[0]!.id, now - 2 * H) // mesma conversa conta uma vez
      aiMsg(convs[1]!.id, now - 12 * H) // ontem: não conta
      aiMsg(convs[1]!.id, now - H, 'user_synth_owner_a') // pessoa da equipe: não conta

      const audit = (action: string, at: number) =>
        db.run(
          `INSERT INTO operational_audit (id, tenant_id, actor, action, object_type, object_id, occurred_at)
           VALUES (?, ?, 'contact:web', ?, 'appointment', ?, ?)`,
          newId('aud'),
          tenantId,
          action,
          newId('apt'),
          at,
        )
      audit(WEB_BOOKED_AUDIT_ACTION, now - H)
      audit(WEB_BOOKED_AUDIT_ACTION, now - 20 * H) // ontem
      audit('appointment.ai_booked', now - H)

      const charge = (
        status: string,
        cents: number,
        fields: { paidAt?: number; expiresAt?: number },
      ) =>
        db.run(
          `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference,
             amount_cents, status, expires_at, paid_at, created_at, updated_at)
           VALUES (?, ?, 'acc', 'woovi', ?, ?, ?, ?, ?, ?, ?)`,
          newId('pix'),
          tenantId,
          newId('ref'),
          cents,
          status,
          fields.expiresAt ?? null,
          fields.paidAt ?? null,
          now,
          now,
        )
      charge('awaiting_payment', 5000, { expiresAt: now + 2 * H })
      charge('awaiting_payment', 4000, { expiresAt: now + H }) // vence primeiro
      charge('awaiting_payment', 5000, { expiresAt: now - H }) // vencido
      charge('paid', 5000, { paidAt: monday + 9 * H })
      charge('paid', 7000, { paidAt: now - H })
      charge('paid', 9000, { paidAt: lastSunday + 9 * H }) // semana passada
      charge('refunded', 5000, { paidAt: now - H })

      const appt = (startsAt: number, extra: { attendance?: string; presence?: string }) =>
        db.run(
          `INSERT INTO appointments (id, tenant_id, service_id, professional_id,
             starts_at, ends_at, status, created_at, attendance, presence_state)
           VALUES (?, ?, 'svc', 'pro', ?, ?, 'confirmed', ?, ?, ?)`,
          newId('apt'),
          tenantId,
          startsAt,
          startsAt + H,
          now,
          extra.attendance ?? null,
          extra.presence ?? null,
        )
      appt(monday + 10 * H, { attendance: 'no_show' })
      appt(lastSunday + 10 * H, { attendance: 'no_show' }) // semana passada
      appt(monday + 11 * H, { attendance: 'arrived' })
      appt(now + 24 * H, { presence: 'asked' })
      db.run(
        `UPDATE appointments SET contact_label = 'Renata Fictícia', presence_deadline_at = ?
          WHERE tenant_id = ? AND presence_state = 'asked' AND starts_at > ?`,
        now + 8 * H,
        tenantId,
        now,
      )
      appt(now - H, { presence: 'asked' }) // já começou
      appt(now + 48 * H, { presence: 'confirmed' })

      db.run(`UPDATE clinic_settings SET ai_assist_enabled = 1 WHERE tenant_id = ?`, tenantId)
      // Uma das duas conversas passa à equipe: a assistente fica com a outra.
      db.run(
        `UPDATE conversations SET assignee_clerk_user_id = 'user_synth_owner_a' WHERE tenant_id = ? AND id = ?`,
        tenantId,
        convs[1]!.id,
      )

      const s = homeSummaryOp(db, caller, clock)
      expect(s.needsYou.pendingPix).toBe(2)
      expect(s.needsYou.nextPix).toEqual({
        contactLabel: 'Cliente',
        amountCents: 4000,
        startsAt: null,
        expiresAt: now + H,
      })
      expect(s.needsYou.presenceAwaiting).toBe(1)
      expect(s.needsYou.nextPresence).toEqual({
        contactLabel: 'Renata Fictícia',
        startsAt: now + 24 * H,
        deadlineAt: now + 8 * H,
      })
      expect(s.assistantToday).toEqual({
        conversationsAnswered: 1,
        webBookings: 1,
        handlingNow: 1,
      })
      expect(s.week).toEqual({ signalsPaidCount: 2, signalsPaidCents: 12000, noShows: 1 })
      // DEC-326 (3): só o que foi pago desde a meia-noite da clínica; reembolsados não contam.
      expect(s.todayPix).toEqual({ signalsPaidCount: 1, signalsPaidCents: 7000 })
      expect(withoutHomeMoney(s).todayPix).toEqual({ signalsPaidCount: null, signalsPaidCents: null })
      expect(withoutHomeMoney(s).indicators.windows.every((w) => w.revenueCents === null)).toBe(true)
      // DEC-338 (1): nenhuma soma em dinheiro chega à equipe. Vale para todo campo terminado
      // em `Cents`, incluindo um que se acrescente depois; só o Pix de cada linha da fila
      // (`needsYou`) fica, porque é a ação que a equipe faz.
      expect(s.week.signalsPaidCents).toBe(12000)
      expect(moneyLeaks(withoutHomeMoney(s))).toEqual([])
      expect(moneyLeaks(s).length).toBeGreaterThan(0)

      // DEC-271(a): uma linha por pessoa; o Pix que vence em 1 h vem primeiro.
      // DEC-372 (1): a marcação de hoje que já começou (09:00, «asked») tem a presença por marcar
      // e entra na fila, como na Agenda.
      expect(s.needsYou.total).toBe(6)
      // DEC-306: o selo do Início conta só o que não é conversa (2 Pix + 1 presença + 1 por marcar).
      expect(s.needsYou.nonConversationTotal).toBe(4)
      expect(s.needsYou.queue[0]).toMatchObject({ kind: 'pix', amountCents: 4000, expiresAt: now + H })
      expect(s.needsYou.queue.map((q) => q.kind).sort()).toEqual([
        'attendance',
        'mine',
        'pix',
        'pix',
        'presence',
        'unassigned',
      ])
      expect(s.needsYou.queue.find((q) => q.kind === 'mine')).toMatchObject({
        count: 1,
        single: { conversationId: convs[1]!.id },
      })
      expect(s.needsYou.queue.find((q) => q.kind === 'unassigned')).toMatchObject({
        conversationId: convs[0]!.id,
        needsPerson: false,
      })
      // Quem não é a dona das conversas não vê a linha «com você».
      const other = homeSummaryOp(db, workerCaller(tenantId, 'user_synth_attendant_a'), clock)
      expect(other.needsYou.queue.some((q) => q.kind === 'mine')).toBe(false)
      expect(other.needsYou.total).toBe(5)
      expect(other.needsYou.nonConversationTotal).toBe(4)

      // «Precisa de alguém» entra na fila mesmo com a última mensagem nossa (frase fixa da IA, DEC-083)
      // e com a conversa na assistente — o mesmo critério da faixa e do chip de Conversas.
      db.run(
        `UPDATE conversations SET unread_count = 0, last_message_direction = 'outbound',
                assignee_clerk_user_id = 'system:ai-autodraft', ai_reply_paused_at = ?
          WHERE tenant_id = ? AND id = ?`,
        now - H,
        tenantId,
        convs[0]!.id,
      )
      const paused = homeSummaryOp(db, caller, clock)
      expect(paused.needsYou.queue.find((q) => q.kind === 'unassigned')).toMatchObject({
        conversationId: convs[0]!.id,
        needsPerson: true,
      })
      // Sem pausa nem alerta, a conversa respondida pela assistente sai da fila.
      db.run(`UPDATE conversations SET ai_reply_paused_at = NULL WHERE tenant_id = ? AND id = ?`, tenantId, convs[0]!.id)
      const handled = homeSummaryOp(db, caller, clock)
      expect(handled.needsYou.queue.some((q) => q.kind === 'unassigned')).toBe(false)
    } finally {
      close()
    }
  })
})

describe('rótulo do contato no Início', () => {
  it('quem não tem nome aparece com o telefone mascarado, nunca o número inteiro', () => {
    const clock = createControllableClock(clinicDayBounds(TZ, '2026-12-11').dayStartsAt + 10 * H)
    const { db, close } = bootClinicDb({ clock })
    try {
      const tenantId = 'clinic-demo-home-mask'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'wa:evt:mask-1', channel: 'whatsapp', address: '5511987650239', body: 'Oi' },
        clock,
      )
      const summary = homeSummaryOp(db, caller, clock)
      const labels = summary.needsYou.queue.map((i) =>
        i.kind === 'mine' ? (i.single?.contactLabel ?? '') : i.contactLabel,
      )
      expect(labels).toEqual(['+55 11 9••••-0239'])
      for (const l of labels) expect(l).not.toMatch(/\d{5,}/)
    } finally {
      close()
    }
  })
})
