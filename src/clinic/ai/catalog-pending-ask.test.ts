import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { upsertContact } from '../contacts'
import { createConversation } from '../inbox/conversations'
import { bootClinicDb } from '../test-db'
import {
  CATALOG_PENDING_ASK_TTL_MS,
  catalogAskOf,
  getCatalogPendingAsk,
  setCatalogPendingAsk,
} from './catalog-pending-ask'

const NOW = Date.parse('2026-12-06T10:00:00-03:00')
const QUESTION = 'Qual serviço você quer? Temos Bronzeamento, Massagem.'

function setup() {
  const clock = createControllableClock(NOW)
  const boot = bootClinicDb({ clock })
  const tenantId = 'clinic-demo-a'
  const contact = upsertContact(boot.db, { tenantId, channel: 'whatsapp', address: '550000000901', displayName: 'Cliente' }, clock)
  const cnv = createConversation(boot.db, { tenantId, contactId: contact.id }, clock)
  setCatalogPendingAsk(
    boot.db,
    tenantId,
    cnv.id,
    { ask: 'price', expects: 'service', serviceId: null, question: QUESTION },
    clock,
  )
  return { ...boot, clock, tenantId, cnv }
}

describe('pergunta pendente do catálogo (DEC-222, migração 0084)', () => {
  it('vale enquanto a última mensagem enviada for a pergunta (com ou sem texto anexo)', () => {
    const { db, close, clock, tenantId, cnv } = setup()
    try {
      const anexo = `${QUESTION}\n\nPara agendar, toque em «Abrir agenda».`
      expect(getCatalogPendingAsk(db, tenantId, cnv.id, { nowMs: clock.nowMs(), lastOutboundBody: anexo })).toMatchObject({
        ask: 'price',
        expects: 'service',
        serviceId: null,
      })
    } finally {
      close()
    }
  })

  it('outra resposta entretanto fecha a pergunta (e apaga o estado)', () => {
    const { db, close, clock, tenantId, cnv } = setup()
    try {
      expect(
        getCatalogPendingAsk(db, tenantId, cnv.id, { nowMs: clock.nowMs(), lastOutboundBody: 'R$ 150,00, 60 min.' }),
      ).toBeNull()
      expect(getCatalogPendingAsk(db, tenantId, cnv.id, { nowMs: clock.nowMs(), lastOutboundBody: QUESTION })).toBeNull()
    } finally {
      close()
    }
  })

  it('caduca depois do prazo', () => {
    const { db, close, tenantId, cnv } = setup()
    try {
      expect(
        getCatalogPendingAsk(db, tenantId, cnv.id, {
          nowMs: NOW + CATALOG_PENDING_ASK_TTL_MS + 1,
          lastOutboundBody: QUESTION,
        }),
      ).toBeNull()
    } finally {
      close()
    }
  })

  it('isola por clínica', () => {
    const { db, close, clock, cnv } = setup()
    try {
      expect(getCatalogPendingAsk(db, 'clinic-demo-b', cnv.id, { nowMs: clock.nowMs(), lastOutboundBody: QUESTION })).toBeNull()
    } finally {
      close()
    }
  })

  it('preço e duração na mesma frase contam como os dois', () => {
    expect(catalogAskOf({ price: true, duration: true })).toBe('price_duration')
    expect(catalogAskOf({ price: false, duration: true })).toBe('duration')
    expect(catalogAskOf({ price: false, duration: false })).toBeNull()
  })
})
