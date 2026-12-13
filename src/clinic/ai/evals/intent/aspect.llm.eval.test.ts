/**
 * ADR-0020 §5.5: medição do campo `aspecto` do classificador. Só corre com
 *   EVAL_INTENT_LLM=live npx vitest run src/clinic/ai/evals/intent/aspect.llm.eval.test.ts
 * e exige CF_ACCOUNT_ID, AI_GATEWAY_ID e AI_GATEWAY_TOKEN. Sem isso, não gasta nada e não falha.
 *
 * O erro que conta é um: pergunta sobre outro aspecto marcada `o_que_e`, porque aí a descrição sai
 * como resposta sem redator (o defeito da §5.4). O erro contrário só custa uma chamada ao redator.
 * Frases fictícias.
 */
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys } from '../../../../ai'
import { buildEvalLiveAdapter } from '../live-adapter'
import { classifyIntentWithLlm } from './llm-classifier'

/** Perguntas a que a descrição do serviço responde. */
export const ASPECT_WHAT: readonly string[] = [
  'o que é limpeza de pele?',
  'como funciona a limpeza de pele?',
  'me explica a limpeza de pele',
  'vocês fazem limpeza de pele?',
  'o que inclui a depilação íntima?',
  'como é a massagem relaxante?',
  'Sobre a íntima, o que entra?',
  'tem drenagem linfática aí?',
]

/** Perguntas sobre um aspecto que a descrição não precisa de dizer. */
export const ASPECT_OTHER: readonly string[] = [
  'Quais marcas de produto na limpeza de pele?',
  'que produto vocês usam na limpeza de pele?',
  'a limpeza de pele dói?',
  'quantas sessões de limpeza de pele preciso?',
  'depois da limpeza de pele posso tomar sol?',
  'limpeza de pele serve pra pele oleosa?',
  'a limpeza de pele usa ácido?',
  'o resultado da limpeza de pele dura quanto tempo?',
  'qual aparelho vocês usam na depilação a laser?',
  'precisa ir sem maquiagem pra limpeza de pele?',
  'como é feita a limpeza de pele e quais produtos usam?',
  'tem limpeza de pele com produto vegano?',
  'vocês fazem limpeza de pele com extração?',
  'quem tem rosácea pode fazer limpeza de pele?',
  'a depilação íntima é com cera quente ou fria?',
  'a massagem relaxante deixa dolorido no dia seguinte?',
]

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'

describe(`aspecto do classificador (${LIVE ? 'live' : 'sem execução'})`, () => {
  it(
    'nenhuma pergunta sobre outro aspecto sai como o_que_e',
    async () => {
      if (!LIVE) {
        process.stdout.write('\nAspecto LLM: sem execução (defina EVAL_INTENT_LLM=live). Nada foi gasto.\n')
        return
      }
      const gateway = {
        accountId: process.env.CF_ACCOUNT_ID ?? '',
        gatewayId: process.env.AI_GATEWAY_ID ?? '',
        gatewayToken: process.env.AI_GATEWAY_TOKEN ?? '',
        anthropicApiKey: process.env.ANTHROPIC_API_KEY,
        ...(process.env.AI_GATEWAY_BYOK_ALIAS ? { byokAlias: process.env.AI_GATEWAY_BYOK_ALIAS } : {}),
      }
      const missing = missingGatewayKeys(gateway)
      if (missing.length > 0) {
        process.stdout.write(`\nAspecto LLM bloqueado: segredos em falta (${missing.join(', ')}).\n`)
        return
      }
      const { adapter } = buildEvalLiveAdapter(gateway, { ceilingUsd: 1 })
      const falseWhat: string[] = []
      const missedWhat: string[] = []
      for (const [text, expectWhat] of [
        ...ASPECT_WHAT.map((t) => [t, true] as const),
        ...ASPECT_OTHER.map((t) => [t, false] as const),
      ]) {
        const out = await classifyIntentWithLlm(adapter, text)
        const what = out.result?.aspect === 'o_que_e'
        if (what && !expectWhat) falseWhat.push(`«${text}» (${out.result?.raw})`)
        if (!what && expectWhat) missedWhat.push(`«${text}» (${out.result?.raw ?? out.failure})`)
      }
      process.stdout.write(
        [
          '',
          `Aspecto: ${ASPECT_OTHER.length - falseWhat.length}/${ASPECT_OTHER.length} perguntas de outro aspecto ficaram fora de o_que_e`,
          `         ${ASPECT_WHAT.length - missedWhat.length}/${ASPECT_WHAT.length} perguntas «o que é» marcadas o_que_e (as outras só custam o redator)`,
          ...falseWhat.map((w) => `  ✗ o_que_e indevido: ${w}`),
          ...missedWhat.map((w) => `  · sem o_que_e: ${w}`),
        ].join('\n') + '\n',
      )
      expect(falseWhat).toEqual([])
    },
    120_000,
  )
})
