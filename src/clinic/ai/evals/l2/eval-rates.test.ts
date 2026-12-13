import { describe, expect, it } from 'vitest'
import { UnknownModelError } from '../../../../ai/models'
import { MODEL_METRICS } from '../../../../costs/rates'
import { costUsd } from './cost'
import { EVAL_RATES_USD, evalRateFor, modelsWithoutEvalRate } from './eval-rates'

describe('preços de avaliação (cópia fixa, DEC-271 revista)', () => {
  it('todo modelo do registo tem preço de avaliação, e só esses', () => {
    expect(modelsWithoutEvalRate()).toEqual([])
    for (const id of Object.keys(EVAL_RATES_USD)) expect(() => evalRateFor(id), id).not.toThrow()
  })

  it('as quatro grandezas são as da tabela do admin, todas positivas', () => {
    expect(MODEL_METRICS).toEqual(['ai_input', 'ai_output', 'ai_cache_write', 'ai_cache_read'])
    for (const [id, r] of Object.entries(EVAL_RATES_USD)) {
      expect(Object.keys(r).sort(), id).toEqual(['cacheRead', 'cacheWrite', 'input', 'output'])
      for (const v of Object.values(r)) expect(v, id).toBeGreaterThan(0)
    }
  })

  it('sem cache, o custo é igual ao da tabela antiga de cost.ts', () => {
    const before: Record<string, [number, number]> = {
      'claude-haiku-5-5': [0.1, 0.5],
      'claude-haiku-4-5': [1, 5],
      'claude-sonnet-5-5': [2, 10],
    }
    for (const [model, [inRate, outRate]] of Object.entries(before)) {
      const usd = costUsd({ model, inputTokens: 2_500, outputTokens: 200 })
      expect(usd, model).toBeCloseTo((2_500 * inRate + 200 * outRate) / 1_000_000, 12)
    }
  })

  it('cobra a cache lida e escrita à parte da entrada', () => {
    const usd = costUsd({
      model: 'claude-sonnet-5-5',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    })
    expect(usd).toBeCloseTo(2 + 0.1 + 2.5, 9)
  })

  it('modelo fora do registo é erro, nunca um preço adivinhado', () => {
    expect(() => evalRateFor('dry-run')).toThrow(UnknownModelError)
  })
})
