import { describe, expect, it } from 'vitest'
import { isCatalogInfoAsk, isShortBookingAffirm } from './booking-intent-text'

describe('isCatalogInfoAsk — D4', () => {
  it('reconhece pergunta de preço (incl. singular «valor» e tabela)', () => {
    expect(isCatalogInfoAsk('Quanto custa pernas?')).toBe(true)
    expect(isCatalogInfoAsk('Quanto custa?')).toBe(true)
    expect(isCatalogInfoAsk('quais os valores?')).toBe(true)
    expect(isCatalogInfoAsk('Qual o valor?')).toBe(true)
    expect(isCatalogInfoAsk('Qual o valor das massagens?')).toBe(true)
    expect(isCatalogInfoAsk('qual o preço?')).toBe(true)
    expect(isCatalogInfoAsk('tem a tabela?')).toBe(true)
    expect(isCatalogInfoAsk('Quero marcar axila sexta')).toBe(false)
  })
})

describe('isShortBookingAffirm — bridge pós-cotação', () => {
  it('aceita «Quero» e sinónimos curtos; rejeita pedido com zona/dia', () => {
    expect(isShortBookingAffirm('Quero')).toBe(true)
    expect(isShortBookingAffirm('quero marcar')).toBe(true)
    expect(isShortBookingAffirm('Pode ser')).toBe(true)
    expect(isShortBookingAffirm('não quero')).toBe(false)
    expect(isShortBookingAffirm('Quero marcar axila sexta')).toBe(false)
  })
})
