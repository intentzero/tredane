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
  EXCEPTION_STABLE_SYSTEM,
  REDACT_TOOL,
  REDACT_TOOL_NAME,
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
  warningLabel,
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
export {
  CallLoggingAdapter,
  buildAiCallEvent,
  type AiCallEvent,
  type AiCallMeta,
} from './call-log'
export {
  AI_MODELS,
  UnknownModelError,
  callCostUsd,
  findModel,
  requireModel,
  type ModelEntry,
} from './models'

import type { AiProviderAdapter } from './contract'
import { AiGatewayAnthropicAdapter, type AiGatewayConfig } from './gateway/anthropic'
import { SimulatedAiAdapter, type SimulatedAiOptions } from './simulated/adapter'
import { CallLoggingAdapter } from './call-log'
import { AiGatewayOpenAiAdapter } from './gateway/openai'
import { VendorRouterAdapter } from './gateway/vendor-router'
import type { AiMode } from './types'

export type BuildAiAdapterInput = {
  mode: AiMode
  gateway?: AiGatewayConfig
  simulated?: SimulatedAiOptions
  /** Injecção de testes. */
  override?: AiProviderAdapter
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
    // ADR-0021 §4.3: um adaptador por fornecedor, escolhido pelo registo de modelos.
    // §4.4: um evento `ai.call` (sem texto, com custo) por chamada real.
    const router = new VendorRouterAdapter(
      {
        anthropic: new AiGatewayAnthropicAdapter(input.gateway!),
        // DEC-271 (2): só em avaliação; o roteador recusa os modelos dela fora das avaliações.
        openai: new AiGatewayOpenAiAdapter(input.gateway!),
      },
      'anthropic',
      { allowEvaluation: input.allowEvaluationModels === true },
    )
    return new CallLoggingAdapter(router)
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
