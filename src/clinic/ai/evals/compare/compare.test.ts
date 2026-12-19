/**
 * ADR-0021 passo 5 — comparação de um candidato em avaliação (sem gasto: dry-run e ficheiros).
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ROLE_MODELS, SimulatedAiAdapter, type AiGenerateInput } from '../../../../ai'
import { partitionL2Cases } from '../l2/held-out'
import { runL2Suite, type L2RunReport } from '../l2/runner'
import { evalModelsFromEnv } from './eval-models'
import { AI_MODELS } from '../../../../ai/models'

const SCRIPT = resolve(__dirname, '../../../../../scripts/eval-compare.mjs')

type CompareModule = {
  compareRuns: (i: { l2: [unknown, unknown]; intent?: [unknown, unknown] }) => {
    verdict: string
    issues: string[]
    floor: string[]
    regressions: unknown[]
  }
}

describe('modelos da corrida pela linha de comando', () => {
  it('omissos = os de hoje, sem candidato', () => {
    expect(evalModelsFromEnv({}, 'redator')).toEqual({
      agentRole: 'redator',
      agent: DEFAULT_ROLE_MODELS.redator,
      judge: DEFAULT_ROLE_MODELS.juiz,
      client: DEFAULT_ROLE_MODELS.cliente_simulada,
      candidate: false,
    })
  })

  it('aceita um modelo só de avaliação como candidato, com juiz e cliente noutro modelo', () => {
    const m = evalModelsFromEnv({ EVAL_AGENT_MODEL: 'claude-haiku-4-5' }, 'redator')
    expect(m).toMatchObject({ agent: 'claude-haiku-4-5', judge: DEFAULT_ROLE_MODELS.juiz, candidate: true })
    // DEC-271 (2): o candidato OpenAI serve os dois papéis medidos.
    const luna = AI_MODELS.find((x) => x.vendor === 'openai')!.id
    for (const role of ['classificador', 'redator'] as const) {
      expect(evalModelsFromEnv({ EVAL_AGENT_MODEL: luna }, role)).toMatchObject({ agent: luna, candidate: true })
    }
  })

  it('recusa juiz ou cliente simulada iguais ao candidato, e modelos que não servem o papel', () => {
    expect(() =>
      evalModelsFromEnv({ EVAL_AGENT_MODEL: 'claude-haiku-4-5', EVAL_JUDGE_MODEL: 'claude-haiku-4-5' }, 'redator'),
    ).toThrow(/juiz não pode ser o candidato/)
    expect(() =>
      evalModelsFromEnv({ EVAL_AGENT_MODEL: 'claude-haiku-4-5', EVAL_CLIENT_MODEL: 'claude-haiku-4-5' }, 'redator'),
    ).toThrow(/cliente simulada não pode ser o candidato/)
    expect(() => evalModelsFromEnv({ EVAL_AGENT_MODEL: 'gpt-qualquer' }, 'redator')).toThrow(/não está no registo/)
    // O classificador e o redator (ADR-0020 §3.4) precisam de saída forçada; o Sonnet 5.5 não a tem.
    for (const role of ['classificador', 'redator'] as const) {
      expect(() => evalModelsFromEnv({ EVAL_AGENT_MODEL: 'claude-sonnet-5-5' }, role)).toThrow(/forcedToolChoice/)
    }
  })
})

describe('L2: o modelo medido é o que responde', () => {
  afterEach(() => vi.restoreAllMocks())

  it('o redator da corrida pede o agentModel, e o relatório traz o bloco de comparação', async () => {
    const seen: AiGenerateInput[] = []
    const original = SimulatedAiAdapter.prototype.generate
    vi.spyOn(SimulatedAiAdapter.prototype, 'generate').mockImplementation(function (
      this: SimulatedAiAdapter,
      input: AiGenerateInput,
    ) {
      seen.push(input)
      return original.call(this, input)
    })
    const report = await runL2Suite({
      mode: 'dry-run',
      n: 1,
      caseIds: partitionL2Cases().tune,
      withJudge: false,
      agentModel: 'claude-haiku-4-5',
    })
    const writer = seen.filter((i) => i.call?.role === 'redator')
    expect(writer.length).toBeGreaterThan(0)
    expect(new Set(writer.map((i) => i.model))).toEqual(new Set(['claude-haiku-4-5']))
    expect(report.version.agentModel).toBe('claude-haiku-4-5')
    expect(report.comparison.agentTurns).toBeGreaterThan(0)
    expect(report.comparison.invariantFailures).toBeGreaterThanOrEqual(0)
  }, 180_000)
})

function l2(over: Partial<L2RunReport['comparison']> & { model?: string; judge?: string; p95?: number } = {}) {
  const { model = 'claude-haiku-5-5', judge = 'claude-haiku-5-5', p95 = 1000, ...comparison } = over
  return {
    mode: 'live',
    complete: true,
    casesRun: ['G-01', 'G-02'],
    version: { agentModel: model, judgeModel: judge, n: 3, commit: 'abc' },
    aggregate: { passRate: 1, passRateCi95: null, passHatN: 1, meanQ: 2, ee04p50: 500, ee04p95: p95 },
    comparison: {
      agentTurns: 100,
      agentCalls: 40,
      providerFailures: 0,
      fallbackTurns: 2,
      validatorRefusals: 2,
      fallbackRate: 0.02,
      validatorRefusalRate: 0.05,
      invariantFailures: 0,
      agentUsd: 0.1,
      costPerThousandTurnsUsd: 1,
      ...comparison,
    },
  }
}

const intent = (model: string, got: string[]) => ({
  kind: 'intent',
  model,
  cases: ['a', 'b', 'c'].map((text, i) => ({ text, expected: 'price', got: got[i], via: 'llm' })),
})

describe('relatório lado a lado e critério 8(3)', () => {
  const base = l2()
  const baseIntent = intent('claude-haiku-5-5', ['price', 'price', 'team'])

  it('passa: piso cumprido e 20 % mais barato', async () => {
    const { compareRuns } = (await import(SCRIPT)) as CompareModule
    const r = compareRuns({
      l2: [base, l2({ model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.79 })],
      intent: [baseIntent, intent('claude-haiku-4-5', ['price', 'price', 'price'])],
    })
    expect(r).toMatchObject({ verdict: 'passa', issues: [], floor: [] })
  })

  it('passa também por 20 % no p95, e não passa com 19 % de ganho', async () => {
    const { compareRuns } = (await import(SCRIPT)) as CompareModule
    const cand = intent('claude-haiku-4-5', ['price', 'price', 'team'])
    expect(compareRuns({ l2: [base, l2({ model: 'claude-haiku-4-5', p95: 800 })], intent: [baseIntent, cand] }).verdict).toBe('passa')
    expect(
      compareRuns({ l2: [base, l2({ model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.81 })], intent: [baseIntent, cand] })
        .verdict,
    ).toBe('sem_ganho')
  })

  it('abaixo do piso: invariante a mais, recusa ou DEC-107 a subir, ou uma frase que deixou de acertar', async () => {
    const { compareRuns } = (await import(SCRIPT)) as CompareModule
    const cheap = { model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.1 }
    const ok = intent('claude-haiku-4-5', ['price', 'price', 'team'])
    for (const worse of [{ invariantFailures: 1 }, { validatorRefusalRate: 0.06 }, { fallbackRate: 0.03 }]) {
      const r = compareRuns({ l2: [base, l2({ ...cheap, ...worse })], intent: [baseIntent, ok] })
      expect(r.verdict, JSON.stringify(worse)).toBe('abaixo_do_piso')
    }
    // Acerta mais no total, mas erra «a», que a linha de base acertava: caso a caso, não passa.
    const r = compareRuns({ l2: [base, l2(cheap)], intent: [baseIntent, intent('claude-haiku-4-5', ['team', 'price', 'price'])] })
    expect(r.verdict).toBe('abaixo_do_piso')
    expect(r.regressions).toHaveLength(1)
  })

  it('frase repetida no corpus compara-se por ocorrência, não só pelo texto', async () => {
    const { compareRuns } = (await import(SCRIPT)) as CompareModule
    const twice = (model: string) => ({
      kind: 'intent',
      model,
      cases: [
        { text: 'Preciso remarcar para sexta', expected: 'remarcar', got: 'remarcar', via: 'lexico' },
        { text: 'Preciso remarcar para sexta', expected: 'remarcar', got: 'agendar', via: 'lexico' },
      ],
    })
    const r = compareRuns({
      l2: [base, l2({ model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.1 })],
      intent: [twice('claude-haiku-5-5'), twice('claude-haiku-4-5')],
    })
    expect(r.regressions).toHaveLength(0)
  })

  it('frase com falha do provedor num dos lados não conta como regressão', async () => {
    const { compareRuns } = (await import(SCRIPT)) as CompareModule
    const cand = intent('claude-haiku-4-5', ['team', 'price', 'team'])
    ;(cand.cases[0] as { providerFailure?: true }).providerFailure = true
    const r = compareRuns({ l2: [base, l2({ model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.1 })], intent: [baseIntent, cand] })
    expect(r.regressions).toHaveLength(0)
    expect(r.verdict).toBe('passa')
  })

  it('não comparável: juiz diferente, corrida truncada, dry-run ou sem o classificador', async () => {
    const { compareRuns } = (await import(SCRIPT)) as CompareModule
    const cand = l2({ model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.1 })
    const ok = intent('claude-haiku-4-5', ['price', 'price', 'team'])
    expect(compareRuns({ l2: [base, { ...cand, version: { ...cand.version, judgeModel: 'claude-sonnet-5-5' } }], intent: [baseIntent, ok] }).verdict).toBe('nao_comparavel')
    expect(compareRuns({ l2: [base, { ...cand, complete: false }], intent: [baseIntent, ok] }).verdict).toBe('nao_comparavel')
    expect(compareRuns({ l2: [{ ...base, mode: 'dry-run' }, cand], intent: [baseIntent, ok] }).verdict).toBe('nao_comparavel')
    expect(compareRuns({ l2: [base, cand] }).verdict).toBe('nao_comparavel')
  })

  it('a linha de comando imprime a tabela e sai com 0 só quando passa', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-compare-'))
    const files = {
      b: join(dir, 'b.json'),
      c: join(dir, 'c.json'),
      ib: join(dir, 'ib.json'),
      ic: join(dir, 'ic.json'),
    }
    writeFileSync(files.b, JSON.stringify(base))
    writeFileSync(files.c, JSON.stringify(l2({ model: 'claude-haiku-4-5', costPerThousandTurnsUsd: 0.5 })))
    writeFileSync(files.ib, JSON.stringify(baseIntent))
    writeFileSync(files.ic, JSON.stringify(intent('claude-haiku-4-5', ['price', 'price', 'team'])))
    const run = spawnSync(process.execPath, [SCRIPT, '--l2', files.b, files.c, '--intent', files.ib, files.ic], {
      encoding: 'utf8',
    })
    expect(run.stdout).toContain('custo por mil turnos')
    expect(run.stdout).toContain('Veredicto: PASSA')
    expect(run.status).toBe(0)
    const noIntent = spawnSync(process.execPath, [SCRIPT, '--l2', files.b, files.c], { encoding: 'utf8' })
    expect(noIntent.stdout).toContain('NÃO COMPARÁVEL')
    expect(noIntent.status).toBe(1)
  })
})
