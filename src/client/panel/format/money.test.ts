import { describe, expect, it } from 'vitest'
import { formatCount, formatMoney, formatMoneyAmount, formatMoneyEstimate } from './money'

describe('dinheiro com centavos sempre', () => {
  it('«R$ 180,00», «R$ 0,00» e milhares com ponto', () => {
    expect(formatMoney(18_000)).toBe('R$ 180,00')
    expect(formatMoney(0)).toBe('R$ 0,00')
    expect(formatMoney(5)).toBe('R$ 0,05')
    expect(formatMoney(123_456)).toBe('R$ 1.234,56')
    expect(formatMoney(999_999_999)).toBe('R$ 9.999.999,99')
    expect(formatMoney(-1_250)).toBe('-R$ 12,50')
  })

  it('a estimativa de um indicador fica em reais inteiros', () => {
    expect(formatMoneyEstimate(123_456)).toBe('R$ 1.235')
    expect(formatMoneyEstimate(0)).toBe('R$ 0')
  })

  it('o valor no campo de preço não leva «R$»', () => {
    expect(formatMoneyAmount(123_456)).toBe('1.234,56')
    expect(formatMoneyAmount(0)).toBe('0,00')
  })

  it('contagens com ponto de milhar', () => {
    expect(formatCount(12_345)).toBe('12.345')
    expect(formatCount(7)).toBe('7')
  })
})
