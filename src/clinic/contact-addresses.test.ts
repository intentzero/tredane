/**
 * O contato é achado por (canal, endereço), não pelo número do WhatsApp (ADR-0024 §3.5, F4).
 * Um segundo canal (aqui o fictício `lab`) com o mesmo texto de endereço é outra pessoa;
 * a lápide da DEC-099 vale só para o par apagado; a busca lê o endereço.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import { findContactByAddress, getContact } from './contacts'
import { ingestContactMessage, workerCaller } from './index'
import { conversationChannel, listConversations } from './inbox/conversations'
import { deleteContactOp } from './retention/contact-delete'
import { findContactTombstone } from './retention/tombstones'
import { bootClinicDb } from './test-db'

const tenantId = 'clinic-demo-enderecos'
const caller = workerCaller(tenantId, 'user_synth_owner_a')

describe('contato por (canal, endereço)', () => {
  it('o mesmo endereço noutro canal é outro contato, com a conversa no seu canal', () => {
    const clock = createControllableClock(Date.UTC(2026, 11, 15, 12))
    const { db, close } = bootClinicDb({ clock })
    try {
      const wa = ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'evt-1', channel: 'whatsapp', address: '5511900000001', body: 'oi' },
        clock,
      )
      const lab = ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'evt-2', channel: 'lab', address: '5511900000001', body: 'olá' },
        clock,
      )
      expect(wa.contact!.id).not.toBe(lab.contact!.id)
      expect(getContact(db, tenantId, lab.contact!.id)).toMatchObject({
        channel: 'lab',
        address: '5511900000001',
      })
      expect(conversationChannel(db, tenantId, wa.conversation!.id)).toBe('whatsapp')
      expect(conversationChannel(db, tenantId, lab.conversation!.id)).toBe('lab')

      const again = ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'evt-3', channel: 'whatsapp', address: '5511900000001', body: 'de novo' },
        clock,
      )
      expect(again.contact!.id).toBe(wa.contact!.id)
    } finally {
      close()
    }
  })

  it('a lápide guarda (canal, endereço) e só esse par; a busca acha pelo endereço', () => {
    const clock = createControllableClock(Date.UTC(2026, 11, 15, 12))
    const { db, close } = bootClinicDb({ clock })
    try {
      const wa = ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'evt-a', channel: 'whatsapp', address: '5511900000077', body: 'oi' },
        clock,
      )
      ingestContactMessage(
        db,
        caller,
        { providerEventKey: 'evt-b', channel: 'lab', address: '5511900000077', body: 'oi' },
        clock,
      )
      expect(listConversations(db, tenantId, { q: '900000077' }).items).toHaveLength(2)

      const deleted = deleteContactOp(db, caller, wa.contact!.id, clock)
      expect(deleted.value.tombstoneAddress).toBe('5511900000077')
      expect(findContactTombstone(db, tenantId, { channel: 'whatsapp', address: '5511900000077' })).toBeTruthy()
      expect(findContactTombstone(db, tenantId, { channel: 'lab', address: '5511900000077' })).toBeUndefined()
      expect(findContactByAddress(db, tenantId, { channel: 'whatsapp', address: '5511900000077' })).toBeUndefined()
      expect(findContactByAddress(db, tenantId, { channel: 'lab', address: '5511900000077' })).toBeTruthy()
      expect(listConversations(db, tenantId, { q: '900000077' }).items).toHaveLength(1)
    } finally {
      close()
    }
  })
})
