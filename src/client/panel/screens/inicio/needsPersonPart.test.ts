import { describe, expect, it } from 'vitest'
import { needsPersonPart } from './NeedsYouQueue'

describe('parte «Precisa de alguém» no cartão do Início', () => {
  it('só aparece quando o número da faixa difere do total do cartão', () => {
    expect(needsPersonPart(194, 194)).toBeNull()
    expect(needsPersonPart(194, 0)).toBeNull()
    expect(needsPersonPart(194, undefined)).toBeNull()
  })
  it('diz o número da faixa, no singular e no plural', () => {
    expect(needsPersonPart(194, 188)).toBe('188 delas são conversas que pedem alguém da equipe.')
    expect(needsPersonPart(3, 1)).toBe('Uma delas é uma conversa que pede alguém da equipe.')
  })
  it('quando a faixa conta mais do que a fila, explica que as já assumidas não entram', () => {
    expect(needsPersonPart(5, 7)).toBe(
      '7 conversas pedem alguém da equipe; as que já têm responsável não entram aqui.',
    )
  })
})
