import { describe, expect, it, vi } from 'vitest'
import {
  CHANNEL_MARK_READ_TYPE,
  CHANNEL_SEND_TYPE,
  CHANNEL_TYPING_INDICATOR_TYPE,
  parseChannelDeliveryState,
  type ChannelAdapter,
  type ChannelSendOutcome,
} from '../clinic/channel/port'
import { CHANNEL_SEND_TYPES, isChannelSendType } from '../clinic/inbox/dispatch'
import { labApplyInput, labChannelAdapter } from '../lab/channel'
import type { WorkerBindings } from '../worker/bindings'
import type { ClinicOutboxQueueMessage } from '../whatsapp/queue-types'
import {
  createWhatsappChannelAdapter,
  toChannelSendOutcome,
  whatsappStatusToChannel,
} from '../whatsapp/outbound-send'
import { dispatchChannelOutbox, SEND_RESULT_TYPE, type OutboundSendClinicStub } from './dispatch'

/*
 * Porta do canal, F1 do ADR-0024 (DEC-335). O despacho não conhece o provedor:
 * estes testes usam um adaptador falso e provam que reivindicar, esperar e gravar
 * o resultado são os mesmos para qualquer canal, e que os nomes de antes da F1
 * ainda são aceites no dia da publicação.
 */

const TENANT = 'tenant_0123456789abcdef01234567'
const env = {} as WorkerBindings

function message(type: string, payload: Record<string, unknown> = {}): ClinicOutboxQueueMessage {
  return {
    source: 'clinic_outbox',
    tenantId: TENANT,
    eventId: 'obx_1',
    type,
    idempotencyKey: `${type}:req_1`,
    payload: { outboundId: 'out_1', ...payload },
  }
}

function fakeAdapter(result: ChannelSendOutcome) {
  const send = vi.fn(async () => result)
  const markRead = vi.fn(async () => undefined)
  const adapter: ChannelAdapter = {
    name: 'fake',
    canAttempt: (p) => p.address !== '',
    send,
    markRead,
  }
  return { adapter, send, markRead }
}

function fakeStub() {
  const applied: unknown[] = []
  const stub: OutboundSendClinicStub = {
    applyOutboundSendResult: vi.fn(async (_caller, input) => {
      applied.push(input)
      return { deliveryState: 'accepted', advanced: true }
    }),
    claimOutboundSend: vi.fn(async () => ({ status: 'claimed' as const })),
    releaseOutboundSend: vi.fn(async () => ({})),
    deferOutboundSend: vi.fn(async () => ({ deferred: true as const, retryAt: 1_000, attempt: 1 })),
  }
  return { stub, applied }
}

const deps = (stub: OutboundSendClinicStub) => ({
  env,
  mode: 'inline' as const,
  clinicStub: () => stub,
  clock: { nowMs: () => 0 } as never,
})

describe('despacho do canal (ADR-0024 F1)', () => {
  it('envia pelo adaptador e grava o resultado sem vocabulário do provedor', async () => {
    const { adapter, send } = fakeAdapter({ outcome: 'succeeded', providerRef: 'ref_1' })
    const { stub, applied } = fakeStub()
    await expect(dispatchChannelOutbox(message(CHANNEL_SEND_TYPE), adapter, deps(stub))).resolves.toBe('ack')
    expect(send).toHaveBeenCalledTimes(1)
    expect(applied).toEqual([
      {
        outboundId: 'out_1',
        outboxEventId: 'obx_1',
        idempotencyKey: `${CHANNEL_SEND_TYPE}:req_1`,
        outcome: 'succeeded',
        providerMessageId: 'ref_1',
        errorCode: null,
        providerErrorCode: null,
      },
    ])
  })

  it('aceita o envio com o nome de antes da F1 (mensagens na fila no dia da publicação)', async () => {
    const { adapter, send } = fakeAdapter({ outcome: 'succeeded', providerRef: 'ref_1' })
    const { stub } = fakeStub()
    await dispatchChannelOutbox(message('whatsapp.send'), adapter, deps(stub))
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('falha com código: grava o código do provedor; recusa temporária espera em vez de gravar', async () => {
    const failed = fakeAdapter({
      outcome: 'failed',
      errorCode: 'provider_refused',
      providerErrorCode: 470,
      retryable: null,
    })
    const a = fakeStub()
    await dispatchChannelOutbox(message(CHANNEL_SEND_TYPE), failed.adapter, deps(a.stub))
    expect(a.applied).toEqual([expect.objectContaining({ outcome: 'failed', providerErrorCode: 470 })])
    expect(a.stub.deferOutboundSend).not.toHaveBeenCalled()

    const temporary = fakeAdapter({
      outcome: 'failed',
      errorCode: 'provider_busy',
      providerErrorCode: 99,
      retryable: { reason: 'pair_rate_limit' },
    })
    const b = fakeStub()
    await dispatchChannelOutbox(message(CHANNEL_SEND_TYPE), temporary.adapter, deps(b.stub))
    expect(b.stub.deferOutboundSend).toHaveBeenCalledTimes(1)
    expect(b.applied).toEqual([])
  })

  it('o adaptador que lança antes de chamar o provedor liberta o envio', async () => {
    const { stub } = fakeStub()
    const adapter: ChannelAdapter = {
      name: 'fake',
      canAttempt: () => true,
      send: async () => {
        throw new Error('credenciais ilegíveis')
      },
      markRead: async () => undefined,
    }
    await expect(dispatchChannelOutbox(message(CHANNEL_SEND_TYPE), adapter, deps(stub))).rejects.toThrow()
    expect(stub.releaseOutboundSend).toHaveBeenCalledTimes(1)
    expect(stub.applyOutboundSendResult).not.toHaveBeenCalled()
  })

  it('payload que o adaptador não consegue tentar não envia nem reivindica', async () => {
    const { adapter, send } = fakeAdapter({ outcome: 'succeeded', providerRef: 'x' })
    const { stub } = fakeStub()
    await dispatchChannelOutbox(message(CHANNEL_SEND_TYPE, { address: '' }), adapter, deps(stub))
    expect(send).not.toHaveBeenCalled()
    expect(stub.claimOutboundSend).not.toHaveBeenCalled()
  })

  it('recibo de leitura e digitação vão ao adaptador, com os nomes novos e os de antes', async () => {
    for (const [type, typing] of [
      [CHANNEL_MARK_READ_TYPE, false],
      ['whatsapp.mark_read', false],
      [CHANNEL_TYPING_INDICATOR_TYPE, true],
      ['whatsapp.typing_indicator', true],
    ] as const) {
      const { adapter, markRead, send } = fakeAdapter({ outcome: 'succeeded', providerRef: 'x' })
      const { stub } = fakeStub()
      await expect(dispatchChannelOutbox(message(type), adapter, deps(stub))).resolves.toBe('ack')
      expect(markRead).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'obx_1' }), {
        typingIndicator: typing,
      })
      expect(send).not.toHaveBeenCalled()
    }
  })

  it('resultado reaplicado da fila lê o código com o nome novo ou o de antes', async () => {
    for (const key of ['providerErrorCode', 'metaErrorCode']) {
      const { adapter } = fakeAdapter({ outcome: 'succeeded', providerRef: 'x' })
      const { stub, applied } = fakeStub()
      await dispatchChannelOutbox(
        {
          ...message(SEND_RESULT_TYPE),
          payload: {
            outboundId: 'out_1',
            outboxEventId: 'obx_1',
            idempotencyKey: 'k',
            outcome: 'failed',
            errorCode: 'e',
            [key]: 131042,
          },
        },
        adapter,
        { ...deps(stub), sleep: async () => undefined },
      )
      expect(applied).toEqual([expect.objectContaining({ providerErrorCode: 131042 })])
    }
  })

  it('outro tipo do outbox não chega ao adaptador', async () => {
    const { adapter, send, markRead } = fakeAdapter({ outcome: 'succeeded', providerRef: 'x' })
    const { stub } = fakeStub()
    await expect(dispatchChannelOutbox(message('message.created'), adapter, deps(stub))).resolves.toBe('ack')
    expect(send).not.toHaveBeenCalled()
    expect(markRead).not.toHaveBeenCalled()
  })
})

describe('nomes e estados normalizados', () => {
  it('o envio tem o nome novo primeiro e ainda reconhece o de antes', () => {
    expect(CHANNEL_SEND_TYPES[0]).toBe(CHANNEL_SEND_TYPE)
    expect(isChannelSendType(CHANNEL_SEND_TYPE)).toBe(true)
    expect(isChannelSendType('whatsapp.send')).toBe(true)
    expect(isChannelSendType('whatsapp.send_result')).toBe(false)
    expect(isChannelSendType('message.created')).toBe(false)
  })

  it('estado de entrega: o adaptador traduz, o domínio lê o novo e o guardado antes', () => {
    expect(whatsappStatusToChannel('sent')).toBe('accepted')
    expect(whatsappStatusToChannel('delivered')).toBe('delivered')
    expect(whatsappStatusToChannel('deleted')).toBe('deleted')
    expect(parseChannelDeliveryState('accepted')).toBe('accepted')
    expect(parseChannelDeliveryState('sent')).toBe('accepted')
    expect(parseChannelDeliveryState(' READ ')).toBe('read')
    expect(parseChannelDeliveryState('deleted')).toBeNull()
  })

  it('o resultado da Meta sai sem o vocabulário da Meta; só o 131056 volta a tentar', () => {
    expect(toChannelSendOutcome({ outcome: 'succeeded', providerMessageId: 'wamid.1' })).toEqual({
      outcome: 'succeeded',
      providerRef: 'wamid.1',
    })
    expect(toChannelSendOutcome({ outcome: 'failed', errorCode: 'x', metaCode: 131056 })).toEqual({
      outcome: 'failed',
      errorCode: 'x',
      providerErrorCode: 131056,
      retryable: { reason: 'pair_rate_limit' },
    })
    expect(toChannelSendOutcome({ outcome: 'failed', errorCode: 'x', metaCode: 131042 })).toMatchObject({
      providerErrorCode: 131042,
      retryable: null,
    })
    expect(toChannelSendOutcome({ outcome: 'uncertain', errorCode: 't' })).toEqual({
      outcome: 'uncertain',
      errorCode: 't',
    })
  })
})

describe('os dois adaptadores cumprem a porta', () => {
  const whatsapp = createWhatsappChannelAdapter({ env })
  const adapters: ChannelAdapter[] = [whatsapp, labChannelAdapter]

  it.each(adapters.map((a) => [a.name, a] as const))('%s recusa tentar sem o mínimo', (_name, a) => {
    expect(a.canAttempt({})).toBe(false)
  })

  it('o WhatsApp precisa do endereço; o laboratório, do envio', () => {
    expect(whatsapp.canAttempt({ outboundId: 'out_1', waId: '5511999990000' })).toBe(true)
    expect(whatsapp.canAttempt({ outboundId: 'out_1' })).toBe(false)
    expect(labChannelAdapter.canAttempt({ outboundId: 'out_1' })).toBe(true)
  })

  it('o laboratório aceita sempre, com referência própria, e o DO grava isso', async () => {
    const result = await labChannelAdapter.send({ tenantId: TENANT, eventId: 'obx_9', payload: { outboundId: 'out_9' } })
    expect(result).toEqual({ outcome: 'succeeded', providerRef: 'lab.obx_9' })
    expect(labApplyInput({ outboxEventId: 'obx_9', idempotencyKey: 'k9', outboundId: 'out_9', result })).toEqual({
      outboundId: 'out_9',
      outboxEventId: 'obx_9',
      idempotencyKey: 'k9',
      outcome: 'succeeded',
      providerMessageId: 'lab.obx_9',
      errorCode: null,
      providerErrorCode: null,
    })
    await expect(labChannelAdapter.markRead({ tenantId: TENANT, eventId: 'x', payload: {} }, { typingIndicator: true })).resolves.toBeUndefined()
  })
})
