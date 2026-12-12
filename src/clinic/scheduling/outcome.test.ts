import { describe, expect, it } from 'vitest'
import { isMissedAppointment, visitedAppointmentSql } from './outcome'

describe('isMissedAppointment', () => {
  it.each([
    [{ changeReason: 'nao_compareceu', attendance: null }, true],
    [{ changeReason: null, attendance: 'no_show' }, true],
    [{ changeReason: 'nao_compareceu', attendance: 'no_show' }, true],
    [{ changeReason: null, attendance: 'arrived' }, false],
    [{ changeReason: 'contato_desistiu', attendance: null }, false],
    [{ changeReason: null, attendance: null }, false],
    [{}, false],
    [null, false],
  ])('%j → %s', (input, expected) => {
    expect(isMissedAppointment(input)).toBe(expected)
  })
})

describe('visitedAppointmentSql', () => {
  it('exige confirmado e sem marca de falta, no alias pedido', () => {
    expect(visitedAppointmentSql('b')).toBe(
      "b.status = 'confirmed' AND (b.attendance IS NULL OR b.attendance <> 'no_show')",
    )
  })

  it('recusa alias que não seja um identificador', () => {
    expect(() => visitedAppointmentSql('a; DROP')).toThrow()
  })
})
