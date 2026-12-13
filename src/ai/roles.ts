/**
 * Papéis de modelo (ADR-0021 §4.2, DEC-271, passo 2).
 *
 * Os locais de chamada pedem um papel, não um modelo. A tabela papel → modelo tem o valor
 * por omissão aqui e troca-se por ambiente com `AI_MODEL_<PAPEL>` (ex.: `AI_MODEL_REDATOR`),
 * sem deploy de código. O valor tem de estar no registo (`models.ts`), servir o que o papel
 * exige e, fora das avaliações, ter `status: 'producao'`. Senão vale o valor por omissão
 * e fica o evento `ai.role_model_rejected` no log.
 */
import { findModel, type ModelEntry } from './models'

export const AI_ROLES = [
  /** Etiqueta fechada do turno (DEC-221), por ferramenta forçada. */
  'classificador',
  /** Pergunta aberta no atendimento automático (DEC-120, DEC-239). */
  'redator',
  /** «Sugerir resposta» no painel, revista por uma pessoa (ADR-0004). */
  'sugestao_painel',
  /** Resumo da conversa no painel. */
  'resumo',
  /** Juiz Q1–Q6 das avaliações L2/L3. */
  'juiz',
  /** Cliente simulada do L3. */
  'cliente_simulada',
] as const

export type AiRole = (typeof AI_ROLES)[number]

export type RoleModels = Readonly<Record<AiRole, string>>

/** Os modelos de hoje, papel a papel (antes eram constantes em `budgets.ts`). */
export const DEFAULT_ROLE_MODELS: RoleModels = Object.freeze({
  classificador: 'claude-haiku-5-5',
  redator: 'claude-haiku-5-5',
  sugestao_painel: 'claude-sonnet-5-5',
  resumo: 'claude-haiku-5-5',
  juiz: 'claude-haiku-5-5',
  cliente_simulada: 'claude-haiku-5-5',
})

/** Capacidades sem as quais o papel não funciona (cache é só economia: não entra aqui). */
const ROLE_REQUIRES: Readonly<Partial<Record<AiRole, ReadonlyArray<keyof ModelEntry['capabilities']>>>> = {
  classificador: ['forcedToolChoice'],
  // ADR-0020 §3.4: o redator responde por ferramenta forçada (`redigir_resposta`).
  redator: ['forcedToolChoice'],
}

/** Papéis que só correm nas avaliações: aceitam modelos `avaliacao` mesmo em runtime. */
const EVAL_ONLY_ROLES: ReadonlySet<AiRole> = new Set(['juiz', 'cliente_simulada'])

export type RoleModelRejection = 'desconhecido' | 'so_avaliacao' | 'sem_capacidade'

export type RoleModelIssue = {
  role: AiRole
  value: string
  reason: RoleModelRejection
  /** Capacidade em falta, quando `reason` é `sem_capacidade`. */
  capability?: string
}

export function roleEnvVar(role: AiRole): `AI_MODEL_${string}` {
  return `AI_MODEL_${role.toUpperCase()}`
}

/**
 * Pode `modelId` servir `role`? Devolve o motivo da recusa ou `null`.
 * `allowEvaluation`: as avaliações aceitam modelos com `status: 'avaliacao'`.
 */
export function checkRoleModel(
  role: AiRole,
  modelId: string,
  opts: { allowEvaluation: boolean },
): Omit<RoleModelIssue, 'role' | 'value'> | null {
  const entry = findModel(modelId)
  if (!entry) return { reason: 'desconhecido' }
  if (entry.status !== 'producao' && !opts.allowEvaluation && !EVAL_ONLY_ROLES.has(role)) {
    return { reason: 'so_avaliacao' }
  }
  for (const capability of ROLE_REQUIRES[role] ?? []) {
    if (!entry.capabilities[capability]) return { reason: 'sem_capacidade', capability }
  }
  return null
}

/**
 * Lê `AI_MODEL_<PAPEL>` do ambiente. Valor vazio ou ausente: o modelo por omissão.
 * Valor recusado: o modelo por omissão, e o motivo em `issues`.
 */
export function resolveRoleModels(
  env: Readonly<Record<string, unknown>>,
  opts: { allowEvaluation?: boolean } = {},
): { models: RoleModels; issues: RoleModelIssue[] } {
  const allowEvaluation = opts.allowEvaluation === true
  const models: Record<AiRole, string> = { ...DEFAULT_ROLE_MODELS }
  const issues: RoleModelIssue[] = []
  for (const role of AI_ROLES) {
    const raw = env[roleEnvVar(role)]
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value) continue
    const problem = checkRoleModel(role, value, { allowEvaluation })
    if (problem) {
      issues.push({ role, value, ...problem })
      continue
    }
    models[role] = findModel(value)!.id
  }
  return { models: Object.freeze(models), issues }
}

/** Como `resolveRoleModels`, com um aviso estruturado por valor recusado. */
export function roleModelsFromEnv(
  env: Readonly<Record<string, unknown>>,
  opts: { allowEvaluation?: boolean } = {},
): RoleModels {
  const { models, issues } = resolveRoleModels(env, opts)
  for (const issue of issues) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'ai.role_model_rejected',
        envVar: roleEnvVar(issue.role),
        ...issue,
        using: models[issue.role],
      }),
    )
  }
  return models
}

/** Os valores dos papéis só levam o que se lê do ambiente: seguros para RPC Worker → DO. */
export function modelForRole(models: Partial<RoleModels> | undefined, role: AiRole): string {
  return models?.[role] ?? DEFAULT_ROLE_MODELS[role]
}
