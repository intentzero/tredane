import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import { bootAdminDb } from '../db/test-db'
import { bootClinicDb } from '../clinic/test-db'
import { workerCaller } from '../clinic'
import { ingestContactMessage } from '../clinic/operations'
import {
  appendRealtimeEvent,
  closeUserSockets,
  createFailingInvalidator,
  createMapAccessAuthority,
  deliverEventToSockets,
  denyUserAccess,
  ensureRealtimeFence,
  fanoutLogEntry,
  getAccessDenial,
  getLastEventSeq,
  isEventVisibleToRole,
  listRealtimeEventsAfter,
  localFenceBlocks,
  mergeEventsById,
  reduceConnectionUiState,
  revokeMembershipAndPropagate,
  setTenantSuspendedFence,
  type DeliverySocket,
  type SocketAttachment,
} from './index'

function fakeSocket(attachment: SocketAttachment): DeliverySocket & {
  sent: string[]
  closed: Array<{ code?: number; reason?: string }>
} {
  const sent: string[] = []
  const closed: Array<{ code?: number; reason?: string }> = []
  return {
    sent,
    closed,
    send(data) {
      sent.push(data)
    },
    close(code, reason) {
      closed.push({ code, reason })
    },
    deserializeAttachment() {
      return attachment
    },
  }
}

describe('Realtime — protocolo e reconciliação (#23)', () => {
  it('máquina de estados: offline → reconnecting → live; access_revoked sticky', () => {
    let state = reduceConnectionUiState('live', { kind: 'disconnected' })
    expect(state).toBe('offline')
    state = reduceConnectionUiState(state, { kind: 'reconnecting' })
    expect(state).toBe('reconnecting')
    state = reduceConnectionUiState(state, { kind: 'reconciled' })
    expect(state).toBe('live')
    state = reduceConnectionUiState(state, { kind: 'access_revoked' })
    expect(state).toBe('access_revoked')
    state = reduceConnectionUiState(state, { kind: 'connected' })
    expect(state).toBe('access_revoked')
  })

  it('eventos versionados e merge sem duplicar eventId', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      ensureRealtimeFence(db, clock)
      const a = appendRealtimeEvent(
        db,
        {
          tenantId: 'clinic-demo-a',
          type: 'contact.upserted',
          entityType: 'contact',
          entityId: 'c1',
          eventId: 'evt_1',
          payload: { n: 1 },
        },
        clock,
      )
      const b = appendRealtimeEvent(
        db,
        {
          tenantId: 'clinic-demo-a',
          type: 'contact.upserted',
          entityType: 'contact',
          entityId: 'c1',
          eventId: 'evt_1',
          payload: { n: 1 },
        },
        clock,
      )
      expect(a.seq).toBe(1)
      expect(b.seq).toBe(1)
      const c = appendRealtimeEvent(
        db,
        {
          tenantId: 'clinic-demo-a',
          type: 'contact.upserted',
          entityType: 'contact',
          entityId: 'c2',
          eventId: 'evt_2',
          payload: { n: 2 },
        },
        clock,
      )
      expect(c.seq).toBe(2)
      expect(getLastEventSeq(db)).toBe(2)

      const after0 = listRealtimeEventsAfter(db, 'clinic-demo-a', 0)
      const merged = mergeEventsById(after0.slice(0, 1), after0)
      expect(merged.map((e) => e.eventId)).toEqual(['evt_1', 'evt_2'])
    } finally {
      close()
    }
  })
})

describe('Realtime — fence e fan-out fail-closed (#23)', () => {
  it('duas sessões A recebem; B não; revogação corta A sem afetar B', async () => {
    const clinic = bootClinicDb()
    const clock = clinic.clock
    try {
      ensureRealtimeFence(clinic.db, clock)
      const caller = workerCaller('clinic-demo-a')
      ingestContactMessage(
        clinic.db,
        caller,
        {
          providerEventKey: 'wa:rt:1',
          channel: 'whatsapp', address: '5511999000100',
          body: 'olá',
        },
        clock,
      )
      const evt = appendRealtimeEvent(
        clinic.db,
        {
          tenantId: 'clinic-demo-a',
          type: 'contact.upserted',
          entityType: 'contact',
          entityId: 'c',
          eventId: 'evt_fan',
          payload: { preview: 'olá' },
        },
        clock,
      )

      const socketA1 = fakeSocket({
        connectionId: 'ws_a1',
        clerkUserId: 'user_synth_attendant_a',
        sessionId: 'sess_a1',
        role: 'attendant',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const socketA2 = fakeSocket({
        connectionId: 'ws_a2',
        clerkUserId: 'user_synth_owner_a',
        sessionId: 'sess_a2',
        role: 'owner',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const socketB = fakeSocket({
        connectionId: 'ws_b',
        clerkUserId: 'user_synth_multi',
        sessionId: 'sess_b',
        role: 'attendant',
        tenantId: 'clinic-demo-b',
        authEpoch: 0,
        connectedAt: 1,
      })

      const grants = new Map<string, 'owner' | 'attendant' | 'deny' | 'unavailable'>([
        ['clinic-demo-a:user_synth_attendant_a', 'attendant'],
        ['clinic-demo-a:user_synth_owner_a', 'owner'],
        ['clinic-demo-b:user_synth_multi', 'attendant'],
      ])
      const authority = createMapAccessAuthority(grants)

      const first = await deliverEventToSockets(
        clinic.db,
        [socketA1, socketA2, socketB],
        evt,
        authority,
        clock,
      )
      expect(first.delivered.sort()).toEqual(['ws_a1', 'ws_a2'])
      expect(socketB.sent).toEqual([])

      denyUserAccess(clinic.db, clock, {
        clerkUserId: 'user_synth_attendant_a',
        reason: 'membership_revoked',
        source: 'membership_revoke',
      })
      grants.set('clinic-demo-a:user_synth_attendant_a', 'deny')

      const evt2 = appendRealtimeEvent(
        clinic.db,
        {
          tenantId: 'clinic-demo-a',
          type: 'contact.upserted',
          entityType: 'contact',
          entityId: 'c',
          eventId: 'evt_fan_2',
          payload: { preview: 'depois' },
        },
        clock,
      )
      const second = await deliverEventToSockets(
        clinic.db,
        [socketA1, socketA2, socketB],
        evt2,
        authority,
        clock,
      )
      expect(second.revoked).toContain('ws_a1')
      expect(second.delivered).toEqual(['ws_a2'])
      expect(socketA1.closed.length).toBeGreaterThan(0)
      expect(JSON.parse(socketA1.sent.at(-1)!).type).toBe('access_revoked')
      expect(socketB.sent).toEqual([])
    } finally {
      clinic.close()
    }
  })

  it('booking_frame.updated: A recebe; B não; revoke corta; clear chega (#472)', async () => {
    const clinic = bootClinicDb()
    const clock = clinic.clock
    try {
      ensureRealtimeFence(clinic.db, clock)
      const { saveBookingFrame, clearBookingFrame } = await import('../clinic/ai/schedule-session')
      const { createConversation } = await import('../clinic/inbox/conversations')
      const { upsertContact } = await import('../clinic/contacts')
      const { bindOrAssertTenant } = await import('../clinic/tenant')
      const { workerCaller } = await import('../clinic')
      const tenantId = 'clinic-demo-a'
      bindOrAssertTenant(clinic.db, workerCaller(tenantId), clock)
      const contact = upsertContact(
        clinic.db,
        { tenantId, channel: 'whatsapp', address: '5511999000472', displayName: 'BF' },
        clock,
      )
      const cnv = createConversation(
        clinic.db,
        { tenantId, contactId: contact.id, status: 'open' },
        clock,
      )
      const { outbox: saveOb } = saveBookingFrame(
        clinic.db,
        tenantId,
        cnv.id,
        { serviceId: 'svc1', phase: 'coletando', catalogVersion: '1:1' },
        clock,
      )
      expect(saveOb?.type).toBe('booking_frame.updated')
      const evt = appendRealtimeEvent(
        clinic.db,
        {
          tenantId,
          type: 'booking_frame.updated',
          entityType: 'conversation',
          entityId: cnv.id,
          eventId: `rt:${saveOb!.idempotencyKey}`,
          payload: JSON.parse(saveOb!.payloadJson) as Record<string, unknown>,
        },
        clock,
      )
      const socketA = fakeSocket({
        connectionId: 'ws_bf_a',
        clerkUserId: 'user_synth_owner_a',
        sessionId: 'sess_bf_a',
        role: 'owner',
        tenantId,
        authEpoch: 0,
        connectedAt: 1,
      })
      const socketRevoked = fakeSocket({
        connectionId: 'ws_bf_rev',
        clerkUserId: 'user_synth_attendant_a',
        sessionId: 'sess_bf_rev',
        role: 'attendant',
        tenantId,
        authEpoch: 0,
        connectedAt: 1,
      })
      const socketB = fakeSocket({
        connectionId: 'ws_bf_b',
        clerkUserId: 'user_synth_multi',
        sessionId: 'sess_bf_b',
        role: 'attendant',
        tenantId: 'clinic-demo-b',
        authEpoch: 0,
        connectedAt: 1,
      })
      const grants = new Map<string, 'owner' | 'attendant' | 'deny' | 'unavailable'>([
        ['clinic-demo-a:user_synth_owner_a', 'owner'],
        ['clinic-demo-a:user_synth_attendant_a', 'attendant'],
        ['clinic-demo-b:user_synth_multi', 'attendant'],
      ])
      const authority = createMapAccessAuthority(grants)
      const first = await deliverEventToSockets(
        clinic.db,
        [socketA, socketRevoked, socketB],
        evt,
        authority,
        clock,
      )
      expect(first.delivered.sort()).toEqual(['ws_bf_a', 'ws_bf_rev'])
      expect(socketB.sent).toEqual([])

      denyUserAccess(clinic.db, clock, {
        clerkUserId: 'user_synth_attendant_a',
        reason: 'membership_revoked',
        source: 'membership_revoke',
      })
      grants.set('clinic-demo-a:user_synth_attendant_a', 'deny')

      const clearOb = clearBookingFrame(clinic.db, tenantId, cnv.id, clock)
      expect(clearOb?.type).toBe('booking_frame.updated')
      const clearEvt = appendRealtimeEvent(
        clinic.db,
        {
          tenantId,
          type: 'booking_frame.updated',
          entityType: 'conversation',
          entityId: cnv.id,
          eventId: `rt:${clearOb!.idempotencyKey}`,
          payload: JSON.parse(clearOb!.payloadJson) as Record<string, unknown>,
        },
        clock,
      )
      const second = await deliverEventToSockets(
        clinic.db,
        [socketA, socketRevoked, socketB],
        clearEvt,
        authority,
        clock,
      )
      expect(second.delivered).toEqual(['ws_bf_a'])
      expect(second.revoked).toContain('ws_bf_rev')
      expect(socketB.sent).toEqual([])
      expect(JSON.parse(socketA.sent.at(-1)!)).toMatchObject({
        type: 'event',
        eventType: 'booking_frame.updated',
      })
    } finally {
      clinic.close()
    }
  })

  it('authority unavailable → fail closed (não entrega payload clínico)', async () => {
    const { db, clock, close } = bootClinicDb()
    try {
      ensureRealtimeFence(db, clock)
      const evt = appendRealtimeEvent(
        db,
        {
          tenantId: 'clinic-demo-a',
          type: 'contact.upserted',
          entityType: 'contact',
          entityId: 'c',
          eventId: 'evt_unavail',
          payload: { secret: true },
        },
        clock,
      )
      const ws = fakeSocket({
        connectionId: 'ws_x',
        clerkUserId: 'user_synth_attendant_a',
        sessionId: 's',
        role: 'attendant',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const authority = createMapAccessAuthority(
        new Map([['clinic-demo-a:user_synth_attendant_a', 'unavailable']]),
      )
      const result = await deliverEventToSockets(db, [ws], evt, authority, clock)
      expect(result.skippedUnavailable).toEqual(['ws_x'])
      expect(result.delivered).toEqual([])
      expect(ws.sent).toEqual([])
      // ADR-0023 §2.1: o socket saltado fica no log, sem payload nem ids de pessoas.
      const entry = fanoutLogEntry(evt, result)
      expect(entry).toEqual({
        level: 'warn',
        event: 'realtime.fanout',
        tenantId: 'clinic-demo-a',
        eventType: 'contact.upserted',
        seq: evt.seq,
        delivered: 0,
        skippedUnavailable: 1,
        revoked: 0,
      })
      expect(JSON.stringify(entry)).not.toContain('secret')
      expect(JSON.stringify(entry)).not.toContain('user_synth')
    } finally {
      close()
    }
  })

  it('fanoutLogEntry: entrega completa não gera linha; revogação sozinha é info', () => {
    const evt = { tenantId: 't', type: 'x', seq: 7 }
    expect(fanoutLogEntry(evt, { delivered: ['a', 'b'], revoked: [], skippedUnavailable: [] })).toBeNull()
    expect(fanoutLogEntry(evt, { delivered: [], revoked: [], skippedUnavailable: [] })).toBeNull()
    expect(fanoutLogEntry(evt, { delivered: ['a'], revoked: ['b'], skippedUnavailable: [] })).toMatchObject({
      level: 'info',
      delivered: 1,
      revoked: 1,
      skippedUnavailable: 0,
    })
    expect(fanoutLogEntry(evt, { delivered: ['a'], revoked: ['b'], skippedUnavailable: ['c'] })).toMatchObject({
      level: 'warn',
      skippedUnavailable: 1,
    })
  })

  it('cache positivo antigo: attachment não concede após deny no D1', async () => {
    const { db, clock, close } = bootClinicDb()
    try {
      ensureRealtimeFence(db, clock)
      const evt = appendRealtimeEvent(
        db,
        {
          tenantId: 'clinic-demo-a',
          type: 'x',
          entityType: 'contact',
          entityId: 'c',
          eventId: 'evt_stale',
          payload: { x: 1 },
        },
        clock,
      )
      // Attachment ainda “parece” válido (authEpoch 0, role attendant).
      const ws = fakeSocket({
        connectionId: 'ws_stale',
        clerkUserId: 'user_synth_attendant_a',
        sessionId: 'old',
        role: 'attendant',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const authority = createMapAccessAuthority(
        new Map([['clinic-demo-a:user_synth_attendant_a', 'deny']]),
      )
      const result = await deliverEventToSockets(db, [ws], evt, authority, clock)
      expect(result.revoked).toEqual(['ws_stale'])
      expect(getAccessDenial(db, 'user_synth_attendant_a')).toBeTruthy()
      expect(JSON.parse(ws.sent[0]!).type).toBe('access_revoked')
    } finally {
      close()
    }
  })

  it('tenant suspenso fecha todos os sockets da clínica', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      ensureRealtimeFence(db, clock)
      setTenantSuspendedFence(db, clock, true)
      expect(localFenceBlocks(db, 'anyone').blocked).toBe(true)

      const ws = fakeSocket({
        connectionId: 'ws_t',
        clerkUserId: 'user_synth_owner_a',
        sessionId: 's',
        role: 'owner',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const closed = closeUserSockets(
        [ws],
        'clinic-demo-a',
        'user_synth_owner_a',
        'tenant_not_active',
      )
      expect(closed).toEqual(['ws_t'])
    } finally {
      close()
    }
  })
})

describe('Realtime — revogação D1 com falha de notificação DO (#23)', () => {
  it('D1 confirma revoke mesmo se DO falhar; B preservado', async () => {
    const admin = bootAdminDb()
    const clock = createControllableClock(1_000_000)
    try {
      const result = await revokeMembershipAndPropagate(
        admin.db,
        clock,
        createFailingInvalidator('simulated_do_down'),
        {
          tenantId: 'clinic-demo-a',
          clerkUserId: 'user_synth_attendant_a',
          actorClerkUserId: 'user_synth_owner_a',
        },
      )
      expect(result.membership.status).toBe('revoked')
      expect(result.doNotified).toBe(false)
      expect(result.doError).toBe('simulated_do_down')

      const multiA = admin.db.get<{ status: string }>(
        `SELECT status FROM tenant_memberships
         WHERE tenant_id = ? AND clerk_user_id = ?`,
        'clinic-demo-a',
        'user_synth_multi',
      )
      const multiB = admin.db.get<{ status: string }>(
        `SELECT status FROM tenant_memberships
         WHERE tenant_id = ? AND clerk_user_id = ?`,
        'clinic-demo-b',
        'user_synth_multi',
      )
      expect(multiA?.status).toBe('active')
      expect(multiB?.status).toBe('active')
    } finally {
      admin.close()
    }
  })
})

describe('Realtime — audience owners (#26)', () => {
  it('support.request.created entrega só a owners; attendant não recebe', async () => {
    const clinic = bootClinicDb()
    try {
      ensureRealtimeFence(clinic.db, clinic.clock)
      const evt = appendRealtimeEvent(
        clinic.db,
        {
          tenantId: 'clinic-demo-a',
          type: 'support.request.created',
          entityType: 'support_access_request',
          entityId: 'sar_1',
          eventId: 'evt_sar_1',
          audience: 'owners',
          payload: { requestId: 'sar_1', status: 'pending' },
        },
        clinic.clock,
      )
      expect(isEventVisibleToRole(evt.payload, 'owner')).toBe(true)
      expect(isEventVisibleToRole(evt.payload, 'attendant')).toBe(false)

      const owner = fakeSocket({
        connectionId: 'ws_owner',
        clerkUserId: 'user_synth_owner_a',
        sessionId: 'sess_o',
        role: 'owner',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const attendant = fakeSocket({
        connectionId: 'ws_att',
        clerkUserId: 'user_synth_attendant_a',
        sessionId: 'sess_a',
        role: 'attendant',
        tenantId: 'clinic-demo-a',
        authEpoch: 0,
        connectedAt: 1,
      })
      const authority = createMapAccessAuthority(
        new Map([
          ['clinic-demo-a:user_synth_owner_a', 'owner'],
          ['clinic-demo-a:user_synth_attendant_a', 'attendant'],
        ]),
      )
      const result = await deliverEventToSockets(
        clinic.db,
        [owner, attendant],
        evt,
        authority,
        clinic.clock,
      )
      expect(result.delivered).toEqual(['ws_owner'])
      expect(owner.sent).toHaveLength(1)
      expect(attendant.sent).toHaveLength(0)
    } finally {
      clinic.close()
    }
  })
})
