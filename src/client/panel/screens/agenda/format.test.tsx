import { describe, expect, it } from 'vitest'
import { formatDateRange, formatLongDate, formatShortDate, formatShortDateRange } from './format'

describe('formatLongDate', () => {
  it('escreve a data por extenso, sem «-feira» e com maiúscula', () => {
    expect(formatLongDate('2026-10-27', 'America/Sao_Paulo')).toBe('Terça, 27 de outubro')
  })

  it('mantém sábado e domingo', () => {
    expect(formatLongDate('2026-10-31', 'America/Sao_Paulo')).toBe('Sábado, 31 de outubro')
    expect(formatLongDate('2026-11-01', 'America/Sao_Paulo')).toBe('Domingo, 1 de novembro')
  })
})

describe('formatDateRange', () => {
  it('mostra o intervalo da semana entre meses', () => {
    expect(formatDateRange('2026-10-26', '2026-11-01', 'America/Sao_Paulo')).toBe(
      '26 de outubro – 1 de novembro',
    )
  })
})

describe('formatShortDate', () => {
  it('dia da semana, dia e mês curtos, sem pontos (DEC-170)', () => {
    expect(formatShortDate('2026-11-12', 'America/Sao_Paulo')).toBe('qui, 12 nov')
  })
})

describe('formatShortDateRange', () => {
  it('semana no topo do celular: curta no mesmo mês e entre meses, nunca maior que 16 letras', () => {
    expect(formatShortDateRange('2026-12-12', '2026-12-18', 'America/Sao_Paulo')).toBe('12–18 dez')
    expect(formatShortDateRange('2026-10-26', '2026-11-01', 'America/Sao_Paulo')).toBe('26 out – 1 nov')
    expect(formatShortDateRange('2026-12-29', '2027-01-04', 'America/Sao_Paulo')).toBe('29 dez – 4 jan')
    for (let d = 1; d <= 365; d += 1) {
      const start = new Date(Date.UTC(2026, 0, d)).toISOString().slice(0, 10)
      const end = new Date(Date.UTC(2026, 0, d + 6)).toISOString().slice(0, 10)
      expect(formatShortDateRange(start, end, 'America/Sao_Paulo').length).toBeLessThanOrEqual(16)
    }
  })
})
