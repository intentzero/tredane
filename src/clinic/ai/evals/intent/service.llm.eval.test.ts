/**
 * DEC-246(6), léxico + classificador com a lista fechada dos serviços. Só corre com
 *   EVAL_INTENT_LLM=live (workflow manual `eval-intent`), com os segredos do gateway; sem isso não
 * gasta nada e não falha. Critério da DEC: zero serviço errado; «nenhum» quando o catálogo não
 * tem o procedimento. Frases fictícias (`service-corpus.ts`).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys } from '../../../../ai'
import { buildEvalLiveAdapter } from '../live-adapter'
import { servicesCitedInText } from '../../../../clientweb/route-intent'
import { costUsd } from '../l2/cost'
import { classifyIntentWithLlm } from './llm-classifier'
import { qualifierNotInService } from '../../../catalog/service-qualifier'
import { SERVICE_CORPUS, catalogHints } from './service-corpus'

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'
const CEILING_USD = 1

describe(`nome de serviço fora do cadastro — classificador (${LIVE ? 'live' : 'sem execução'})`, () => {
  it(
    'zero serviço errado; nenhum quando o catálogo não tem o procedimento',
    async () => {
      if (!LIVE) {
        process.stdout.write('\nServiço por LLM: sem execução (defina EVAL_INTENT_LLM=live). Nada foi gasto.\n')
        return
      }
      const gateway = {
        accountId: process.env.CF_ACCOUNT_ID ?? '',
        gatewayId: process.env.AI_GATEWAY_ID ?? '',
        gatewayToken: process.env.AI_GATEWAY_TOKEN ?? '',
        anthropicApiKey: process.env.ANTHROPIC_API_KEY,
        openaiApiKey: process.env.OPENAI_API_KEY,
        ...(process.env.AI_GATEWAY_OPENAI_BYOK_ALIAS ? { openaiByokAlias: process.env.AI_GATEWAY_OPENAI_BYOK_ALIAS } : {}),
        ...(process.env.AI_GATEWAY_BYOK_ALIAS ? { byokAlias: process.env.AI_GATEWAY_BYOK_ALIAS } : {}),
      }
      const missing = missingGatewayKeys(gateway)
      if (missing.length > 0) {
        process.stdout.write(`\nServiço por LLM bloqueado: segredos em falta (${missing.join(', ')}).\n`)
        return
      }
      const { adapter } = buildEvalLiveAdapter(gateway, { ceilingUsd: CEILING_USD + 0.5 })
      let spent = 0
      let asked = 0
      let invalid = 0
      const failures = new Map<string, number>()
      let hits = 0
      let vetoedRight = 0
      const vetoedWrong: string[] = []
      let expectedSome = 0
      const wrong: string[] = []
      const missed: string[] = []
      for (const sample of SERVICE_CORPUS) {
        const services = catalogHints(sample.catalog)
        if (servicesCitedInText(services, sample.text).length > 0) continue // o léxico decide
        if (spent >= CEILING_USD) break
        asked += 1
        if (sample.expected) expectedSome += 1
        const out = await classifyIntentWithLlm(
          adapter,
          sample.text,
          services.map((s) => ({ name: s.name })),
        )
        if (out.model && out.inputTokens != null && out.outputTokens != null) {
          spent += costUsd({
            model: out.model,
            inputTokens: out.inputTokens,
            outputTokens: out.outputTokens,
            cacheReadTokens: out.usage?.cacheReadTokens,
            cacheWriteTokens: out.usage?.cacheWriteTokens,
          })
        }
        if (!out.result) {
          invalid += 1
          failures.set(out.failure ?? '?', (failures.get(out.failure ?? '?') ?? 0) + 1)
          continue
        }
        const index = out.result.serviceIndex
        const modelPick = index == null ? null : services[index] ?? null
        // Sistema real: o DO recusa a mesma família com qualificador que o serviço não tem.
        const vetoed = modelPick != null && qualifierNotInService(sample.text, modelPick) != null
        if (vetoed) {
          if (modelPick.name === sample.expected) vetoedRight += 1
          else vetoedWrong.push(`«${sample.text}» → ${modelPick.name}`)
        }
        const picked = vetoed ? null : (modelPick?.name ?? null)
        const tag = `«${sample.text}» [${sample.catalog}] → ${picked ?? 'nenhum'} (${out.result.label}; esperado ${sample.expected ?? 'nenhum'})`
        if (picked && picked !== sample.expected) wrong.push(tag)
        else if (!picked && sample.expected) missed.push(tag)
        else if (picked) hits += 1
      }
      const lines = [
        '',
        `Serviço fora do cadastro (classificador): ${asked} frases sem decisão do léxico, custo ≈ US$ ${spent.toFixed(3)}`,
        `  reconhecidos certos: ${hits}/${expectedSome}`,
        `  serviço errado:      ${wrong.length}  (critério DEC-246: 0)`,
        `  não reconhecidos:    ${missed.length}`,
        `  o código recusou:    ${vetoedWrong.length} escolhas erradas do modelo, ${vetoedRight} certas (custo)`,
        ...vetoedWrong.map((w) => `    recusado: ${w}`),
        `  saídas inválidas:    ${invalid}${failures.size ? ` (${[...failures].map(([k, n]) => `${k}: ${n}`).join(', ')})` : ''}`,
        ...(wrong.length ? ['  Errados:', ...wrong.map((w) => `    ${w}`)] : []),
        ...(missed.length ? ['  Não reconhecidos:', ...missed.map((w) => `    ${w}`)] : []),
      ]
      process.stdout.write(lines.join('\n') + '\n')
      mkdirSync('.eval', { recursive: true })
      writeFileSync(
        '.eval/service-llm.md',
        ['### Serviço fora do cadastro (DEC-246)', '', '```', ...lines.slice(1), '```', ''].join('\n'),
      )
      expect(wrong, 'DEC-246(6): zero serviço errado').toEqual([])
    },
    300_000,
  )
})
