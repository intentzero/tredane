/**
 * Medição do classificador por LLM sobre o corpus (DEC-202, plano de 18/11/2026). Só corre com
 *   EVAL_INTENT_LLM=live npm run eval:intent
 * e exige CF_ACCOUNT_ID, AI_GATEWAY_ID e AI_GATEWAY_TOKEN. Sem isso, não gasta nada e não falha.
 * Corre o LLM **só** nas frases que a ordem real do turno lhe entrega (`turn-order.ts`, com o
 * classificador ligado, como em staging): as pistas de `decision-points.ts` cedem o turno e as
 * regras que decidem fecham-no antes. Até 12/12/2026 esta medição chamava `routeToClientWeb` fora
 * da ordem real e contava como «léxico» frases que em produção vão ao modelo.
 *
 * ADR-0021 §4.5: `EVAL_AGENT_MODEL=…` mede outro classificador (omisso = o de hoje). Grava
 * `.eval/intent-llm.json` (ou `EVAL_REPORT_OUT`) com o resultado frase a frase, para
 * `npm run eval:compare` conferir o acerto caso a caso.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys } from '../../../../ai'
import { buildEvalLiveAdapter } from '../live-adapter'
import { costUsd } from '../l2/cost'
import { AGENDA_INTENT_LABELS, INTENT_CORPUS, type IntentLabel } from './corpus'
import { classifyIntentWithLlm } from './llm-classifier'
import { FROM_LABEL, fromIntent, type TurnOutcome } from './turn-corpus'
import { DEFERRED_PREFIX, isRight, measure } from './turn-order'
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
  'politica',
  'sinal',
  'humano',
  'ia',
  'despedida',
  'conversa',
  'impropria',
  'nenhum',
]

/**
 * Etiqueta que representa um turno fechado pelas palavras, para a matriz. Certo → a etiqueta da
 * amostra; errado → a etiqueta do que o código fez (a informação errada conta como `faq_catalog`).
 */
const LABEL_OF_OUTCOME: Record<TurnOutcome | 'info_agenda', IntentLabel> = {
  agenda: 'agendar',
  info_agenda: 'misto',
  remarcar: 'remarcar',
  cancelar: 'cancelar',
  info: 'faq_catalog',
  team: 'team',
  ia: 'ia',
  pausa: 'humano',
  despedida: 'despedida',
  conversa: 'conversa',
  impropria: 'impropria',
  eco: 'nenhum',
  modelo: 'nenhum',
}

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
      const { adapter } = buildEvalLiveAdapter(gateway, { ceilingUsd: CEILING_USD + 0.5 })
      {
        const confusion = new Map<string, number>()
        const wrong: string[] = []
        let spent = 0
        let undecided = 0
        let rescuedAgenda = 0
        let falseAgenda = 0
        let invalid = 0
        const unmeasured: string[] = []
        const failures = new Map<string, number>()
        let agendaTotal = 0
        let lexAgendaHit = 0
        let lexDecided = 0
        let lexWrong = 0
        const deferredBy = new Map<string, number>()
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
        for (const sample of INTENT_CORPUS) {
          // A ordem real do turno decide primeiro; só o que ela entrega ao modelo é classificado.
          const turnSample = fromIntent(sample)
          const turn = await measure(turnSample, { classifier: true })
          const expectedAgenda = isAgendaLabel(sample.label)
          if (expectedAgenda) agendaTotal += 1
          else infoTotal += 1
          let combined: IntentLabel
          let decidedBy: 'palavras' | 'LLM'
          if (turn.outcome !== 'modelo') {
            decidedBy = 'palavras'
            lexDecided += 1
            if (turn.outcome.startsWith('outro:')) throw new Error(`turno sem resultado conhecido: ${turn.outcome} «${sample.text}»`)
            const right = isRight(turn)
            if (!right) lexWrong += 1
            combined = right ? sample.label : LABEL_OF_OUTCOME[turn.outcome as TurnOutcome | 'info_agenda']
            if (expectedAgenda && isAgendaLabel(combined)) lexAgendaHit += 1
            if (!expectedAgenda && isAgendaLabel(combined)) falseAgenda += 1
          } else {
            decidedBy = 'LLM'
            if (turn.point.startsWith(DEFERRED_PREFIX)) {
              const k = turn.point.slice(DEFERRED_PREFIX.length)
              deferredBy.set(k, (deferredBy.get(k) ?? 0) + 1)
            }
            undecided += 1
            if (!expectedAgenda) infoUndecided += 1
            if (spent >= CEILING_USD) break
            // Limite de pedidos ou timeout do provedor não é resposta do modelo: espera e tenta de novo; se ainda
            // falhar, a frase fica fora da contagem (lista «não medidas»), em vez de contar como nenhum.
            let out = await classifyIntentWithLlm(adapter, sample.text, [], sample.previous ?? null, turnSample.upcoming, models.agent)
            for (const waitMs of [2_000, 5_000, 10_000, 20_000]) {
              if (out.result || !isTransient(out.failure)) break
              await new Promise((r) => setTimeout(r, waitMs))
              out = await classifyIntentWithLlm(adapter, sample.text, [], sample.previous ?? null, turnSample.upcoming, models.agent)
            }
            if (out.model && out.inputTokens != null && out.outputTokens != null) {
              spent += costUsd({
            model: out.model,
            inputTokens: out.inputTokens,
            outputTokens: out.outputTokens,
            cacheReadTokens: out.usage?.cacheReadTokens,
            cacheWriteTokens: out.usage?.cacheWriteTokens,
          })
            }
            if (!out.result && isTransient(out.failure)) {
              // Fica marcada: o `eval:compare` não a conta contra nenhum dos lados.
              unmeasured.push(sample.text)
              providerFailures += 1
              perCase.push({ text: sample.text, expected: sample.label, got: 'nenhum', via: 'llm', providerFailure: true })
              continue
            }
            if (!out.result) {
              invalid += 1
              failures.set(out.failure ?? '?', (failures.get(out.failure ?? '?') ?? 0) + 1)
              combined = 'nenhum'
            } else {
              combined = out.result.label
              // Amostra sem etiqueta de classe (`nenhum`) mas com resultado esperado na ordem do turno
              // (`expectedFor`: informação → `info`, ou um OVERRIDE): a etiqueta que leva a esse
              // resultado está certa, como no gate `turn.eval`.
              if (sample.label === 'nenhum' && turnSample.expected !== 'modelo' && FROM_LABEL[combined] === turnSample.expected) {
                combined = sample.label
              }
              const predictedAgenda = isAgendaLabel(combined)
              if (expectedAgenda && predictedAgenda) rescuedAgenda += 1
              if (!expectedAgenda && predictedAgenda) {
                falseAgenda += 1
                infoFalseLlm += 1
              }
            }
          }
          perCase.push({ text: sample.text, expected: sample.label, got: combined, via: decidedBy === 'palavras' ? 'lexico' : 'llm' })
          confusion.set(`${sample.label}>${combined}`, (confusion.get(`${sample.label}>${combined}`) ?? 0) + 1)
          if (combined !== sample.label) {
            const where = decidedBy === 'palavras' ? `palavras: ${turn.point} → ${turn.outcome}` : 'LLM'
            wrong.push(`[${where}] «${sample.text}» → ${combined} (esperado ${sample.label})`)
          }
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
          `Intenção LLM na ordem real do turno: ${undecided} frases foram ao modelo, ${lexDecided} fechadas pelas palavras ` +
            `(${lexWrong} erradas), custo ≈ US$ ${spent.toFixed(3)}`,
          `  pistas que cederam ao modelo:      ${[...deferredBy].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || 'nenhuma'}`,
          `  palavras: «há intenção de agenda» em ${lexAgendaHit}/${agendaTotal}`,
          `  LLM recupera mais:                ${rescuedAgenda}`,
          `  recall combinado (agenda sim/não): ${(((lexAgendaHit + rescuedAgenda) / agendaTotal) * 100).toFixed(0)}%`,
          `  informação tratada como agenda:    ${falseAgenda}/${infoTotal} (LLM: ${infoFalseLlm}/${infoUndecided} frases de informação que lhe chegaram)`,
          `  saídas inválidas:                  ${invalid}${failures.size ? ` (${[...failures].map(([k, n]) => `${k}: ${n}`).join(', ')})` : ''}`,
          `  não medidas (limite do provedor):   ${unmeasured.length}${unmeasured.length ? ` — ${unmeasured.map((t) => `«${t}»`).join(', ')}` : ''}`,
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
        // Um modelo que não responde não é medição: falha em vez de contar tudo como `nenhum`
        // (12/12/2026: sem medidor e porta, a DEC-285 recusou as 260 chamadas e o job passou).
        expect(invalid, `o modelo não respondeu: ${[...failures].map(([k, n]) => `${k}: ${n}`).join(', ')}`).toBeLessThan(Math.max(1, undecided * 0.1))
      }
    },
    600_000,
  )
})
