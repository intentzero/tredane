/**
 * Medição da ordem completa do turno sobre o corpus (ADR-0019 passo 1, DEC-243).
 *
 * Cada amostra corre na ordem real de `runDueAutoDrafts` numa clínica de teste, com o modelo fora
 * do DO (`llmOutOfDo`) e sem fila: se nenhuma camada por palavras decidir, o turno fica
 * `awaiting_llm` e conta como `modelo`. Nada é enviado nem chamado fora do processo.
 *
 * **É o gate do passo 3** (ADR-0019 §3.3, corre no `npm test` do `verify`). Imprime, por resultado
 * esperado, quantas amostras o léxico decidiu bem, decidiu mal ou deixou para o modelo, e a precisão
 * de cada ponto. E falha o PR quando:
 *
 * 1. uma regra que decide fecha um turno com o resultado errado (precisão abaixo de 100 %);
 * 2. um ponto declarado pista decide sozinho em vez de ceder ao classificador (o registo mentia);
 * 3. um ponto `decide` com prova `corpus` fica sem uma única amostra decidida (prova vazia).
 *
 * Quem falha aqui não acrescenta regex para a frase (DEC-244): acrescenta amostras com paráfrases e,
 * se a classe não fecha a 100 %, passa o ponto a pista em `decision-points.ts`. Uma pista só é medida.
 */
import { describe, expect, it } from 'vitest'
import { INTENT_CORPUS } from './corpus'
import { OVERRIDES, TURN_CORPUS } from './turn-corpus'
import { DEFERRED_PREFIX, isRight, measure, type Measured } from './turn-order'
import { DECISION_POINTS, type DecisionPointSpec } from '../../decision-points'

const REGISTRY = DECISION_POINTS as Record<string, DecisionPointSpec>

function pct(n: number, d: number): string {
  return d === 0 ? '—' : `${Math.round((100 * n) / d)} %`
}

function report(rows: Measured[]): string {
  const lines: string[] = []
  const lexical = rows.filter((r) => r.outcome !== 'modelo')
  const right = lexical.filter(isRight)
  lines.push(
    `Ordem completa do turno — ${rows.length} amostras; o léxico decidiu ${lexical.length} ` +
      `(${right.length} certas, ${lexical.length - right.length} erradas, precisão ${pct(right.length, lexical.length)}); ` +
      `${rows.length - lexical.length} foram ao modelo.`,
  )
  lines.push('', 'Por resultado esperado: n | léxico certo | léxico errado | modelo')
  const expected = [...new Set(rows.map((r) => r.sample.expected))].sort()
  for (const e of expected) {
    const g = rows.filter((r) => r.sample.expected === e)
    const toModel = g.filter((r) => r.outcome === 'modelo').length
    const ok = g.filter((r) => r.outcome !== 'modelo' && isRight(r)).length
    lines.push(`  ${e.padEnd(10)} ${String(g.length).padStart(4)} | ${String(ok).padStart(4)} | ${String(g.length - ok - toModel).padStart(4)} | ${String(toModel).padStart(4)}`)
  }
  lines.push('', 'Precisão de cada resultado que o léxico produz (certas / decididas):')
  const produced = [...new Set(lexical.map((r) => r.outcome))].sort()
  for (const o of produced) {
    const g = lexical.filter((r) => r.outcome === o)
    const ok = g.filter(isRight).length
    lines.push(`  ${String(o).padEnd(10)} ${pct(ok, g.length).padStart(6)}  (${ok}/${g.length})`)
  }
  lines.push('', 'Precisão por ponto que decide (certas / decididas; ✗ = abaixo de 100 %, devia ser pista):')
  const points = [...new Set(lexical.map((r) => r.point))].sort()
  for (const p of points) {
    const g = lexical.filter((r) => r.point === p)
    const ok = g.filter(isRight).length
    lines.push(`  ${ok === g.length ? ' ' : '✗'} ${p.padEnd(34)} ${pct(ok, g.length).padStart(6)}  (${ok}/${g.length})`)
  }
  const deferred = rows.filter((r) => r.point.startsWith(DEFERRED_PREFIX))
  if (deferred.length > 0) {
    lines.push('', 'Pistas que cederam o turno ao classificador (esperado na amostra):')
    const byPoint = new Map<string, Measured[]>()
    for (const r of deferred) {
      const k = r.point.slice(DEFERRED_PREFIX.length)
      byPoint.set(k, [...(byPoint.get(k) ?? []), r])
    }
    for (const [k, g] of [...byPoint.entries()].sort()) {
      const tally = new Map<string, number>()
      for (const r of g) tally.set(r.sample.expected, (tally.get(r.sample.expected) ?? 0) + 1)
      lines.push(`    ${k.padEnd(34)} ${g.length}  (${[...tally.entries()].map(([e, n]) => `${e} ${n}`).join(', ')})`)
      for (const r of g) lines.push(`      ${r.sample.expected.padEnd(9)} «${r.sample.text}»${r.sample.upcoming ? ' (com marcação)' : ''}`)
    }
  }
  const untested = Object.entries(REGISTRY)
    .filter(([id, spec]) => spec.kind === 'decide' && spec.proof === 'corpus' && !points.includes(id))
    .map(([id]) => id)
  if (untested.length > 0) lines.push('', `Pontos «decide» por corpus sem amostra decidida: ${untested.join(', ')}`)
  const wrong = lexical.filter((r) => !isRight(r))
  if (wrong.length > 0) {
    lines.push('', 'Decisões erradas do léxico (esperado → obtido):')
    const byPair = new Map<string, Measured[]>()
    for (const r of wrong) {
      const k = `${r.sample.expected} → ${r.outcome} [${r.point}]`
      byPair.set(k, [...(byPair.get(k) ?? []), r])
    }
    for (const [k, g] of [...byPair.entries()].sort((a, b) => b[1].length - a[1].length)) {
      lines.push(`  ${k} (${g.length})`)
      for (const r of g) lines.push(`    «${r.sample.text}» → «${r.reply.replace(/\s+/g, ' ').slice(0, 90)}»`)
    }
  }
  return lines.join('\n')
}

describe('corpus da ordem completa do turno (medição e gate, ADR-0019 passos 1 e 3)', () => {
  it('o corpus é válido', () => {
    expect(TURN_CORPUS.length).toBeGreaterThanOrEqual(200)
    const keys = TURN_CORPUS.map((s) => `${s.text}|${s.upcoming}`)
    expect(new Set(keys).size).toBe(keys.length)
    const texts = new Set(INTENT_CORPUS.map((s) => s.text))
    expect(Object.keys(OVERRIDES).filter((t) => !texts.has(t))).toEqual([])
  })

  it('relatório: o que o léxico decide antes do modelo', async () => {
    const rows: Measured[] = []
    for (const sample of TURN_CORPUS) rows.push(await measure(sample, { classifier: !process.env.EVAL_NO_CLASSIFIER }))
    console.log(report(rows))
    // Integridade: todo turno tem um resultado conhecido.
    expect(rows.filter((r) => r.outcome.startsWith('outro:')).map((r) => `${r.outcome} «${r.sample.text}»`)).toEqual([])
    // Integridade: todo ponto de decisão que o código produz está no registo (ADR-0019 passo 2).
    const ids = rows
      .map((r) => (r.point.startsWith(DEFERRED_PREFIX) ? r.point.slice(DEFERRED_PREFIX.length) : r.point))
      .filter((p) => p !== 'modelo')
    expect([...new Set(ids)].filter((p) => !(p in REGISTRY))).toEqual([])

    // Gate (ADR-0019 passo 3, §3.3(3)).
    const lexical = rows.filter((r) => r.outcome !== 'modelo')
    // 1. Uma regra que decide não erra amostra nenhuma (nem de outra classe).
    expect(
      lexical.filter((r) => !isRight(r)).map((r) => `[${r.point}] «${r.sample.text}»: esperado ${r.sample.expected}, obtido ${r.outcome}`),
      'regra que decide errou: acrescente amostras da classe e, se não fecha a 100 %, passe o ponto a pista (DEC-244)',
    ).toEqual([])
    // 2. Pista cede sempre ao classificador (com ele ligado); se decidiu, o registo está errado.
    expect(
      lexical.filter((r) => REGISTRY[r.point]?.kind === 'pista').map((r) => `[${r.point}] «${r.sample.text}»`),
      'ponto declarado pista decidiu sozinho com o classificador ligado',
    ).toEqual([])
    // 3. Todo ponto «decide» provado por corpus decidiu pelo menos uma amostra.
    const decided = new Set(lexical.map((r) => r.point))
    expect(
      Object.entries(REGISTRY)
        .filter(([id, spec]) => spec.kind === 'decide' && spec.proof === 'corpus' && !decided.has(id))
        .map(([id]) => id),
      'ponto «decide» com prova «corpus» sem amostra decidida: acrescente amostras ou mude a prova para «contexto»',
    ).toEqual([])
  }, 600_000)
})
