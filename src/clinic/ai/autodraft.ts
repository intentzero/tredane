/**
 * Rascunho automático da IA a cada mensagem da cliente (aprovado por Paulo, 27/10/2026).
 * - Debounce adaptativo DEC-111: 0 s botão/lista, 2–3 s pedido completo,
 *   300 ms abertura do hub (opção C, 04/11/2026), 7 s texto aberto.
 * - DEC-202: o chat não marca, não remarca e não cancela. Pedido de marcar, remarcar,
 *   cancelar ou de vaga recebe uma frase fixa e o botão «Abrir agenda» (página web da
 *   cliente, ADR-0018; cta_url se o link sair, senão reply «Abrir agenda»). Remarcar e
 *   cancelar nunca passam à equipe pelo teto de links; a pausa da owner (agenda online)
 *   continua a escalar. Pedido de equipe por texto sugere o botão (não pausa sozinho).
 * - A IA só informa: catálogo, horário, preço, FAQ e, para pergunta aberta, o redator de
 *   exceção com validador (DEC-104).
 * - O texto da IA sai sozinho, sem clique em Enviar, com o botão de falar com a equipe.
 *   Injeção e assunto fora do agendamento pausam a IA (DEC-083). Modelo falhou / saída
 *   rejeitada → frase DEC-107 + alerta à equipe, sem pausar a IA (#404 / #489).
 */
import { intentWithChoices, toActions } from '../channel/intent'
import { isStopRequested, markStopRequested } from '../feedback/client-feedback'
import { conversationHasUpcomingVisit } from './upcoming'
import { closeAttendance } from '../inbox/close-attendance'
import { AI_ACTOR_ID, AI_ACTOR_NAME } from '../ai-actor'
import { AI_TIMEOUT_MS, detectStrongInjectionSignals, type ReplyKind } from '../../ai'
import type { Clock } from '../../db/clock'
import type { ClinicCaller } from '../envelopes'
import { ClinicError } from '../errors'
import { ensureClinicSettings, isClinicAiAssistEnabled } from '../config/settings'
import { listServices } from '../config/services'
import { cancellationPolicyReplyParts } from './policy-reply'
import { handleIdleTextReply, lastOutboundIsIdleAutoClose } from '../followup/idle'
import {
  clearIdleSuppressed,
  isIdleSuppressed,
  rescheduleConversationIdle,
} from '../followup/idle-state'
import { POST_BOOKING_BODY } from '../followup/post-booking'
import { pickTerminarFarewell } from '../followup/terminar-farewell'
import { needsAudienceLine } from './variant-line'
import { getConversation } from '../inbox/conversations'
import { HANDOVER_NOTICE_ACTOR } from '../inbox/handover-notice'
import { isHumanStaffAuthor } from '../inbox/human-prefix'
import { sendOutboundMessageOp } from '../inbox/operations'
import {
  clientWebMyAppointmentsBody,
  clientWebOfferBody,
  isOpenAgendaButtonTitle,
} from '../../clientweb/offer'
import {
  isCancelRequest,
  isCatalogServiceListBody,
  isGreetingOnly,
  offeredServiceDisambiguation,
  pickServiceFromOfferedList,
} from '../../clientweb/route-intent'
import {
  clinicTodayOpenState,
  hubOpeningBody,
} from '../../clientweb/hub'
import { messagingWindowForConversation } from '../inbox/window'
import type { OutboxRow } from '../outbox'
import type { ClinicDb } from '../store'
import { classifyTurn, type TurnClass } from './classify-turn'
import { handoffDecisionPoint, isPista } from './decision-points'
import { catalogReplyPlan } from './catalog-reply'
import { catalogPlan } from './reply-plan'
import { FAQ_MISSING_DETAIL_BODY } from './faq-clarification'
import {
  autodraftDebounceMs,
  interpretTurnForDebounce,
  shouldEnqueueTypingDuringDebounce,
} from './debounce'
import {
  handoffVerdict,
  type HandoffVerdict,
  type PauseCandidate,
  confirmPauseCandidate,
  humanTeamOfferButtons,
  inboundWarrantsHandoffResume,
  inboundWarrantsParallelHandoffAutomation,
  isFarewellWhileHandoffPaused,
  isHumanTeamOfferAllowed,
  notifyHumanHandoff,
  replyAcuteSymptomNotice,
  type AiReplyPauseReason,
  readAiReplyPause,
  replyWhileHandoffPaused,
  resumeAiReply,
  shouldAcknowledgeWhileHandoffPaused,
} from './human-handoff'
import {
  clearMediaAskTextOnRealInbound,
  decideMediaOnlyTurn,
  isMediaOnlyMessage,
  markMediaAskTextAsked,
  MEDIA_ASK_TEXT,
} from './media-ask-text'
import { notifyModelFallback } from './model-fallback'
import { isHowToEndQuestion, isTerminarCommand } from './end-help-hint'
import {
  flagConversationForReview,
  isReviewFlagRequest,
  parseReviewFlagRequest,
  REVIEW_FLAG_CLIENT_ACK,
  reviewFlagAckInteractiveButtons,
} from '../inbox/review-flag'
import {
  classifySensitive,
  FAREWELL_RE,
  isThanksOnly,
  hasAiTransparencyQuestion,
  isAcuteSymptomReport,
  isConditionCareQuestion,
  isOffTopicSmallTalk,
  wantsHumanPause,
  hasPolicyQuestion,
  hasSoftDeclineRequest,
  hasStopRequest,
  rescheduleCue,
  isQuestionForm,
} from './nlu/sensitive'
import { isConversationPaused } from './protection'
import { filledSlots, getBookingFrame } from './schedule-session'
import { getSuggestion, insertSuggestion, markSuggestionSuperseded } from './suggestions'
import type { AiAssistDeps, AiSuggestionRow } from './types'
import {
  deriveDropStep,
  getOpenBookingSession,
  touchBookingSessionOnTurn,
} from './booking-session'
import {
  emitTurnDecided,
  routeFromAutodraftOutcome,
  variantsChangedInTurn,
  zonesAskedBeforeTurn,
} from './turn-decided'
import { mergeFriction } from './turn-friction'
import { loadTurnContext } from './turn-context'
import { enqueueTypingIndicator } from './typing-indicator'
import { getAiDailyUsage, recordModelCallTowardDailyCap } from './usage'
import { checkAutomationQuota, contactIdForConversation, recordLimitReached } from './abuse-limits'
import { clinicCivilDateFromUtc } from '../scheduling/timezone'
import { generateExceptionReply } from './exception-reply'
import { sendRedactorReply } from './redactor-reply'
import {
  handleCatalogList,
  handleAiTransparency,
  handleCatalogInfo,
  faqFramingJobFor,
  handleFarewell,
  handleHowToEnd,
  handleLinkRoute,
  handleSmallTalk,
  handlePolicyQuestion,
  farewellVetoedByQuestion,
  finalizeFarewellState,
  lastOutboundBody,
  handleTeamOffer,
  sendWebRoute as sendWebRouteHandler,
  type TurnHandlerCtx,
  type TurnHandlerResult,
  type WebRouteInput,
} from './turn-handlers'
import { auditOutboundForFalseConfirmation } from '../../conversation-metrics/false-confirmation-audit'
import {
  normalizeOutboundForRepeatCheck,
  outboundLooksLikeMisunderstanding,
} from '../../conversation-metrics/detect'
import { getConversationQualityCentralDb } from '../../conversation-metrics/hook'
import { incrementMisunderstandingTurn } from '../../conversation-metrics/session-counters'
import { createLlmJob, hasOpenLlmJobForConversation, markLlmJobFailed } from './llm-jobs'
import { buildRedactSnapshot, frameVersionOf, type RedactSnapshot } from './llm-snapshot'

export const AUTODRAFT_ACTOR_ID = AI_ACTOR_ID
const AUTODRAFT_ACTOR_NAME = AI_ACTOR_NAME

/**
 * Depois deste prazo um job deixado em `generating` é órfão: o alarme anterior
 * não chegou a apagar a linha (fetch do gateway que não rejeita no abort, ou
 * isolate morto). O painel trata qualquer linha como spinner.
 */
export const AUTODRAFT_STALE_MS = AI_TIMEOUT_MS + 15_000

/** Teto do turno `alarm()` em `runDueAutoDrafts` (evita N× AI_TIMEOUT no mesmo isolate). */
export const AUTODRAFT_ALARM_BUDGET_MS = 45_000

export type AutoDraftJob = {
  conversationId: string
  messageId: string
  dueAt: number
  state: 'queued' | 'generating'
  createdAt: number
}

type JobSql = {
  conversation_id: string
  message_id: string
  due_at: number
  state: 'queued' | 'generating'
  created_at: number
}

function mapJob(r: JobSql): AutoDraftJob {
  return {
    conversationId: r.conversation_id,
    messageId: r.message_id,
    dueAt: r.due_at,
    state: r.state,
    createdAt: r.created_at,
  }
}

export function getAutoDraftJob(db: ClinicDb, tenantId: string, conversationId: string): AutoDraftJob | null {
  const r = db.get<JobSql>(
    `SELECT conversation_id, message_id, due_at, state, created_at FROM ai_autodraft_jobs
     WHERE tenant_id = ? AND conversation_id = ?`,
    tenantId,
    conversationId,
  )
  return r ? mapJob(r) : null
}

/** Agenda (ou reagenda) o rascunho. Mensagem nova empurra o prazo. Null se IA desligada. */
export function enqueueAutoDraft(
  db: ClinicDb,
  tenantId: string,
  input: { conversationId: string; messageId: string; fromInteractive?: boolean },
  clock: Clock,
): AutoDraftJob | null {
  if (!isClinicAiAssistEnabled(db, tenantId)) return null
  const now = clock.nowMs()
  const body =
    db.get<{ body: string }>(
      `SELECT body FROM messages WHERE tenant_id = ? AND id = ?`,
      tenantId,
      input.messageId,
    )?.body ?? ''
  // #475 S4 opção B: texto de verdade limpa «já pedi» mesmo com IA pausada (antes do return).
  clearMediaAskTextOnRealInbound(db, tenantId, input.conversationId, body, now)
  // TRE-101 / DEC-208: após fecho por inactividade, a próxima mensagem religa a IA
  // *antes* do gate de pausa — senão `staff_active` devolve null e o job nunca corre
  // (threads já fechadas com Assumir antes do force-resume no fecho).
  if (lastOutboundIsIdleAutoClose(db, tenantId, input.conversationId)) {
    const conv = getConversation(db, tenantId, input.conversationId)
    if (
      readAiReplyPause(db, tenantId, input.conversationId) != null ||
      isHumanStaffAuthor(conv?.assigneeClerkUserId)
    ) {
      resumeAiReply(db, tenantId, input.conversationId, clock, { source: 'manual_resume' })
    }
  }
  // DEC-157: «avaliar»/«feedback» é orthogonal à pausa DEC-083 — enfileira mesmo pausada.
  // DEC-226: mídia-only ainda responde a frase fixa sem alterar a pausa.
  if (isConversationPaused(db, tenantId, input.conversationId) && !isReviewFlagRequest(body)) {
    const mediaOnly = isMediaOnlyMessage(db, tenantId, input.messageId, body)
    const pause = readAiReplyPause(db, tenantId, input.conversationId)
    const reason = (pause?.reason ?? 'off_purpose') as AiReplyPauseReason
    const teamOpen = isHumanTeamOfferAllowed(db, tenantId, clock)
    const parallelAutomation =
      teamOpen &&
      inboundWarrantsParallelHandoffAutomation(body, reason, {
        db,
        tenantId,
        conversationId: input.conversationId,
        fromInteractive: input.fromInteractive,
      })
    if (
      !mediaOnly &&
      !parallelAutomation &&
      !inboundWarrantsHandoffResume(body, reason) &&
      !shouldAcknowledgeWhileHandoffPaused(reason) &&
      !isFarewellWhileHandoffPaused(body, reason)
    ) {
      return null
    }
  }
  // Mesmo detector do caminho do hub em runDueAutoDrafts (TR-306).
  // Pedido completo (dia+período) sobrescreve o 300 ms mesmo se VAGUE_BOOK casar.
  // Quadro com serviço ou pedido não é abertura: o debounce curto do hub não aplica.
  const frameForDebounce = getBookingFrame(db, tenantId, input.conversationId)
  const hubOpening = isGreetingOnly(body)
  const tz = ensureClinicSettings(db, tenantId, clock).timezone
  const interpretation = interpretTurnForDebounce({
    turnText: body,
    messageId: input.messageId,
    today: clinicCivilDateFromUtc(tz, clock.nowMs()),
    services: listServices(db, tenantId).filter((s) => s.active),
    pending: frameForDebounce?.pending ?? null,
  })
  const waitMs = autodraftDebounceMs({
    text: body,
    fromInteractive: input.fromInteractive,
    hubOpening,
    pendingSlot: frameForDebounce?.pending?.slot ?? null,
    interpretation,
  })
  db.run(
    `INSERT INTO ai_autodraft_jobs (tenant_id, conversation_id, message_id, due_at, state, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'queued', ?, ?)
     ON CONFLICT (tenant_id, conversation_id) DO UPDATE SET
       message_id = excluded.message_id, due_at = excluded.due_at,
       state = 'queued', updated_at = excluded.updated_at`,
    tenantId,
    input.conversationId,
    input.messageId,
    now + waitMs,
    now,
    now,
  )
  // Typing cedo: hub/pending (DEC-111), pedido completo (#813) e interpretador confiante.
  if (shouldEnqueueTypingDuringDebounce(waitMs, body, interpretation)) {
    try {
      enqueueTypingIndicator(
        db,
        tenantId,
        { conversationId: input.conversationId, messageId: input.messageId },
        clock,
      )
    } catch {
      /* fail-soft: indicador nunca aborta o rascunho */
    }
  }
  return getAutoDraftJob(db, tenantId, input.conversationId)
}

/** Depois de devolver à IA: a mensagem que chegou durante a pausa ainda não tem resposta. */
export function enqueueLatestUnansweredInbound(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  clock: Clock,
): AutoDraftJob | null {
  const row = db.get<{ id: string; direction: string }>(
    `SELECT id, direction FROM messages
     WHERE tenant_id = ? AND conversation_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT 1`,
    tenantId,
    conversationId,
  )
  if (!row || row.direction !== 'inbound') return null
  return enqueueAutoDraft(db, tenantId, { conversationId, messageId: row.id }, clock)
}

export function cancelAutoDraft(db: ClinicDb, tenantId: string, conversationId: string): void {
  db.run(`DELETE FROM ai_autodraft_jobs WHERE tenant_id = ? AND conversation_id = ?`, tenantId, conversationId)
}

export function nextAutoDraftDueAt(db: ClinicDb, tenantId: string): number | null {
  const r = db.get<{ due: number | null }>(
    `SELECT MIN(due_at) AS due FROM ai_autodraft_jobs WHERE tenant_id = ? AND state = 'queued'`,
    tenantId,
  )
  return r?.due ?? null
}

export type AutoDraftOutcome = {
  conversationId: string
  messageId: string
  status: 'ready' | 'failed' | 'skipped' | 'superseded' | 'cap_reached' | 'awaiting_llm'
  suggestion: AiSuggestionRow | null
  reason?: string
  /** Texto da IA enviado sem clique, quando não houve proposta. */
  replyOutbox?: OutboxRow[]
  /** Job enfileirado na `tredane-llm-*` (DEC-188). */
  llmQueueMessage?: import('./llm-queue-types').LlmQueueMessage
  /**
   * ADR-0019: ponto de decisão que fechou o turno antes do modelo (`decision-points.ts`), ou
   * `modelo`. Serve para medir a precisão de cada regra no corpus; não muda o envio.
   */
  decisionPoint?: string
}

/**
 * Direção da última mensagem não-system. Empate em `created_at` → `rowid DESC`
 * (ordem de inserção). Não usar `id DESC`: `msg_*` é UUID aleatório (#638 Deploy
 * falhou em media-ask S3/S4 com `already_answered` flaky).
 *
 * O aviso de troca de mãos (DEC-274(6)) não responde ao contato: não conta. Sem isto, o
 * «Devolver à IA» com uma mensagem do contato por responder calava a IA.
 */
function lastMessageDirection(db: ClinicDb, tenantId: string, conversationId: string): string | null {
  const r = db.get<{ direction: string }>(
    `SELECT direction FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction != 'system'
       AND COALESCE(author_clerk_user_id, '') != ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    tenantId,
    conversationId,
    HANDOVER_NOTICE_ACTOR,
  )
  return r?.direction ?? null
}

/** Clique Confirmar da proposta — S5 trata; autodraft não deve reinterpretar. */
function isProposalConfirmButtonBody(body: string): boolean {
  return /^\[Botão\]\s*Confirmar\s*$/i.test(body.trim())
}

/**
 * Resposta interativa WhatsApp (`button_reply` / `list_reply`).
 * O ingest grava `[Botão]…` / `[Lista]…` e enfileira autodraft; o handler
 * dedicado (`handleProposalButtonClick` → choice / proposta / idle / handoff)
 * cancela o job. Se o alarme correr antes do cancel (debounce curto / race),
 * o autodraft reemite o que o clique já vai realizar:
 * - linha → ask-tipo com handoff + Opções (staging Paulo 09/11 ~11:56, #640);
 * - Sim do eco DEC-137 → duas ofertas Horários iguais (~12:20, #641);
 * - Escolher Feminino/Masculino da consulta DEC-142 → duas listas «Temos:»
 *   iguais (~13:42, catalog_consult + handleCatalogAudienceClick).
 */
export function isInteractiveReplyBody(body: string): boolean {
  return /^\[(Botão|Lista)\]\s+/i.test(body.trim())
}

/**
 * Um job `generating` no início do alarme é sempre órfão: este DO não corre
 * dois alarmes ao mesmo tempo, e o envio só acontece depois de apagar a linha.
 * Reabre para a mesma passagem. Sem isto o spinner fica preso para sempre.
 */
function reclaimOrphanGenerating(db: ClinicDb, tenantId: string, now: number): void {
  const rows = db.all<{ conversation_id: string }>(
    `SELECT conversation_id FROM ai_autodraft_jobs WHERE tenant_id = ? AND state = 'generating'`,
    tenantId,
  )
  let count = 0
  for (const row of rows) {
    // DEC-188: job à espera da fila LLM não é órfão — não reabrir.
    if (hasOpenLlmJobForConversation(db, tenantId, row.conversation_id)) continue
    db.run(
      `UPDATE ai_autodraft_jobs SET state = 'queued', due_at = ?, updated_at = ?
       WHERE tenant_id = ? AND conversation_id = ? AND state = 'generating'`,
      now,
      now,
      tenantId,
      row.conversation_id,
    )
    count += 1
  }
  if (count <= 0) return
  console.warn(
    JSON.stringify({
      level: 'warn',
      event: 'ai.autodraft_stale',
      tenantId,
      count,
    }),
  )
}

function isFlowPlaceholderInbound(body: string): boolean {
  return /^\[Flow\](?:\s|$)/i.test(body.trim())
}

function conversationAwaitingPostBookingFarewell(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): boolean {
  const rows = db.all<{ body: string }>(
    `SELECT body FROM messages
     WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
     ORDER BY created_at DESC LIMIT 8`,
    tenantId,
    conversationId,
  )
  let sawPostBooking = false
  let sawAgendado = false
  for (const row of rows) {
    const b = row.body.trim()
    if (b === POST_BOOKING_BODY) sawPostBooking = true
    if (/^(?:Agendado|Remarcado):/i.test(b)) sawAgendado = true
  }
  return sawPostBooking && sawAgendado
}

/** Processa os jobs vencidos. Chamado pelo alarme do DO. */
/**
 * Id do ponto de decisão de `classifyTurn` (ADR-0019, `decision-points.ts`): a regra que disparou,
 * não o propósito do link (sem marcação futura, cancelar e remarcar abrem agendar). `null` = info.
 */
function turnDecisionPoint(
  turnClass: TurnClass<unknown>,
  text: string,
  opts: { desistWithUpcoming?: boolean } = {},
): string | null {
  switch (turnClass.kind) {
    case 'link_early':
      if (turnClass.route.purpose === 'home') return 'ordem.inicio.cumprimento'
      {
        const cue = isCancelRequest(text) ? 'cancelar' : `remarcar.${rescheduleCue(text) ?? 'verbo'}`
        // Verbo de remarcar/cancelar em pergunta ou condição: pode ser pergunta sobre as regras.
        if (cue !== 'remarcar.ausencia' && isQuestionForm(text)) return 'ordem.inicio.pergunta'
        return `ordem.inicio.${cue}`
      }
    case 'handoff':
      return handoffDecisionPoint((turnClass.reason as HandoffVerdict).cause)
    case 'farewell':
      // Desistir com uma marcação futura pode ser desistir da visita (cancelar), não só da conversa.
      return opts.desistWithUpcoming ? 'ordem.despedida.com_marcacao' : 'ordem.despedida'
    case 'my_appointments':
      return 'ordem.minhas_marcacoes'
    case 'catalog_list':
      return 'ordem.lista_servicos'
    case 'link_route':
      if (turnClass.route.purpose === 'agendar') {
        const rule = turnClass.route.rule ?? 'verbo'
        // Verbo de marcar ou reservar em pergunta ou condição: pedido («Posso marcar sexta?») ou
        // pergunta sobre as regras da reserva e do sinal («Como funciona a reserva?»), como o
        // `ordem.inicio.pergunta` para remarcar e cancelar (ADR-0020 §5.20).
        if (rule === 'verbo' && isQuestionForm(text)) return 'ordem.link.agendar.pergunta'
        return `ordem.link.agendar.${rule}`
      }
      return `ordem.link.${turnClass.route.purpose}`
    case 'info':
      return null
  }
}

export async function runDueAutoDrafts(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  opts: {
    limit?: number
    /**
     * DEC-188: após apply extract, o Worker retoma só a conversa do job
     * (evita empilhar N autodrafts due no mesmo isolate do apply).
     */
    conversationId?: string
    onStart?: (job: AutoDraftJob) => Promise<void> | void
    /**
     * DEC-136: despacha o outbox `whatsapp.typing_indicator` cedo (antes do LLM
     * ou do envio determinístico). Fail-soft no caller — não deve lançar.
     */
    onTyping?: (outbox: OutboxRow) => Promise<void> | void
    /** Fases por turno (ex.: extrator, runBookingTurn) para `do.step_timing`. */
    onTurnPhase?: (phase: string, durationMs: number) => void
  } = {},
): Promise<AutoDraftOutcome[]> {
  const tenantId = caller.tenantId
  const now = clock.nowMs()
  reclaimOrphanGenerating(db, tenantId, now)
  const limit = opts.limit ?? 10
  const due = (
    opts.conversationId
      ? db.all<JobSql>(
          `SELECT conversation_id, message_id, due_at, state, created_at FROM ai_autodraft_jobs
           WHERE tenant_id = ? AND state = 'queued' AND due_at <= ? AND conversation_id = ?
           ORDER BY due_at LIMIT ?`,
          tenantId,
          now,
          opts.conversationId,
          limit,
        )
      : db.all<JobSql>(
          `SELECT conversation_id, message_id, due_at, state, created_at FROM ai_autodraft_jobs
           WHERE tenant_id = ? AND state = 'queued' AND due_at <= ? ORDER BY due_at LIMIT ?`,
          tenantId,
          now,
          limit,
        )
  ).map(mapJob)

  const out: AutoDraftOutcome[] = []
  const alarmTurnStartedMs = now
  for (const job of due) {
    const elapsedMs = clock.nowMs() - alarmTurnStartedMs
    if (elapsedMs >= AUTODRAFT_ALARM_BUDGET_MS) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'ai.autodraft_alarm_budget',
          tenantId,
          elapsedMs,
          processedJobs: out.length,
          dueRemaining: due.length - out.length,
        }),
      )
      break
    }
    const jobStarted = clock.nowMs()
    /** ADR-0019: quem decidiu este turno; cada ramo antes do modelo escreve o seu id. */
    let decisionPoint = 'modelo'
    const debounceMs = Math.max(0, job.dueAt - job.createdAt)
    // DEC-143: quadro antes do turno, para medir se as variantes vieram deste texto.
    const frameBefore = getBookingFrame(db, tenantId, job.conversationId)
    const zonesAskedBefore = (): boolean => {
      if (!frameBefore?.serviceId) return false
      const svc = listServices(db, tenantId).find((s) => s.id === frameBefore.serviceId)
      const active = svc?.zones.filter((z) => z.active) ?? []
      return zonesAskedBeforeTurn(frameBefore, {
        activeZones: active.length,
        needsLine: needsAudienceLine(active),
      })
    }
    /** Uma vez por job: marca lida + typing nativo só quando vamos responder. */
    let typingSignaled = false
    const signalTyping = async (): Promise<void> => {
      if (typingSignaled) return
      typingSignaled = true
      const t0 = clock.nowMs()
      try {
        const typingOb = enqueueTypingIndicator(
          db,
          tenantId,
          { conversationId: job.conversationId, messageId: job.messageId },
          clock,
        )
        if (typingOb && opts.onTyping) await opts.onTyping(typingOb)
      } catch {
        // Fail-soft: indicador nunca aborta a resposta (DEC-136).
      } finally {
        opts.onTurnPhase?.('signal_typing', clock.nowMs() - t0)
      }
    }
    const record = (
      outcome: AutoDraftOutcome,
      extra: {
        modelCalled?: boolean
        modelCalls?: number
        textDiscarded?: boolean
        fallbackSent?: boolean
        decisionMs?: number
        sendMs?: number
      } = {},
    ): void => {
      if (outcome.decisionPoint === undefined) outcome.decisionPoint = decisionPoint
      // DEC-188: turno ainda à espera da fila — sem ai.turn_decided.
      if (outcome.status === 'awaiting_llm') {
        out.push(outcome)
        return
      }
      const modelCalls =
        extra.modelCalls ??
        (extra.modelCalled || outcome.suggestion ? 1 : 0)
      const route = routeFromAutodraftOutcome({
        status: outcome.status,
        reason: outcome.reason,
        proposalId: null,
        deterministicReply: false,
        fallbackSent: extra.fallbackSent,
        modelCalled: modelCalls > 0 || extra.modelCalled,
        textDiscarded: extra.textDiscarded,
      })
      // O quadro do turno é gravado na mesma TX do envio (ADR-0015), antes deste ponto.
      const frameAfter = getBookingFrame(db, tenantId, outcome.conversationId)
      const step = deriveDropStep(frameAfter ?? frameBefore)
      // T2: liga ao booking_sessions (T1) e conta o turno inbound.
      const openSession = getOpenBookingSession(db, tenantId, outcome.conversationId)
      const sessionId =
        touchBookingSessionOnTurn(db, tenantId, outcome.conversationId, step) ??
        openSession?.sessionId ??
        null
      const friction = mergeFriction(undefined)
      if (sessionId) {
        const replyText = ''
        const miss =
          route === 'fallback' ||
          friction.some((f) => f.flag === 'nao_encontrei') ||
          (replyText.length > 0 && outboundLooksLikeMisunderstanding(replyText))
        if (miss) incrementMisunderstandingTurn(db, sessionId)
        if (replyText.length > 0) {
          const folded = normalizeOutboundForRepeatCheck(replyText)
          const prev = db.get<{ body: string }>(
            `SELECT body FROM messages
             WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
             ORDER BY created_at DESC LIMIT 1 OFFSET 1`,
            tenantId,
            outcome.conversationId,
          )
          if (prev && normalizeOutboundForRepeatCheck(prev.body) === folded) {
            incrementMisunderstandingTurn(db, sessionId)
          }
        }
      }
      emitTurnDecided(
        db,
        {
          tenantId,
          conversationId: outcome.conversationId,
          messageIds: [outcome.messageId],
          route,
          // DEC-142: audiência pode existir sem serviço — não filtrar por serviceId.
          slotsFilled: frameAfter ? filledSlots(frameAfter) : [],
          slotsMissing: [],
          variantsChanged: variantsChangedInTurn(frameBefore, frameAfter),
          pendingSlotBefore: frameBefore?.pending?.slot ?? null,
          zonesAskedBefore: zonesAskedBefore(),
          sessionId,
          step,
          friction,
          modelCalled: modelCalls > 0 || Boolean(extra.modelCalled ?? outcome.suggestion),
          modelCalls,
          textDiscarded: Boolean(
            extra.textDiscarded ??
              (outcome.suggestion?.status === 'failed' &&
                outcome.suggestion.warningCodes.includes('output_rejected')),
          ),
          model: outcome.suggestion?.model ?? null,
          latencyMs: {
            debounce: debounceMs,
            model: outcome.suggestion?.requestMeta.latencyMs ?? null,
            decision: extra.decisionMs ?? null,
            send: extra.sendMs ?? null,
          },
          tokens: {
            input: outcome.suggestion?.requestMeta.inputTokens ?? null,
            output: outcome.suggestion?.requestMeta.outputTokens ?? null,
          },
        },
        clock,
      )
      out.push(outcome)
    }
    const skip = (reason: string): void => {
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({ ...job, status: 'skipped', suggestion: null, reason })
    }
    let conv = getConversation(db, tenantId, job.conversationId)
    if (!conv || conv.status === 'closed') { skip('conversation_closed'); continue }
    const inboundBody =
      db.get<{ body: string }>(
        `SELECT body FROM messages WHERE tenant_id = ? AND id = ?`,
        tenantId,
        job.messageId,
      )?.body ?? ''
    // TRE-101 / DEC-208: após «Encerramos… retomamos», a próxima mensagem da cliente
    // religa a IA mesmo com Assumir/`staff_active` (threads já fechadas antes do fix
    // no fecho). Tem de correr *antes* do skip `human_assignee`.
    if (
      lastOutboundIsIdleAutoClose(db, tenantId, job.conversationId) &&
      (readAiReplyPause(db, tenantId, job.conversationId) != null ||
        isHumanStaffAuthor(conv.assigneeClerkUserId))
    ) {
      resumeAiReply(db, tenantId, job.conversationId, clock, { source: 'manual_resume' })
      conv = getConversation(db, tenantId, job.conversationId) ?? conv
    }
    if (conv.assigneeClerkUserId && isHumanStaffAuthor(conv.assigneeClerkUserId)) {
      skip('human_assignee')
      continue
    }
    // Staging Paulo 09/11/2026: `[Botão] Confirmar` + pending choose_slot →
    // `esclarecer` depois do Agendado (race ingest→S5). S5 cancela o job; isto
    // cobre job já em generating / reentrega sem cancel.
    if (isProposalConfirmButtonBody(inboundBody)) {
      skip('proposal_confirm_button')
      continue
    }
    // Mesma race no funil M5 / DEC-137 / DEC-142: Feminina·Masculina·Opções·
    // Sim do eco·Escolher da consulta de catálogo enfileiram autodraft no
    // ingest. Sem este skip, o job reenvia ask-tipo / Horários / «Temos:»
    // depois (ou antes) do choice handler — Paulo 09/11 staging.
    if (isInteractiveReplyBody(inboundBody)) {
      skip('interactive_reply_button')
      continue
    }
    // Placeholder técnico do WhatsApp Flow — não é pedido de equipe.
    if (isFlowPlaceholderInbound(inboundBody)) {
      await signalTyping()
      let replyOutbox: OutboxRow[] = []
      try {
        const hours = clinicTodayOpenState(db, tenantId, clock)
        const body = hubOpeningBody(deps.clinicName, hours)
        const sent = sendOutboundMessageOp(
          db,
          caller,
          {
            conversationId: job.conversationId,
            body,
            clientRequestId: `ai-flow-placeholder:${job.messageId}`,
            authorClerkUserId: AUTODRAFT_ACTOR_ID,
            authorDisplayName: AUTODRAFT_ACTOR_NAME,
          },
          clock,
        )
        replyOutbox = sent.outbox
      } catch (err) {
        if (!(err instanceof ClinicError)) throw err
      }
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({
        ...job,
        status: 'skipped',
        suggestion: null,
        reason: 'flow_placeholder',
        replyOutbox,
      })
      continue
    }
    // DEC-157 / DEC-166: «avaliar» / «feedback» (+ comentário opcional) no
    // corpo desta mensagem (não no turno agregado) — antes da pausa DEC-083,
    // AI off e funil/LLM.
    const reviewFlagMatch = parseReviewFlagRequest(inboundBody)
    if (reviewFlagMatch.matched) {
      if (!messagingWindowForConversation(db, tenantId, job.conversationId, now).open) {
        skip('window_closed')
        continue
      }
      await signalTyping()
      const replyOutbox: OutboxRow[] = []
      try {
        const flagged = flagConversationForReview(
          db,
          tenantId,
          job.conversationId,
          {
            source: 'client',
            reason: 'client_request',
            clientComment: reviewFlagMatch.clientComment,
          },
          clock,
        )
        replyOutbox.push(...flagged.outbox)
        const sent = sendOutboundMessageOp(
          db,
          caller,
          {
            conversationId: job.conversationId,
            intent: intentWithChoices('resposta', REVIEW_FLAG_CLIENT_ACK, {
              actions: toActions(reviewFlagAckInteractiveButtons(job.conversationId)),
            }),
            clientRequestId: `ai-review-flag:${job.messageId}`,
            authorClerkUserId: AUTODRAFT_ACTOR_ID,
            authorDisplayName: AUTODRAFT_ACTOR_NAME,
          },
          clock,
        )
        replyOutbox.push(...sent.outbox)
      } catch (err) {
        if (!(err instanceof ClinicError)) throw err
      }
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({
        ...job,
        status: 'skipped',
        suggestion: null,
        reason: 'review_flag_request',
        replyOutbox,
      })
      continue
    }
    if (!isClinicAiAssistEnabled(db, tenantId)) { skip('ai_not_enabled'); continue }
    if (!messagingWindowForConversation(db, tenantId, job.conversationId, now).open) { skip('window_closed'); continue }
    // DEC-226 / CF-26: mídia sem texto → frase fixa; nunca handoff. Antes da pausa
    // DEC-083 para a cliente ainda ouvir «não consigo ver/ouvir» com IA pausada.
    {
      const mediaDecision = decideMediaOnlyTurn(db, tenantId, {
        conversationId: job.conversationId,
        contactId: conv.contactId,
        messageId: job.messageId,
        body: inboundBody,
      })
      if (mediaDecision.action === 'ask_text') {
        await signalTyping()
        let replyOutbox: OutboxRow[] = []
        try {
          const sent = sendOutboundMessageOp(
            db,
            caller,
            {
              conversationId: job.conversationId,
              intent: intentWithChoices('resposta', MEDIA_ASK_TEXT, {
                actions: toActions(humanTeamOfferButtons(db, tenantId, clock)),
              }),
              clientRequestId: `ai-media-ask:${job.messageId}`,
              authorClerkUserId: AUTODRAFT_ACTOR_ID,
              authorDisplayName: AUTODRAFT_ACTOR_NAME,
              afterPersist: (ctx) => {
                markMediaAskTextAsked(ctx.db, ctx.tenantId, ctx.conversationId, ctx.now)
                return []
              },
            },
            clock,
          )
          replyOutbox = sent.outbox
        } catch (err) {
          if (!(err instanceof ClinicError)) throw err
        }
        cancelAutoDraft(db, tenantId, job.conversationId)
        record({
          ...job,
          status: 'skipped',
          suggestion: null,
          reason: 'media_ask_text',
          replyOutbox,
        })
        continue
      }
    }
    const aiPause = readAiReplyPause(db, tenantId, job.conversationId)
    if (aiPause) {
      const pauseReason = aiPause.reason as AiReplyPauseReason
      // DEC-114: pedido para parar — sem ack, sem automação paralela, sem retoma.
      if (isStopRequested(db, tenantId, job.conversationId)) {
        skip('ai_reply_paused')
        continue
      }
      const teamOpen = isHumanTeamOfferAllowed(db, tenantId, clock)
      const parallelAutomation =
        teamOpen &&
        inboundWarrantsParallelHandoffAutomation(inboundBody, pauseReason, {
          db,
          tenantId,
          conversationId: job.conversationId,
        })
      if (parallelAutomation) {
        /* alerta/equipe mantidos; automação de agendamento ou catálogo segue abaixo */
      } else if (inboundWarrantsHandoffResume(inboundBody, pauseReason)) {
        const resumeOutbox = resumeAiReply(db, tenantId, job.conversationId, clock)
        if (resumeOutbox.length > 0) {
          // evento de retomada — não conta como resposta à cliente
        }
      } else if (isFarewellWhileHandoffPaused(inboundBody, pauseReason)) {
        // TRE-39: «Adeus»/«Tchau» com alerta aberto não repetem HANDOFF_PAUSED_ACK.
        // DEC-228: mesmo fecho de Terminar, com limpeza total e sem CTA.
        await signalTyping()
        const settings = ensureClinicSettings(db, tenantId, clock)
        const tz = settings.timezone || 'America/Sao_Paulo'
        const farewell = pickTerminarFarewell({
          timezone: tz,
          nowMs: clock.nowMs(),
          avoid: lastOutboundBody(db, tenantId, job.conversationId),
          hasUpcomingVisit: conversationHasUpcomingVisit(db, tenantId, job.conversationId, clock.nowMs()),
        })
        let replyOutbox = finalizeFarewellState(
          db,
          caller,
          tenantId,
          job.conversationId,
          clock,
          'Cliente: despedida durante handoff',
        )
        try {
          const sent = sendOutboundMessageOp(
            db,
            caller,
            {
              conversationId: job.conversationId,
              body: farewell,
              omitHumanTeamAugment: true,
              clientRequestId: `ai-handoff-farewell:${job.messageId}`,
              authorClerkUserId: AUTODRAFT_ACTOR_ID,
              authorDisplayName: AUTODRAFT_ACTOR_NAME,
            },
            clock,
          )
          replyOutbox = [...replyOutbox, ...sent.outbox]
        } catch (err) {
          if (!(err instanceof ClinicError)) throw err
        }
        // DEC-254: depois do adeus — encerrada pela cliente.
        replyOutbox = [
          ...replyOutbox,
          ...closeAttendance(
            db,
            { tenantId, conversationId: job.conversationId, reason: 'client' },
            clock,
          ),
        ]
        cancelAutoDraft(db, tenantId, job.conversationId)
        record({
          ...job,
          status: 'skipped',
          suggestion: null,
          reason: 'handoff_paused_farewell',
          replyOutbox,
        })
        continue
      } else if (shouldAcknowledgeWhileHandoffPaused(pauseReason)) {
        const ack = replyWhileHandoffPaused(
          db,
          tenantId,
          { conversationId: job.conversationId, clientRequestId: `ai-handoff-ack:${job.messageId}` },
          clock,
        )
        cancelAutoDraft(db, tenantId, job.conversationId)
        record({
          ...job,
          status: 'skipped',
          suggestion: null,
          reason: 'handoff_paused_ack',
          replyOutbox: ack.outbox,
        })
        continue
      } else {
        skip('ai_reply_paused')
        continue
      }
    }
    // A atendente já respondeu durante a espera.
    if (lastMessageDirection(db, tenantId, job.conversationId) !== 'inbound') { skip('already_answered'); continue }
    // #411: uma leitura por job — catálogo, mensagens, sessão, turno, compromisso futuro.
    const turn = loadTurnContext(
      db,
      tenantId,
      {
        conversationId: job.conversationId,
        contactId: conv.contactId,
        messageId: job.messageId,
        inboundBody,
      },
      clock,
    )
    const turnText = turn.turnText
    const hasUpcoming = Boolean(turn.upcoming)
    // Título «Abrir agenda» sozinho (eco de reply ou colado): nunca reenvia outro CTA.
    // Toque autenticado `cw:abrir-agenda` / `fu:post:…:another` continua no Clinic DO.
    if (isOpenAgendaButtonTitle(turnText)) {
      skip('open_agenda_title_already_offered')
      continue
    }
    // DEC-221 / DEC-239: os handlers do turno vivem em `turn-handlers.ts` e são os mesmos para a
    // etiqueta do léxico (aqui) e a do classificador (`llm-apply`). Aqui só se regista o resultado.
    const handlerCtx: TurnHandlerCtx = {
      db,
      caller,
      clock,
      deps,
      tenantId,
      conversationId: job.conversationId,
      messageId: job.messageId,
      contactId: conv.contactId,
      turnText,
      turn,
      signalTyping,
    }
    const finishHandled = (handled: TurnHandlerResult): void => {
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({
        ...job,
        status: 'skipped',
        suggestion: null,
        reason: handled.reason,
        replyOutbox: handled.replyOutbox,
      })
    }
    const sendWebRoute = async (
      route: WebRouteInput,
      reasonLabel: string,
      bodyOverride?: string,
    ): Promise<void> => {
      finishHandled(await sendWebRouteHandler(handlerCtx, route, reasonLabel, bodyOverride))
    }
    // DEC-087: texto livre «Terminar» / «Prosseguir» após o prompt idle. «Prosseguir» já não retoma
    // um funil (DEC-202): oferece o link «Abrir agenda».
    {
      const idleText = handleIdleTextReply(
        db,
        {
          tenantId,
          conversationId: job.conversationId,
          text: turnText,
          providerEventKey: job.messageId,
        },
        clock,
      )
      if (idleText.handled) {
        decisionPoint = 'inativo.texto'
        if (idleText.action === 'continue') {
          await sendWebRoute({ purpose: 'agendar', serviceId: null, noUpcoming: false }, 'idle_continue_text')
          continue
        }
        cancelAutoDraft(db, tenantId, job.conversationId)
        record({
          ...job,
          status: 'skipped',
          suggestion: null,
          reason: 'idle_end_text',
          replyOutbox: idleText.outbox,
        })
        continue
      }
    }
    // CF-04 / E-06: pergunta condicional → política cadastrada, sem pausa.
    // DEC-180: texto de sinal = mesmo efectivo que cobrança/Recebimento.
    const sensitiveHits = classifySensitive(turnText)
    // DEC-254: `idle_suppressed_at` marca um fim de atendimento (Terminar, despedida, fecho por
    // inatividade). Depois dele, agradecer ou despedir-se continua a ser despedida (volta a
    // encerrar, regra de 14/11/2026); qualquer outro turno da cliente abre um atendimento novo,
    // por isso a supressão sai e o fecho por inatividade volta a contar (DEC-208).
    const afterEnd = isIdleSuppressed(db, tenantId, job.conversationId)
    // DEC-277(4): um turno com pergunta nunca é despedida, venha a classe do léxico, da etiqueta
    // ou do `tipo` (um só veto, `farewellVetoedByQuestion`). «O sinal é devolvido se eu desistir?»
    // encerrava pela palavra «desistir» (laboratório de 12/12/2026, ADR-0020 §5.20).
    const farewellTurn =
      !farewellVetoedByQuestion(turnText) &&
      (hasSoftDeclineRequest(sensitiveHits) ||
      (afterEnd && (FAREWELL_RE.test(turnText.trim()) || isThanksOnly(turnText))) ||
      (FAREWELL_RE.test(turnText.trim()) &&
        conversationAwaitingPostBookingFarewell(db, tenantId, job.conversationId)))
    if (afterEnd && !farewellTurn) {
      clearIdleSuppressed(db, tenantId, job.conversationId, clock.nowMs())
      rescheduleConversationIdle(db, tenantId, job.conversationId, clock, {
        progressAt: clock.nowMs(),
      })
    }
    // ADR-0019: `sensivel.politica` é pista (a mesma forma «posso remarcar…?» é pergunta sobre as
    // regras ou pedido). Com classificador, cede-lhe o turno (etiquetas `politica`, `remarcar`,
    // `cancelar`); sem ele (produção até D5) decide como antes.
    const policyDefers =
      deps.llmOutOfDo === true && deps.intentLlmEnabled === true && isPista('sensivel.politica')
    if (hasPolicyQuestion(sensitiveHits) && !policyDefers) {
      // DEC-210: sinal (Recebimento) + regras gerais (Assistente), juntos. Mesmo handler da etiqueta
      // `politica` (DEC-239). Sem regras cadastradas, o léxico não decide e a ordem segue.
      // A frase «sem sinal» sozinha (DEC-291) não é regra cadastrada: o léxico só decide com regras.
      const policyParts = cancellationPolicyReplyParts(db, tenantId, clock)
      if (policyParts.text && !policyParts.onlyNoSignal) {
        decisionPoint = 'sensivel.politica'
        finishHandled(await handlePolicyQuestion(handlerCtx))
        continue
      }
    }
    // DEC-114: pedido para parar — pausa + alerta, sem mensagem automática.
    if (hasStopRequest(sensitiveHits)) {
      decisionPoint = 'sensivel.parar'
      markStopRequested(db, tenantId, job.conversationId, clock)
      const handoff = notifyHumanHandoff(
        db,
        tenantId,
        {
          conversationId: job.conversationId,
          reason: 'customer_requested',
          clientRequestId: `ai-stop:${job.messageId}`,
          silent: true,
        },
        clock,
      )
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({
        ...job,
        status: 'skipped',
        suggestion: null,
        reason: 'human_handoff',
        replyOutbox: handoff.outbox,
      })
      continue
    }
    // DEC-115: transparência sobre IA — frase fixa + botão, sem pausar (`handleAiTransparency`).
    if (hasAiTransparencyQuestion(sensitiveHits)) {
      decisionPoint = 'sensivel.ia'
      finishHandled(await handleAiTransparency(handlerCtx))
      continue
    }
    // Meta «como termino?» — DEC-152 ensina o comando; não encerra, não handoff, sem LLM.
    // DEC-300: pista. Com classificador, cede-lhe o turno (`howToEnd` no snapshot): só a etiqueta
    // `impropria` vence a resposta das palavras («terminar a massagem do jeito que homem gosta»).
    const howToEndAsked = isHowToEndQuestion(turnText)
    const howToEndDefers =
      howToEndAsked &&
      deps.llmOutOfDo === true &&
      deps.intentLlmEnabled === true &&
      isPista('sensivel.como_terminar')
    if (howToEndAsked && !howToEndDefers) {
      decisionPoint = 'sensivel.como_terminar'
      await signalTyping()
      finishHandled(handleHowToEnd(handlerCtx))
      continue
    }
    // Triagem 07/12/2026: gravidez, diabetes, alergia e medicamento são pergunta de cuidado,
    // não urgência. Frase já aprovada de falta de detalhe + alerta, sem pausar e sem
    // «pronto-socorro». O modelo não responde o mérito clínico (DEC-046). Pedido de
    // pessoa, ofensa ou injeção forte continuam a ganhar.
    if (!wantsHumanPause(sensitiveHits) && isConditionCareQuestion(turnText)) {
      decisionPoint = 'sensivel.cuidado'
      finishHandled(
        await handleCatalogInfo(handlerCtx, catalogPlan(FAQ_MISSING_DETAIL_BODY, { missing: true }), { agendaCta: false }),
      )
      continue
    }
    // Sintoma agudo (intensidade ou depois do procedimento): linha de segurança e oferta
    // de equipe, sem pausar — o turno seguinte ainda pode marcar.
    if (!wantsHumanPause(sensitiveHits) && isAcuteSymptomReport(turnText)) {
      decisionPoint = 'sensivel.sintoma'
      await signalTyping()
      const notice = replyAcuteSymptomNotice(
        db,
        tenantId,
        {
          conversationId: job.conversationId,
          clientRequestId: `ai-symptom:${job.messageId}`,
        },
        clock,
      )
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({
        ...job,
        status: 'skipped',
        suggestion: null,
        reason: 'health_safety_notice',
        replyOutbox: notice.outbox,
      })
      continue
    }
    // P24: piada e conversa fiada redirecionam; não pausam. Injeção forte continua handoff.
    if (isOffTopicSmallTalk(turnText) && !wantsHumanPause(sensitiveHits)) {
      decisionPoint = 'sensivel.conversa_fiada'
      finishHandled(await handleSmallTalk(handlerCtx))
      continue
    }
    // DEC-202 / P3 (Proposto): a ordem de decisão vive em `classifyTurn` (classify-turn.ts, TURN_ORDER).
    // Cumprimento, remarcar e cancelar próprios vêm antes do handoff léxico (P24).
    const lexicalClass = classifyTurn({
      text: turnText,
      services: turn.catalog.services,
      hasUpcoming,
      handoffReason: () => handoffVerdict(db, tenantId, turnText, clock, turn),
      isFarewell: () => farewellTurn,
    })
    // ADR-0019 (DEC-243): uma regra marcada como pista em `decision-points.ts` não decide quando há
    // classificador (Worker, `intentLlmEnabled`): o turno segue para ele sem passar pelo catálogo.
    // Sem classificador a regra decide como antes — é o caminho seguro até haver quem decida.
    const classifierDecides = deps.llmOutOfDo === true && deps.intentLlmEnabled === true
    const turnPoint = turnDecisionPoint(lexicalClass, turnText, {
      desistWithUpcoming: hasUpcoming && hasSoftDeclineRequest(sensitiveHits) && !isTerminarCommand(turnText),
    })
    const deferTurn = (classifierDecides && turnPoint !== null && isPista(turnPoint)) || howToEndDefers
    if (deferTurn) decisionPoint = `modelo←${howToEndDefers ? 'sensivel.como_terminar' : turnPoint}`
    // ADR-0019 §3.2: pausa por pista cede ao classificador, mas o candidato a pausa viaja com o
    // turno: só a etiqueta `humano` o confirma, e qualquer falha do caminho (teto, fila, classificador)
    // pausa, como antes (falha segura).
    const pauseCandidate: PauseCandidate | null =
      deferTurn && lexicalClass.kind === 'handoff'
        ? { reason: (lexicalClass.reason as HandoffVerdict).reason, cause: (lexicalClass.reason as HandoffVerdict).cause }
        : null
    const turnClass: typeof lexicalClass = deferTurn ? { kind: 'info' } : lexicalClass
  {
    const earlyRoute = turnClass.kind === 'link_early' ? turnClass.route : null
    if (earlyRoute) {
      decisionPoint = turnPoint ?? decisionPoint
      const greeting = earlyRoute.purpose === 'home'
      const hubBody = greeting
        ? hubOpeningBody(deps.clinicName, clinicTodayOpenState(db, tenantId, clock))
        : undefined
      const bodyOverride = hubBody
        ? deps.autoBookPaused === true
          ? hubBody
          : clientWebOfferBody(hubBody)
        : undefined
      await sendWebRoute(
        earlyRoute,
        greeting ? 'hub_opening' : `web_${earlyRoute.purpose}_link`,
        bodyOverride,
      )
      continue
    }
  }
    if (turnClass.kind === 'handoff') {
      const reason = (turnClass.reason as HandoffVerdict).reason
      decisionPoint = turnPoint ?? decisionPoint
      await signalTyping()
      // Pedido de equipe por texto: sugere o botão (não pausa). Stop (DEC-114) já saiu acima.
      // O toque em «Falar com a equipe» é que pausa (DEC-083) ou regista fora do horário (DEC-155).
      if (reason === 'customer_requested') {
        finishHandled(handleTeamOffer(handlerCtx))
        continue
      }
      const handoff = notifyHumanHandoff(
        db,
        tenantId,
        {
          conversationId: job.conversationId,
          reason,
          clientRequestId: `ai-handoff:${job.messageId}`,
          inboundText: turnText,
        },
        clock,
      )
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({
        ...job,
        status: 'skipped',
        suggestion: null,
        reason: 'human_handoff',
        replyOutbox: handoff.outbox,
      })
      continue
    }
    // «Terminar» e desistências educadas (DEC-147/152) fecham com a despedida; o agradecimento depois
    // de um agendamento também.
    if (turnClass.kind === 'farewell') {
      decisionPoint = turnPoint ?? decisionPoint
      finishHandled(await handleFarewell(handlerCtx))
      continue
    }
    // TRE-74 / DEC-202: «meus agendamentos» → link da página (purpose home), sem lista em texto
    // e sem handoff. Remarcar/cancelar na página; o chat só encaminha.
    if (turnClass.kind === 'my_appointments') {
      decisionPoint = turnPoint ?? decisionPoint
      await sendWebRoute(
        { purpose: 'home', serviceId: null, noUpcoming: !hasUpcoming },
        'hub_meus',
        clientWebMyAppointmentsBody(hasUpcoming),
      )
      continue
    }
    // DEC-142 / DEC-202: «quais serviços?» é informação: lista em texto, sem estado nem botões de escolha.
    // Antes do encaminhamento para o link, para «ver os serviços» não virar pedido de marcar.
    if (turnClass.kind === 'catalog_list') {
      decisionPoint = turnPoint ?? decisionPoint
      await signalTyping()
      finishHandled(await handleCatalogList(handlerCtx, turnClass.text))
      continue
    }
    // DEC-202: pedido de marcar ou de vaga → link (depois de «meus agendamentos» e handoff).
    {
      const route = turnClass.kind === 'link_route' ? turnClass.route : null
      if (route) {
        decisionPoint = turnPoint ?? decisionPoint
        finishHandled(await handleLinkRoute(handlerCtx, route))
        continue
      }
    }
    // Informação: horário, endereço, preço, duração, quem faz, FAQ (DEC-104). Marcar já saiu acima.
    const catalogText = deferTurn
      ? null
      : catalogReplyPlan(db, tenantId, turnText, clock, {
          conversationId: job.conversationId,
          turn,
          onExit: (exit, deferred) => {
            decisionPoint = deferred ? `modelo←catalogo.${exit}` : `catalogo.${exit}`
          },
          deferExit: (exit) => classifierDecides && isPista(`catalogo.${exit}`),
        })
    // DEC-296 (Paulo, 13/12/2026, opção (c)): sem classificador, a FAQ casada por palavras não
    // responde sozinha ao turno inteiro. Vai ao redator como facto pelo caminho da DEC-294(1) (como
    // se a etiqueta fosse `faq_clinic`): `resposta` manda a entrada publicada, `parcial` a entrada e
    // a frase da parte em falta, `nao_sei` a frase de falta; os dois últimos abrem o alerta, sem
    // pausar. Sem fila ou com o teto diário atingido, não há modelo: a entrada sai como antes. Com o
    // enquadramento da DEC-295 ligado (`FAQ_FRAMING_ENABLED`, só staging), ele vem primeiro.
    const faqForRedactor =
      catalogText &&
      catalogText.exit === 'faq_clinica' &&
      catalogText.redactorFactWhole === true &&
      catalogText.redactorFact &&
      deps.llmOutOfDo === true &&
      !classifierDecides &&
      // Onde o enquadramento da DEC-295 está ligado, ele ganha, como no handler da etiqueta.
      deps.faqFramingEnabled !== true &&
      !getAiDailyUsage(db, tenantId, clock).capReached
        ? catalogText.redactorFact
        : null
    if (faqForRedactor) decisionPoint = 'modelo←catalogo.faq_clinica'
    // P6, botões e CTA da resposta de catálogo: `handleCatalogInfo` (turn-handlers.ts).
    if (catalogText && !faqForRedactor) {
      // DEC-295 (opção A): uma entrada da FAQ da clínica vai ao Worker, onde o modelo escolhe as
      // unidades que respondem e escreve a abertura; o DO escreve a resposta. Sem fila, com o teto
      // diário atingido ou se o envio à fila falhar, sai a entrada inteira, como no modo A.
      const framing =
        deps.faqFramingEnabled === true &&
        deps.llmOutOfDo === true &&
        deps.enqueueLlmJob &&
        !getAiDailyUsage(db, tenantId, clock).capReached
          ? faqFramingJobFor(catalogText, true)
          : null
      if (framing && deps.enqueueLlmJob) {
        db.run(
          `UPDATE ai_autodraft_jobs SET state = 'generating', updated_at = ?
           WHERE tenant_id = ? AND conversation_id = ? AND message_id = ?`,
          now,
          tenantId,
          job.conversationId,
          job.messageId,
        )
        await signalTyping()
        await opts.onStart?.(job)
        // Só a pergunta e a entrada: o enquadramento não recebe o contexto da clínica (DEC-120).
        const snapshot: RedactSnapshot = {
          purpose: 'redact',
          conversationId: job.conversationId,
          messageId: job.messageId,
          question: turnText,
          frameVersion: frameVersionOf(db, tenantId, job.conversationId),
          context: null,
          faqFraming: framing,
        }
        const created = createLlmJob(
          db,
          tenantId,
          {
            conversationId: job.conversationId,
            messageId: job.messageId,
            purpose: 'redact',
            frameVersion: snapshot.frameVersion,
            snapshot,
          },
          clock,
        )
        try {
          await deps.enqueueLlmJob(created.queueMessage)
          record({
            ...job,
            status: 'awaiting_llm',
            suggestion: null,
            reason: 'faq_framing',
            llmQueueMessage: created.queueMessage,
          })
          continue
        } catch (err) {
          console.warn(
            JSON.stringify({
              level: 'warn',
              event: 'llm.enqueue_failed',
              tenantId,
              purpose: 'faq_framing',
              error: err instanceof Error ? err.message : 'unknown',
            }),
          )
          markLlmJobFailed(db, tenantId, { jobId: created.job.id, errorCode: 'llm_enqueue_failed' }, clock)
        }
      }
      finishHandled(await handleCatalogInfo(handlerCtx, catalogText))
      continue
    }
    // A lista «Temos:» não grava estado (DEC-202). O turno seguinte que é só um nome
    // da lista — inteiro ou início único — resolve esse serviço. Início partilhado
    // pergunta qual, sem adivinhar. Sem isto, «limpeza de pele» e «Microagulhamento»
    // caíam no modelo («Não entendi») e, à segunda, no handoff (triagem 07/12/2026).
    if (!faqForRedactor) {
      const lastOutbound = [...turn.messages].reverse().find((message) => message.direction === 'outbound')
      if (isCatalogServiceListBody(lastOutbound?.body)) {
        const pick = pickServiceFromOfferedList(turn.catalog.services, turnText)
        if (pick.kind === 'one') {
          decisionPoint = 'catalogo.escolha_da_lista'
          await sendWebRoute(
            { purpose: 'agendar', serviceId: pick.service.id, noUpcoming: false },
            'web_agendar_link',
          )
          continue
        }
        if (pick.kind === 'many') {
          decisionPoint = 'catalogo.desambiguar_lista'
          finishHandled(
            await handleCatalogInfo(
              handlerCtx,
              catalogPlan(offeredServiceDisambiguation(pick.services.map((service) => service.name))),
              { agendaCta: false },
            ),
          )
          continue
        }
      }
    }
    if (getAiDailyUsage(db, tenantId, clock).capReached) {
      cancelAutoDraft(db, tenantId, job.conversationId)
      record({ ...job, status: 'cap_reached', suggestion: null })
      continue
    }
    // S7 (#178): quota por contato (só automações; a equipe continua a poder pedir sugestão).
    // #491: o extrator NÃO entra em autoDraftsPerContact — essa quota conta rascunhos
    // (`ai_suggestions` origin=auto), não chamadas internas de NLU. O custo do extrator
    // entra no teto diário da clínica (`ai_daily_usage`). Quando o turno gera sugestão
    // (determinística ou redator), a quota S7 continua a aplicar-se via a sugestão.
    const contactId = contactIdForConversation(db, tenantId, job.conversationId)
    if (deps.abuseLimits?.enabled && contactId) {
      const decision = checkAutomationQuota(db, deps.abuseLimits, { tenantId, contactId, effect: 'auto_draft' }, clock)
      if (!decision.allowed) {
        recordLimitReached(db, deps.abuseLimits, { tenantId, contactId, effect: 'auto_draft', decision }, clock)
        skip(`abuse_limit:${decision.limit}`)
        continue
      }
    }

    db.run(
      `UPDATE ai_autodraft_jobs SET state = 'generating', updated_at = ?
       WHERE tenant_id = ? AND conversation_id = ? AND message_id = ?`,
      now,
      tenantId,
      job.conversationId,
      job.messageId,
    )
    // DEC-136: typing cedo — o LLM/extrator pode demorar; a resposta (ou DEC-107) sai depois.
    await signalTyping()
    await opts.onStart?.(job)

    // DEC-202: sem funil. Pergunta aberta fora do catálogo → redator de exceção (DEC-104), com
    // validador; falha → frase DEC-107 e alerta, sem pausar a IA.
    let suggestion: AiSuggestionRow | null = null
    // DEC-239: `tipo` fechado do redator; decide o botão e o alerta no envio.
    let redactorKind: ReplyKind = 'resposta'
    let redactorWritten: { map: boolean } | undefined
    let modelCalled = false
    let modelCalls = 0
    const liveTurn = turn
    const needsOpenReply = true
    if (needsOpenReply) {
      if (getAiDailyUsage(db, tenantId, clock).capReached) {
        cancelAutoDraft(db, tenantId, job.conversationId)
        // DEC-300: sem classificador neste turno, «como termino?» recebe a resposta das palavras.
        if (howToEndDefers) {
          decisionPoint = 'sensivel.como_terminar'
          finishHandled(handleHowToEnd(handlerCtx))
          continue
        }
        // Sem classificador neste turno (teto diário): a pausa que as palavras sugeriram mantém-se.
        if (pauseCandidate) {
          const paused = confirmPauseCandidate(
            db,
            tenantId,
            { conversationId: job.conversationId, messageId: job.messageId, candidate: pauseCandidate, inboundText: turnText },
            clock,
          )
          record({ ...job, status: 'skipped', suggestion: null, reason: 'human_handoff', replyOutbox: paused.outbox })
          continue
        }
        record({ ...job, status: 'cap_reached', suggestion: null })
        continue
      }
      if (deps.llmOutOfDo) {
        const built = await buildRedactSnapshot(db, caller, clock, deps, {
          conversationId: job.conversationId,
          messageId: job.messageId,
          question: liveTurn.turnText,
          turn: liveTurn,
          classify: deps.intentLlmEnabled === true || deps.intentLlmShadow === true,
          classifyShadow: deps.intentLlmShadow === true && deps.intentLlmEnabled !== true,
          ...(pauseCandidate ? { pauseCandidate } : {}),
          ...(howToEndDefers ? { howToEnd: true } : {}),
          ...(faqForRedactor ? { computedFacts: faqForRedactor } : {}),
        })
        // DEC-296: o resultado volta pelo handler da etiqueta `faq_clinic` (`answerFromRedactorVerdict`).
        const snapshot = faqForRedactor
          ? { ...built, computedFactsWhole: true, openAfterLabel: 'faq_clinic' }
          : built
        const created = createLlmJob(
          db,
          tenantId,
          {
            conversationId: job.conversationId,
            messageId: job.messageId,
            purpose: 'redact',
            frameVersion: snapshot.frameVersion,
            snapshot,
          },
          clock,
        )
        if (deps.enqueueLlmJob) {
          try {
            await deps.enqueueLlmJob(created.queueMessage)
          } catch (err) {
            console.warn(
              JSON.stringify({
                level: 'warn',
                event: 'llm.enqueue_failed',
                tenantId,
                purpose: 'redact',
                error: err instanceof Error ? err.message : 'unknown',
              }),
            )
            if (faqForRedactor && catalogText) {
              // DEC-296: fila indisponível, sem redator: a entrada publicada sai como antes.
              decisionPoint = 'catalogo.faq_clinica'
              finishHandled(await handleCatalogInfo(handlerCtx, catalogText))
              continue
            }
            if (howToEndDefers) {
              // DEC-300: fila indisponível, sem classificador: a resposta das palavras.
              decisionPoint = 'sensivel.como_terminar'
              finishHandled(handleHowToEnd(handlerCtx))
              continue
            }
            if (pauseCandidate) {
              // Fila indisponível: sem classificador, a pausa por palavras mantém-se (falha segura).
              const paused = confirmPauseCandidate(
                db,
                tenantId,
                { conversationId: job.conversationId, messageId: job.messageId, candidate: pauseCandidate, inboundText: turnText },
                clock,
              )
              cancelAutoDraft(db, tenantId, job.conversationId)
              record({ ...job, status: 'skipped', suggestion: null, reason: 'human_handoff', replyOutbox: paused.outbox })
              continue
            }
            const fb = notifyModelFallback(
              db,
              tenantId,
              { conversationId: job.conversationId, messageId: job.messageId },
              clock,
            )
            cancelAutoDraft(db, tenantId, job.conversationId)
            record({
              ...job,
              status: 'failed',
              suggestion: null,
              reason: 'llm_enqueue_failed',
              replyOutbox: fb.outbox,
            })
            continue
          }
        }
        record({
          ...job,
          status: 'awaiting_llm',
          suggestion: null,
          reason: 'redact',
          llmQueueMessage: created.queueMessage,
        })
        continue
      }
      try {
        const exception = await generateExceptionReply(db, caller, clock, deps, {
          conversationId: job.conversationId,
          question: liveTurn.turnText,
          turn: liveTurn,
          messageId: job.messageId,
        })
        modelCalled = true
        if (exception.modelCalled) {
          modelCalls += 1
          // #491: redator de exceção também conta no teto (extrator + redator).
          recordModelCallTowardDailyCap(db, tenantId, clock)
        }
        if (exception.ok && exception.text.trim()) {
          redactorKind = exception.kind ?? 'resposta'
          redactorWritten = exception.written
          suggestion = insertSuggestion(db, {
            tenantId,
            conversationId: job.conversationId,
            kind: 'reply',
            status: 'pending',
            provider: deps.mode,
            model: exception.model ?? 'none',
            suggestedText: exception.text,
            internalNotes: exception.notes,
            warningCodes: [],
            warningLabels: [],
            sourceRefs: [],
            requestMeta: {
              latencyMs: exception.latencyMs ?? 0,
              inputTokens: exception.inputTokens,
              outputTokens: exception.outputTokens,
              messageCount: liveTurn.messages.length,
              mode: deps.mode,
            },
            errorCode: null,
            requestedByClerkUserId: AUTODRAFT_ACTOR_ID,
            requestedByDisplayName: 'Rascunho automático',
            parentSuggestionId: null,
            replyToMessageId: job.messageId,
            origin: 'auto',
            createdAt: clock.nowMs(),
          })
        } else {
          // DEC-104 + DEC-107 (#489): frase de fallback e alerta alter_awaiting_team,
          // sem pausar a IA. Pausa completa fica para DEC-083.
          suggestion = insertSuggestion(db, {
            tenantId,
            conversationId: job.conversationId,
            kind: 'reply',
            status: 'failed',
            provider: deps.mode,
            model: exception.model ?? 'none',
            suggestedText: '',
            internalNotes: exception.rejection ?? '',
            warningCodes: ['output_rejected'],
            warningLabels: ['Saída rejeitada'],
            sourceRefs: [],
            requestMeta: {
              latencyMs: exception.latencyMs ?? 0,
              inputTokens: exception.inputTokens,
              outputTokens: exception.outputTokens,
              messageCount: liveTurn.messages.length,
              mode: deps.mode,
            },
            errorCode: 'invalid_response',
            requestedByClerkUserId: AUTODRAFT_ACTOR_ID,
            requestedByDisplayName: 'Rascunho automático',
            parentSuggestionId: null,
            replyToMessageId: job.messageId,
            origin: 'auto',
            createdAt: clock.nowMs(),
          })
        }
      } catch (err) {
        const code = err instanceof ClinicError ? err.code : 'autodraft_error'
        if (code === 'ai_daily_cap_reached' || code === 'ai_not_enabled') {
          cancelAutoDraft(db, tenantId, job.conversationId)
          record({
            ...job,
            status: code === 'ai_daily_cap_reached' ? 'cap_reached' : 'failed',
            suggestion: null,
            reason: code,
          })
          continue
        }
        modelCalled = true
        suggestion = insertSuggestion(db, {
          tenantId,
          conversationId: job.conversationId,
          kind: 'reply',
          status: 'failed',
          provider: 'none',
          model: 'none',
          suggestedText: '',
          internalNotes: '',
          warningCodes: [],
          warningLabels: [],
          sourceRefs: [],
          requestMeta: {
            latencyMs: 0,
            inputTokens: null,
            outputTokens: null,
            messageCount: 0,
            mode: deps.mode,
          },
          errorCode: code,
          requestedByClerkUserId: AUTODRAFT_ACTOR_ID,
          requestedByDisplayName: 'Rascunho automático',
          parentSuggestionId: null,
          replyToMessageId: null,
          origin: 'auto',
          createdAt: clock.nowMs(),
        })
      }
    }

    // Chegou outra mensagem durante a decisão/geração → descarta este; o job novo segue.
    const current = getAutoDraftJob(db, tenantId, job.conversationId)
    if (current && current.messageId !== job.messageId) {
      if (suggestion) markSuggestionSuperseded(db, tenantId, suggestion.id, clock.nowMs())
      record({
        ...job,
        status: 'superseded',
        suggestion: suggestion ? getSuggestion(db, tenantId, suggestion.id) : null,
      })
      continue
    }
    cancelAutoDraft(db, tenantId, job.conversationId)

    let replyOutbox: OutboxRow[] | undefined
    const draftText = suggestion?.suggestedText.trim() ?? ''
    const injectionSuspected =
      Boolean(suggestion?.warningCodes.includes('injection_suspected')) &&
      detectStrongInjectionSignals(turnText)
    if (injectionSuspected && suggestion) {
      const handoff = notifyHumanHandoff(
        db,
        tenantId,
        {
          conversationId: job.conversationId,
          reason: 'off_purpose',
          clientRequestId: `ai-handoff:${suggestion.id}`,
        },
        clock,
      )
      replyOutbox = handoff.outbox
    } else if (suggestion?.status === 'pending' && draftText) {
      try {
        // Race S5: Agendado/`Posso ajudar` podem ter saído durante o redator.
        if (lastMessageDirection(db, tenantId, job.conversationId) !== 'inbound') {
          markSuggestionSuperseded(db, tenantId, suggestion.id, clock.nowMs())
          record({
            ...job,
            status: 'skipped',
            suggestion: getSuggestion(db, tenantId, suggestion.id),
            reason: 'already_answered',
          })
          continue
        }
        // DEC-239: o `tipo` fechado decide o botão e o alerta; nada lê a prosa do modelo.
        const sent = await sendRedactorReply(db, caller, clock, deps, {
          conversationId: job.conversationId,
          messageId: job.messageId,
          suggestionId: suggestion.id,
          text: draftText,
          kind: redactorKind,
          turnText,
          ...(redactorWritten ? { written: redactorWritten } : {}),
        })
        const body = sent.body
        replyOutbox = [...(replyOutbox ?? []), ...sent.outbox]
        void auditOutboundForFalseConfirmation(
          db,
          getConversationQualityCentralDb(),
          {
            tenantId,
            conversationId: job.conversationId,
            messageId: job.messageId,
            body,
          },
          clock,
        )
        suggestion = getSuggestion(db, tenantId, suggestion.id) ?? suggestion
      } catch (err) {
        if (!(err instanceof ClinicError)) throw err
      }
    }
    let hasOutbound = Boolean(replyOutbox && replyOutbox.length > 0)
    let fallbackSent = false
    if (!injectionSuspected && !hasOutbound) {
      // DEC-107 (#489): falha do redator / modelo → frase fixa + alerta, IA activa.
      const fallback = notifyModelFallback(
        db,
        tenantId,
        { conversationId: job.conversationId, messageId: job.messageId },
        clock,
      )
      replyOutbox = fallback.outbox
      fallbackSent = fallback.sent || fallback.already
      hasOutbound = Boolean(replyOutbox && replyOutbox.length > 0)
    }
    record(
      {
        ...job,
        status: suggestion?.status === 'failed' ? 'failed' : 'ready',
        suggestion,
        replyOutbox,
      },
      {
        modelCalled,
        modelCalls,
        textDiscarded: modelCalled && suggestion?.status === 'failed',
        fallbackSent,
        decisionMs: Math.max(0, clock.nowMs() - jobStarted),
      },
    )
  }
  return out
}
