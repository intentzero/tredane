/**
 * Apply/fail de resultados LLM no Clinic DO (DEC-188).
 * Valida saída, aplica sugestão ou handler da etiqueta, DEC-107 em falha — sem chamar o Gateway.
 */
import { qualifierNotInService } from '../catalog/service-qualifier'
import { DEFAULT_ROLE_MODELS, exceptionFactKeys, type AiContextPayload, type ReplyKind } from '../../ai'
import type { Clock } from '../../db/clock'
import type { ClinicCaller } from '../envelopes'
import type { ClinicDb } from '../store'
import type { OutboxRow } from '../outbox'
import { AI_ACTOR_ID, AI_ACTOR_NAME } from '../ai-actor'
import { cancelAutoDraft, getAutoDraftJob } from './autodraft'
import { closedIntentLabel, isClosedIntent } from '../../ai/intent-classifier'
import { logIntentLlm } from '../../ai/intent-llm-log'
import {
  claimLlmJobOp,
  getLlmJob,
  markLlmJobDone,
  markLlmJobFailed,
  parseSnapshot,
  reopenLlmJobForOpenReply,
  type ClaimLlmJobResult,
  type LlmJobRow,
} from './llm-jobs'
import { type RedactModelResult, type RedactSnapshot, frameVersionOf, modelCallsOf } from './llm-snapshot'
import { confirmPauseCandidate } from './human-handoff'
import { notifyModelFallback } from './model-fallback'
import {
  decideRedactorOutput,
  logRedactorOutput,
  redactorVerdictOnFacts,
  sendRedactorReply,
  writeOpenTurnReply,
} from './redactor-reply'
import { clinicFactsPlan } from './fact-reply'
import { faqFramingText, type FaqFramingJob } from './faq-framing'
import { catalogPlan, type CatalogReplyPlan } from './reply-plan'
import { insertSuggestion } from './suggestions'
import { loadTurnContext } from './turn-context'
import { handleCatalogInfo, handleClosedIntentLabel, handleHowToEnd, type TurnHandlerCtx } from './turn-handlers'
import type { AiAssistDeps } from './types'
import { recordModelCallTowardDailyCap } from './usage'

/** Etiquetas que pedem um facto do cadastro; sem facto pelo texto, o redator responde (ADR-0020 §5.2). */
const INFORMATION_LABELS: ReadonlySet<string> = new Set(['price', 'faq_catalog', 'faq_clinic'])

export type ApplyLlmResultInput = {
  jobId: string
  idempotencyKey: string
  /** Resultado do modelo (redator de exceção). */
  result: RedactModelResult
}

export type ApplyLlmResultOutcome = {
  status: 'applied' | 'stale' | 'done' | 'failed' | 'missing'
  job: LlmJobRow | null
  /** Outbox a fan-out (WhatsApp / typing). */
  outbox: OutboxRow[]
  /** Mantido por compatibilidade com o consumer; hoje é sempre falso (sem extrator). */
  resumeAutodraft: boolean
  reason?: string
  /**
   * Com `reason: 'open_reply'`: facto do cadastro para o redator (ADR-0020 §5.4). O consumer da
   * fila chama o redator com o snapshot que tem; este campo leva-lhe o que o DO acrescentou.
   */
  computedFacts?: string
  /** Com `reason: 'faq_framing'`: a entrada da FAQ, em unidades, para o enquadramento (DEC-295). */
  faqFraming?: FaqFramingJob
}

export type FailLlmJobInput = {
  jobId: string
  idempotencyKey: string
  errorCode: string
}

function isAutodraftStillCurrent(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  messageId: string,
): boolean {
  const job = getAutoDraftJob(db, tenantId, conversationId)
  // Sem job: já cancelado / concluído — apply stale.
  if (!job) return false
  return job.messageId === messageId
}

/**
 * ADR-0019 §3.2: aplica a pausa que as palavras sugeriram (`pauseCandidate`). Chamada quando a
 * etiqueta `humano` a confirma ou quando o caminho do classificador falhou (falha segura).
 */
function applyPauseCandidate(
  db: ClinicDb,
  tenantId: string,
  job: LlmJobRow,
  snapshot: RedactSnapshot,
  clock: Clock,
  reason: string,
): ApplyLlmResultOutcome {
  const candidate = snapshot.pauseCandidate
  if (!candidate) return { status: 'failed', job, outbox: [], resumeAutodraft: false, reason: 'no_pause_candidate' }
  cancelAutoDraft(db, tenantId, job.conversationId)
  const paused = confirmPauseCandidate(
    db,
    tenantId,
    { conversationId: job.conversationId, messageId: job.messageId, candidate, inboundText: snapshot.question },
    clock,
  )
  return {
    status: 'applied',
    job: getLlmJob(db, tenantId, job.id),
    outbox: paused.outbox,
    resumeAutodraft: false,
    reason,
  }
}

/**
 * DEC-300: turno «como termino?» cedido ao classificador sem etiqueta `impropria` (ou sem etiqueta):
 * a resposta das palavras, como antes da pista.
 */
function applyHowToEnd(
  db: ClinicDb,
  caller: ClinicCaller,
  tenantId: string,
  job: LlmJobRow,
  clock: Clock,
  reason: string,
): ApplyLlmResultOutcome {
  cancelAutoDraft(db, tenantId, job.conversationId)
  const handled = handleHowToEnd({
    db,
    caller,
    clock,
    tenantId,
    conversationId: job.conversationId,
    messageId: job.messageId,
  })
  return { status: 'applied', job: getLlmJob(db, tenantId, job.id), outbox: handled.replyOutbox, resumeAutodraft: false, reason }
}

/**
 * Claim RPC — consumer chama antes do Gateway.
 */
export function claimLlmJobForTenant(
  db: ClinicDb,
  tenantId: string,
  input: { jobId: string; idempotencyKey: string; staleAfterMs?: number },
  clock: Clock,
): ClaimLlmJobResult {
  return claimLlmJobOp(db, tenantId, input, clock)
}

/**
 * Aplica o resultado do redator de exceção: sugestão + envio, ou DEC-107 em falha.
 */
export async function applyLlmResultOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  input: ApplyLlmResultInput,
): Promise<ApplyLlmResultOutcome> {
  const tenantId = caller.tenantId
  const job = getLlmJob(db, tenantId, input.jobId)
  if (!job || job.idempotencyKey !== input.idempotencyKey) {
    return { status: 'missing', job: null, outbox: [], resumeAutodraft: false }
  }
  if (job.state === 'done') {
    return { status: 'done', job, outbox: [], resumeAutodraft: false }
  }
  if (job.state === 'failed' || job.state === 'stale') {
    return { status: 'failed', job, outbox: [], resumeAutodraft: false, reason: job.errorCode ?? 'failed' }
  }

  if (!isAutodraftStillCurrent(db, tenantId, job.conversationId, job.messageId)) {
    markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: 'stale_message' }, clock)
    return {
      status: 'stale',
      job: getLlmJob(db, tenantId, job.id),
      outbox: [],
      resumeAutodraft: false,
      reason: 'stale_message',
    }
  }

  // redact
  const snapshot = parseSnapshot<RedactSnapshot>(job)
  const result = input.result as RedactModelResult
  if (!snapshot || snapshot.purpose !== 'redact') {
    markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: 'bad_snapshot' }, clock)
    const fb = notifyModelFallback(
      db,
      tenantId,
      { conversationId: job.conversationId, messageId: job.messageId },
      clock,
    )
    cancelAutoDraft(db, tenantId, job.conversationId)
    return {
      status: 'failed',
      job: getLlmJob(db, tenantId, job.id),
      outbox: fb.outbox,
      resumeAutodraft: false,
      reason: 'bad_snapshot',
    }
  }

  const currentFrame = frameVersionOf(db, tenantId, job.conversationId)
  if (snapshot.frameVersion !== currentFrame) {
    markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: 'stale_frame' }, clock)
    return {
      status: 'stale',
      job: getLlmJob(db, tenantId, job.id),
      outbox: [],
      resumeAutodraft: false,
      reason: 'stale_frame',
    }
  }

  for (let i = 0; i < modelCallsOf(result); i++) recordModelCallTowardDailyCap(db, tenantId, clock)

  // DEC-295: FAQ da clínica. Do modelo só contam as unidades e a abertura; o texto é do cadastro.
  if (snapshot.faqFraming) {
    return applyFaqFraming(db, caller, clock, deps, job, snapshot, snapshot.faqFraming, result)
  }

  // DEC-300: «como termino?» cedido ao classificador; aqui a etiqueta não é fechada (nem `impropria`).
  if (snapshot.howToEnd && !snapshot.classifyShadow) {
    markLlmJobDone(db, tenantId, { jobId: job.id, result }, clock)
    return applyHowToEnd(db, caller, tenantId, job, clock, 'how_to_end')
  }

  // Pausa por pista: o classificador não deu etiqueta (falhou ou não respondeu) → falha segura.
  if (snapshot.pauseCandidate && snapshot.classify && !snapshot.classifyShadow && !result.intent) {
    markLlmJobDone(db, tenantId, { jobId: job.id, result: { ...result, pauseConfirmedBy: 'fail_safe' } }, clock)
    return applyPauseCandidate(db, tenantId, job, snapshot, clock, 'human_handoff')
  }

  // ADR-0020 §5.14 e §5.15: turno reaberto por uma etiqueta de informação. Do redator só conta a
  // decisão (`tipo` e `fatos_usados`); quem escreve é o handler da etiqueta, com o cadastro: a
  // descrição do serviço (§5.14) ou os factos da clínica que ele diz responderem (§5.15). Nenhuma
  // prosa do modelo sai daqui: nem inferências, nem ofertas que o sistema não cumpre.
  const reopenedLabel = snapshot.openAfterLabel
  const verdict =
    reopenedLabel && result.ok && result.text.trim()
      ? redactorVerdictOnFacts(result.text, {
          context: snapshot.context as AiContextPayload,
          computedFacts: snapshot.computedFacts,
          computedFactsWhole: snapshot.computedFactsWhole === true,
          question: snapshot.question,
        })
      : null
  if (reopenedLabel && verdict) {
    let plan: CatalogReplyPlan | undefined
    let decided: 'responde' | 'parcial' | 'falta' = verdict.verdict
    if (verdict.verdict !== 'falta' && !snapshot.computedFacts) {
      plan =
        clinicFactsPlan(db, tenantId, clock, job.conversationId, snapshot.context as AiContextPayload, verdict.facts) ??
        undefined
      if (!plan) decided = 'falta'
    }
    const handled = await answerFromRedactorVerdict(db, caller, clock, deps, job, snapshot, reopenedLabel, decided, plan)
    if (handled) {
      logRedactorOutput({
        tenantId,
        conversationId: job.conversationId,
        jobId: job.id,
        kind: decided === 'responde' ? 'resposta' : decided === 'parcial' ? 'parcial' : 'nao_sei',
        factsUsed: decided !== 'falta' && verdict.verdict !== 'falta' ? verdict.facts : [],
        factsSent: exceptionFactKeys(snapshot.context as AiContextPayload, snapshot.computedFacts),
        rejection: null,
      })
      cancelAutoDraft(db, tenantId, job.conversationId)
      markLlmJobDone(db, tenantId, { jobId: job.id, result: { ...result, writtenBy: 'catalog', verdict: decided } }, clock)
      return {
        status: 'applied',
        job: getLlmJob(db, tenantId, job.id),
        outbox: handled.replyOutbox,
        resumeAutodraft: false,
        reason: handled.reason,
      }
    }
  }

  let suggestedText = ''
  let rejection: string | null = null
  let notes = ''
  let kind: ReplyKind = 'resposta'
  let factsUsed: string[] = []
  // ADR-0020 §5.16: turno aberto, sem etiqueta. Se o redator diz que a resposta são factos da
  // clínica, ou que não sabe, o texto é do código; a prosa só sai em `resposta` sem facto.
  const written =
    !reopenedLabel && result.ok && result.text.trim()
      ? writeOpenTurnReply(db, tenantId, clock, {
          conversationId: job.conversationId,
          raw: result.text,
          context: snapshot.context as AiContextPayload,
          computedFacts: snapshot.computedFacts,
          question: snapshot.question,
        })
      : null
  if (written) {
    suggestedText = written.text
    kind = written.kind
    factsUsed = written.factsUsed
  } else if (!result.ok || !result.text.trim()) {
    rejection = result.code ?? 'provider_error'
  } else {
    const decision = decideRedactorOutput(result.text, {
      context: snapshot.context as AiContextPayload,
      computedFacts: snapshot.computedFacts,
    })
    if (!decision.ok) {
      rejection = decision.rejection
    } else {
      suggestedText = decision.text
      notes = decision.notes
      kind = decision.kind
      factsUsed = decision.factsUsed
    }
  }
  // ADR-0020 §5.1: mede o que o redator declara antes de qualquer efeito depender disso.
  logRedactorOutput({
    tenantId,
    conversationId: job.conversationId,
    jobId: job.id,
    kind: rejection ? null : kind,
    factsUsed,
    factsSent: exceptionFactKeys(snapshot.context as AiContextPayload, snapshot.computedFacts),
    rejection,
  })

  cancelAutoDraft(db, tenantId, job.conversationId)

  // Classificador correu mas não fechou (aberto ou sombra) → redator.
  if (result.intent && snapshot.classify && !snapshot.classifyShadow) {
    const closed = isClosedIntent(result.intent)
    logIntentLlm({
      tenantId,
      conversationId: job.conversationId,
      jobId: job.id,
      messageId: job.messageId,
      origin: 'llm',
      mode: 'live',
      label: result.intent.label,
      raw: result.intent.raw,
      confidence: result.intent.confidence,
      closed,
      outcome: rejection || !suggestedText.trim() ? 'fallback' : 'redactor',
      model: result.intent.model,
      inputTokens: result.intent.inputTokens,
      outputTokens: result.intent.outputTokens,
    })
  }

  if (rejection || !suggestedText.trim()) {
    markLlmJobDone(db, tenantId, { jobId: job.id, result: { ...result, rejection } }, clock)
    insertSuggestion(db, {
      tenantId,
      conversationId: job.conversationId,
      kind: 'reply',
      status: 'failed',
      provider: deps.mode,
      model: result.model ?? DEFAULT_ROLE_MODELS.redator,
      suggestedText: '',
      internalNotes: rejection ?? '',
      warningCodes: ['output_rejected'],
      warningLabels: ['Saída rejeitada'],
      sourceRefs: [],
      requestMeta: {
        latencyMs: result.latencyMs ?? 0,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        messageCount: 0,
        mode: deps.mode,
      },
      errorCode: 'invalid_response',
      requestedByClerkUserId: AI_ACTOR_ID,
      requestedByDisplayName: AI_ACTOR_NAME,
      parentSuggestionId: null,
      replyToMessageId: job.messageId,
      origin: 'auto',
      createdAt: clock.nowMs(),
    })
    const fb = notifyModelFallback(
      db,
      tenantId,
      { conversationId: job.conversationId, messageId: job.messageId },
      clock,
    )
    return {
      status: 'applied',
      job: getLlmJob(db, tenantId, job.id),
      outbox: fb.outbox,
      resumeAutodraft: false,
      reason: rejection ?? 'empty',
    }
  }

  markLlmJobDone(db, tenantId, { jobId: job.id, result: written ? { ...result, writtenBy: 'code' } : result }, clock)
  const suggestion = insertSuggestion(db, {
    tenantId,
    conversationId: job.conversationId,
    kind: 'reply',
    status: 'pending',
    provider: deps.mode,
    model: result.model ?? DEFAULT_ROLE_MODELS.redator,
    suggestedText,
    internalNotes: notes,
    warningCodes: [],
    warningLabels: [],
    sourceRefs: [],
    requestMeta: {
      latencyMs: result.latencyMs ?? 0,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      messageCount: 0,
      mode: deps.mode,
    },
    errorCode: null,
    requestedByClerkUserId: AI_ACTOR_ID,
    requestedByDisplayName: AI_ACTOR_NAME,
    parentSuggestionId: null,
    replyToMessageId: job.messageId,
    origin: 'auto',
    createdAt: clock.nowMs(),
  })

  // DEC-239: o `tipo` fechado decide o botão e o alerta; nada lê a prosa do modelo.
  const sent = await sendRedactorReply(db, caller, clock, deps, {
    conversationId: job.conversationId,
    messageId: job.messageId,
    suggestionId: suggestion.id,
    text: suggestedText,
    kind,
    turnText: snapshot.question,
    ...(written ? { written: { map: written.map } } : {}),
  })

  return {
    status: 'applied',
    job: getLlmJob(db, tenantId, job.id),
    outbox: sent.outbox,
    resumeAutodraft: false,
  }
}

/**
 * ADR-0020 §5.14 e §5.15: depois do redator, o mesmo handler da etiqueta (DEC-239) envia o texto do
 * cadastro ou a frase de falta. `null` = a conversa já não existe.
 */
async function answerFromRedactorVerdict(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  job: { id: string; conversationId: string; messageId: string },
  snapshot: RedactSnapshot,
  label: string,
  verdict: 'responde' | 'parcial' | 'falta',
  plan: CatalogReplyPlan | undefined,
): Promise<Awaited<ReturnType<typeof handleClosedIntentLabel>> | null> {
  const ctx = handlerCtxForJob(db, caller, clock, deps, job, snapshot)
  if (!ctx) return null
  return handleClosedIntentLabel(
    ctx,
    label as Parameters<typeof handleClosedIntentLabel>[1],
    { redactorVerdict: verdict, ...(plan ? { redactorPlan: plan } : {}) },
  )
}

/** O contexto do handler para o turno do job: a pergunta do snapshot, não uma releitura. */
function handlerCtxForJob(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  job: { conversationId: string; messageId: string },
  snapshot: RedactSnapshot,
): TurnHandlerCtx | null {
  const tenantId = caller.tenantId
  const conv = db.get<{ contact_id: string }>(
    'SELECT contact_id FROM conversations WHERE tenant_id = ? AND id = ?',
    tenantId,
    job.conversationId,
  )
  if (!conv) return null
  const turn = {
    ...loadTurnContext(
      db,
      tenantId,
      { conversationId: job.conversationId, contactId: conv.contact_id, messageId: job.messageId },
      clock,
    ),
    turnText: snapshot.question,
  }
  return {
    db,
    caller,
    clock,
    deps,
    tenantId,
    conversationId: job.conversationId,
    messageId: job.messageId,
    contactId: conv.contact_id,
    turnText: snapshot.question,
    turn,
    classifierServiceId: snapshot.classifierServiceId ?? null,
  }
}

/**
 * DEC-295: envia a resposta da FAQ escrita pelo código (unidades da entrada e abertura validada) ou,
 * se o modelo falhou ou o validador recusou, a entrada inteira. Pelo mesmo handler do catálogo que
 * o modo A usava, com os mesmos botões; nunca abre alerta por falha da redação.
 */
async function applyFaqFraming(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  job: LlmJobRow,
  snapshot: RedactSnapshot,
  framing: FaqFramingJob,
  result: RedactModelResult,
): Promise<ApplyLlmResultOutcome> {
  const tenantId = caller.tenantId
  const output = result.ok ? (result.faqFraming ?? null) : null
  const written = faqFramingText(framing, snapshot.question, output)
  const ctx = handlerCtxForJob(db, caller, clock, deps, job, snapshot)
  const handled = ctx
    ? // DEC-298: parte da pergunta não coberta → a frase fixa já está no texto e `missing` abre o
      // alerta à equipe sem pausar (DEC-273), como o `parcial` do redator.
      await handleCatalogInfo(ctx, catalogPlan(written.text, { exit: 'faq_clinica', missing: written.missing }), {
        agendaCta: framing.agendaCta,
      })
    : null
  logFaqFraming({
    tenantId,
    conversationId: job.conversationId,
    jobId: job.id,
    entryId: framing.entryId,
    framed: written.framed,
    rejection: written.rejection ?? (result.ok ? null : (result.code ?? 'provider_error')),
    unitsTotal: framing.units.length,
    unitsSent: written.framed && output ? output.unidades.length : framing.units.length,
    opening: written.framed && Boolean(output?.abertura.trim()),
    partsMissing: written.missing,
  })
  cancelAutoDraft(db, tenantId, job.conversationId)
  markLlmJobDone(
    db,
    tenantId,
    { jobId: job.id, result: { ...result, writtenBy: 'code', faqFramed: written.framed, rejection: written.rejection } },
    clock,
  )
  return {
    status: 'applied',
    job: getLlmJob(db, tenantId, job.id),
    outbox: handled?.replyOutbox ?? [],
    resumeAutodraft: false,
    reason: written.framed ? 'faq_framed' : 'faq_reserve',
  }
}

/** Mede a redação da FAQ (DEC-295) sem texto: só códigos e contagens. */
function logFaqFraming(detail: {
  tenantId: string
  conversationId: string
  jobId: string
  entryId: string
  framed: boolean
  rejection: string | null
  unitsTotal: number
  unitsSent: number
  opening: boolean
  partsMissing?: boolean
}): void {
  console.info(JSON.stringify({ level: 'info', event: 'ai.faq_framing', ...detail }))
}

/**
 * DEC-295: falha da fila, do provedor ou do lease num job de enquadramento → a entrada inteira,
 * como no modo A, sem a frase DEC-107 nem alerta. `null` = o job não é de enquadramento.
 */
export async function failFaqFramingJobOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  input: FailLlmJobInput,
): Promise<ApplyLlmResultOutcome | null> {
  const tenantId = caller.tenantId
  const job = getLlmJob(db, tenantId, input.jobId)
  if (!job || job.idempotencyKey !== input.idempotencyKey) return null
  const snapshot = parseSnapshot<RedactSnapshot>(job)
  const framing = snapshot?.purpose === 'redact' ? snapshot.faqFraming : undefined
  if (!snapshot || !framing) return null
  if (job.state === 'done') return { status: 'done', job, outbox: [], resumeAutodraft: false }
  markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: input.errorCode }, clock)
  let outbox: OutboxRow[] = []
  if (isAutodraftStillCurrent(db, tenantId, job.conversationId, job.messageId)) {
    const ctx = handlerCtxForJob(db, caller, clock, deps, job, snapshot)
    if (ctx) {
      const handled = await handleCatalogInfo(ctx, catalogPlan(framing.reserve, { exit: 'faq_clinica' }), {
        agendaCta: framing.agendaCta,
      })
      outbox = handled.replyOutbox
    }
    cancelAutoDraft(db, tenantId, job.conversationId)
    logFaqFraming({
      tenantId,
      conversationId: job.conversationId,
      jobId: job.id,
      entryId: framing.entryId,
      framed: false,
      rejection: input.errorCode,
      unitsTotal: framing.units.length,
      unitsSent: framing.units.length,
      opening: false,
    })
  }
  return { status: 'failed', job: getLlmJob(db, tenantId, job.id), outbox, resumeAutodraft: false, reason: input.errorCode }
}

export function failLlmJobOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  input: FailLlmJobInput,
): ApplyLlmResultOutcome {
  const tenantId = caller.tenantId
  const job = getLlmJob(db, tenantId, input.jobId)
  if (!job || job.idempotencyKey !== input.idempotencyKey) {
    return { status: 'missing', job: null, outbox: [], resumeAutodraft: false }
  }
  if (job.state === 'done') {
    return { status: 'done', job, outbox: [], resumeAutodraft: false }
  }
  markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: input.errorCode }, clock)
  const still = isAutodraftStillCurrent(db, tenantId, job.conversationId, job.messageId)
  let outbox: OutboxRow[] = []
  const failedSnapshot = parseSnapshot<RedactSnapshot>(job)
  if (still && failedSnapshot?.purpose === 'redact' && failedSnapshot.howToEnd) {
    // DEC-300: sem classificador por falha, «como termino?» recebe a resposta das palavras.
    const handled = applyHowToEnd(db, caller, tenantId, job, clock, input.errorCode)
    return { ...handled, status: 'failed', job: getLlmJob(db, tenantId, job.id) }
  }
  if (still && failedSnapshot?.purpose === 'redact' && failedSnapshot.pauseCandidate) {
    // Falha do Gateway ou da fila num turno com pausa por pista: a pausa mantém-se (falha segura).
    const paused = applyPauseCandidate(db, tenantId, job, failedSnapshot, clock, input.errorCode)
    return { ...paused, status: 'failed', job: getLlmJob(db, tenantId, job.id) }
  }
  if (still) {
    cancelAutoDraft(db, tenantId, job.conversationId)
    const fb = notifyModelFallback(
      db,
      tenantId,
      { conversationId: job.conversationId, messageId: job.messageId },
      clock,
    )
    outbox = fb.outbox
  }
  return {
    status: 'failed',
    job: getLlmJob(db, tenantId, job.id),
    outbox,
    resumeAutodraft: false,
    reason: input.errorCode,
  }
}

/**
 * DEC-221 / DEC-239: etiqueta fechada do classificador → o **mesmo** handler que o léxico usa
 * para essa classe (`turn-handlers.ts`). Nunca redige. Pausa da owner, teto de links, marcação
 * futura e falta de facto no cadastro são as regras do handler, iguais nas duas vias.
 */
/**
 * DEC-246(3): traduz a posição que o classificador devolveu para o id guardado no snapshot e volta
 * a validar contra o catálogo de agora (o serviço pode ter sido desativado entre o pedido e a
 * resposta). Fora da lista, inativo ou sem lista → null: o turno segue como se o modelo não
 * tivesse escolhido nada.
 */
export function classifierServiceIdFor(
  snapshot: Pick<RedactSnapshot, 'serviceChoices'>,
  intent: { serviceIndex?: number | null } | null | undefined,
  services: ReadonlyArray<{
    id: string
    active: boolean
    name: string
    synonyms?: readonly string[] | null
    zones?: readonly { name: string; active: boolean; synonyms?: readonly string[] | null }[] | null
  }>,
  question: string,
): string | null {
  const index = intent?.serviceIndex
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return null
  const choice = snapshot.serviceChoices?.[index]
  if (!choice) return null
  const service = services.find((s) => s.id === choice.id && s.active)
  if (!service) return null
  // DEC-246 (Paulo, 09/12/2026): mesma família com um qualificador que o serviço não tem
  // («peeling de cristal» × Peeling químico) é recusado pelo código, diga o modelo o que disser.
  return qualifierNotInService(question, service) ? null : service.id
}

export async function applyClosedIntentOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  input: ApplyLlmResultInput,
): Promise<ApplyLlmResultOutcome> {
  const tenantId = caller.tenantId
  const job = getLlmJob(db, tenantId, input.jobId)
  if (!job || job.idempotencyKey !== input.idempotencyKey) {
    return { status: 'missing', job: null, outbox: [], resumeAutodraft: false }
  }
  if (job.state === 'done') return { status: 'done', job, outbox: [], resumeAutodraft: false }
  if (job.state === 'failed' || job.state === 'stale') {
    return { status: 'failed', job, outbox: [], resumeAutodraft: false, reason: job.errorCode ?? 'failed' }
  }
  if (!isAutodraftStillCurrent(db, tenantId, job.conversationId, job.messageId)) {
    markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: 'stale_message' }, clock)
    return { status: 'stale', job: getLlmJob(db, tenantId, job.id), outbox: [], resumeAutodraft: false, reason: 'stale_message' }
  }
  const snapshot = parseSnapshot<RedactSnapshot>(job)
  const label = closedIntentLabel(input.result.intent)
  const conv = db.get<{ contact_id: string }>(
    'SELECT contact_id FROM conversations WHERE tenant_id = ? AND id = ?',
    tenantId,
    job.conversationId,
  )
  if (!snapshot || snapshot.purpose !== 'redact' || !label || !conv) {
    markLlmJobFailed(db, tenantId, { jobId: job.id, errorCode: 'bad_snapshot' }, clock)
    return { status: 'failed', job: getLlmJob(db, tenantId, job.id), outbox: [], resumeAutodraft: false, reason: 'bad_snapshot' }
  }
  for (let i = 0; i < modelCallsOf(input.result); i++) recordModelCallTowardDailyCap(db, tenantId, clock)
  markLlmJobDone(db, tenantId, { jobId: job.id, result: { ...input.result, intentOrigin: 'llm' } }, clock)
  // ADR-0020 §5.2: numa etiqueta de informação o turno pode ainda seguir ao redator; o autodraft
  // só se cancela depois do handler, para o apply do redator não o ver como obsoleto.
  const informational = INFORMATION_LABELS.has(label)
  if (!informational) cancelAutoDraft(db, tenantId, job.conversationId)

  // DEC-300: «como termino?» cedido ao classificador. Só `impropria` vence a resposta das palavras.
  if (snapshot.howToEnd && label !== 'impropria') {
    cancelAutoDraft(db, tenantId, job.conversationId)
    return applyHowToEnd(db, caller, tenantId, job, clock, 'how_to_end')
  }

  // ADR-0019 §3.2: `humano` + palavras sugeriram a pausa → pausa. `humano` sozinho nunca pausa
  // (o modelo só conversa, DEC-239): o handler manda a frase de falta de detalhe e abre o alerta
  // à equipe, sem pausar (ADR-0020 §5.13).
  if (label === 'humano' && snapshot.pauseCandidate) {
    const paused = applyPauseCandidate(db, tenantId, job, snapshot, clock, 'human_handoff')
    logIntentLlm({
      tenantId,
      conversationId: job.conversationId,
      jobId: job.id,
      messageId: job.messageId,
      origin: 'llm',
      mode: 'live',
      label: input.result.intent?.label,
      raw: input.result.intent?.raw,
      confidence: input.result.intent?.confidence,
      closed: true,
      handler: 'humano_pausa',
      outcome: 'handoff',
      sent: paused.outbox.length > 0,
      model: input.result.intent?.model,
      inputTokens: input.result.intent?.inputTokens,
      outputTokens: input.result.intent?.outputTokens,
    })
    return paused
  }

  // O turno é o do snapshot: a pergunta que abriu o job, não uma releitura do histórico.
  const turn = {
    ...loadTurnContext(
      db,
      tenantId,
      { conversationId: job.conversationId, contactId: conv.contact_id, messageId: job.messageId },
      clock,
    ),
    turnText: snapshot.question,
  }
  const classifierServiceId = classifierServiceIdFor(
    snapshot,
    input.result.intent,
    turn.catalog.services,
    snapshot.question,
  )
  const handled = await handleClosedIntentLabel(
    {
      db,
      caller,
      clock,
      deps,
      tenantId,
      conversationId: job.conversationId,
      messageId: job.messageId,
      contactId: conv.contact_id,
      turnText: snapshot.question,
      turn,
      classifierServiceId,
    },
    label,
    {
      openReplyOnMissingFact: informational,
      // ADR-0020 §5.5: a etiqueta diz que a pergunta só pede o que o serviço é.
      descriptionAnswers: input.result.intent?.aspect === 'o_que_e',
      // DEC-295: a entrada da FAQ da clínica volta ao Worker para o enquadramento.
      faqFraming: deps.faqFramingEnabled === true,
    },
  )
  if (handled.outcome === 'open_reply') {
    reopenLlmJobForOpenReply(
      db,
      tenantId,
      {
        jobId: job.id,
        snapshot: {
          ...snapshot,
          classify: false,
          classifyShadow: false,
          openAfterLabel: label,
          classifierServiceId,
          // ADR-0020 §5.4: a descrição do serviço vai como facto; o validador conhece a mesma chave.
          ...(handled.redactorFact ? { computedFacts: handled.redactorFact } : {}),
          ...(handled.redactorFactWhole ? { computedFactsWhole: true } : {}),
        },
      },
      clock,
    )
  } else if (handled.outcome === 'faq_framing' && handled.faqFraming) {
    reopenLlmJobForOpenReply(
      db,
      tenantId,
      {
        jobId: job.id,
        snapshot: { ...snapshot, classify: false, classifyShadow: false, faqFraming: handled.faqFraming },
      },
      clock,
    )
  } else if (informational) {
    cancelAutoDraft(db, tenantId, job.conversationId)
  }
  logIntentLlm({
    tenantId,
    conversationId: job.conversationId,
    jobId: job.id,
    messageId: job.messageId,
    origin: 'llm',
    mode: 'live',
    label: input.result.intent?.label,
    raw: input.result.intent?.raw,
    confidence: input.result.intent?.confidence,
    closed: true,
    handler: label,
    outcome: handled.outcome,
    ...(handled.openReplyWhy ? { openReplyWhy: handled.openReplyWhy } : {}),
    ...(handled.planExit !== undefined ? { planExit: handled.planExit } : {}),
    ...(informational ? { faqFramingEnabled: deps.faqFramingEnabled === true } : {}),
    sent: handled.replyOutbox.length > 0,
    model: input.result.intent?.model,
    inputTokens: input.result.intent?.inputTokens,
    outputTokens: input.result.intent?.outputTokens,
  })
  return {
    status: 'applied',
    job: getLlmJob(db, tenantId, job.id),
    outbox: handled.replyOutbox,
    resumeAutodraft: false,
    reason: handled.reason,
    ...(handled.redactorFact ? { computedFacts: handled.redactorFact } : {}),
    ...(handled.faqFraming ? { faqFraming: handled.faqFraming } : {}),
  }
}
