import { describe, expect, it } from 'vitest'
import { CHANNEL_NAME_FALLBACK, channelNameOf } from './channelName'

describe('nome do canal no painel (ADR-0024 F5)', () => {
  it('usa o nome que o servidor manda no contexto da clínica', () => {
    expect(channelNameOf({ channel: { name: 'Canal Fictício' } })).toBe('Canal Fictício')
  })

  it('cai no de reserva sem clínica aberta, com servidor antigo ou nome vazio', () => {
    expect(channelNameOf(null)).toBe(CHANNEL_NAME_FALLBACK)
    expect(channelNameOf({})).toBe(CHANNEL_NAME_FALLBACK)
    expect(channelNameOf({ channel: { name: '  ' } })).toBe(CHANNEL_NAME_FALLBACK)
  })
})
