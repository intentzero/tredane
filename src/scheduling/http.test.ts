import { describe, expect, it } from 'vitest'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { createControllableClock } from '../db/clock'
import { asyncFromSync } from '../db/admin/async-store'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import { bootClinicDb } from '../clinic/test-db'
import { createMemoryClinicConfigRegistry } from '../clinic-config'
import { createMemorySchedulingRegistry } from './gateway'
import { zonedCivilToUtc } from '../clinic/scheduling'
import { ingestContactMessage, workerCaller } from '../clinic'

const MONDAY = '2024-01-08'
const TZ = 'America/Sao_Paulo'

function testSchedulingApp() {
  const admin = bootAdminDb()
  // Relógio antes do dia consultado — slots passados são filtrados.
  const clock = createControllableClock(Date.UTC(2024, 0, 1))
  const clinics = new Map<string, ReturnType<typeof bootClinicDb>>()
  const getBoot = (tenantId: string) => {
    let boot = clinics.get(tenantId)
    if (!boot) {
      boot = bootClinicDb({ clock })
      clinics.set(tenantId, boot)
    }
    return boot
  }
  const configRegistry = createMemoryClinicConfigRegistry((tenantId) => {
    const boot = getBoot(tenantId)
    return { db: boot.db, clock: boot.clock }
  })
  const schedulingRegistry = createMemorySchedulingRegistry((tenantId) => {
    const boot = getBoot(tenantId)
    return { db: boot.db, clock: boot.clock }
  })
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({
      authorizedParties: ['http://localhost:5173'],
    }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(admin.db),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => admin.db,
    clinicConfigGatewayFactory: (_env, tenantId) => configRegistry(tenantId),
    schedulingGatewayFactory: (_env, tenantId) => schedulingRegistry(tenantId),
  })
  return {
    app,
    getBoot,
    close: () => {
      for (const c of clinics.values()) c.close()
      admin.close()
    },
    auth: (userId: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set('Authorization', synthAuthHeader(userId))
      return { ...init, headers }
    },
  }
}

async function seedReadyClinic(
  app: ReturnType<typeof createApp>,
  auth: ReturnType<typeof testSchedulingApp>['auth'],
) {
  const room = await app.request(
    'http://localhost/api/tenants/clinic-demo-a/config/resources',
    auth('user_synth_owner_a', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'room',
        name: 'Sala 2',
        category: 'Sala com laser',
      }),
    }),
  )
  const roomBody = (await room.json()) as { id: string }
  const pro = await app.request(
    'http://localhost/api/tenants/clinic-demo-a/config/resources',
    auth('user_synth_owner_a', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'professional',
        name: 'Dra. Paula Reis',
        homeRoomId: roomBody.id,
      }),
    }),
  )
  const proBody = (await pro.json()) as { id: string }
  const svc = await app.request(
    'http://localhost/api/tenants/clinic-demo-a/config/services',
    auth('user_synth_owner_a', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Depilação a laser',
        durationMinutes: 60,
        bufferMinutes: 15,
        professionalIds: [proBody.id],
        roomRequirement: { mode: 'rooms', resourceIds: [roomBody.id] },
      }),
    }),
  )
  const svcBody = (await svc.json()) as { id: string }
  await app.request(
    `http://localhost/api/tenants/clinic-demo-a/config/resources/${proBody.id}/weekly`,
    auth('user_synth_owner_a', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        windows: [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 12 * 60 }],
      }),
    }),
  )
  await app.request(
    `http://localhost/api/tenants/clinic-demo-a/config/resources/${roomBody.id}/weekly`,
    auth('user_synth_owner_a', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        windows: [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 }],
      }),
    }),
  )
  return { proId: proBody.id, roomId: roomBody.id, serviceId: svcBody.id }
}

describe('HTTP — disponibilidade (#35)', () => {
  it('attendant e owner consultam; check não cria reserva; cross-tenant 404', async () => {
    const { app, close, auth } = testSchedulingApp()
    try {
      const seeded = await seedReadyClinic(app, auth)

      const att = await app.request(
        `http://localhost/api/tenants/clinic-demo-a/availability?serviceId=${encodeURIComponent(seeded.serviceId)}&date=${MONDAY}`,
        auth('user_synth_attendant_a'),
      )
      expect(att.status).toBe(200)
      const body = (await att.json()) as {
        createdReservation: boolean
        slots: Array<{ startsAt: number; roomResourceName: string | null }>
        schedulingAllowed: boolean
      }
      expect(body.createdReservation).toBe(false)
      expect(body.schedulingAllowed).toBe(true)
      expect(body.slots.length).toBeGreaterThan(0)
      expect(body.slots[0]?.startsAt).toBe(zonedCivilToUtc(TZ, 2024, 1, 8, 9, 0))

      const start = body.slots[0]!.startsAt
      const check = await app.request(
        'http://localhost/api/tenants/clinic-demo-a/availability/check',
        auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serviceId: seeded.serviceId,
            professionalId: seeded.proId,
            roomResourceId: seeded.roomId,
            startsAt: start,
          }),
        }),
      )
      expect(check.status).toBe(200)
      const checkBody = (await check.json()) as {
        available: boolean
        createdReservation: boolean
        reasons: string[]
      }
      expect(checkBody.available).toBe(true)
      expect(checkBody.createdReservation).toBe(false)

      const foreign = await app.request(
        `http://localhost/api/tenants/clinic-demo-a/availability?serviceId=${encodeURIComponent('svc_from_b')}&date=${MONDAY}`,
        auth('user_synth_owner_a'),
      )
      expect(foreign.status).toBe(404)

      const otherClinic = await app.request(
        `http://localhost/api/tenants/clinic-demo-b/availability?serviceId=${encodeURIComponent(seeded.serviceId)}&date=${MONDAY}`,
        auth('user_synth_owner_a'),
      )
      // owner A não é membro de B
      expect([403, 404]).toContain(otherClinic.status)
    } finally {
      close()
    }
  })
})

describe('HTTP — agendamento atómico (#36)', () => {
  it('confirma, lista agenda, cancela com motivo; conflito 409; sem motivo 400', async () => {
    const { app, close, auth } = testSchedulingApp()
    try {
      const seeded = await seedReadyClinic(app, auth)
      const startsAt = zonedCivilToUtc(TZ, 2024, 1, 8, 9, 0)

      const created = await app.request(
        'http://localhost/api/tenants/clinic-demo-a/appointments',
        auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientRequestId: 'http-confirm-1',
            serviceId: seeded.serviceId,
            professionalId: seeded.proId,
            roomResourceId: seeded.roomId,
            startsAt,
            contactLabel: 'Ana',
          }),
        }),
      )
      expect(created.status).toBe(201)
      const apt = (await created.json()) as {
        id: string
        createdReservation: boolean
        version: number
      }
      expect(apt.createdReservation).toBe(true)

      const replay = await app.request(
        'http://localhost/api/tenants/clinic-demo-a/appointments',
        auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientRequestId: 'http-confirm-1',
            serviceId: seeded.serviceId,
            professionalId: seeded.proId,
            roomResourceId: seeded.roomId,
            startsAt,
          }),
        }),
      )
      expect(replay.status).toBe(200)
      const replayBody = (await replay.json()) as { idempotentReplay: boolean; id: string }
      expect(replayBody.idempotentReplay).toBe(true)
      expect(replayBody.id).toBe(apt.id)

      const conflict = await app.request(
        'http://localhost/api/tenants/clinic-demo-a/appointments',
        auth('user_synth_owner_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientRequestId: 'http-confirm-2',
            serviceId: seeded.serviceId,
            professionalId: seeded.proId,
            roomResourceId: seeded.roomId,
            startsAt,
          }),
        }),
      )
      expect(conflict.status).toBe(409)

      const agenda = await app.request(
        `http://localhost/api/tenants/clinic-demo-a/agenda?date=${MONDAY}&view=day`,
        auth('user_synth_attendant_a'),
      )
      expect(agenda.status).toBe(200)
      const agendaBody = (await agenda.json()) as {
        appointments: Array<{ id: string }>
      }
      expect(agendaBody.appointments.some((a) => a.id === apt.id)).toBe(true)

      const noReason = await app.request(
        `http://localhost/api/tenants/clinic-demo-a/appointments/${apt.id}/cancel`,
        auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientRequestId: 'http-cancel-bad' }),
        }),
      )
      expect(noReason.status).toBe(400)

      const cancelled = await app.request(
        `http://localhost/api/tenants/clinic-demo-a/appointments/${apt.id}/cancel`,
        auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientRequestId: 'http-cancel-1',
            reason: 'clinica_cancelou',
            expectedVersion: apt.version,
          }),
        }),
      )
      expect(cancelled.status).toBe(200)
      const cancelledBody = (await cancelled.json()) as { status: string }
      expect(cancelledBody.status).toBe('cancelled')
    } finally {
      close()
    }
  })
})

describe('HTTP — reserva por bloco', () => {
  it('preview, horários pela duração do bloco, reservar com hora; rotas antigas removidas; cross-tenant negado', async () => {
    const { app, close, auth, getBoot } = testSchedulingApp()
    try {
      const seeded = await seedReadyClinic(app, auth)
      const boot = getBoot('clinic-demo-a')
      const conv = ingestContactMessage(
        boot.db,
        workerCaller('clinic-demo-a'),
        { providerEventKey: 'wa:hold:http', channel: 'whatsapp', address: '5511988880000', displayName: 'Marina', body: 'Oi' },
        boot.clock,
      ).conversation!
      const ws = zonedCivilToUtc(TZ, 2024, 1, 8, 9, 0)
      const we = zonedCivilToUtc(TZ, 2024, 1, 8, 12, 0)
      const json = (body: unknown) => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const base = 'http://localhost/api/tenants/clinic-demo-a'

      const preview = await app.request(
        `${base}/holds/preview`,
        auth('user_synth_attendant_a', json({ professionalId: seeded.proId, windowStartsAt: ws, windowEndsAt: we, durationMinutes: 60 })),
      )
      expect(preview.status).toBe(200)
      expect(await preview.json()).toMatchObject({ freeMinutes: 180, fits: true })

      const avail = await app.request(
        `${base}/availability?serviceId=${seeded.serviceId}&date=${MONDAY}&professionalId=${seeded.proId}&durationMinutes=90`,
        auth('user_synth_attendant_a'),
      )
      expect(avail.status).toBe(200)
      const ab = (await avail.json()) as {
        durationMinutes: number
        slots: Array<{ startsAt: number; endsAt: number; roomResourceId: string | null }>
      }
      expect(ab.durationMinutes).toBe(90)
      const slot = ab.slots.find((x) => x.startsAt >= ws && x.endsAt <= we)!
      expect(slot.endsAt - slot.startsAt).toBe(90 * 60_000)

      const missingTime = await app.request(
        `${base}/holds`,
        auth('user_synth_attendant_a', json({
          clientRequestId: 'hold-http-0',
          conversationId: conv.id,
          serviceId: seeded.serviceId,
          professionalId: seeded.proId,
          windowStartsAt: ws,
          windowEndsAt: we,
          durationMinutes: 90,
        })),
      )
      expect(missingTime.status).toBe(400)

      const created = await app.request(
        `${base}/holds`,
        auth('user_synth_attendant_a', json({
          clientRequestId: 'hold-http-1',
          conversationId: conv.id,
          serviceId: seeded.serviceId,
          professionalId: seeded.proId,
          windowStartsAt: ws,
          windowEndsAt: we,
          durationMinutes: 90,
          startsAt: slot.startsAt,
          roomResourceId: slot.roomResourceId,
        })),
      )
      expect(created.status).toBe(201)
      const cb = (await created.json()) as {
        hold: { id: string; status: string }
        appointment: { id: string; status: string; startsAt: number; endsAt: number }
      }
      expect(cb.hold.status).toBe('resolved')
      expect(cb.appointment.status).toBe('confirmed')
      expect(cb.appointment.endsAt - cb.appointment.startsAt).toBe(90 * 60_000)

      const list = await app.request(`${base}/holds?conversationId=${conv.id}`, auth('user_synth_owner_a'))
      expect(((await list.json()) as { holds: unknown[] }).holds).toHaveLength(0)

      const agenda = await app.request(`${base}/agenda?date=${MONDAY}&view=day`, auth('user_synth_owner_a'))
      const agendaBody = (await agenda.json()) as { appointments: Array<{ id: string }> }
      expect(agendaBody.appointments.map((a) => a.id)).toContain(cb.appointment.id)

      for (const path of [`/holds/${cb.hold.id}/resolve`, `/holds/${cb.hold.id}/cancel`, `/holds/${cb.hold.id}/dismiss-alert`]) {
        const gone = await app.request(`${base}${path}`, auth('user_synth_attendant_a', json({})))
        expect(gone.status).toBe(404)
      }

      const cross = await app.request(
        'http://localhost/api/tenants/clinic-demo-b/holds',
        auth('user_synth_attendant_a'),
      )
      expect([403, 404]).toContain(cross.status)
    } finally {
      close()
    }
  })
})

describe('HTTP — Agenda com Pix pendente (DEC-236)', () => {
  it('GET /agenda devolve pendingPix ao painel (o serializador não o pode largar)', async () => {
    const { app, close, auth, getBoot } = testSchedulingApp()
    try {
      const seeded = await seedReadyClinic(app, auth)
      const startsAt = zonedCivilToUtc(TZ, 2024, 1, 8, 10, 0)
      const { db, clock } = getBoot('clinic-demo-a')
      const now = clock.nowMs()
      db.run(
        `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference, amount_cents,
           status, expires_at, contact_id, conversation_id, professional_id, room_resource_id,
           starts_at, ends_at, created_at, updated_at)
         VALUES ('chg_http', 'clinic-demo-a', 'acc_ficticia', 'fake', 'ext_chg_http', 5000,
           'awaiting_payment', ?, 'ct_ficticio', 'cv_ficticia', ?, ?, ?, ?, ?, ?)`,
        now + 30 * 60_000,
        seeded.proId,
        seeded.roomId,
        startsAt,
        startsAt + 3_600_000,
        now,
        now,
      )
      const res = await app.request(
        `http://localhost/api/tenants/clinic-demo-a/agenda?date=${MONDAY}&view=day`,
        auth('user_synth_attendant_a'),
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as { pendingPix?: Array<Record<string, unknown>> }
      expect(body.pendingPix).toEqual([
        {
          id: 'chg_http',
          // Sem contato nem conversa na base: trata-se como cliente excluída (DEC-236 (4)).
          contactLabel: 'Cliente excluída',
          conversationId: null,
          professionalId: seeded.proId,
          roomResourceId: seeded.roomId,
          startsAt,
          endsAt: startsAt + 3_600_000,
          expiresAt: now + 30 * 60_000,
        },
      ])
    } finally {
      close()
    }
  })
})

describe('HTTP — novidades da agenda (DEC-248(2), #1107)', () => {
  it('por membro: a cliente marca, cada um vê o seu Novo; «vi» só afeta quem viu', async () => {
    const ctx = testSchedulingApp()
    try {
      const url = 'http://localhost/api/tenants/clinic-demo-a/agenda/novidades'
      const get = async (user: string) => {
        const res = await ctx.app.request(url, ctx.auth(user))
        expect(res.status).toBe(200)
        return (await res.json()) as { count: number; items: Array<{ appointmentId: string; kind: string }> }
      }
      // Primeira leitura de cada membro: começa a contar daqui.
      expect((await get('user_synth_owner_a')).count).toBe(0)
      expect((await get('user_synth_attendant_a')).count).toBe(0)

      const { db } = ctx.getBoot('clinic-demo-a')
      const clock = ctx.getBoot('clinic-demo-a').clock as ReturnType<typeof createControllableClock>
      clock.advance(1000)
      const now = clock.nowMs()
      db.run(
        `INSERT INTO appointments (
           id, tenant_id, service_id, professional_id, room_resource_id,
           starts_at, ends_at, status, contact_label, created_at, version
         ) VALUES ('apt_web', 'clinic-demo-a', 'facial', 'prof-1', NULL, ?, ?, 'confirmed', 'Ana', ?, 1)`,
        now + 86_400_000,
        now + 90_000_000,
        now,
      )
      db.run(
        `INSERT INTO appointment_events (id, tenant_id, appointment_id, operation, actor_id, occurred_at)
         VALUES ('ev_web', 'clinic-demo-a', 'apt_web', 'confirmed', 'contact:web', ?)`,
        now,
      )

      const owner = await get('user_synth_owner_a')
      expect(owner.items).toEqual([expect.objectContaining({ appointmentId: 'apt_web', kind: 'booked' })])
      expect((await get('user_synth_attendant_a')).count).toBe(1)

      clock.advance(1000)
      const seen = await ctx.app.request(
        `${url}/visto`,
        ctx.auth('user_synth_owner_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appointmentId: 'apt_web' }),
        }),
      )
      expect(seen.status).toBe(200)
      expect((await get('user_synth_owner_a')).count).toBe(0)
      expect((await get('user_synth_attendant_a')).count).toBe(1)

      const bad = await ctx.app.request(
        `${url}/visto`,
        ctx.auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }),
      )
      expect(bad.status).toBe(400)

      const cross = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-b/agenda/novidades',
        ctx.auth('user_synth_owner_a'),
      )
      expect([403, 404]).toContain(cross.status)
    } finally {
      ctx.close()
    }
  })
})

describe('HTTP — valor cobrado (DEC-326 (6)(vi))', () => {
  it('só a responsável registra e lê; pede «Chegou»; sai quando a presença muda', async () => {
    const { app, close, auth } = testSchedulingApp()
    try {
      const seeded = await seedReadyClinic(app, auth)
      const created = await app.request(
        'http://localhost/api/tenants/clinic-demo-a/appointments',
        auth('user_synth_attendant_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientRequestId: 'http-charged-1',
            serviceId: seeded.serviceId,
            professionalId: seeded.proId,
            roomResourceId: seeded.roomId,
            startsAt: zonedCivilToUtc(TZ, 2024, 1, 8, 9, 0),
            contactLabel: 'Ana',
          }),
        }),
      )
      const apt = (await created.json()) as { id: string }
      const base = `http://localhost/api/tenants/clinic-demo-a/appointments/${apt.id}`
      const charge = (user: string, chargedCents: number | null) =>
        app.request(
          `${base}/charged`,
          auth(user, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chargedCents }),
          }),
        )
      const attend = (attendance: 'arrived' | 'no_show' | null) =>
        app.request(
          `${base}/attendance`,
          auth('user_synth_owner_a', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ attendance }),
          }),
        )
      const detail = async (user: string) =>
        (await (await app.request(base, auth(user))).json()) as { chargedCents?: number | null }

      expect((await charge('user_synth_owner_a', 18000)).status).toBe(409)
      await attend('arrived')
      expect((await charge('user_synth_attendant_a', 18000)).status).toBe(403)
      expect((await charge('user_synth_owner_a', -1)).status).toBe(400)
      expect((await charge('user_synth_owner_a', 18050)).status).toBe(200)
      expect((await detail('user_synth_owner_a')).chargedCents).toBe(18050)
      expect('chargedCents' in (await detail('user_synth_attendant_a'))).toBe(false)
      // DEC-327 (5)(b) e (6): o item da Agenda leva o valor só para a responsável.
      const agendaItem = async (user: string) => {
        const res = await app.request(
          `http://localhost/api/tenants/clinic-demo-a/agenda?date=2024-01-08&view=day`,
          auth(user),
        )
        const body = (await res.json()) as { appointments: Array<{ id: string; chargedCents?: number | null }> }
        return body.appointments.find((a) => a.id === apt.id)!
      }
      expect((await agendaItem('user_synth_owner_a')).chargedCents).toBe(18050)
      expect('chargedCents' in (await agendaItem('user_synth_attendant_a'))).toBe(false)
      await attend('no_show')
      await attend('arrived')
      expect((await detail('user_synth_owner_a')).chargedCents).toBeNull()
    } finally {
      close()
    }
  })
})
