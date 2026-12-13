import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rpcDepsFromEnv, toAiAssistDeps } from '../clinic/ai/deps'
import { classifyIntentWithLlm } from './intent-classifier'
import { AI_MODELS } from './models'
import {
  AI_ROLES,
  DEFAULT_ROLE_MODELS,
  checkRoleModel,
  resolveRoleModels,
  roleEnvVar,
  roleModelsFromEnv,
} from './roles'
import { SimulatedAiAdapter } from './simulated/adapter'

const SRC = join(__dirname, '..')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

describe('papéis de modelo (ADR-0021, passo 2)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('nenhum ficheiro fora do registo e dos papéis escreve um identificador de modelo', () => {
    // eval-rates.ts: cópia fixa dos preços das avaliações, por identificador do registo
    // (DEC-271 revista); um teste exige que cubra exatamente o registo.
    const allowed = new Set(['ai/models.ts', 'ai/roles.ts', 'clinic/ai/evals/l2/eval-rates.ts'])
    const ids = AI_MODELS.map((m) => m.id)
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/')
      if (allowed.has(rel)) continue
      const text = readFileSync(file, 'utf8')
      // Qualquer literal «claude-…», no registo ou não.
      for (const m of text.matchAll(/['"`](claude-[a-z0-9.-]+)['"`]/g)) offenders.push(`${rel}: ${m[1]}`)
      for (const id of ids) if (text.includes(id) && !offenders.some((o) => o.startsWith(rel))) {
        offenders.push(`${rel}: ${id}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('os modelos por omissão servem o seu papel em produção', () => {
    for (const role of AI_ROLES) {
      expect(checkRoleModel(role, DEFAULT_ROLE_MODELS[role], { allowEvaluation: false }), role).toBeNull()
    }
  })

  it('cada papel de runtime tem a sua variável declarada nas bindings do Worker', () => {
    const bindings = readFileSync(join(SRC, 'worker/bindings.ts'), 'utf8')
    for (const role of ['classificador', 'redator', 'sugestao_painel', 'resumo'] as const) {
      expect(bindings, role).toContain(`${roleEnvVar(role)}?: string`)
    }
  })

  it('troca o modelo de um papel pelo ambiente, sem tocar nos outros', () => {
    const { models, issues } = resolveRoleModels({ AI_MODEL_SUGESTAO_PAINEL: ' claude-haiku-5-5 ' })
    expect(issues).toEqual([])
    expect(models.sugestao_painel).toBe('claude-haiku-5-5')
    expect(models.classificador).toBe(DEFAULT_ROLE_MODELS.classificador)
    // Prefixo de fornecedor aceite e normalizado.
    expect(resolveRoleModels({ AI_MODEL_RESUMO: 'anthropic/claude-sonnet-5-5' }).models.resumo).toBe(
      'claude-sonnet-5-5',
    )
    // Vazio = por omissão, sem aviso.
    expect(resolveRoleModels({ AI_MODEL_REDATOR: '' }).issues).toEqual([])
  })

  it('recusa modelo desconhecido, só de avaliação ou sem a capacidade do papel', () => {
    const { models, issues } = resolveRoleModels({
      AI_MODEL_REDATOR: 'gpt-qualquer',
      AI_MODEL_SUGESTAO_PAINEL: 'claude-haiku-4-5',
      // O Sonnet 5.5 recusa ferramenta forçada; o classificador depende dela.
      AI_MODEL_CLASSIFICADOR: 'claude-sonnet-5-5',
    })
    expect(models).toEqual(DEFAULT_ROLE_MODELS)
    // O redator também força a ferramenta (ADR-0020 §3.4).
    expect(resolveRoleModels({ AI_MODEL_REDATOR: 'claude-sonnet-5-5' }).issues).toEqual([
      { role: 'redator', value: 'claude-sonnet-5-5', reason: 'sem_capacidade', capability: 'forcedToolChoice' },
    ])
    expect(issues).toEqual([
      { role: 'classificador', value: 'claude-sonnet-5-5', reason: 'sem_capacidade', capability: 'forcedToolChoice' },
      { role: 'redator', value: 'gpt-qualquer', reason: 'desconhecido' },
      { role: 'sugestao_painel', value: 'claude-haiku-4-5', reason: 'so_avaliacao' },
    ])
  })

  it('as avaliações aceitam modelos de avaliação; o juiz e a cliente simulada sempre', () => {
    expect(
      resolveRoleModels({ AI_MODEL_REDATOR: 'claude-haiku-4-5' }, { allowEvaluation: true }).models.redator,
    ).toBe('claude-haiku-4-5')
    expect(resolveRoleModels({ AI_MODEL_JUIZ: 'claude-haiku-4-5' }).models.juiz).toBe('claude-haiku-4-5')
  })

  it('valor recusado deixa um aviso estruturado no log', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    roleModelsFromEnv({ AI_MODEL_REDATOR: 'gpt-qualquer' })
    const log = JSON.parse(String(warn.mock.calls[0]?.[0]))
    expect(log).toMatchObject({
      event: 'ai.role_model_rejected',
      envVar: 'AI_MODEL_REDATOR',
      role: 'redator',
      value: 'gpt-qualquer',
      reason: 'desconhecido',
      using: DEFAULT_ROLE_MODELS.redator,
    })
  })

  it('o Clinic DO recebe os papéis pelo RPC e o painel usa-os', () => {
    const rpc = rpcDepsFromEnv({
      AI_MODE: 'synthetic',
      AI_MODEL_SUGESTAO_PAINEL: 'claude-haiku-5-5',
      AI_MODEL_RESUMO: 'claude-sonnet-5-5',
    })
    expect(rpc.roleModels?.resumo).toBe('claude-sonnet-5-5')
    // Objeto simples: atravessa o RPC Worker → DO.
    expect(JSON.parse(JSON.stringify(rpc.roleModels))).toEqual(rpc.roleModels)
    const deps = toAiAssistDeps({
      ...rpc,
      mode: 'gateway',
      gateway: { accountId: 'a', gatewayId: 'g', gatewayToken: 't' },
    })
    expect(deps.roleModels?.resumo).toBe('claude-sonnet-5-5')
  })

  it('o classificador pede o modelo do seu papel', async () => {
    const adapter = new SimulatedAiAdapter()
    await classifyIntentWithLlm(adapter, 'Quanto custa?')
    expect(adapter.lastInspection()?.model).toBe(`synthetic/${DEFAULT_ROLE_MODELS.classificador}`)
    await classifyIntentWithLlm(adapter, 'Quanto custa?', [], null, null, 'claude-haiku-4-5')
    expect(adapter.lastInspection()?.model).toBe('synthetic/claude-haiku-4-5')
  })
})
