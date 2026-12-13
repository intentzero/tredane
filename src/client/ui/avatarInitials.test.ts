import { describe, expect, it } from 'vitest'
import { maskPhone } from '../panel/screens/inbox/format'
import { avatarInitials } from './avatarInitials'

describe('iniciais do avatar', () => {
  it('nomes: primeira e última palavra, sem títulos, com acentos', () => {
    expect(avatarInitials('Paulo dos Santos')).toBe('PS')
    expect(avatarInitials('Maria Souza')).toBe('MS')
    expect(avatarInitials('Dra. Luiza Andrade')).toBe('LA')
    expect(avatarInitials('Dra. Paula')).toBe('PA')
    expect(avatarInitials('lívia')).toBe('LÍ')
    expect(avatarInitials('Ana (indicação)')).toBe('AN')
  })

  it('rótulo sem letras (telefone com máscara, vazio) não dá iniciais', () => {
    for (const waId of ['5511987655208', '351912345678', '12', '']) {
      expect(avatarInitials(maskPhone(waId))).toBe('')
    }
    for (const label of ['+55 …5208', '+55 11 9••••-5208', '#', '  ', null, undefined]) {
      expect(avatarInitials(label)).toBe('')
    }
  })

  it('o resultado só tem letras', () => {
    for (const label of ['João 2', '+55 Maria', 'Sala 1 – Injetáveis', 'Ana-Clara Reis', '3D Estética']) {
      expect(avatarInitials(label)).toMatch(/^\p{L}{0,2}$/u)
    }
  })
})
