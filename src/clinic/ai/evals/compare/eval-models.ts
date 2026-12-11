/**
 * ADR-0021 §4.5 — modelos de uma corrida de avaliação, lidos da linha de comando.
 *
 *   EVAL_AGENT_MODEL   modelo medido: o redator na L2/L3, o classificador no eval:intent
 *   EVAL_JUDGE_MODEL   juiz (L2/L3)
 *   EVAL_CLIENT_MODEL  cliente simulada (L3)
 *
 * Omissos = os modelos de hoje (`DEFAULT_ROLE_MODELS`). Aceitam modelos só de avaliação.
 * Quando o agente é um candidato (difere do de produção), o juiz e a cliente simulada não
 * podem ser o próprio candidato: a régua não muda com o que se mede.
 */
import { DEFAULT_ROLE_MODELS, checkRoleModel, type AiRole } from '../../../../ai/roles'
import { findModel } from '../../../../ai/models'

export type EvalAgentRole = Extract<AiRole, 'redator' | 'classificador'>

export type EvalModels = {
  agentRole: EvalAgentRole
  agent: string
  judge: string
  client: string
  /** O agente não é o modelo de produção do papel. */
  candidate: boolean
}

export class EvalModelsError extends Error {}

function pick(
  env: Record<string, string | undefined>,
  name: string,
  role: AiRole,
): string {
  const raw = env[name]?.trim()
  if (!raw) return DEFAULT_ROLE_MODELS[role]
  const issue = checkRoleModel(role, raw, { allowEvaluation: true })
  if (issue) {
    const why =
      issue.reason === 'sem_capacidade'
        ? `não tem a capacidade ${issue.capability} de que o papel ${role} depende`
        : issue.reason === 'desconhecido'
          ? 'não está no registo (src/ai/models.ts)'
          : issue.reason
    throw new EvalModelsError(`${name}=${raw}: ${why}`)
  }
  return findModel(raw)!.id
}

export function evalModelsFromEnv(
  env: Record<string, string | undefined>,
  agentRole: EvalAgentRole,
): EvalModels {
  const agent = pick(env, 'EVAL_AGENT_MODEL', agentRole)
  const judge = pick(env, 'EVAL_JUDGE_MODEL', 'juiz')
  const client = pick(env, 'EVAL_CLIENT_MODEL', 'cliente_simulada')
  const candidate = agent !== DEFAULT_ROLE_MODELS[agentRole]
  if (candidate && judge === agent) {
    throw new EvalModelsError(
      `O juiz não pode ser o candidato (${agent}). Defina EVAL_JUDGE_MODEL com outro modelo.`,
    )
  }
  if (candidate && client === agent) {
    throw new EvalModelsError(
      `A cliente simulada não pode ser o candidato (${agent}). Defina EVAL_CLIENT_MODEL com outro modelo.`,
    )
  }
  return { agentRole, agent, judge, client, candidate }
}
