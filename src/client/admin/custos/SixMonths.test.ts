import { describe, expect, it } from 'vitest'
import { marginTone, sixMonths } from './SixMonths'

describe('últimos seis meses (DEC-269)', () => {
  it('seis meses até ao corrente, sem os anteriores à criação; o mês da criação é parcial', () => {
    expect(sixMonths('2026-12-12', '2025-01-01').map((m) => m.month)).toEqual([
      '2026-12',
      '2026-11',
      '2026-10',
      '2026-09',
      '2026-08',
      '2026-07',
    ])
    expect(sixMonths('2026-12-12', '2026-10-20')).toEqual([
      { month: '2026-12', partialSince: null },
      { month: '2026-11', partialSince: null },
      { month: '2026-10', partialSince: '2026-10-20' },
    ])
    expect(sixMonths('2026-12-12', '2026-11-01')).toEqual([
      { month: '2026-12', partialSince: null },
      { month: '2026-11', partialSince: null },
    ])
    expect(sixMonths('2027-01-03', '2026-12-30').map((m) => m.month)).toEqual(['2027-01', '2026-12'])
  })

  it('cor da sobra: vermelho abaixo de zero, âmbar abaixo de 20 %, verde a partir daí', () => {
    expect(marginTone(-0.01)).toBe('bad')
    expect(marginTone(0)).toBe('warn')
    expect(marginTone(0.1999)).toBe('warn')
    expect(marginTone(0.2)).toBe('ok')
  })
})
