import { describe, expect, it } from 'vitest'
import { UnknownModelError } from '../../../../ai/models'
import {
  CostLedger,
  L2_BUDGET_USD,
  L3_BUDGET_USD,
  costUsd,
  estimateDialogRepUsd,
  rateForModel,
} from './cost'
import { runL2Suite } from './runner'

describe('L2/L3 cost ledger (#417)', () => {
  it('DEC-117 / DEC-126 tetos são US$ 10', () => {
    expect(L2_BUDGET_USD).toBe(10)
    expect(L3_BUDGET_USD).toBe(10)
  })

  it('calcula USD a partir de tokens Haiku 5.5', () => {
    // 100K in + 1M out = 0.01 + 0.5 = 0.51 (prompt ≤ 100K: escalão curto)
    expect(costUsd({ model: 'claude-haiku-5-5', inputTokens: 100_000, outputTokens: 1_000_000 })).toBeCloseTo(
      0.51,
      6,
    )
    // Acima de 100K tokens de prompt o Haiku 5.5 cobra US$ 0,50 / 2,50 (ADR-0021).
    expect(costUsd({ model: 'claude-haiku-5-5', inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(
      3,
      6,
    )
    expect(rateForModel('anthropic/claude-haiku-5-5').inputPerMTok).toBe(0.1)
  })

  it('para ao atingir o teto e marca truncado', () => {
    const ledger = new CostLedger(0.0001, 'L2')
    expect(ledger.canAfford(0.00005)).toBe(true)
    ledger.record({
      model: 'claude-haiku-5-5',
      inputTokens: 2_000_000,
      outputTokens: 0,
      role: 'agent',
      caseId: 'A-01',
    })
    expect(ledger.truncated).toBe(true)
    expect(ledger.canAfford(0.00001)).toBe(false)
    expect(ledger.summary().spentUsd).toBeGreaterThan(0.0001)
  })

  it('estimateDialogRepUsd é positivo e pequeno para Haiku', () => {
    const e = estimateDialogRepUsd()
    expect(e).toBeGreaterThan(0)
    expect(e).toBeLessThan(0.05)
  })

  it('modelo fora do registo pára a corrida antes da primeira chamada (ADR-0021)', async () => {
    expect(() => rateForModel('modelo-inexistente')).toThrow(UnknownModelError)
    expect(() => estimateDialogRepUsd({ agentModel: 'modelo-inexistente' })).toThrow(UnknownModelError)
    await expect(runL2Suite({ agentModel: 'modelo-inexistente', caseIds: [] })).rejects.toThrow(
      UnknownModelError,
    )
  })

  it('o ledger soma a cache ao custo', () => {
    const ledger = new CostLedger(10, 'L2')
    const entry = ledger.record({
      model: 'claude-haiku-5-5',
      inputTokens: 1_000,
      outputTokens: 0,
      cacheReadTokens: 10_000,
      role: 'agent',
    })
    expect(entry.usd).toBeCloseTo((1_000 * 0.1 + 10_000 * 0.01) / 1_000_000, 12)
  })
})
