/**
 * Entrada CLI da bateria L3 (DEC-126, teto próprio US$ 10).
 *   npm run eval:l3
 *   EVAL_L3_MODE=live npm run eval:l3
 */
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys, resolveAiMode, type AiProviderAdapter } from '../../../../ai'
import { buildEvalLiveAdapter } from '../live-adapter'
import { L3_BUDGET_USD } from '../l2/cost'
import { formatL3Report, runL3Suite } from './runner'
import { L3_PERSONA_IDS } from './personas'
import { evalModelsFromEnv } from '../compare/eval-models'

const MODE = (process.env.EVAL_L3_MODE ?? 'dry-run').toLowerCase() === 'live' ? 'live' : 'dry-run'
const FULL = process.env.EVAL_L3_FULL === '1'

describe(`eval L3 (${MODE})`, () => {
  it(
    FULL || MODE === 'live' ? 'bateria L3 personas' : 'amostra dry-run (EVAL_L3_FULL=1 = P-01..P-10)',
    async () => {
      // ADR-0021 §4.5: EVAL_AGENT_MODEL, EVAL_JUDGE_MODEL, EVAL_CLIENT_MODEL (omissos = os de hoje).
      const models = evalModelsFromEnv(process.env, 'redator')
      let adapter = undefined as AiProviderAdapter | undefined
      if (MODE === 'live') {
        const gateway = {
          accountId: process.env.CF_ACCOUNT_ID ?? '',
          gatewayId: process.env.AI_GATEWAY_ID ?? '',
          gatewayToken: process.env.AI_GATEWAY_TOKEN ?? '',
          anthropicApiKey: process.env.ANTHROPIC_API_KEY,
          openaiApiKey: process.env.OPENAI_API_KEY,
          ...(process.env.AI_GATEWAY_OPENAI_BYOK_ALIAS ? { openaiByokAlias: process.env.AI_GATEWAY_OPENAI_BYOK_ALIAS } : {}),
        }
        const missing = missingGatewayKeys(gateway)
        if (missing.length > 0 || resolveAiMode(process.env.AI_MODE ?? 'gateway') !== 'gateway') {
          process.stdout.write(
            `\nL3 LIVE bloqueada (faltam ${missing.join(', ') || 'AI_MODE=gateway'}). Follow-up com credenciais; DEC-126.\n`,
          )
          expect(true).toBe(true)
          return
        }
        adapter = buildEvalLiveAdapter(gateway, { ceilingUsd: L3_BUDGET_USD }).adapter
      }

      const report = await runL3Suite({
        mode: MODE,
        adapter,
        personaIds: FULL || MODE === 'live' ? L3_PERSONA_IDS : ['P-01', 'P-06', 'P-10'],
        withJudge: process.env.EVAL_L3_JUDGE !== '0',
        agentModel: models.agent,
        judgeModel: models.judge,
        clientModel: models.client,
      })
      process.stdout.write(`\n${formatL3Report(report)}\n`)
      if (MODE === 'dry-run') expect(report.complete || report.truncated).toBe(true)
    },
    MODE === 'live' ? 600_000 : 120_000,
  )
})
