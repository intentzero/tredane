/**
 * A Agenda devolve expediente, livres e bloqueios por profissional e dia
 * (TEL-04). Fuso America/Sao_Paulo, relógio injetável.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { createBlockOp, setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../config'
import { confirmAppointmentOp, queryAgendaViewOp, zonedCivilToUtc } from './index'

const TZ = 'America/Sao_Paulo'
// Segunda 09/11/2026.
const mon = (h: number, m = 0) => zonedCivilToUtc(TZ, 2026, 11, 9, h, m)

function seed(now: number) {
  const clock = createControllableClock(now)
  const boot = bootClinicDb({ clock })
  const caller = workerCaller('clinic-demo-a', 'user_synth_owner_a')
  const pro = upsertResourceOp(boot.db, caller, { kind: 'professional', name: 'Gi' }, clock)
  const idle = upsertResourceOp(boot.db, caller, { kind: 'professional', name: 'Ana' }, clock)
  const windows = [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 17 * 60 }]
  setWeeklyWindowsOp(boot.db, caller, { resourceId: pro.id, windows }, clock)
  setWeeklyWindowsOp(boot.db, caller, { resourceId: idle.id, windows: [] }, clock)
  const svc = upsertServiceOp(
    boot.db,
    caller,
    { name: 'Limpeza', durationMinutes: 60, bufferMinutes: 0, professionalIds: [pro.id], roomRequirement: { mode: 'none' } },
    clock,
  )
  const agenda = (view: 'day' | 'week', professionalId?: string) =>
    queryAgendaViewOp(boot.db, caller, { date: '2026-11-09', view, professionalId }, clock)
  return { ...boot, clock, caller, pro, idle, svc, agenda }
}

describe('Agenda — expediente, livres e bloqueios', () => {
  it('dia: expediente, ocupação e blocos livres da profissional', () => {
    const s = seed(mon(7))
    try {
      confirmAppointmentOp(
        s.db,
        s.caller,
        {
          clientRequestId: 'a-1',
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: mon(10),
          actorClerkUserId: 'user_synth_owner_a',
        },
        s.clock,
      )
      const gi = s.agenda('day').availability.find((p) => p.professionalId === s.pro.id)!
      expect(gi.days).toHaveLength(1)
      const day = gi.days[0]!
      expect(day.openMinutes).toBe(480)
      expect(day.busyMinutes).toBe(60)
      expect(day.windows).toEqual([{ startsAt: mon(9), endsAt: mon(17) }])
      expect(day.free).toEqual([
        { startsAt: mon(9), endsAt: mon(10) },
        { startsAt: mon(11), endsAt: mon(17) },
      ])
      const ana = s.agenda('day').availability.find((p) => p.professionalId === s.idle.id)!
      expect(ana.days[0]!.openMinutes).toBe(0)
      expect(ana.days[0]!.free).toEqual([])
    } finally {
      s.close()
    }
  })

  it('já passou não é livre; bloqueio da clínica tira o trecho e aparece com escopo', () => {
    const s = seed(mon(11, 50))
    try {
      createBlockOp(
        s.db,
        s.caller,
        { resourceId: '__clinic__', startsAt: mon(14), endsAt: mon(15), reason: 'feriado' },
        s.clock,
      )
      const day = s.agenda('day').availability.find((p) => p.professionalId === s.pro.id)!.days[0]!
      expect(day.free).toEqual([
        { startsAt: mon(12), endsAt: mon(14) },
        { startsAt: mon(15), endsAt: mon(17) },
      ])
      expect(day.blocks).toEqual([
        expect.objectContaining({ startsAt: mon(14), endsAt: mon(15), reason: 'feriado', scope: 'clinic' }),
      ])
      expect(day.busyMinutes).toBe(60)
    } finally {
      s.close()
    }
  })

  it('semana traz sete dias e o filtro por profissional é respeitado', () => {
    const s = seed(mon(7))
    try {
      const week = s.agenda('week')
      expect(week.availability.map((p) => p.professionalName)).toEqual(['Ana', 'Gi'])
      expect(week.availability[0]!.days.map((d) => d.date)).toEqual([
        '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15',
      ])
      const only = s.agenda('week', s.pro.id)
      expect(only.availability.map((p) => p.professionalId)).toEqual([s.pro.id])
      expect(only.availability[0]!.days[1]!.openMinutes).toBe(0)
    } finally {
      s.close()
    }
  })

  it('DEC-236: lista Pix por pagar com horário, sem valor; ignora pago, vencido e sem horário', () => {
    const s = seed(mon(7))
    try {
      s.db.run(
        `INSERT INTO contacts (id, tenant_id, wa_id, display_name, created_at) VALUES ('ct_1', 'clinic-demo-a', '5511900000001', 'Bruna Teste', ?)`,
        mon(7),
      )
      s.db.run(
        `INSERT INTO conversations (id, tenant_id, contact_id, status, assignment_version, unread_count, created_at, updated_at)
         VALUES ('cv_1', 'clinic-demo-a', 'ct_1', 'open', 0, 0, ?, ?)`,
        mon(7),
        mon(7),
      )
      const charge = (id: string, status: string, startsAt: number | null, expiresAt: number | null) =>
        s.db.run(
          `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference, amount_cents,
             status, expires_at, contact_id, conversation_id, professional_id, starts_at, ends_at, created_at, updated_at)
           VALUES (?, 'clinic-demo-a', 'acc_ficticia', 'fake', ?, 5000, ?, ?, 'ct_1', 'cv_1', ?, ?, ?, ?, ?)`,
          id,
          `ext_${id}`,
          status,
          expiresAt,
          s.pro.id,
          startsAt,
          startsAt == null ? null : startsAt + 3_600_000,
          mon(7),
          mon(7),
        )
      charge('chg_ok', 'awaiting_payment', mon(11), mon(8))
      charge('chg_paid', 'paid', mon(12), mon(8))
      charge('chg_late', 'awaiting_payment', mon(13), mon(6))
      charge('chg_noslot', 'awaiting_payment', null, mon(8))
      const pending = s.agenda('day').pendingPix
      expect(pending).toEqual([
        {
          id: 'chg_ok',
          contactLabel: 'Bruna Teste',
          conversationId: 'cv_1',
          professionalId: s.pro.id,
          roomResourceId: null,
          startsAt: mon(11),
          endsAt: mon(12),
          expiresAt: mon(8),
        },
      ])
      expect(JSON.stringify(pending)).not.toContain('5000')
      expect(s.agenda('day', s.idle.id).pendingPix).toEqual([])
      // Não reserva: o livre continua inteiro (DEC-047).
      const gi = s.agenda('day').availability.find((p) => p.professionalId === s.pro.id)!
      expect(gi.days[0]!.free).toEqual([{ startsAt: mon(9), endsAt: mon(17) }])
    } finally {
      s.close()
    }
  })

  it('DEC-236 (4): Pix de cliente excluída fica na lista, sem nome nem conversa', () => {
    const s = seed(mon(7))
    try {
      // «Excluir contato» apaga o contato e as conversas e põe contact_id a NULL na cobrança.
      s.db.run(
        `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference, amount_cents,
           status, expires_at, contact_id, conversation_id, professional_id, starts_at, ends_at, created_at, updated_at)
         VALUES ('chg_del', 'clinic-demo-a', 'acc_ficticia', 'fake', 'ext_chg_del', 5000,
           'awaiting_payment', ?, NULL, 'cv_apagada', ?, ?, ?, ?, ?)`,
        mon(8),
        s.pro.id,
        mon(11),
        mon(12),
        mon(7),
        mon(7),
      )
      expect(s.agenda('day').pendingPix).toEqual([
        expect.objectContaining({ id: 'chg_del', contactLabel: 'Cliente excluída', conversationId: null }),
      ])
    } finally {
      s.close()
    }
  })
})

describe('DEC-260 — semana a partir do dia escolhido e expediente que falta', () => {
  it('weekStart=date devolve sete dias a contar da data; sem ele, segunda a domingo', () => {
    const s = seed(mon(7))
    try {
      const rolling = queryAgendaViewOp(s.db, s.caller, { date: '2026-11-11', view: 'week', weekStart: 'date' }, s.clock)
      const gi = rolling.availability.find((p) => p.professionalId === s.pro.id)!
      expect(gi.days.map((d) => d.date)).toEqual([
        '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17',
      ])
      expect(rolling.rangeStartsAt).toBe(zonedCivilToUtc(TZ, 2026, 11, 11, 0, 0))
      const monday = queryAgendaViewOp(s.db, s.caller, { date: '2026-11-11', view: 'week' }, s.clock)
      expect(monday.availability[0]!.days[0]!.date).toBe('2026-11-09')
    } finally {
      s.close()
    }
  })

  it('ocupação daqui para a frente: só o expediente e o ocupado depois de agora', () => {
    const s = seed(mon(7))
    try {
      for (const [id, h] of [['a-past', 9], ['a-next', 14]] as const) {
        confirmAppointmentOp(
          s.db,
          s.caller,
          { clientRequestId: id, serviceId: s.svc.id, professionalId: s.pro.id, startsAt: mon(h), actorClerkUserId: 'user_synth_owner_a' },
          s.clock,
        )
      }
      s.clock.set(mon(11, 30))
      const day = s.agenda('day').availability.find((p) => p.professionalId === s.pro.id)!.days[0]!
      expect(day.openMinutes).toBe(480)
      expect(day.busyMinutes).toBe(120)
      // 11:30–17:00 = 330 min; só o das 14h conta.
      expect(day.openMinutesAhead).toBe(330)
      expect(day.busyMinutesAhead).toBe(60)
      s.clock.set(mon(18))
      const after = s.agenda('day').availability.find((p) => p.professionalId === s.pro.id)!.days[0]!
      expect(after.openMinutesAhead).toBe(0)
      expect(after.busyMinutesAhead).toBe(0)
    } finally {
      s.close()
    }
  })
})
