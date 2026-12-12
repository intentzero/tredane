import { describe, expect, it } from 'vitest'
import { appointmentLine, linkedMissed } from './format'

describe('linkedMissed', () => {
  it('segue o `missed` do servidor, pelas duas formas de registar a falta', () => {
    expect(linkedMissed({ missed: true, changeReason: null })).toBe(true)
    expect(linkedMissed({ missed: false, changeReason: null })).toBe(false)
  })

  it('resposta antiga, sem `missed`: vale o motivo do cancelamento', () => {
    expect(linkedMissed({ changeReason: 'nao_compareceu' })).toBe(true)
    expect(linkedMissed({ changeReason: 'contato_desistiu' })).toBe(false)
  })

  it('sem compromisso: não é falta', () => {
    expect(linkedMissed(null)).toBe(false)
    expect(linkedMissed(undefined)).toBe(false)
  })
})

describe('appointmentLine', () => {
  const at = Date.UTC(2027, 0, 9, 15)

  it('falta: «Não compareceu» com a data', () => {
    expect(appointmentLine(at, false, true)).toMatch(/^Não compareceu · /)
  })

  it('visita ou horário futuro: só a data', () => {
    expect(appointmentLine(at, false)).not.toMatch(/Não compareceu/)
  })

  it('sem horário', () => {
    expect(appointmentLine(null, false, true)).toBe('Sem horário marcado')
    expect(appointmentLine(at, true)).toBe('Sem horário marcado')
  })
})
