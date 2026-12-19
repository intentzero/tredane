export type { AiProviderAdapter } from './contract'
export {
  AI_CONTEXT_MESSAGE_LIMIT_PROPOSED,
  AI_TIMEOUT_MS,
  AI_MAX_OUTPUT_TOKENS_REPLY,
  AI_MAX_OUTPUT_TOKENS_SUMMARY,
  AI_AUTODRAFT_DEBOUNCE_MS,
  AI_DAILY_DRAFT_CAP,
  AI_PROVIDER_ANTHROPIC,
  AI_PROVIDER_SYNTHETIC,
} from './budgets'
export { buildSystemPrompt, buildUserContent, formatBRL } from './prompt'
export {
  EXTRACTOR_STABLE_SYSTEM,
  EXTRACT_TOOL_NAME,
  buildExtractTool,
  buildExtractorUserContent,
} from './extractor-prompt'
export {
  EXCEPTION_FACT_KEYS,
  NO_SIGNAL_FACT,
  EXCEPTION_STABLE_SYSTEM,
  REDACT_TOOL,
  REDACT_TOOL_NAME,
  redactToolRequest,
  REDACT_TOOL_REQUEST,
  buildExceptionClinicFacts,
  buildExceptionFacts,
  exceptionFactKeys,
  type ExceptionFactKey,
  buildExceptionUserContent,
} from './exception-prompt'
export {
  applyDraftContinuity,
  countClinicOutbound,
  hasClinicOutbound,
  startsWithGreeting,
  stripLeadingGreeting,
} from './continuity'
export {
  analyzeContentRules,
  redactProhibitedFromText,
  type ContentRuleHit,
} from './rules'
export { SimulatedAiAdapter, type SimulatedAiOptions } from './simulated/adapter'
export {
  AiGatewayAnthropicAdapter,
  type AiGatewayConfig,
} from './gateway/anthropic'
export type * from './types'
export {
  AI_ROLES,
  DEFAULT_ROLE_MODELS,
  checkRoleModel,
  modelForRole,
  resolveRoleModels,
  roleEnvVar,
  roleModelsFromEnv,
  type AiRole,
  type RoleModelIssue,
  type RoleModels,
} from './roles'
export { AI_MODELS, UnknownModelError, findModel, requireModel, type ModelEntry } from './models'
export {
  CallLoggingAdapter,
  buildAiCallEvent,
  type AiCallEvent,
  type AiCallMeta,
} from './call-log'
export {
  MeteredAiAdapter,
  usageOf,
  type AiUsageEvent,
  type AiUsageSink,
  type AiUsageSource,
} from './usage-meter'
export { D1AiUsageRecorder, insertAiUsageEvent, sumAiUsageByTenant, type AiUsageMonthRow } from './usage-store'

import type { AiProviderAdapter } from './contract'
import { AiGatewayAnthropicAdapter, type AiGatewayConfig } from './gateway/anthropic'
import { SimulatedAiAdapter, type SimulatedAiOptions } from './simulated/adapter'
import { CallLoggingAdapter } from './call-log'
import { AiGatewayOpenAiAdapter } from './gateway/openai'
import { VendorRouterAdapter } from './gateway/vendor-router'
import type { AiMode } from './types'
import { MeteredAiAdapter, type AiUsageSink } from './usage-meter'
import { GatedAiAdapter, type AiGate } from './switch'
import type { AiGatewayRequestInspection, AiGenerateInput, AiGenerateResult } from './types'
import { AI_PROVIDER_ANTHROPIC } from './budgets'

/**
 * Gateway real pedido sem medidor ou sem interruptor (DEC-285): nunca chama o provedor.
 * Em produção o D1 da plataforma está sempre ligado, por isso isto só aparece num erro de montagem.
 */
export class UnguardedAiAdapter implements AiProviderAdapter {
  readonly providerId = AI_PROVIDER_ANTHROPIC
  readonly mode = 'gateway' as const
  lastInspection(): AiGatewayRequestInspection | null {
    return null
  }
  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    return {
      ok: false,
      code: 'provider_error',
      message: 'Chamada ao modelo recusada: sem medidor ou sem interruptor.',
      retryable: false,
      latencyMs: 0,
      provider: this.providerId,
      model: input.model ?? 'none',
    }
  }
}
export {
  AI_SWITCH_CACHE_MS,
  AI_SWITCH_LEVELS,
  AI_SWITCH_PLATFORM_SCOPE,
  AiSwitchCache,
  AiSwitchInputError,
  GatedAiAdapter,
  aiGateFor,
  listAiSwitches,
  readAiGateDecision,
  setAiSwitch,
  validateAiSwitchInput,
  type AiGate,
  type AiGateDecision,
  type AiSwitchLevel,
  type AiSwitchRow,
} from './switch'

export type BuildAiAdapterInput = {
  mode: AiMode
  gateway?: AiGatewayConfig
  simulated?: SimulatedAiOptions
  /** Injecção de testes. */
  override?: AiProviderAdapter
  /**
   * DEC-269: recebe o uso de cada chamada ao gateway. Só mede o gateway real:
   * o simulado não custa nada e o `override` de testes fica como veio.
   */
  meter?: AiUsageSink
  /**
   * DEC-285: interruptor de emergência, lido antes de cada chamada ao gateway real.
   * O gateway real exige `meter` e `gate` (`UnguardedAiAdapter`).
   */
  gate?: AiGate
  /**
   * Só as avaliações: deixa passar modelos `status: 'avaliacao'` (Haiku 4.5, OpenAI).
   * Nunca em produção (DEC-271 (2) e (6)).
   */
  allowEvaluationModels?: boolean
}

export function resolveAiMode(raw: string | undefined | null): AiMode {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === 'gateway' || v === 'live') return 'gateway'
  return 'synthetic'
}

/** Lista os segredos em falta (só nomes, nunca valores). */
export function missingGatewayKeys(gateway: AiGatewayConfig | undefined): string[] {
  const missing: string[] = []
  if (!gateway?.accountId) missing.push('CF_ACCOUNT_ID')
  if (!gateway?.gatewayId) missing.push('AI_GATEWAY_ID')
  if (!gateway?.gatewayToken) missing.push('AI_GATEWAY_TOKEN')
  return missing
}

/**
 * AI_MODE=gateway mas sem chaves → cai no simulado. Agora fica visível:
 * log estruturado + flag para o aviso no painel.
 */
export function isSyntheticFallback(input: BuildAiAdapterInput): boolean {
  return !input.override && input.mode === 'gateway' && missingGatewayKeys(input.gateway).length > 0
}

export function buildAiAdapter(input: BuildAiAdapterInput): AiProviderAdapter {
  if (input.override) return input.override
  if (input.mode === 'gateway') {
    const missing = missingGatewayKeys(input.gateway)
    if (missing.length > 0) {
      // Sem chaves → fallback synthetic (CI / local). Atendimento manual intacto.
      console.warn(
        JSON.stringify({ level: 'warn', event: 'ai.synthetic_fallback', aiMode: 'gateway', missing }),
      )
      return new SimulatedAiAdapter(input.simulated)
    }
    // DEC-285: uma chamada paga que não se mede ou não se pode desligar não sai. Sem medidor ou
    // sem porta (D1 da plataforma em falta), o adaptador recusa e o turno segue o caminho de falha.
    if (!input.meter || !input.gate) {
      const missing = [input.meter ? null : 'meter', input.gate ? null : 'gate'].filter(Boolean)
      console.error(JSON.stringify({ level: 'error', event: 'ai.unguarded_refused', missing }))
      return new UnguardedAiAdapter()
    }
    // ADR-0021 §4.4: uma linha `ai.call` (sem texto nem custo) por chamada, falhas incluídas.
    // §4.3: um adaptador por fornecedor, escolhido pelo registo de modelos.
    const router = new VendorRouterAdapter(
      {
        anthropic: new AiGatewayAnthropicAdapter(input.gateway!),
        // DEC-271 (2): só em avaliação; o roteador recusa os modelos dela fora das avaliações.
        openai: new AiGatewayOpenAiAdapter(input.gateway!),
      },
      'anthropic',
      { allowEvaluation: input.allowEvaluationModels === true },
    )
    const gateway = new CallLoggingAdapter(router)
    return new GatedAiAdapter(new MeteredAiAdapter(gateway, input.meter), input.gate)
  }
  return new SimulatedAiAdapter(input.simulated)
}
export {
  guardRedactorOutput,
  guardReplyOutput,
  guardSummaryOutput,
  parseReplyOutput,
  stripMarkdown,
  REPLY_OUTPUT_MAX_MESSAGE_CHARS,
  REPLY_OUTPUT_MAX_NOTES_CHARS,
  REPLY_KINDS,
  replyKindDefersToTeam,
  type GuardedRedactorReply,
  type GuardedReply,
  type ReplyKind,
  type GuardedSummary,
  type ParsedReply,
  type ReplyOutputRejection,
} from './reply-output'
export {
  detectInjectionSignals,
  detectStrongInjectionSignals,
  clientTextForModel,
  detectWeakInjectionSignals,
  sanitizeUntrusted,
  stripInvisible,
} from './untrusted'
export { validateReplyFacts, type ReplyFactsResult, type ReplyFactsViolation } from './reply-facts'
