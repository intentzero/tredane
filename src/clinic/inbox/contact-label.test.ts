import { describe, expect, it } from 'vitest'
import { contactDisplayLabel, maskPhone } from './contact-label'

describe('rótulo do contato (nome ou telefone com máscara)', () => {
  it('nome vence; sem nome, o telefone com máscara; sem nada, a palavra de reserva', () => {
    expect(contactDisplayLabel('  Ana Souza ', '5511987650239')).toBe('Ana Souza')
    expect(contactDisplayLabel(null, '5511987650239')).toBe('+55 11 9••••-0239')
    expect(contactDisplayLabel('   ', '+55 (11) 98765-0239')).toBe('+55 11 9••••-0239')
    expect(contactDisplayLabel(null, null)).toBe('Cliente')
    expect(contactDisplayLabel(null, '', 'Contato')).toBe('Contato')
  })

  it('nenhum telefone de 8 a 15 dígitos sai com mais de quatro dígitos seguidos', () => {
    for (let len = 8; len <= 15; len++) {
      for (let seed = 0; seed < 50; seed++) {
        let digits = ''
        for (let i = 0; i < len; i++) digits += String((seed * 7 + i * 3 + len) % 10)
        const masked = maskPhone(digits)
        expect(masked.replace(/\D/g, ' ')).not.toMatch(/\d{5,}/)
        expect(masked.endsWith(digits.slice(-4))).toBe(true)
      }
    }
  })
})
