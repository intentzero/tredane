#!/usr/bin/env node
/**
 * Relatório lado a lado de duas corridas de avaliação (ADR-0021 §4.5) e veredicto pelo
 * critério de troca 8(3) da DEC-271. Só lê ficheiros; não chama o modelo.
 *
 *   npm run eval:compare -- --l2 base.json candidato.json [--intent base.json candidato.json]
 *
 * Os ficheiros saem de `EVAL_REPORT_OUT=… npm run eval:l2` e de `npm run eval:intent`.
 *
 * Critério 8(3), as duas partes:
 *   piso   nenhuma falha de invariante a mais; acerto do classificador não inferior caso a caso;
 *          taxa de recusa do validador e taxa de frase DEC-107 não superiores
 *   ganho  ≥ 20 % mais barato por mil turnos OU ≥ 20 % mais rápido no p95
 * Só se compara o comparável: as duas corridas L2 completas, com o mesmo juiz, o mesmo N e os
 * mesmos casos.
 */
import { readFileSync } from 'node:fs'
import { argv } from 'node:process'
import { pathToFileURL } from 'node:url'

export const GAIN = 0.2

const sameList = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())

/** Problemas que tornam as duas corridas L2 não comparáveis. */
export function comparabilityIssues(base, cand) {
  const out = []
  if (!base.complete) out.push('a linha de base não está completa (truncada ou incompleta)')
  if (!cand.complete) out.push('o candidato não está completo (truncado ou incompleto)')
  if (base.mode !== 'live' || cand.mode !== 'live') out.push('uma das corridas não é live (dry-run não mede modelo)')
  if (base.version.judgeModel !== cand.version.judgeModel) {
    out.push(`juízes diferentes (${base.version.judgeModel} vs ${cand.version.judgeModel})`)
  }
  if (base.version.n !== cand.version.n) out.push(`N diferente (${base.version.n} vs ${cand.version.n})`)
  if (!sameList(base.casesRun, cand.casesRun)) out.push('casos diferentes')
  if (base.version.agentModel === cand.version.agentModel) out.push('o mesmo modelo dos dois lados')
  return out
}

/**
 * Frases que a linha de base acerta e o candidato erra. Uma frase com falha do provedor
 * (rate limit, timeout) num dos lados não mede o modelo e fica de fora.
 */
/** Chave por frase e ocorrência: o corpus repete frases (com e sem marcação futura). */
function keyed(cases) {
  const seen = new Map()
  return cases.map((c) => {
    const n = seen.get(c.text) ?? 0
    seen.set(c.text, n + 1)
    return [`${n}:${c.text}`, c]
  })
}

export function intentRegressions(base, cand) {
  const candByKey = new Map(keyed(cand.cases))
  return keyed(base.cases).map(([key, c]) => [candByKey.get(key), c]).filter(([other, c]) => {
    if (!other || c.providerFailure || other.providerFailure) return false
    return c.got === c.expected && other.got !== c.expected
  }).map(([, c]) => c)
}

const notWorse = (b, c) => b == null || c == null || c <= b

export function compareRuns({ l2: [base, cand], intent }) {
  const issues = comparabilityIssues(base, cand)
  const b = base.comparison
  const c = cand.comparison
  const floor = []
  if (c.invariantFailures > b.invariantFailures) {
    floor.push(`invariantes: ${c.invariantFailures} falhas contra ${b.invariantFailures}`)
  }
  if (!notWorse(b.validatorRefusalRate, c.validatorRefusalRate)) floor.push('taxa de recusa do validador subiu')
  if (!notWorse(b.fallbackRate, c.fallbackRate)) floor.push('taxa de frase DEC-107 subiu')
  let regressions = []
  if (intent) {
    if (intent[0].model === intent[1].model) issues.push('classificador: o mesmo modelo dos dois lados')
    regressions = intentRegressions(intent[0], intent[1])
    if (regressions.length) floor.push(`classificador erra ${regressions.length} frase(s) que a linha de base acerta`)
  } else {
    issues.push('sem corrida do classificador (--intent): o piso de qualidade fica por conferir')
  }
  const cheaper =
    b.costPerThousandTurnsUsd != null && c.costPerThousandTurnsUsd != null && b.costPerThousandTurnsUsd > 0
      ? 1 - c.costPerThousandTurnsUsd / b.costPerThousandTurnsUsd
      : null
  const bp95 = base.aggregate.ee04p95
  const cp95 = cand.aggregate.ee04p95
  const faster = bp95 != null && cp95 != null && bp95 > 0 ? 1 - cp95 / bp95 : null
  // 1 − 800/1000 dá 0,19999…: exatamente 20 % conta como 20 %.
  const reaches = (v) => v != null && v >= GAIN - 1e-9
  const gain = reaches(cheaper) || reaches(faster)
  const verdict = issues.length ? 'nao_comparavel' : floor.length ? 'abaixo_do_piso' : gain ? 'passa' : 'sem_ganho'
  return { verdict, issues, floor, regressions, cheaper, faster }
}

const pct = (v) => (v == null ? '—' : `${(100 * v).toFixed(1)} %`)
const usd = (v) => (v == null ? '—' : `US$ ${v.toFixed(4)}`)
const ms = (v) => (v == null ? '—' : `${v} ms`)

export function formatComparison(input, result) {
  const [base, cand] = input.l2
  const rows = [
    ['modelo do agente', base.version.agentModel, cand.version.agentModel],
    ['juiz', base.version.judgeModel, cand.version.judgeModel],
    ['commit', base.version.commit, cand.version.commit],
    ['casos × N', `${base.casesRun.length} × ${base.version.n}`, `${cand.casesRun.length} × ${cand.version.n}`],
    [
      'passRate [IC95]',
      `${pct(base.aggregate.passRate)}${base.aggregate.passRateCi95 ? ` [${pct(base.aggregate.passRateCi95.low)}–${pct(base.aggregate.passRateCi95.high)}]` : ''}`,
      `${pct(cand.aggregate.passRate)}${cand.aggregate.passRateCi95 ? ` [${pct(cand.aggregate.passRateCi95.low)}–${pct(cand.aggregate.passRateCi95.high)}]` : ''}`,
    ],
    [`pass^N`, pct(base.aggregate.passHatN), pct(cand.aggregate.passHatN)],
    ['falhas de invariante', String(base.comparison.invariantFailures), String(cand.comparison.invariantFailures)],
    ['recusa do validador', pct(base.comparison.validatorRefusalRate), pct(cand.comparison.validatorRefusalRate)],
    ['frase DEC-107', pct(base.comparison.fallbackRate), pct(cand.comparison.fallbackRate)],
    ['latência p50', ms(base.aggregate.ee04p50), ms(cand.aggregate.ee04p50)],
    ['latência p95', ms(base.aggregate.ee04p95), ms(cand.aggregate.ee04p95)],
    ['custo por mil turnos', usd(base.comparison.costPerThousandTurnsUsd), usd(cand.comparison.costPerThousandTurnsUsd)],
    ['nota média do juiz', base.aggregate.meanQ?.toFixed(2) ?? '—', cand.aggregate.meanQ?.toFixed(2) ?? '—'],
  ]
  if (input.intent) {
    const measured = (r) => r.cases.filter((c) => !c.providerFailure)
    const acc = (r) =>
      `${measured(r).filter((c) => c.got === c.expected).length}/${measured(r).length}` +
      (r.providerFailures ? ` (${r.providerFailures} sem resposta do provedor)` : '')
    rows.push(['classificador', input.intent[0].model, input.intent[1].model])
    rows.push(['acerto do classificador', acc(input.intent[0]), acc(input.intent[1])])
  }
  const w0 = Math.max(...rows.map((r) => r[0].length))
  const w1 = Math.max(...rows.map((r) => r[1].length), 'linha de base'.length)
  const lines = [
    `${''.padEnd(w0)}  ${'linha de base'.padEnd(w1)}  candidato`,
    ...rows.map(([k, a, b]) => `${k.padEnd(w0)}  ${a.padEnd(w1)}  ${b}`),
    '',
    `Ganho: custo ${pct(result.cheaper)} · p95 ${pct(result.faster)} (critério: ≥ ${GAIN * 100} % num dos dois)`,
  ]
  const label = {
    passa: 'PASSA o critério 8(3): pode seguir para a sombra no staging (passo 7).',
    sem_ganho: 'NÃO PASSA: cumpre o piso, mas sem 20 % de ganho.',
    abaixo_do_piso: 'NÃO PASSA: abaixo do piso de qualidade.',
    nao_comparavel: 'NÃO COMPARÁVEL: corrija as corridas antes de concluir.',
  }[result.verdict]
  lines.push(`Veredicto: ${label}`)
  for (const i of result.issues) lines.push(`  · ${i}`)
  for (const f of result.floor) lines.push(`  · ${f}`)
  for (const r of result.regressions.slice(0, 20)) lines.push(`    «${r.text}» esperado ${r.expected}`)
  return lines.join('\n')
}

function parseArgs(args) {
  const out = {}
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (flag === '--l2' || flag === '--intent') {
      out[flag.slice(2)] = [args[i + 1], args[i + 2]]
      i += 2
    }
  }
  return out
}

async function main() {
  const args = parseArgs(argv.slice(2))
  if (!args.l2 || args.l2.some((p) => !p)) {
    console.error('Uso: npm run eval:compare -- --l2 base.json candidato.json [--intent base.json candidato.json]')
    process.exit(2)
  }
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
  const input = {
    l2: args.l2.map(read),
    ...(args.intent && args.intent.every(Boolean) ? { intent: args.intent.map(read) } : {}),
  }
  const result = compareRuns(input)
  console.log(formatComparison(input, result))
  process.exit(result.verdict === 'passa' ? 0 : 1)
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  await main()
}
