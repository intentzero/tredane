import { describe, expect, it } from 'vitest'
import { firstNameOf, namesakeNotice, phoneTail, repeatedFirstNames } from './contactIdentity'

describe('quem é quem na lista (DEC-349, REQ-133)', () => {
  it('o final do número tem quatro dígitos e ignora formatação', () => {
    expect(phoneTail('+55 (11) 99900-4321')).toBe('••4321')
    expect(phoneTail('123')).toBeNull()
    expect(phoneTail(null)).toBeNull()
  })

  it('o primeiro nome salta títulos e telefones', () => {
    expect(firstNameOf('Dra. Ana Lima')).toBe('Ana')
    expect(firstNameOf('+55 11 99900-4321')).toBeNull()
  })

  it('nomes repetidos contam pessoas distintas, com acento e caixa ignorados', () => {
    const rows = [
      { contactId: 'c1', label: 'Lúcia Fictícia' },
      { contactId: 'c2', label: 'lucia Exemplo' },
      { contactId: 'c1', label: 'Lúcia Fictícia' },
      { contactId: 'c3', label: 'Bruno Teste' },
    ]
    expect(repeatedFirstNames(rows)).toEqual(['Lúcia'])
    // A mesma pessoa duas vezes (duas conversas) não é homónima.
    expect(repeatedFirstNames([rows[0]!, rows[2]!])).toEqual([])
  })

  it('o aviso só aparece com nomes repetidos', () => {
    expect(namesakeNotice([])).toBeNull()
    expect(namesakeNotice(['Lúcia'])).toContain('Lúcia aparece mais de uma vez')
    expect(namesakeNotice(['Lúcia', 'Bruno'])).toContain('(Lúcia, Bruno)')
  })
})
