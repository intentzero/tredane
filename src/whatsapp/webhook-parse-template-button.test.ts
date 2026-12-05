/**
 * DEC-234 — botão de resposta rápida de um modelo aprovado chega como `type: "button"`.
 */
import { describe, expect, it } from 'vitest'
import { parseWhatsappWebhookPayload } from './webhook-parse'

function payload(message: Record<string, unknown>) {
  return {
    entry: [
      {
        id: 'waba_1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn1' },
              contacts: [{ wa_id: '5511987001777', profile: { name: 'Carla' } }],
              messages: [message],
            },
          },
        ],
      },
    ],
  }
}

describe('webhook: botão de modelo', () => {
  it('vira button_reply com o payload (ou o texto) como id', () => {
    const parsed = parseWhatsappWebhookPayload(
      payload({
        id: 'wamid.T1',
        from: '5511987001777',
        timestamp: '1796400000',
        type: 'button',
        context: { id: 'wamid.ASK' },
        button: { text: 'Confirmo presença', payload: 'Confirmo presença' },
      }),
    )
    expect(parsed.items).toEqual([
      expect.objectContaining({
        kind: 'button_reply',
        providerEventKey: 'wa:msg:wamid.T1',
        buttonId: 'Confirmo presença',
        buttonTitle: 'Confirmo presença',
        contextMessageId: 'wamid.ASK',
      }),
    ])
  })

  it('sem payload usa o texto do botão', () => {
    const parsed = parseWhatsappWebhookPayload(
      payload({
        id: 'wamid.T2',
        from: '5511987001777',
        timestamp: '1796400000',
        type: 'button',
        button: { text: 'Remarcar ou cancelar' },
      }),
    )
    expect(parsed.items[0]).toMatchObject({
      kind: 'button_reply',
      buttonId: 'Remarcar ou cancelar',
    })
  })
})
