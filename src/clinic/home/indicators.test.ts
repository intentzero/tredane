import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { AI_ACTOR_ID } from '../ai-actor'
import { workerCaller } from '../envelopes'
import { newId } from '../ids'
import { ingestContactMessage } from '../operations'
import { clinicDayBounds } from '../scheduling/timezone'
import { bootClinicDb } from '../test-db'
import { HOME_TREND_WINDOWS, withoutIndicatorMoney } from './indicators'
import { homeSummaryOp } from './summary'

const TZ = 'America/Sao_Paulo'
const H = 60 * 60_000
const DAY = 24 * H

describe('indicadores do Início (DEC-286)', () => {
  it('conta comparências, faltas e faturamento estimado em janelas de sete dias que terminam hoje', () => {
    // Sexta, 11/12/2026, 10:00 em São Paulo. A janela atual vai de 05/12 a 11/12.
    const today = clinicDayBounds(TZ, '2026-12-11').dayStartsAt
    const clock = createControllableClock(today + 10 * H)
    const { db, close } = bootClinicDb({ clock })
    try {
      const tenantId = 'clinic-demo-home-ind'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = clock.nowMs()

      const empty = homeSummaryOp(db, caller, clock).indicators
      expect(empty.windows).toHaveLength(HOME_TREND_WINDOWS)
      expect(empty.windows.at(-1)!.startsOn).toBe('2026-12-05')
      expect(empty.windows[0]!.startsOn).toBe('2026-10-17')
      expect(empty.baselineReady).toBe(false)
      expect(empty.assistantDaily.map((d) => d.date)).toEqual([
        '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11',
      ])

      const service = (id: string, priceCents: number | null) =>
        db.run(
          `INSERT INTO services (id, tenant_id, name, duration_minutes, price_cents, created_at, updated_at)
           VALUES (?, ?, ?, 60, ?, ?, ?)`,
          id, tenantId, id, priceCents, now, now,
        )
      service('svc_preco', 15000)
      service('svc_sem_preco', null)
      service('svc_zonas', 99900)

      const appt = (startsAt: number, serviceId: string, attendance: string | null, status = 'confirmed') => {
        const id = newId('apt')
        db.run(
          `INSERT INTO appointments (id, tenant_id, service_id, professional_id,
             starts_at, ends_at, status, created_at, attendance)
           VALUES (?, ?, ?, 'pro', ?, ?, ?, ?, ?)`,
          id, tenantId, serviceId, startsAt, startsAt + H, status, now, attendance,
        )
        return id
      }
      // Janela atual.
      appt(today - 2 * DAY + 9 * H, 'svc_preco', 'arrived')
      appt(today - DAY + 9 * H, 'svc_sem_preco', 'arrived')
      const zoned = appt(today - DAY + 11 * H, 'svc_zonas', 'arrived')
      for (const cents of [4000, 6000]) {
        db.run(
          `INSERT INTO visit_zone_snapshots (id, tenant_id, owner_kind, owner_id, name, duration_minutes, price_cents, sort_order)
           VALUES (?, ?, 'appointment', ?, 'Zona', 30, ?, 0)`,
          newId('vzs'), tenantId, zoned, cents,
        )
      }
      appt(today - 3 * DAY + 9 * H, 'svc_preco', 'no_show')
      appt(today - 4 * DAY + 9 * H, 'svc_preco', null) // terminou sem registro
      appt(today + 12 * H, 'svc_preco', null) // ainda não aconteceu: não conta
      appt(today - DAY + 15 * H, 'svc_preco', 'arrived', 'cancelled') // cancelada: não conta
      // Janela anterior (28/11 a 04/12) e a primeira de todas (17/10).
      appt(today - 8 * DAY + 9 * H, 'svc_preco', 'arrived')
      appt(clinicDayBounds(TZ, '2026-10-17').dayStartsAt + 9 * H, 'svc_preco', 'no_show')
      // Fora das oito janelas.
      appt(clinicDayBounds(TZ, '2026-10-16').dayStartsAt + 9 * H, 'svc_preco', 'arrived')

      const charge = (status: string, cents: number, paidAt: number) =>
        db.run(
          `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference,
             amount_cents, status, expires_at, paid_at, created_at, updated_at)
           VALUES (?, ?, 'acc', 'woovi', ?, ?, ?, NULL, ?, ?, ?)`,
          newId('pix'), tenantId, newId('ref'), cents, status, paidAt, now, now,
        )
      charge('paid', 5000, today - DAY)
      charge('paid', 3000, today - 9 * DAY)
      charge('refunded', 9000, today - DAY)

      ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'wa:evt:ind-1', channel: 'whatsapp', address: '5511999990301', displayName: 'Cliente Fictícia', body: 'Oi' },
        clock,
      )
      const conv = db.get<{ id: string }>(`SELECT id FROM conversations WHERE tenant_id = ?`, tenantId)!
      const aiMsg = (at: number) =>
        db.run(
          `INSERT INTO messages (id, tenant_id, conversation_id, direction, body,
             delivery_state, author_clerk_user_id, created_at)
           VALUES (?, ?, ?, 'outbound', 'Olá', 'accepted', ?, ?)`,
          newId('msg'), tenantId, conv.id, AI_ACTOR_ID, at,
        )
      aiMsg(now - H)
      aiMsg(today - 2 * DAY + 9 * H)

      const ind = homeSummaryOp(db, caller, clock).indicators
      expect(ind.windows.at(-1)).toEqual({
        startsOn: '2026-12-05',
        arrived: 3,
        noShows: 1,
        unrecorded: 1,
        revenueCents: 25000, // 150,00 do serviço + 40,00 + 60,00 das variantes
        arrivedWithoutPrice: 1,
        signalsPaidCents: 5000,
        occupancyPct: null, // sem expediente gravado (DEC-326 (6)(iv))
        arrivedCharged: 0,
      })
      expect(ind.windows.at(-2)).toMatchObject({ arrived: 1, noShows: 0, revenueCents: 15000, signalsPaidCents: 3000 })
      expect(ind.windows[0]).toMatchObject({ arrived: 0, noShows: 1 })
      expect(ind.windows.reduce((n, w) => n + w.arrived, 0)).toBe(4)
      expect(ind.baselineReady).toBe(true)
      expect(ind.assistantDaily.map((d) => d.conversationsAnswered)).toEqual([0, 0, 0, 0, 1, 0, 1])

      const redacted = withoutIndicatorMoney(ind)
      expect(redacted.windows.at(-1)).toMatchObject({
        arrived: 3,
        noShows: 1,
        revenueCents: null,
        arrivedWithoutPrice: null,
        signalsPaidCents: null,
      })
    } finally {
      close()
    }
  })
})
