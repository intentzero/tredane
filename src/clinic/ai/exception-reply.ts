/**
 * Redator de exceção (#416 / DEC-104 · 5b).
 * Perguntas abertas fora do catálogo; factos DEC-120; validador #403.
 * Falha → frase DEC-107 + alerta à equipe (IA continua activa; #489).
 */
import {
  AI_TIMEOUT_MS,
  modelForRole,
  AI_MAX_OUTPUT_TOKENS_REPLY,
  EXCEPTION_STABLE_SYSTEM,
  REDACT_TOOL_REQUEST,
  buildExceptionUserContent,
  type ReplyKind,
} from '../../ai'
import type { Clock } from '../../db/clock'
import type { ClinicCaller } from '../envelopes'
import type { ClinicDb } from '../store'
import { buildAiContextPayload } from './context'
import { decideRedactorOutput } from './redactor-reply'
import type { AiAssistDeps } from './types'
import type { TurnContext } from './turn-context'

export type ExceptionReplyResult = {
  ok: boolean
  text: string
  notes: string
  /** DEC-239: o que o redator disse que a mensagem é; só presente quando `ok`. */
  kind?: ReplyKind
  modelCalled: boolean
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  latencyMs: number | null
  /** Validador ou provedor falhou → autodraft usa DEC-107 (sem pausa). */
  rejection?: string
}

/**
 * Gera resposta a pergunta aberta com contexto DEC-120 e validador factual.
 */
export async function generateExceptionReply(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  input: {
    conversationId: string
    question: string
    turn?: TurnContext
    computedFacts?: string
    /** Só para o evento `ai.call` (ADR-0021). */
    messageId?: string | null
  },
): Promise<ExceptionReplyResult> {
  const tenantId = caller.tenantId
  const contextInspection = await buildAiContextPayload(db, tenantId, input.conversationId, {
    clock,
    clinicName: deps.clinicName ?? null,
    ...(input.turn ? { turn: input.turn } : {}),
  })

  const userContent = buildExceptionUserContent({
    context: contextInspection.payload,
    question: input.question,
    computedFacts: input.computedFacts,
  })

  const gen = await deps.adapter.generate({
    kind: 'reply',
    profile: 'exception',
    context: contextInspection.payload,
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: AI_MAX_OUTPUT_TOKENS_REPLY,
    timeoutMs: AI_TIMEOUT_MS,
    model: modelForRole(deps.roleModels, 'redator'),
    systemPromptOverride: EXCEPTION_STABLE_SYSTEM,
    userContentOverride: userContent,
    cacheStablePrefix: true,
    ...REDACT_TOOL_REQUEST,
    call: {
      role: 'redator',
      tenantId,
      conversationId: input.conversationId,
      messageId: input.messageId ?? null,
    },
  })

  if (!gen.ok) {
    return {
      ok: false,
      text: '',
      notes: '',
      modelCalled: true,
      model: gen.model,
      inputTokens: null,
      outputTokens: null,
      latencyMs: gen.latencyMs,
      rejection: gen.code,
    }
  }

  const decision = decideRedactorOutput(gen.text, {
    context: contextInspection.payload,
    agendaFacts: contextInspection.agendaFacts,
    computedFacts: input.computedFacts,
  })
  if (!decision.ok) {
    return {
      ok: false,
      text: '',
      notes: '',
      modelCalled: true,
      model: gen.model,
      inputTokens: gen.inputTokens,
      outputTokens: gen.outputTokens,
      latencyMs: gen.latencyMs,
      rejection: decision.rejection,
    }
  }

  return {
    ok: true,
    text: decision.text,
    notes: decision.notes,
    kind: decision.kind,
    modelCalled: true,
    model: gen.model,
    inputTokens: gen.inputTokens,
    outputTokens: gen.outputTokens,
    latencyMs: gen.latencyMs,
  }
}
