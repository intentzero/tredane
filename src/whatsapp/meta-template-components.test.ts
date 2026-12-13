/** DEC-304: os botões de resposta rápida do modelo levam o payload do aviso. */
import { describe, expect, it } from 'vitest'
import { templateComponents } from './meta'

describe('templateComponents', () => {
  it('sem botões: só o corpo', () => {
    expect(templateComponents(['Carla'])).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'Carla' }] },
    ])
  })

  it('um botão quick_reply por payload, pela ordem', () => {
    expect(templateComponents(['Carla'], ['notice:ntc_1:agenda']).slice(1)).toEqual([
      {
        type: 'button',
        sub_type: 'quick_reply',
        index: '0',
        parameters: [{ type: 'payload', payload: 'notice:ntc_1:agenda' }],
      },
    ])
  })
})
