import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import { bootAdminDb } from '../db/test-db'
import { WEB_CANCEL_ACTOR } from '../clientweb/manage'
import { setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../clinic/config'
import { AI_AUTOBOOK_ACTOR } from '../clinic/constants'
import { workerCaller } from '../clinic/envelopes'
import { WEB_BOOKING_ACTOR_ID } from '../clinic/proposals/execute-confirm'
import {
  cancelAppointmentOp,
  confirmAppointmentOp,
  rescheduleAppointmentOp,
  zonedCivilToUtc,
} from '../clinic/scheduling'
import { PIX_WEBHOOK_ACTOR } from '../clinic/scheduling/novelties'
import { bootClinicDb } from '../clinic/test-db'
import { appointmentPushKindFor } from './appointment-change'
import { notifyNewConversation } from './notify'
import {
  APPOINTMENT_PUSH_TITLES,
  assertSafePushPayload,
  buildAppointmentChangePayload,
} from './send'
import { upsertPushSubscription } from './subscriptions'
import type { NewConversationPushPayload } from './types'
import { resolveVapidConfig } from './vapid'

/**
 * DEC-248(3) / #1108 — avisos quando a cliente remarca ou cancela.
 * Prova da classe «a agenda muda sem a equipe e a owner não fica a saber»:
 * a matriz corre as operações reais da agenda com cada ator e confere o aviso
 * que o fan-out do Clinic DO tiraria do outbox.
 */

const clock = createControllableClock(1_700_000_000_000)
const TZ = 'America/Sao_Paulo'
// sexta 30/10/2026 12:00 em São Paulo
const AT = Date.UTC(2026, 9, 30, 15, 0, 0)

const base = {
  tenantId: 'clinic-demo-a',
  tenantName: 'Clínica Aurora',
  appointmentId: 'apt_1',
  conversationId: 'cnv_1',
  contactLabel: 'Ana Silva',
  serviceName: 'Depilação',
  startsAt: AT,
  timezone: TZ,
  professionalName: 'Dra. Paula Reis',
}

describe('cópia dos avisos de remarcar e cancelar (DEC-040 / DEC-174)', () => {
  it('título = tipo; corpo igual ao do confirmado; abre o horário na agenda', () => {
    for (const kind of ['appointment_rescheduled', 'appointment_cancelled'] as const) {
      const p = buildAppointmentChangePayload(kind, base)
      expect(p.kind).toBe(kind)
      expect(p.title).toBe(APPOINTMENT_PUSH_TITLES[kind])
      expect(p.body).toBe('Ana Silva · Depilação · sexta 30/10 às 12:00 com Dra. Paula Reis · Clínica Aurora')
      expect(p.url).toBe('/c/clinic-demo-a/agenda/compromisso/apt_1')
      // Mesmo tag do confirmado: o aviso novo substitui o anterior do mesmo horário.
      expect(p.tag).toBe(buildAppointmentChangePayload('appointment_confirmed', base).tag)
      assertSafePushPayload(p)
    }
    expect(APPOINTMENT_PUSH_TITLES.appointment_rescheduled).toBe('Horário remarcado')
    expect(APPOINTMENT_PUSH_TITLES.appointment_cancelled).toBe('Horário cancelado')
  })

  it('sem telefone no corpo; a guarda recusa título trocado ou repetido no corpo', () => {
    const phone = buildAppointmentChangePayload('appointment_cancelled', { ...base, contactLabel: '+55 11 99999-0000' })
    expect(phone.body).not.toMatch(/\d{4}-\d{4}/)
    assertSafePushPayload(phone)

    const good = buildAppointmentChangePayload('appointment_rescheduled', base)
    expect(() => assertSafePushPayload({ ...good, title: 'Agendamento confirmado' })).toThrow()
    expect(() => assertSafePushPayload({ ...good, body: `Horário remarcado · ${good.body}`.slice(0, 150) })).toThrow()
  })
})

function seedClinic(db: ReturnType<typeof bootClinicDb>['db']) {
  const caller = workerCaller('clinic-demo-a', 'user_synth_owner_a')
  const room = upsertResourceOp(db, caller, { kind: 'room', name: 'Sala 2', category: 'Sala' }, clock)
  const pro = upsertResourceOp(db, caller, { kind: 'professional', name: 'Dra. Paula Reis', homeRoomId: room.id }, clock)
  const svc = upsertServiceOp(
    db,
    caller,
    {
      name: 'Depilação',
      durationMinutes: 60,
      bufferMinutes: 0,
      professionalIds: [pro.id],
      roomRequirement: { mode: 'rooms', resourceIds: [room.id] },
    },
    clock,
  )
  for (const resourceId of [pro.id, room.id]) {
    setWeeklyWindowsOp(db, caller, { resourceId, windows: [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 }] }, clock)
  }
  return { pro, room, svc }
}

describe('quem avisa: operações reais × atores (matriz)', () => {
  const CLIENT = [WEB_BOOKING_ACTOR_ID, WEB_CANCEL_ACTOR, PIX_WEBHOOK_ACTOR, AI_AUTOBOOK_ACTOR]
  const NOT_CLIENT = ['user_synth_owner_a', 'user_synth_attendant_a', 'system:pix-expiry', 'system:cancel-notice']

  for (const actor of new Set([...CLIENT, ...NOT_CLIENT])) {
    it(`ator ${actor}`, () => {
      const { db, close } = bootClinicDb({ clock })
      try {
        const { pro, room, svc } = seedClinic(db)
        const caller = workerCaller('clinic-demo-a')
        const pushes: Array<[string, string | null]> = []
        // Lê o outbox como o fan-out do Clinic DO (payloadJson → actorClerkUserId).
        const collect = (outbox: Array<{ type: string; payloadJson: string }>) => {
          for (const ob of outbox) {
            const payload = JSON.parse(ob.payloadJson) as Record<string, unknown>
            const actorId = typeof payload.actorClerkUserId === 'string' ? payload.actorClerkUserId : null
            if (ob.type.startsWith('appointment.')) pushes.push([ob.type, appointmentPushKindFor(ob.type, actorId)])
          }
        }
        const at = (h: number) => zonedCivilToUtc(TZ, 2024, 1, 8, h, 0)
        const common = { serviceId: svc.id, professionalId: pro.id, roomResourceId: room.id, actorClerkUserId: actor }
        const booked = confirmAppointmentOp(db, caller, { clientRequestId: `c-${actor}`, startsAt: at(9), ...common }, clock)
        collect(booked.outbox)
        const moved = rescheduleAppointmentOp(
          db,
          caller,
          {
            clientRequestId: `r-${actor}`,
            appointmentId: booked.value.id,
            reason: 'contato_remarcou',
            professionalId: pro.id,
            roomResourceId: room.id,
            startsAt: at(14),
            actorClerkUserId: actor,
          },
          clock,
        )
        collect(moved.outbox)
        const cancelled = cancelAppointmentOp(
          db,
          caller,
          { clientRequestId: `x-${actor}`, appointmentId: booked.value.id, reason: 'contato_desistiu', actorClerkUserId: actor },
          clock,
        )
        collect(cancelled.outbox)

        const fromClient = CLIENT.includes(actor)
        expect(pushes).toEqual([
          ['appointment.confirmed', 'appointment_confirmed'],
          ['appointment.rescheduled', fromClient ? 'appointment_rescheduled' : null],
          ['appointment.cancelled', fromClient ? 'appointment_cancelled' : null],
        ])
      } finally {
        close()
      }
    })
  }

  it('evento sem ator ou de outro tipo não avisa', () => {
    expect(appointmentPushKindFor('appointment.cancelled', null)).toBeNull()
    expect(appointmentPushKindFor('appointment.rescheduled', undefined)).toBeNull()
    expect(appointmentPushKindFor('appointment.presence_updated', WEB_CANCEL_ACTOR)).toBeNull()
  })
})

describe('entrega: mesma preferência M-14 e mesma supressão com o app aberto', () => {
  it('quem tem avisos ligados recebe; desligado ou com o painel aberto não', async () => {
    const { db, close } = bootAdminDb({ seed: true })
    try {
      upsertPushSubscription(db, clock, {
        tenantId: 'clinic-demo-a',
        clerkUserId: 'user_synth_owner_a',
        subscription: { endpoint: 'https://push.example/owner', keys: { p256dh: 'p', auth: 'a' } },
      })
      upsertPushSubscription(db, clock, {
        tenantId: 'clinic-demo-a',
        clerkUserId: 'user_synth_attendant_a',
        subscription: { endpoint: 'https://push.example/att', keys: { p256dh: 'p', auth: 'a' } },
        notifyNewConversation: false,
      })
      const sent: Array<{ endpoint: string; payload: NewConversationPushPayload }> = []
      const transport = {
        async send(sub: { endpoint: string }, payload: NewConversationPushPayload) {
          sent.push({ endpoint: sub.endpoint, payload })
          return { ok: true as const, status: 201 }
        },
      }
      const deps = { db, clock, vapid: resolveVapidConfig({ PUSH_MODE: 'synthetic' }), transport }
      const input = {
        tenantId: 'clinic-demo-a',
        conversationId: 'apt_7',
        appointmentId: 'apt_7',
        contactLabel: 'Bia',
        serviceName: 'Massagem',
      }

      await notifyNewConversation(deps, { ...input, kind: 'appointment_cancelled' })
      expect(sent.map((s) => [s.endpoint, s.payload.title])).toEqual([['https://push.example/owner', 'Horário cancelado']])

      await notifyNewConversation(deps, {
        ...input,
        kind: 'appointment_rescheduled',
        suppressUserIds: ['user_synth_owner_a'],
      })
      expect(sent).toHaveLength(1)
    } finally {
      close()
    }
  })
})
