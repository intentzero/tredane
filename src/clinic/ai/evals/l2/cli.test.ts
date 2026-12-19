/**
 * Entrada CLI da bateria L2.
 *   npm run eval:l2              → dry-run (CI / sem chaves)
 *   EVAL_L2_MODE=live npm run eval:l2  → gateway (exige CF_ACCOUNT_ID, AI_GATEWAY_ID, AI_GATEWAY_TOKEN)
 *
 * DEC-117: teto US$ 10; truncada ≠ completa.
 *
 * ADR-0021 §4.5 (comparar um candidato):
 *   EVAL_AGENT_MODEL=… EVAL_JUDGE_MODEL=…  modelo medido e juiz (omissos = os de hoje)
 *   EVAL_REPORT_OUT=.eval/l2-<modelo>.json  grava o relatório para `npm run eval:compare`
 */
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys, resolveAiMode, type AiProviderAdapter } from '../../../../ai'
import { buildEvalLiveAdapter } from '../live-adapter'
import { L2_BUDGET_USD } from './cost'
import { formatL2Report, runL2Suite } from './runner'
import { partitionL2Cases } from './held-out'
import { evalModelsFromEnv } from '../compare/eval-models'

const MODE = (process.env.EVAL_L2_MODE ?? 'dry-run').toLowerCase() === 'live' ? 'live' : 'dry-run'
const FULL = process.env.EVAL_L2_FULL === '1'

function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

describe(`eval L2 (${MODE})`, () => {
  it(
    FULL || MODE === 'live' ? 'bateria L2' : 'amostra dry-run (defina EVAL_L2_FULL=1 para a matriz toda)',
    async () => {
      // Valida antes de gastar: modelo desconhecido ou juiz = candidato param aqui.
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
          ...(process.env.AI_GATEWAY_BYOK_ALIAS ? { byokAlias: process.env.AI_GATEWAY_BYOK_ALIAS } : {}),
        }
        const missing = missingGatewayKeys(gateway)
        const modeOk = resolveAiMode(process.env.AI_MODE ?? 'gateway') === 'gateway'
        if (missing.length > 0 || !modeOk) {
          const why = [
            missing.length ? `segredos em falta: ${missing.join(', ')}` : null,
            !modeOk ? 'AI_MODE≠gateway' : null,
          ]
            .filter(Boolean)
            .join('; ')
          process.stdout.write(
            `\nL2 LIVE bloqueada (${why}). Harness + dry-run entregues; sem gasto de tokens. Ver DEC-117.\n`,
          )
          // Não falha o CI: o bloqueio é de ambiente, não do harness.
          expect(why.length).toBeGreaterThan(0)
          return
        }
        adapter = buildEvalLiveAdapter(gateway, { ceilingUsd: L2_BUDGET_USD }).adapter
      }

      const partition = partitionL2Cases()
      const caseIds = FULL || MODE === 'live' ? undefined : partition.tune.slice(0, 5)

      const report = await runL2Suite({
        mode: MODE,
        adapter,
        n: Number(process.env.EVAL_L2_N ?? 3),
        caseIds,
        commit: gitCommit(),
        withJudge: process.env.EVAL_L2_JUDGE !== '0',
        agentModel: models.agent,
        judgeModel: models.judge,
      })

      process.stdout.write(`\n${formatL2Report(report)}\n`)
      const out = process.env.EVAL_REPORT_OUT?.trim()
      if (out) {
        mkdirSync(dirname(out), { recursive: true })
        writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)
        process.stdout.write(`Relatório gravado em ${out}\n`)
      }
      // Dry-run amostra deve completar; live pode truncar (DEC-117) — nunca falhar o CI por truncagem.
      if (MODE === 'dry-run') {
        expect(report.complete || report.truncated).toBe(true)
      }
      if (report.complete) {
        expect(report.budget.spentUsd).toBeLessThanOrEqual(report.budget.ceilingUsd)
      }
    },
    // Live: 153 casos × N=3 com juiz; o dry-run da matriz toda já leva ~5 min.
    MODE === 'live' ? 2_700_000 : FULL ? 600_000 : 180_000,
  )
})
