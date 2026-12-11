/**
 * Medição do classificador por LLM sobre o corpus (DEC-202, plano de 18/11/2026). Só corre com
 *   EVAL_INTENT_LLM=live npm run eval:intent
 * e exige CF_ACCOUNT_ID, AI_GATEWAY_ID e AI_GATEWAY_TOKEN. Sem isso, não gasta nada e não falha.
 * Corre o LLM **só** nas frases que o léxico não decide, como faria em produção.
 *
 * ADR-0021 §4.5: `EVAL_AGENT_MODEL=…` mede outro classificador (omisso = o de hoje). Grava
 * `.eval/intent-llm.json` (ou `EVAL_REPORT_OUT`) com o resultado frase a frase, para
 * `npm run eval:compare` conferir o acerto caso a caso.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildAiAdapter, missingGatewayKeys } from '../../../../ai'
import { routeToClientWeb } from '../../../../clientweb/route-intent'
import { listServices } from '../../../config/services'
import { costUsd } from '../l2/cost'
import { bootDialogScenario } from '../dialogs/scenario'
import { AGENDA_INTENT_LABELS, INTENT_CORPUS, type IntentLabel } from './corpus'
import { classifyIntentWithLlm } from './llm-classifier'
import { evalModelsFromEnv } from '../compare/eval-models'

const LABELS: IntentLabel[] = [
  'agendar',
  'remarcar',
  'cancelar',
  'misto',
  'price',
  'team',
  'faq_catalog',
  'faq_clinic',
  'nenhum',
]

/** rate_limit e timeout passam; erro do modelo ou JSON inválido não. */
function isTransient(failure: string | undefined): boolean {
  return failure != null && /^(rate_limit|timeout)\b/.test(failure)
}

function isAgendaLabel(label: IntentLabel): boolean {
  return AGENDA_INTENT_LABELS.includes(label)
}

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'
const CEILING_USD = 2

describe(`intenção por LLM (${LIVE ? 'live' : 'sem execução'})`, () => {
  it(
    'mede o ganho sobre o léxico nas frases que o léxico não decide',
    async () => {
      // Valida antes de gastar, também sem execução.
      const models = evalModelsFromEnv(process.env, 'classificador')
      if (!LIVE) {
        process.stdout.write('\nIntenção LLM: sem execução (defina EVAL_INTENT_LLM=live). Nada foi gasto.\n')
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
        process.stdout.write(`\nIntenção LLM bloqueada: segredos em falta (${missing.join(', ')}).\n`)
        expect(missing.length).toBeGreaterThan(0)
        return
      }
      const adapter = buildAiAdapter({ mode: 'gateway', gateway, allowEvaluationModels: true })
      const s = bootDialogScenario({})
      try {
        const services = listServices(s.db, s.tenantId).filter((x) => x.active)
        const confusion = new Map<string, number>()
        const wrong: string[] = []
        let spent = 0
        let undecided = 0
        let rescuedAgenda = 0
        let falseAgenda = 0
        let invalid = 0
        const failures = new Map<string, number>()
        let agendaTotal = 0
        let lexAgendaHit = 0
        let infoTotal = 0
        let infoFalseLlm = 0
        let infoUndecided = 0
        let providerFailures = 0
        const perCase: Array<{
          text: string
          expected: IntentLabel
          got: IntentLabel
          via: 'lexico' | 'llm'
          /** Rate limit ou timeout mesmo depois das repetições: não mede o modelo. */
          providerFailure?: true
        }> = []
        let lastTransient = false
        for (const sample of INTENT_CORPUS) {
          const hasUpcoming = sample.upcoming ?? (sample.label === 'remarcar' || sample.label === 'cancelar')
          const lex = routeToClientWeb({ text: sample.text, services, hasUpcoming })
          const expectedAgenda = isAgendaLabel(sample.label)
          if (expectedAgenda) agendaTotal += 1
          else infoTotal += 1
          let combined: IntentLabel
          if (lex) {
            if (expectedAgenda) lexAgendaHit += 1
            combined =
              lex.purpose === 'remarcar' ? 'remarcar' : lex.purpose === 'cancelar' ? 'cancelar' : lex.mixed ? 'misto' : 'agendar'
          } else {
            undecided += 1
            if (!expectedAgenda) infoUndecided += 1
            if (spent >= CEILING_USD) break
            // A 1.ª corrida da linha de base (11/12/2026) perdeu 34 de 122 chamadas por rate_limit do
            // gateway, contadas como erro do modelo. Falha transitória repete-se com espera; a que
            // sobra fica marcada e o `eval:compare` não a conta contra nenhum dos lados.
            let out = await classifyIntentWithLlm(adapter, sample.text, [], models.agent)
            for (let attempt = 1; attempt <= 4 && isTransient(out.failure); attempt++) {
              await new Promise((r) => setTimeout(r, 2_000 * 2 ** (attempt - 1)))
              out = await classifyIntentWithLlm(adapter, sample.text, [], models.agent)
            }
            lastTransient = isTransient(out.failure)
            if (lastTransient) providerFailures += 1
            if (out.model && out.inputTokens != null && out.outputTokens != null) {
              spent += costUsd({
            model: out.model,
            inputTokens: out.inputTokens,
            outputTokens: out.outputTokens,
            cacheReadTokens: out.cacheReadTokens,
            cacheWriteTokens: out.cacheWriteTokens,
          })
            }
            if (!out.result) {
              invalid += 1
              failures.set(out.failure ?? '?', (failures.get(out.failure ?? '?') ?? 0) + 1)
              combined = 'nenhum'
            } else {
              combined = out.result.label
              const predictedAgenda = isAgendaLabel(combined)
              if (expectedAgenda && predictedAgenda) rescuedAgenda += 1
              if (!expectedAgenda && predictedAgenda) {
                falseAgenda += 1
                infoFalseLlm += 1
              }
            }
          }
          perCase.push({
            text: sample.text,
            expected: sample.label,
            got: combined,
            via: lex ? 'lexico' : 'llm',
            ...(!lex && lastTransient ? { providerFailure: true as const } : {}),
          })
          lastTransient = false
          confusion.set(`${sample.label}>${combined}`, (confusion.get(`${sample.label}>${combined}`) ?? 0) + 1)
          if (combined !== sample.label) wrong.push(`[${lex ? 'léxico' : 'LLM'}] «${sample.text}» → ${combined} (esperado ${sample.label})`)
        }
        const classLines = LABELS.map((label) => {
          const tp = confusion.get(`${label}>${label}`) ?? 0
          const predicted = LABELS.reduce((n, l) => n + (confusion.get(`${l}>${label}`) ?? 0), 0)
          const actual = LABELS.reduce((n, l) => n + (confusion.get(`${label}>${l}`) ?? 0), 0)
          const p = predicted ? ((100 * tp) / predicted).toFixed(0) : '—'
          const r = actual ? ((100 * tp) / actual).toFixed(0) : '—'
          return `    ${label.padEnd(9)} precisão ${p}%  recall ${r}%  (n=${actual})`
        })
        const matrix = [
          '    esperado\\obtido ' + LABELS.map((l) => l.padEnd(8)).join(' '),
          ...LABELS.map(
            (a) => `    ${a.padEnd(15)} ` + LABELS.map((b) => String(confusion.get(`${a}>${b}`) ?? 0).padEnd(8)).join(' '),
          ),
        ]
        const lines = [
          '',
          `Modelo do classificador: ${models.agent}`,
          `Intenção LLM (só nas ${undecided} frases sem decisão do léxico), custo ≈ US$ ${spent.toFixed(3)}`,
          `  léxico: «há intenção de agenda» em ${lexAgendaHit}/${agendaTotal}`,
          `  LLM recupera mais:                ${rescuedAgenda}`,
          `  recall combinado (agenda sim/não): ${(((lexAgendaHit + rescuedAgenda) / agendaTotal) * 100).toFixed(0)}%`,
          `  informação tratada como agenda:    ${falseAgenda}/${infoTotal} (LLM: ${infoFalseLlm}/${infoUndecided} frases de informação que lhe chegaram)`,
          `  falhas do provedor após repetir:   ${providerFailures} (fora da comparação)`,
          `  saídas inválidas:                  ${invalid}${failures.size ? ` (${[...failures].map(([k, n]) => `${k}: ${n}`).join(', ')})` : ''}`,
          '  Sistema combinado, por classe:',
          ...classLines,
          '  Matriz de confusão:',
          ...matrix,
          '  Erros de classe ou de intenção:',
          ...(wrong.length ? wrong.map((w) => `    ${w}`) : ['    nenhum']),
        ]
        process.stdout.write(lines.join('\n') + '\n')
        // Relatório para o resumo do job do GitHub (workflow eval-intent).
        mkdirSync('.eval', { recursive: true })
        const jsonOut = process.env.EVAL_REPORT_OUT?.trim() || '.eval/intent-llm.json'
        mkdirSync(dirname(jsonOut), { recursive: true })
        writeFileSync(
          jsonOut,
          `${JSON.stringify({ kind: 'intent', model: models.agent, spentUsd: spent, invalid, providerFailures, cases: perCase }, null, 2)}\n`,
        )
        writeFileSync('.eval/intent-llm.md', ['### Intenção por LLM (DEC-221)', '', '```', ...lines.slice(1), '```', ''].join('\n'))
        expect(spent).toBeLessThanOrEqual(CEILING_USD + 0.5)
      } finally {
        s.close()
      }
    },
    600_000,
  )
})
