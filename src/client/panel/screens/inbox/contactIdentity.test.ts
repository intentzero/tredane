import { describe, expect, it } from 'vitest'
import { firstNameOf, namesakeNotice, phoneTail, repeatedFirstNames, visitHint } from './contactIdentity'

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

  describe('próximo horário ou último procedimento (M-130)', () => {
    const tz = 'America/Sao_Paulo'
    // Quarta, 16/12/2026, 10:00 em São Paulo (UTC−3).
    const now = Date.UTC(2026, 11, 16, 13, 0)
    const at = (day: number, h: number, m = 0) => Date.UTC(2026, 11, day, h + 3, m)

    it('hoje, amanhã, dia da semana na semana e data depois', () => {
      const v = (startsAt: number) => visitHint({ nextVisit: { startsAt, serviceName: 'Limpeza de pele' } }, tz, now)
      expect(v(at(16, 15))).toEqual({ text: 'Hoje 15h · Limpeza de pele', next: true })
      expect(v(at(17, 14, 30))?.text).toBe('Amanhã 14h30 · Limpeza de pele')
      expect(v(at(18, 9))?.text).toBe('Sex 9h · Limpeza de pele')
      expect(v(at(28, 10))?.text).toBe('28/12 10h · Limpeza de pele')
    })

    it('o dia conta no fuso da clínica: 23h de hoje em São Paulo já é amanhã em UTC', () => {
      expect(visitHint({ nextVisit: { startsAt: at(16, 23), serviceName: 'X' } }, tz, now)?.text).toBe('Hoje 23h · X')
    })

    it('sem próximo, o último procedimento; sem nenhum, nada', () => {
      expect(visitHint({ lastVisit: { startsAt: at(2, 10), serviceName: 'Drenagem' } }, tz, now)).toEqual({
        text: 'Última: Drenagem · 02/12',
        next: false,
      })
      expect(visitHint({ nextVisit: null, lastVisit: null }, tz, now)).toBeNull()
    })
  })
})

describe('prazo do pedido de apagar (DEC-349 (v))', () => {
  it('conta 15 dias a partir do pedido e diz quanto falta ou há quanto passou', async () => {
    const { deletionRequestText } = await import('./ContactPhotoBirthday')
    const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    const at = Date.UTC(2026, 11, 2, 12)
    const day = 86_400_000
    expect(deletionRequestText(at, at, fmt)).toBe('Pediu para apagar os dados em 2026-12-02. Prazo: 2026-12-17 (faltam 15 dias).')
    expect(deletionRequestText(at, at + 14 * day, fmt)).toContain('(falta 1 dia)')
    expect(deletionRequestText(at, at + 15 * day, fmt)).toContain('(vence hoje)')
    expect(deletionRequestText(at, at + 17 * day, fmt)).toContain('(passou há 2 dias)')
  })
})
