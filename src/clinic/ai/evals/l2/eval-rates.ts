/**
 * Cópia fixa dos preços, **só para as estimativas das avaliações** (L1/L2/L3 e as avaliações
 * com o modelo real), que correm no CI sem D1.
 *
 * Não é fonte de preço. O preço que conta para uma clínica vive só na tabela de preços do
 * admin (DEC-269, PA-25, D1 `cost_rates`), que o Paulo muda sem deploy (DEC-271 revista,
 * Paulo 13/12/2026). Quando um preço mudar lá, actualizar aqui para o teto das avaliações
 * continuar a valer; uma diferença entre as duas só afecta a estimativa do teto de uma corrida.
 *
 * Mesmas quatro grandezas da tabela do admin (`MODEL_METRICS`), em US$ por milhão de tokens.
 * Valores lidos a 10/12/2026 da referência Claude API (cache de 2026-11-03); leitura de cache
 * sem preço publicado: 0,1× a entrada; escrita: 1,25× a entrada (TTL 5 min).
 */
import { AI_MODELS, requireModel } from '../../../../ai/models'

export type EvalRate = { input: number; output: number; cacheWrite: number; cacheRead: number }

export const EVAL_RATES_USD: Readonly<Record<string, EvalRate>> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  // Leitura de cache publicada: US$ 0,10 (0,05× a entrada, não 0,1×).
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  // Só avaliação (DEC-271 (2)). developers.openai.com/api/docs/pricing e /models/gpt-6-luna, lidos a
  // 11/12/2026: cache automática, escrita a 1,25×. Acima de 272K de entrada o preço sobe (2× entrada e
  // cache, 1,5× saída); as avaliações ficam muito abaixo disso, por isso o escalão não entra aqui.
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
}

/** Preço de avaliação de um modelo do registo. Fora do registo: `UnknownModelError`. */
export function evalRateFor(model: string): EvalRate {
  const entry = requireModel(model)
  const rate = EVAL_RATES_USD[entry.id]
  if (!rate) throw new Error(`Modelo do registo sem preço de avaliação (eval-rates.ts): ${entry.id}`)
  return rate
}

/** Todos os modelos do registo têm preço de avaliação (verificado em teste). */
export function modelsWithoutEvalRate(): string[] {
  return AI_MODELS.map((m) => m.id).filter((id) => !EVAL_RATES_USD[id])
}
