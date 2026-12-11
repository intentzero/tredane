/**
 * Adaptador do gateway real para as medições live (`eval:intent`, `eval:l2`, `eval:l3`, aspecto,
 * serviço), com o medidor e a porta que a DEC-285 exige a qualquer chamada paga.
 *
 * Desde a DEC-285, `buildAiAdapter` em modo gateway recusa a chamada sem `meter` e `gate`
 * (`UnguardedAiAdapter`, `ai.unguarded_refused`). As medições não têm o D1 da plataforma: o
 * medidor soma o custo em memória (mesma tabela de preços de `l2/cost.ts`) e a porta fecha quando
 * a medição chega ao seu teto. Assim a chamada continua medida e desligável, como em produção.
 */
import { buildAiAdapter, type AiGatewayConfig, type AiProviderAdapter } from '../../../ai'
import { costUsd } from './l2/cost'

export type EvalLiveAdapter = {
  adapter: AiProviderAdapter
  /** Custo somado pelo medidor (US$), de todas as chamadas que o provedor cobrou. */
  spentUsd: () => number
  /** Chamadas recusadas pela porta por o teto ter sido atingido. */
  refused: () => number
}

export function buildEvalLiveAdapter(gateway: AiGatewayConfig, opts: { ceilingUsd: number }): EvalLiveAdapter {
  let spent = 0
  let refused = 0
  const adapter = buildAiAdapter({
    mode: 'gateway',
    gateway,
    // DEC-271 (2): as medições podem pedir modelos `status: 'avaliacao'` (Haiku 4.5, OpenAI).
    allowEvaluationModels: true,
    meter: (event) => {
      spent += costUsd({ model: event.model, inputTokens: event.inputTokens ?? 0, outputTokens: event.outputTokens ?? 0 })
    },
    gate: async () => {
      if (spent < opts.ceilingUsd) return { allowed: true }
      refused += 1
      return { allowed: false, scope: 'platform' }
    },
  })
  return { adapter, spentUsd: () => spent, refused: () => refused }
}
