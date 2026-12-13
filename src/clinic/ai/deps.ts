import {
  buildAiAdapter,
  isSyntheticFallback,
  modelForRole,
  resolveAiMode,
  roleModelsFromEnv,
  type RoleModels,
  type AiGate,
  type AiGatewayConfig,
  type AiUsageSink,
  type SimulatedAiOptions,
} from '../../ai'
import { abuseLimitsFromEnv, type AbuseLimits } from './abuse-limits'
import type { AiAssistDeps } from './types'

/** Config serializável Worker → DO (RPC não transporta classes). */
export type AiAssistRpcDeps = {
  mode: 'synthetic' | 'gateway'
  gateway?: {
    accountId: string
    gatewayId: string
    gatewayToken: string
    anthropicApiKey?: string
    byokAlias?: string
    replyModel?: string
    summaryModel?: string
  }
  simulated?: SimulatedAiOptions
  /** Nome da clínica (D1 tenants.name), preenchido pelo DO. */
  clinicName?: string | null
  /** Modelo por papel, lido de `AI_MODEL_<PAPEL>` (ADR-0021). Objeto simples: passa por RPC. */
  roleModels?: RoleModels
  /**
   * Owner pausou novas propostas e cliques de confirmação nesta clínica.
   * A capacidade em si está sempre ligada (Paulo, 29/10/2026): não há var de ambiente.
   */
  autoBookPaused?: boolean
  /**
   * S7 (#178): limites efetivos. Em produção o DO resolve com settings da clínica;
   * env `ABUSE_LIMIT_*` = tetos/bootstrap. `ABUSE_LIMITS=on` só marca platform.enabled legado.
   */
  abuseLimits?: AbuseLimits
}

/** Capacidade de proposta e clique. Sempre ligada; a pausa da owner é o desligamento. */
export function autoBookCapability(): boolean {
  return true
}

/**
 * `meter`: DEC-269 — o DO passa o medidor da clínica para cada chamada ao gateway
 * (rascunho do painel, autodraft no DO) ficar na razão de uso.
 * `gate`: DEC-285 — o interruptor de emergência desta clínica. O gateway real exige os dois.
 */
export function toAiAssistDeps(
  rpc: AiAssistRpcDeps,
  opts: { meter?: AiUsageSink; gate?: AiGate } = {},
): AiAssistDeps {
  const gateway: AiGatewayConfig | undefined = rpc.gateway
    ? {
        accountId: rpc.gateway.accountId,
        gatewayId: rpc.gateway.gatewayId,
        gatewayToken: rpc.gateway.gatewayToken,
        anthropicApiKey: rpc.gateway.anthropicApiKey,
        ...(rpc.gateway.byokAlias ? { byokAlias: rpc.gateway.byokAlias } : {}),
        replyModel: rpc.gateway.replyModel ?? modelForRole(rpc.roleModels, 'sugestao_painel'),
        summaryModel: rpc.gateway.summaryModel ?? modelForRole(rpc.roleModels, 'resumo'),
      }
    : undefined
  const build = { mode: rpc.mode, gateway, simulated: rpc.simulated }
  return {
    mode: rpc.mode,
    adapter: buildAiAdapter({
      ...build,
      ...(opts.meter ? { meter: opts.meter } : {}),
      ...(opts.gate ? { gate: opts.gate } : {}),
    }),
    syntheticFallback: isSyntheticFallback(build),
    clinicName: rpc.clinicName ?? null,
    ...(rpc.roleModels ? { roleModels: rpc.roleModels } : {}),
    autoBookPaused: rpc.autoBookPaused === true,
    ...(rpc.abuseLimits ? { abuseLimits: rpc.abuseLimits } : {}),
  }
}

export function rpcDepsFromEnv(env: {
  AI_MODE?: string
  CF_ACCOUNT_ID?: string
  AI_GATEWAY_ID?: string
  AI_GATEWAY_TOKEN?: string
  ANTHROPIC_API_KEY?: string
  AI_GATEWAY_BYOK_ALIAS?: string
  ABUSE_LIMITS?: string
  [key: `ABUSE_LIMIT_${string}`]: string | undefined
  [key: `AI_MODEL_${string}`]: string | undefined
}): AiAssistRpcDeps {
  const mode = resolveAiMode(env.AI_MODE)
  return {
    mode,
    roleModels: roleModelsFromEnv(env),
    abuseLimits: abuseLimitsFromEnv(env as Record<string, string | undefined>),
    gateway: {
      accountId: env.CF_ACCOUNT_ID ?? '',
      gatewayId: env.AI_GATEWAY_ID ?? 'default',
      gatewayToken: env.AI_GATEWAY_TOKEN ?? '',
      anthropicApiKey: env.ANTHROPIC_API_KEY,
      ...(env.AI_GATEWAY_BYOK_ALIAS ? { byokAlias: env.AI_GATEWAY_BYOK_ALIAS } : {}),
    },
  }
}
