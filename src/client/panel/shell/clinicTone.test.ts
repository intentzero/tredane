import { describe, expect, it } from 'vitest'
import { CLINIC_TONES, clinicInitials, clinicTone } from './clinicTone'

describe('cor e iniciais da clínica no seletor', () => {
  it('a cor sai do id: a mesma clínica tem sempre a mesma, seja qual for o nome', () => {
    expect(clinicTone('clinic-a')).toBe(clinicTone('clinic-a'))
    expect(CLINIC_TONES).toContain(clinicTone('qualquer-id'))
  })

  it('ids diferentes espalham-se pelas quatro cores', () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => clinicTone(`tenant-${i}`)))
    expect(seen.size).toBe(CLINIC_TONES.length)
  })

  it('iniciais ignoram o que está entre parênteses e palavras curtas', () => {
    expect(clinicInitials('Clínica Teste Paulo (staging)')).toBe('CT')
    expect(clinicInitials('Espaço da Pele')).toBe('EP')
    expect(clinicInitials('Vita')).toBe('V')
  })
})
