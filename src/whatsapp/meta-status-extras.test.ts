/**
 * DEC-332 (vii) e (ix): o erro e o pricing que a Meta manda num estado chegam à intenção de envio
 * em todos os caminhos — estado depois do envio, estado antes do envio (órfão reaplicado) e
 * recusa na própria resposta ao envio. Antes, `errors` e `pricing` eram descartados.
 */
import { describe, expect, it } from 'vitest'
import { bootClinicDb } from '../clinic/test-db'
import { ingestContactMessage, queueCaller, workerCaller } from '../clinic'
import { syncWhatsappChannel } from '../clinic/whatsapp/channel'
import {
  applyOutboundSendResultOp,
  reconcileOutboundStatusOp,
  sendOutboundMessageOp,
} from '../clinic/inbox/operations'
import type { ClinicDb } from '../clinic/store'
import { parseWhatsappWebhookPayload } from './webhook-parse'

const T_A = 'clinic-demo-a'
const ATT = 'user_synth_attendant_a'

function statusPayload(status: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'e',
        changes: [
          { field: 'messages', value: { metadata: { phone_number_id: 'pn_1' }, statuses: [status] } },
        ],
      },
    ],
  }
}

function parseOne(status: Record<string, unknown>) {
  const item = parseWhatsappWebhookPayload(statusPayload(status)).items[0]
  if (!item || item.kind !== 'status') throw new Error('sem estado')
  return item
}

describe('parser — erro e pricing de um estado', () => {
  it('lê o código do primeiro erro e as palavras do pricing', () => {
    const item = parseOne({
      id: 'wamid.1',
      status: 'failed',
      timestamp: '1700000000',
      errors: [{ code: 131042, title: 'payment' }, { code: 1 }],
      pricing: { billable: true, pricing_model: 'PMP', category: 'service', type: 'free_customer_service' },
    })
    expect(item).toMatchObject({
      metaErrorCode: 131042,
      pricingCategory: 'service',
      pricingType: 'free_customer_service',
    })
  })

  it('aceita o código em texto; sem erros nem pricing fica tudo null', () => {
    expect(parseOne({ id: 'w', status: 'failed', errors: [{ code: '131042' }] }).metaErrorCode).toBe(131042)
    expect(parseOne({ id: 'w', status: 'delivered' })).toMatchObject({
      metaErrorCode: null,
      pricingCategory: null,
      pricingType: null,
    })
  })

  it('valores estranhos não passam: código não inteiro, pricing com espaços, maiúsculas ou longo', () => {
    const item = parseOne({
      id: 'w',
      status: 'failed',
      errors: [{ code: 'abc' }],
      pricing: { category: 'Service <b>', type: 'x'.repeat(41) },
    })
    expect(item).toMatchObject({ metaErrorCode: null, pricingCategory: null, pricingType: null })
    expect(parseOne({ id: 'w', status: 'failed', errors: [{ code: -3 }] }).metaErrorCode).toBeNull()
    expect(parseOne({ id: 'w', status: 'failed', errors: 'oops' }).metaErrorCode).toBeNull()
  })
})

function setup() {
  const boot = bootClinicDb()
  syncWhatsappChannel(
    boot.db,
    T_A,
    {
      status: 'connected',
      bindingId: 'bind_332',
      phoneNumberId: 'pn_332',
      wabaId: 'waba_332',
      displayPhone: '+15551230000',
      action: 'channel_connected',
    },
    boot.clock,
  )
  const caller = workerCaller(T_A, ATT)
  const ing = ingestContactMessage(
    boot.db,
    caller,
    { providerEventKey: 'wa:332:in', channel: 'whatsapp', address: '5511999000332', body: 'oi' },
    boot.clock,
  )
  let n = 0
  const send = () => {
    n += 1
    const sent = sendOutboundMessageOp(
      boot.db,
      caller,
      {
        conversationId: ing.conversation!.id,
        body: `resposta ${n}`,
        clientRequestId: `cr-332-${n}`,
        authorClerkUserId: ATT,
        authorDisplayName: 'Ana',
      },
      boot.clock,
    )
    const ob = sent.outbox.find((o) => o.type === 'channel.send')!
    return { outboundId: sent.value.outbound.id, ob }
  }
  return { ...boot, send }
}

function row(db: ClinicDb, outboundId: string) {
  return db.get<{
    delivery_state: string
    failure_reason: string | null
    meta_error_code: number | null
    pricing_category: string | null
    pricing_type: string | null
  }>(
    `SELECT delivery_state, failure_reason, meta_error_code, pricing_category, pricing_type
     FROM outbound_messages WHERE tenant_id = ? AND id = ?`,
    T_A,
    outboundId,
  )!
}

describe('DO — o que a Meta diz de cada envio fica na intenção de envio', () => {
  it('estado failed depois do envio: guarda o código e diz qual no motivo', () => {
    const { db, clock, close, send } = setup()
    try {
      const { outboundId, ob } = send()
      applyOutboundSendResultOp(
        db,
        queueCaller(T_A),
        {
          outboundId,
          outboxEventId: ob.id,
          idempotencyKey: ob.idempotencyKey,
          outcome: 'succeeded',
          providerMessageId: 'wamid.a',
        },
        clock,
      )
      reconcileOutboundStatusOp(
        db,
        queueCaller(T_A),
        {
          providerEventKey: 'st:a:failed',
          statusMessageId: 'wamid.a',
          status: 'failed',
          providerErrorCode: 131042,
          pricingCategory: 'service',
          pricingType: 'regular',
        },
        clock,
      )
      expect(row(db, outboundId)).toEqual({
        delivery_state: 'failed',
        failure_reason: 'meta_status_131042',
        meta_error_code: 131042,
        pricing_category: 'service',
        pricing_type: 'regular',
      })
    } finally {
      close()
    }
  })

  it('failed sem erros mantém o motivo antigo; um código não grava quando o estado não é failed', () => {
    const { db, clock, close, send } = setup()
    try {
      const a = send()
      const b = send()
      for (const [x, wamid] of [
        [a, 'wamid.b1'],
        [b, 'wamid.b2'],
      ] as const) {
        applyOutboundSendResultOp(
          db,
          queueCaller(T_A),
          {
            outboundId: x.outboundId,
            outboxEventId: x.ob.id,
            idempotencyKey: x.ob.idempotencyKey,
            outcome: 'succeeded',
            providerMessageId: wamid,
          },
          clock,
        )
      }
      reconcileOutboundStatusOp(
        db,
        queueCaller(T_A),
        { providerEventKey: 'st:b1', statusMessageId: 'wamid.b1', status: 'failed' },
        clock,
      )
      reconcileOutboundStatusOp(
        db,
        queueCaller(T_A),
        { providerEventKey: 'st:b2', statusMessageId: 'wamid.b2', status: 'delivered', providerErrorCode: 131042 },
        clock,
      )
      expect(row(db, a.outboundId)).toMatchObject({ failure_reason: 'failed', meta_error_code: null })
      expect(row(db, b.outboundId)).toMatchObject({ delivery_state: 'delivered', meta_error_code: null })
    } finally {
      close()
    }
  })

  it('pricing grava mesmo com estados fora de ordem e nunca é apagado por um estado sem pricing', () => {
    const { db, clock, close, send } = setup()
    try {
      const { outboundId, ob } = send()
      applyOutboundSendResultOp(
        db,
        queueCaller(T_A),
        {
          outboundId,
          outboxEventId: ob.id,
          idempotencyKey: ob.idempotencyKey,
          outcome: 'succeeded',
          providerMessageId: 'wamid.c',
        },
        clock,
      )
      reconcileOutboundStatusOp(
        db,
        queueCaller(T_A),
        { providerEventKey: 'st:c:read', statusMessageId: 'wamid.c', status: 'read' },
        clock,
      )
      // «delivered» chega depois de «read»: não avança, mas o pricing entra.
      reconcileOutboundStatusOp(
        db,
        queueCaller(T_A),
        {
          providerEventKey: 'st:c:del',
          statusMessageId: 'wamid.c',
          status: 'delivered',
          pricingCategory: 'service',
          pricingType: 'free_customer_service',
        },
        clock,
      )
      expect(row(db, outboundId)).toMatchObject({
        delivery_state: 'read',
        pricing_category: 'service',
        pricing_type: 'free_customer_service',
      })
    } finally {
      close()
    }
  })

  it('estado failed que chega antes do resultado do envio (órfão) é reaplicado com o código e o pricing', () => {
    const { db, clock, close, send } = setup()
    try {
      const { outboundId, ob } = send()
      reconcileOutboundStatusOp(
        db,
        queueCaller(T_A),
        {
          providerEventKey: 'st:d:failed',
          statusMessageId: 'wamid.d',
          status: 'failed',
          providerErrorCode: 131042,
          pricingCategory: 'service',
          pricingType: 'regular',
        },
        clock,
      )
      applyOutboundSendResultOp(
        db,
        queueCaller(T_A),
        {
          outboundId,
          outboxEventId: ob.id,
          idempotencyKey: ob.idempotencyKey,
          outcome: 'succeeded',
          providerMessageId: 'wamid.d',
        },
        clock,
      )
      expect(row(db, outboundId)).toEqual({
        delivery_state: 'failed',
        failure_reason: 'meta_status_131042',
        meta_error_code: 131042,
        pricing_category: 'service',
        pricing_type: 'regular',
      })
    } finally {
      close()
    }
  })

  it('recusa na resposta ao envio: guarda o código da Graph', () => {
    const { db, clock, close, send } = setup()
    try {
      const { outboundId, ob } = send()
      applyOutboundSendResultOp(
        db,
        queueCaller(T_A),
        {
          outboundId,
          outboxEventId: ob.id,
          idempotencyKey: ob.idempotencyKey,
          outcome: 'failed',
          errorCode: 'meta_http_400_131042',
          providerErrorCode: 131042,
        },
        clock,
      )
      expect(row(db, outboundId)).toMatchObject({
        delivery_state: 'failed',
        failure_reason: 'meta_http_400_131042',
        meta_error_code: 131042,
      })
    } finally {
      close()
    }
  })
})
