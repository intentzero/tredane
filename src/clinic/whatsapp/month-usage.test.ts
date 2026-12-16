import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { upsertContact } from '../contacts'
import { createConversation } from '../inbox/conversations'
import { bootClinicDb } from '../test-db'
import type { ClinicDb } from '../store'
import { readWhatsappMonthUsage, WHATSAPP_FREE_SERVICE_MESSAGES } from './month-usage'

const TENANT = 'clinic-demo-a'
// 15/12/2026 12:00 em Brasília (UTC−3).
const NOW = Date.UTC(2026, 11, 15, 15, 0, 0)

let seq = 0
function send(
  db: ClinicDb,
  convId: string,
  kind: 'text' | 'template' | 'interactive',
  state: string,
  at: number,
  opts: { metaErrorCode?: number; updatedAt?: number } = {},
) {
  seq += 1
  const msgId = `msg_${seq}`
  db.run(
    `INSERT INTO messages (id, tenant_id, conversation_id, direction, body, delivery_state, created_at)
     VALUES (?, ?, ?, 'outbound', 'x', ?, ?)`,
    msgId,
    TENANT,
    convId,
    state,
    at,
  )
  db.run(
    `INSERT INTO outbound_messages (id, tenant_id, conversation_id, message_id, client_request_id,
      kind, delivery_state, created_at, updated_at, meta_error_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    `out_${seq}`,
    TENANT,
    convId,
    msgId,
    `cr_${seq}`,
    kind,
    state,
    at,
    opts.updatedAt ?? at,
    opts.metaErrorCode ?? null,
  )
}

function setup() {
  const clock = createControllableClock(NOW)
  const boot = bootClinicDb({ clock })
  upsertContact(boot.db, { tenantId: TENANT, channel: 'whatsapp', address: '5511900000000', displayName: 'Synth', id: 'ct_1' }, clock)
  createConversation(boot.db, { tenantId: TENANT, contactId: 'ct_1', status: 'open', id: 'conv_1' }, clock)
  return { ...boot, clock }
}

describe('DEC-332 — mensagens do WhatsApp no mês', () => {
  it('conta respostas e modelos aceitos pela Meta no mês da clínica', () => {
    const { db, clock, close } = setup()
    try {
      send(db, 'conv_1', 'text', 'delivered', NOW - 1000)
      send(db, 'conv_1', 'interactive', 'read', NOW - 2000)
      send(db, 'conv_1', 'text', 'accepted', NOW - 3000)
      send(db, 'conv_1', 'template', 'delivered', NOW - 4000)
      const u = readWhatsappMonthUsage(db, TENANT, clock)
      expect(u).toEqual({
        month: '2026-12',
        today: '2026-12-15',
        replies: 3,
        templates: 1,
        freeServiceMessages: WHATSAPP_FREE_SERVICE_MESSAGES,
        paymentBlocked: false,
        undeliveredReplies: 0,
      })
    } finally {
      close()
    }
  })

  it('não conta envios pendentes, falhados ou sem estado', () => {
    const { db, clock, close } = setup()
    try {
      for (const state of ['pending', 'failed', 'unknown']) send(db, 'conv_1', 'text', state, NOW - 1000)
      send(db, 'conv_1', 'template', 'failed', NOW - 1000)
      const u = readWhatsappMonthUsage(db, TENANT, clock)
      expect(u.replies).toBe(0)
      expect(u.templates).toBe(0)
    } finally {
      close()
    }
  })

  it('o mês começa à meia-noite no fuso da clínica, não em UTC', () => {
    const { db, clock, close } = setup()
    try {
      // 01/12/2026 02:00 UTC = 30/11 23:00 em Brasília: fica fora de dezembro.
      send(db, 'conv_1', 'text', 'delivered', Date.UTC(2026, 11, 1, 2, 0, 0))
      // 01/12/2026 03:00 UTC = 01/12 00:00 em Brasília: entra.
      send(db, 'conv_1', 'text', 'delivered', Date.UTC(2026, 11, 1, 3, 0, 0))
      // 01/01/2027 02:59 UTC = 31/12 23:59 em Brasília: ainda é dezembro.
      send(db, 'conv_1', 'text', 'delivered', Date.UTC(2027, 0, 1, 2, 59, 0))
      const u = readWhatsappMonthUsage(db, TENANT, clock)
      expect(u.replies).toBe(2)
    } finally {
      close()
    }
  })

  it('em janeiro volta a zero e conta só o mês novo', () => {
    const { db, clock, close } = setup()
    try {
      send(db, 'conv_1', 'text', 'delivered', NOW)
      clock.set(Date.UTC(2027, 0, 1, 3, 30, 0))
      send(db, 'conv_1', 'text', 'delivered', Date.UTC(2027, 0, 1, 3, 10, 0))
      const u = readWhatsappMonthUsage(db, TENANT, clock)
      expect(u.month).toBe('2027-01')
      expect(u.replies).toBe(1)
    } finally {
      close()
    }
  })

  it('sem cartão (DEC-332 (viii)): 131042 depois da última entregue bloqueia e conta as respostas recusadas', () => {
    const { db, clock, close } = setup()
    try {
      send(db, 'conv_1', 'text', 'delivered', NOW - 5000, { updatedAt: NOW - 5000 })
      send(db, 'conv_1', 'text', 'failed', NOW - 4000, { metaErrorCode: 131042, updatedAt: NOW - 4000 })
      send(db, 'conv_1', 'interactive', 'failed', NOW - 3000, { metaErrorCode: 131042, updatedAt: NOW - 3000 })
      send(db, 'conv_1', 'template', 'failed', NOW - 2000, { metaErrorCode: 131042, updatedAt: NOW - 2000 })
      // Outra falha qualquer não conta como pagamento.
      send(db, 'conv_1', 'text', 'failed', NOW - 1000, { metaErrorCode: 131026, updatedAt: NOW - 1000 })
      const u = readWhatsappMonthUsage(db, TENANT, clock)
      expect(u.paymentBlocked).toBe(true)
      expect(u.undeliveredReplies).toBe(2)
      expect(u.replies).toBe(1)
    } finally {
      close()
    }
  })

  it('uma entregue depois do 131042 desbloqueia (a clínica cadastrou o cartão)', () => {
    const { db, clock, close } = setup()
    try {
      send(db, 'conv_1', 'text', 'failed', NOW - 4000, { metaErrorCode: 131042, updatedAt: NOW - 4000 })
      send(db, 'conv_1', 'text', 'delivered', NOW - 1000, { updatedAt: NOW - 1000 })
      const u = readWhatsappMonthUsage(db, TENANT, clock)
      expect(u.paymentBlocked).toBe(false)
      expect(u.undeliveredReplies).toBe(0)
    } finally {
      close()
    }
  })

  it('um envio aceite que a Meta recusou depois não conta como resposta', () => {
    const { db, clock, close } = setup()
    try {
      send(db, 'conv_1', 'text', 'accepted', NOW - 1000, { metaErrorCode: 131026 })
      send(db, 'conv_1', 'text', 'delivered', NOW - 1000)
      expect(readWhatsappMonthUsage(db, TENANT, clock).replies).toBe(1)
    } finally {
      close()
    }
  })

  it('um 131042 do mês passado não bloqueia o mês novo', () => {
    const { db, clock, close } = setup()
    try {
      send(db, 'conv_1', 'text', 'failed', Date.UTC(2026, 10, 30, 12, 0, 0), { metaErrorCode: 131042 })
      expect(readWhatsappMonthUsage(db, TENANT, clock).paymentBlocked).toBe(false)
    } finally {
      close()
    }
  })
})
