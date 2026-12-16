import { describe, expect, it } from 'vitest'
import { systemClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import { workerCaller } from '../envelopes'
import { ingestContactMessage } from '../operations'
import { newId } from '../ids'
import { listContactsDirectory } from './conversations'
import { listConversationsOp } from './operations'

/** DEC-165: o directório Clientes diz o próximo horário e a última visita (só confirmados). */
describe('directório Clientes — próximo horário e última visita', () => {
  it('escolhe o próximo confirmado, a última visita já acabada e ignora cancelados', () => {
    const { db, close } = bootClinicDb()
    try {
      const tenantId = 'clinic-demo-directory-a'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = systemClock.nowMs()
      const contactId = ingestContactMessage(
        db,
        caller,
        {
          providerEventKey: 'wa:evt:dir-1',
          channel: 'whatsapp', address: '5511999990011',
          displayName: 'Bia Fictícia',
          body: 'Oi',
        },
        systemClock,
      ).contact!.id
      const otherId = ingestContactMessage(
        db,
        caller,
        {
          providerEventKey: 'wa:evt:dir-2',
          channel: 'whatsapp', address: '5511999990012',
          displayName: 'Cris Fictícia',
          body: 'Oi',
        },
        systemClock,
      ).contact!.id

      db.run(
        `INSERT INTO services (id, tenant_id, name, duration_minutes, created_at, updated_at)
         VALUES ('svc-a', ?, 'Limpeza de pele', 60, ?, ?)`,
        tenantId,
        now,
        now,
      )
      const appt = (startsAt: number, status: 'confirmed' | 'cancelled', who = contactId) =>
        db.run(
          `INSERT INTO appointments (
            id, tenant_id, service_id, professional_id, room_resource_id,
            starts_at, ends_at, status, contact_label, created_at, contact_id
          ) VALUES (?, ?, 'svc-a', 'pro-x', NULL, ?, ?, ?, 'Fictícia', ?, ?)`,
          newId('apt'),
          tenantId,
          startsAt,
          startsAt + 3_600_000,
          status,
          now,
          who,
        )
      const H = 3_600_000
      appt(now - 72 * H, 'confirmed')
      appt(now - 24 * H, 'confirmed')
      appt(now - 2 * H, 'cancelled')
      appt(now + 48 * H, 'confirmed')
      appt(now + 24 * H, 'cancelled')
      appt(now + 96 * H, 'confirmed')

      const { items } = listContactsDirectory(db, tenantId, { nowMs: now })
      const bia = items.find((c) => c.id === contactId)!
      expect(bia.nextVisit).toEqual({ startsAt: now + 48 * H, serviceName: 'Limpeza de pele' })
      expect(bia.lastVisit).toEqual({ startsAt: now - 24 * H, serviceName: 'Limpeza de pele' })
      const cris = items.find((c) => c.id === otherId)!
      expect(cris.nextVisit).toBeNull()
      expect(cris.lastVisit).toBeNull()
    } finally {
      close()
    }
  })

  it('«Não veio» não é visita: a última visita é a anterior, mesmo sendo a mais recente', () => {
    const { db, close } = bootClinicDb()
    try {
      const tenantId = 'clinic-demo-directory-b'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = systemClock.nowMs()
      const contactId = ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'wa:evt:dir-3', channel: 'whatsapp', address: '5511999990013', displayName: 'Dani Fictícia', body: 'Oi' },
        systemClock,
      ).contact!.id
      db.run(
        `INSERT INTO services (id, tenant_id, name, duration_minutes, created_at, updated_at)
         VALUES ('svc-b', ?, 'Limpeza de pele', 60, ?, ?)`,
        tenantId,
        now,
        now,
      )
      const H = 3_600_000
      const appt = (startsAt: number, attendance: 'arrived' | 'no_show' | null) =>
        db.run(
          `INSERT INTO appointments (
            id, tenant_id, service_id, professional_id, room_resource_id,
            starts_at, ends_at, status, contact_label, created_at, contact_id, attendance
          ) VALUES (?, ?, 'svc-b', 'pro-x', NULL, ?, ?, 'confirmed', 'Fictícia', ?, ?, ?)`,
          newId('apt'),
          tenantId,
          startsAt,
          startsAt + H,
          now,
          contactId,
          attendance,
        )
      appt(now - 96 * H, null)
      appt(now - 72 * H, 'arrived')
      appt(now - 24 * H, 'no_show')

      const { items } = listContactsDirectory(db, tenantId, { nowMs: now })
      const dani = items.find((c) => c.id === contactId)!
      expect(dani.lastVisit).toEqual({ startsAt: now - 72 * H, serviceName: 'Limpeza de pele' })
    } finally {
      close()
    }
  })

  it('DEC-349 (REQ-133): a lista de Conversas leva o mesmo próximo horário e a última visita', () => {
    const { db, close } = bootClinicDb()
    try {
      const tenantId = 'clinic-demo-directory-c'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = systemClock.nowMs()
      const ingest = (key: string, address: string, name: string) =>
        ingestContactMessage(
          db,
          caller,
          { providerEventKey: key, channel: 'whatsapp', address, displayName: name, body: 'Oi' },
          systemClock,
        ).contact!.id
      const ana1 = ingest('wa:evt:dir-4', '5511999994321', 'Ana Souza')
      const ana2 = ingest('wa:evt:dir-5', '5511999998890', 'Ana Lima')
      const cris = ingest('wa:evt:dir-6', '5511999995502', 'Cris')
      db.run(
        `INSERT INTO services (id, tenant_id, name, duration_minutes, created_at, updated_at)
         VALUES ('svc-c', ?, 'Drenagem', 60, ?, ?)`,
        tenantId,
        now,
        now,
      )
      const H = 3_600_000
      const appt = (who: string, startsAt: number, attendance: 'arrived' | null) =>
        db.run(
          `INSERT INTO appointments (
            id, tenant_id, service_id, professional_id, room_resource_id,
            starts_at, ends_at, status, contact_label, created_at, contact_id, attendance
          ) VALUES (?, ?, 'svc-c', 'pro-x', NULL, ?, ?, 'confirmed', 'Fictícia', ?, ?, ?)`,
          newId('apt'),
          tenantId,
          startsAt,
          startsAt + H,
          now,
          who,
          attendance,
        )
      appt(ana1, now + 30 * H, null)
      appt(ana1, now - 200 * H, 'arrived')
      appt(ana2, now - 100 * H, 'arrived')

      const { items } = listConversationsOp(db, caller, { filter: 'all' }, systemClock)
      const row = (id: string) => items.find((c) => c.contactId === id)!
      expect(row(ana1).nextVisit).toEqual({ startsAt: now + 30 * H, serviceName: 'Drenagem' })
      expect(row(ana2).nextVisit).toBeNull()
      expect(row(ana2).lastVisit).toEqual({ startsAt: now - 100 * H, serviceName: 'Drenagem' })
      expect(row(cris).nextVisit).toBeNull()
      expect(row(cris).lastVisit).toBeNull()
    } finally {
      close()
    }
  })

  it('DEC-349: «Aniversariantes do mês» filtra pelo mês dado, ordena pelo dia e não devolve o ano', () => {
    const { db, close } = bootClinicDb()
    try {
      const tenantId = 'clinic-demo-directory-d'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = systemClock.nowMs()
      const ingest = (key: string, address: string, name: string) =>
        ingestContactMessage(
          db,
          caller,
          { providerEventKey: key, channel: 'whatsapp', address, displayName: name, body: 'Oi' },
          systemClock,
        ).contact!.id
      const zoe = ingest('wa:evt:dir-7', '5511999990071', 'Zoe Fictícia')
      const ana = ingest('wa:evt:dir-8', '5511999990072', 'Ana Fictícia')
      const leo = ingest('wa:evt:dir-9', '5511999990073', 'Leo Fictício')
      ingest('wa:evt:dir-10', '5511999990074', 'Sem Data')
      const set = (id: string, day: number, month: number, year: number | null, offers: number | null) =>
        db.run(
          `UPDATE contacts SET birthday_day = ?, birthday_month = ?, birthday_year = ?, offers_consent = ?
           WHERE tenant_id = ? AND id = ?`,
          day,
          month,
          year,
          offers,
          tenantId,
          id,
        )
      set(zoe, 3, 7, 1990, 1)
      set(ana, 21, 7, null, null)
      set(leo, 5, 8, null, 1)

      const { items } = listContactsDirectory(db, tenantId, {
        nowMs: now,
        filter: 'birthday_month',
        currentMonth: 7,
      })
      expect(items.map((c) => c.id)).toEqual([zoe, ana])
      expect(items[0]!.birthday).toEqual({ day: 3, month: 7 })
      expect(items[0]!.offersAccepted).toBe(true)
      expect(items[1]!.offersAccepted).toBe(false)
      expect(JSON.stringify(items)).not.toContain('1990')
      expect(() => listContactsDirectory(db, tenantId, { nowMs: now, filter: 'birthday_month' })).toThrow()
    } finally {
      close()
    }
  })
})
