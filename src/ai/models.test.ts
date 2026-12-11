import { describe, expect, it } from 'vitest'
import * as budgets from './budgets'
import {
  AI_MODELS,
  UnknownModelError,
  bareModelId,
  callCostUsd,
  findModel,
  requireModel,
} from './models'

describe('registo de modelos (ADR-0021, passo 1)', () => {
  it('todo modelo nomeado em budgets.ts está no registo e pode servir produção', () => {
    const ids = Object.entries(budgets)
      .filter(([name]) => name.startsWith('AI_MODEL_'))
      .map(([, value]) => value as string)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      expect(findModel(id), id).not.toBeNull()
      expect(requireModel(id).status, id).toBe('producao')
    }
  })

  it('identificadores únicos, taxas positivas e fonte das taxas preenchida', () => {
    expect(new Set(AI_MODELS.map((m) => m.id)).size).toBe(AI_MODELS.length)
    for (const m of AI_MODELS) {
      for (const v of Object.values(m.rates)) expect(v, m.id).toBeGreaterThan(0)
      expect(m.ratesSource.length, m.id).toBeGreaterThan(0)
    }
  })

  it('identificador fora do registo é erro, nunca um preço adivinhado', () => {
    expect(findModel('gpt-qualquer')).toBeNull()
    expect(() => requireModel('gpt-qualquer')).toThrow(UnknownModelError)
    expect(() => callCostUsd({ model: 'dry-run', inputTokens: 1, outputTokens: 1 })).toThrow(
      UnknownModelError,
    )
  })

  it('aceita o prefixo de fornecedor das inspeções', () => {
    expect(bareModelId('anthropic/claude-haiku-5-5')).toBe('claude-haiku-5-5')
    expect(bareModelId('synthetic/claude-sonnet-5-5')).toBe('claude-sonnet-5-5')
    expect(requireModel('anthropic/claude-haiku-5-5').id).toBe('claude-haiku-5-5')
  })

  it('sem cache, o custo é igual ao da tabela antiga de cost.ts', () => {
    // Taxas que viviam em MODEL_RATES_USD até 10/12/2026 (entrada, saída por MTok).
    const before: Record<string, [number, number]> = {
      'claude-haiku-5-5': [0.1, 0.5],
      'claude-haiku-4-5': [1, 5],
      'claude-sonnet-5-5': [2, 10],
    }
    for (const [model, [inRate, outRate]] of Object.entries(before)) {
      const usd = callCostUsd({ model, inputTokens: 2_500, outputTokens: 200 })
      expect(usd, model).toBeCloseTo((2_500 * inRate + 200 * outRate) / 1_000_000, 12)
    }
  })

  it('cobra a cache lida e escrita à parte da entrada', () => {
    // Sonnet 5.5: leitura publicada a US$ 0,10 (0,05× a entrada), escrita 1,25×.
    const usd = callCostUsd({
      model: 'claude-sonnet-5-5',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    })
    expect(usd).toBeCloseTo(2 + 0.1 + 2.5, 9)
  })

  it('Haiku 5.5 muda de escalão acima de 100K tokens de prompt, cache incluída', () => {
    const short = callCostUsd({
      model: 'claude-haiku-5-5',
      inputTokens: 50_000,
      outputTokens: 0,
      cacheReadTokens: 50_000,
    })
    expect(short).toBeCloseTo((50_000 * 0.1 + 50_000 * 0.01) / 1_000_000, 12)
    const long = callCostUsd({
      model: 'claude-haiku-5-5',
      inputTokens: 50_000,
      outputTokens: 0,
      cacheReadTokens: 60_000,
    })
    expect(long).toBeCloseTo((50_000 * 0.5 + 60_000 * 0.05) / 1_000_000, 12)
  })
})
