import { WHATSAPP_CHANNEL_ID } from '../clinic/whatsapp/channel-id'
import { formatBookedWhenAt } from '../clinic/scheduling/format-booked-when'
import {
  loadAppointmentNotice,
  parseNoticeButtonId,
  staffNoticeOp,
  type StaffNoticeInput,
} from '../clinic/scheduling/appointment-notice'
import type { ContactDirectoryFilter } from '../clinic/inbox'
import { countUnreadConversations, getConversation, touchConversationMessage } from '../clinic/inbox/conversations'
import { appointmentPushKindFor } from '../push/appointment-change'
import type { AppointmentPushKind } from '../push/send'
import { isHumanAttendedConversation } from '../push/human-attended'
import { insertMessage } from '../clinic/inbox/messages'
import { insertOutboxEvent } from '../clinic/outbox'
import {
  PROPOSAL_SEND_ACTOR,
  PROPOSAL_SEND_ACTOR_DISPLAY,
} from '../clinic/constants'
import { isDevelopmentEnv } from '../security/env-gate'
import { clinicDurableObjectName, isDemoTenantId, seedDemoClinicOp } from '../clinic/demo'
import { parseServiceComboInputs } from '../clinic/config/combo-input'
import { shedDueAlarmBacklog } from './clinic-do-alarm-shed'
import { usageMonthWindows, type MonthlyMessageCount } from '../ops/usage-months'
import { monthlyVolume } from '../clinic/usage/monthly-volume'
import { labMaxTurnsDaily } from '../lab/gate'
import { labApplyInput } from '../lab/channel'
import { assertLabResetEnvironment, assertLabResetTenant } from '../lab/reset-guards'
import {
  collectLabTurnAfterLlm,
  labDay,
  readLabState,
  runLabTurn,
  type LabStateResult,
  type LabTurnCursor,
  type LabTurnInput,
  type LabTurnResult,
} from '../lab/turn'
import type { ProposalButtonClickInput } from '../clinic/proposals'
import { DurableObject } from 'cloudflare:workers'
import {
  claimOutboundSendOp,
  releaseOutboundSendOp,
  deferOutboundSendOp,
  sweepStuckOutboundOp,
  OUTBOUND_CLAIM_STALE_MS,
  OUTBOUND_INLINE_FALLBACK_DELAY_S,
  OUTBOUND_PENDING_STALE_MS,
  isChannelSendType,
  type ClaimOutboundSendResult,
} from '../clinic/inbox/dispatch'
import type { ClinicOutboxQueueMessage } from '../whatsapp/queue-types'
import { resolveMetaSendMode } from '../whatsapp/meta'
import { llmOutOfDoEnabled } from '../clinic/ai/llm-out-of-do'
import {
  claimLlmJobForTenant,
  applyClosedIntentOp,
  applyLlmResultOp,
  failLlmJobOp,
  failFaqFramingJobOp,
  type ApplyLlmResultInput,
  type FailLlmJobInput,
} from '../clinic/ai/llm-apply'
import type { LlmQueueMessage } from '../clinic/ai/llm-queue-types'
import {
  acknowledgeOutboxResult,
  assertClinicTenantId,
  assertSyntheticTenantId,
  bindOrAssertTenant,
  clinicAi,
  clinicAttachments,
  clinicConfig,
  clinicInbox,
  clinicPipeline,
  clinicHome,
  clinicPix,
  clinicProposals,
  clinicRetention,
  clinicScheduling,
  clinicWhatsapp,
  fromDurableObjectSql,
  getBoundTenant,
  ingestContactMessage,
  listContacts,
  listPendingOutbox,
  publishPendingEffects,
  runClinicMigrations,
  TenantMismatchError,
  ValidationError,
  type ClinicCaller,
  type ClinicDb,
  type ConsumerResult,
  type EventEnvelope,
  type IngestContactMessageInput,
  type OutboxRow,
  workerCaller,
  writeOperationalAudit,
} from '../clinic'
import type {
  AssignConversationInput,
  BlockContactInput,
  CloseConversationInput,
  ListConversationsInput,
  MarkReadInput,
  SendOutboundInput,
  UnblockContactInput,
} from '../clinic/inbox'
import type {
  CreatePendingAttachmentInput,
  LinkAttachmentToMessageInput,
  MarkAttachmentFailedInput,
  MarkAttachmentReadyInput,
} from '../clinic/attachments'
import type {
  LinkAppointmentInput,
  ListOpportunitiesInput,
  MoveStageInput,
  ReopenOpportunityInput,
} from '../clinic/pipeline'
import type {
  CreateBlockInput,
  SetDateHoursInput,
  SetWeeklyWindowsInput,
  UpsertResourceInput,
  ServiceComboInput,
  ServiceZoneInput,
  UpsertServiceInput,
} from '../clinic/config'
import type {
  AgendaViewInput,
  AvailabilityQueryInput,
  CancelAppointmentInput,
  CheckSlotInput,
  ConfirmAppointmentInput,
  CreateHoldInput,
  HoldPreviewInput,
  ListHoldsInput,
  RescheduleAppointmentInput,
} from '../clinic/scheduling'
import type {
  CancelPaidWithSignalInput,
  CancelUnpaidChargeInput,
  ConfirmWithoutSignalInput,
  ConnectPixInput,
  CreateSignalChargeInput,
  PixConnectDeps,
  ProcessPixLifecycleInput,
  ProcessPixPaymentInput,
  RecordChargeInput,
  RequestRefundInput,
  ResolveAlertAltSlotInput,
  ResolveAlertRefundInput,
  UpdateSignalSettingsInput,
} from '../clinic/pix'
import type { PixProviderAdapter } from '../pix'
import { pixSealKeys } from '../security/sealed-secret'
import type {
  AiAssistRpcDeps,
} from '../clinic/ai'
import {
  HUMAN_HANDOFF_BUTTON_ID,
  isHumanTeamOfferAllowed,
  nextHandoffTimeoutAt,
  notifyHumanHandoff,
  replyAfterHoursHumanRequest,
  resumeAiAfterClientWebSuccess,
  sweepDueHandoffTimeouts,
} from '../clinic/ai/human-handoff'
import { parseLegacyFunnelButton } from '../clientweb/legacy-buttons'
import { loadUpcomingAppointments } from '../clinic/ai/upcoming'
import type { OutboundLink } from '../clinic/channel/intent'
import { readClientWebState, sessionOwnsConversation, type ClientWebClinicState } from '../clientweb/state'
import {
  CLIENT_WEB_BOOK_BODY,
  CLIENT_WEB_CTA_MINIMAL_BODY,
  clientWebAbrirAgendaLinkPurpose,
  clientWebOfferLink,
  clientWebRouteBody,
  clientWebUrl,
  isHttpsBase,
  parseOpenAgendaReplyButton,
  type PrepareClientWebOffer,
} from '../clientweb/offer'
import {
  LOCATION_MAP_CTA_BODY,
  locationMapLink,
  parseOpenMapReplyButton,
} from '../clinic/ai/location-map-offer'
import { resolveClientWebLinkPreset } from '../clientweb/link-preset'
import { issueClientWebLink } from '../clientweb/links'
import {
  appendWebCancelChatEffects,
  cancelFromWeb,
  listRescheduleSlots,
  pickRescheduleSlots,
  planWebReschedule,
  rescheduleAlreadyAt,
  WEB_CANCEL_ACTOR,
  type RescheduleSlotsResult,
  type WebCancelResult,
} from '../clientweb/manage'
import { pickClientWebSlots, type ClientWebPickResult, type ClientWebWhen } from '../clientweb/pick'
import { openBookRequest, openCancelRequest, withdrawRequest } from '../clientweb/requests'
import {
  bookRequestFromWebInput,
  findRecentWebBooking,
  listClientWebSlots,
  planWebProposal,
  readClientWebCatalog,
  type ClientWebBookResult,
  type ClientWebCatalog,
  type ClientWebSlotsResult,
} from '../clientweb/booking'
import {
  clearBookingFrame,
  saveBookingFrame,
} from '../clinic/ai/schedule-session'
import { cancelAutoDraft } from '../clinic/ai/autodraft'
import {
  handleIdleButtonClick,
  nextIdleDueAt,
  sweepDueIdleConversations,
} from '../clinic/followup/idle'
import { handleReviewFlagAckButtonClick } from '../clinic/followup/review-ack'
import { nextOpenAppointmentEndAt, sweepEndedAppointments } from '../clinic/pipeline/appointment-stage'
import {
  PRESENCE_CHANGE_BODY,
  getPresenceSettingsOp,
  handlePresenceButtonClick,
  nextPresenceWakeAt,
  setPresenceByTeamOp,
  sweepPresence,
  syncPresencePlans,
  updatePresenceSettingsOp,
  type TeamPresenceInput,
  type UpdatePresenceSettingsInput,
} from '../clinic/followup/presence'
import {
  answerClientFeedback,
  offerClientFeedback,
  readClientFeedbackOverviewOp,
  updateClientFeedbackSettingsOp,
  type AnswerClientFeedbackResult,
  type ClientFeedbackOverview,
  type ClientFeedbackSettings,
  type OfferClientFeedbackResult,
} from '../clinic/feedback/client-feedback'
import {
  handlePostBookingButtonClick,
  handlePriceFollowupButtonClick,
  parsePostBookingButtonId,
} from '../clinic/followup/post-booking'
import { systemClock, type Clock } from '../db/clock'
import {
  DoInvocationTimer,
  canSkipAlarmSchedule,
  logDoStepTiming,
  planAlarmAfterHandoffCleared,
  syncDoStorage,
} from './clinic-do-timing'
import type { SqlInvocationStats } from '../clinic'
import { fromD1 } from '../db/admin/async-store'
import { D1AiUsageRecorder } from '../ai/usage-store'
import { aiGateFor, type AiGate } from '../ai/switch'
import type { AiUsageSink } from '../ai/usage-meter'
import { setConversationQualityCentralDb } from '../conversation-metrics/hook'
import {
  appendRealtimeEvent,
  closeAllSockets,
  closeUserSockets,
  closeSupportSessionSockets,
  createD1AccessAuthority,
  createMapAccessAuthority,
  deliverEventToSockets,
  fanoutLogEntry,
  denyUserAccess,
  encodeServerMessage,
  ensureRealtimeFence,
  getLastEventSeq,
  listRealtimeEventsAfter,
  parseClientMessage,
  activeViewerUserIds,
  setTenantSuspendedFence,
  WORKER_WS_ASSERTION,
  WS_INTERNAL_HEADERS,
  type AccessAuthority,
  type DeliveryResult,
  type DeliverySocket,
  type FenceSource,
  type RealtimeEventRow,
  type SocketAttachment,
} from '../realtime'
import {
  WS_TICKET_HEADER,
  issueWsTicket,
  redeemWsTicket,
  type WsTicketStorage,
} from '../realtime/ticket'
import { newId } from '../clinic/ids'
import { resolveBookingSignal } from '../clinic/pix/booking-signal'
import { callTeamFromWeb, signalTeamAlertDetail } from '../clientweb/team'
import type { WorkerBindings } from './bindings'
import {
  closedIntentLabel,
  isIntentLlmEnabled,
  isIntentLlmShadowEnabled,
} from '../ai/intent-classifier'
import { isFaqFramingEnabled } from '../clinic/ai/faq-framing'

type ClinicEnv = WorkerBindings

type WsUpgradeIdentity = {
  tenantId: string
  clerkUserId: string
  sessionId: string
  role: 'owner' | 'attendant' | 'professional'
  supportSessionId?: string
}

/**
 * Clinic Durable Object — um por clínica (DEC-038 / ADR-0012 / issues #20/#23).
 * SQLite + migrações + outbox + WebSockets hibernáveis com fence D1→DO.
 */
export class ClinicDurableObject extends DurableObject<ClinicEnv> {
  #db: ClinicDb
  #clock: Clock = systemClock
  #ready = false
  /** Override de authority para testes determinísticos (cache positivo / falha). */
  #authorityOverride: AccessAuthority | null = null
  #sqlStats: SqlInvocationStats = { exec: 0, rowsWritten: 0 }
  /** Cache em memória para evitar `setAlarm` redundante. */
  #scheduledAlarmAt: number | null = null
  #currentTimer: DoInvocationTimer | null = null

  constructor(ctx: DurableObjectState, env: ClinicEnv) {
    super(ctx, env)
    this.#db = fromDurableObjectSql(
      this.ctx.storage as Parameters<typeof fromDurableObjectSql>[0],
      this.#sqlStats,
    )
    this.ctx.blockConcurrencyWhile(async () => {
      runClinicMigrations(this.#db, this.#clock)
      ensureRealtimeFence(this.#db, this.#clock)
      if (this.env.DB) {
        setConversationQualityCentralDb(fromD1(this.env.DB))
      }
      this.#reconcileTemplateCatalogOnWake()
      this.#ready = true
      // Auto-ping/pong sem acordar o DO (hibernação).
      try {
        this.ctx.setWebSocketAutoResponse(
          new WebSocketRequestResponsePair('ping', 'pong'),
        )
      } catch {
        /* runtime sem auto-response — ok */
      }
    })
  }

  /**
   * DEC-310: modo de envio do ambiente. Configuração live incompleta conta como Meta (nunca
   * se aprova um modelo por defeito); sem `META_MODE=live` é o catálogo sintético.
   */
  #templateMode(): clinicWhatsapp.WhatsappTemplateMode {
    try {
      return resolveMetaSendMode(this.env) === 'live' ? 'live' : 'synthetic'
    } catch {
      return 'live'
    }
  }

  /**
   * DEC-310: ao acordar, uma clínica com WhatsApp ligado tem o catálogo de acordo com o modo
   * (modelos novos do catálogo entram; fora do sintético, nada que não veio da Meta fica aprovado).
   */
  #reconcileTemplateCatalogOnWake(): void {
    try {
      const tenantId = getBoundTenant(this.#db)?.tenantId
      if (!tenantId) return
      if (clinicWhatsapp.getWhatsappChannel(this.#db, tenantId)?.status !== 'connected') return
      clinicWhatsapp.reconcileWhatsappTemplateCatalog(this.#db, tenantId, this.#templateMode(), this.#clock)
    } catch {
      /* fail-soft: o envio continua a recusar modelo não aprovado */
    }
  }

  #ensureReady(): void {
    if (!this.#ready) {
      runClinicMigrations(this.#db, this.#clock)
      ensureRealtimeFence(this.#db, this.#clock)
      this.#ready = true
    }
  }

  async #withRpc<T>(method: string, fn: (timer: DoInvocationTimer) => Promise<T>): Promise<T> {
    const timer = new DoInvocationTimer(method, this.#clock)
    this.#currentTimer = timer
    const sqlBefore = this.#sqlStats.exec
    const rowsBefore = this.#sqlStats.rowsWritten
    try {
      return await fn(timer)
    } finally {
      this.#currentTimer = null
      const storageSyncMs = await syncDoStorage(this.ctx.storage, this.#clock)
      timer.addPhase('storage_sync', storageSyncMs)
      const tenantId = getBoundTenant(this.#db)?.tenantId
      logDoStepTiming({
        method,
        tenantId,
        totalMs: timer.totalMs(this.#clock),
        handlerDelayMs: timer.handlerDelayMs(),
        phases: timer.phases,
        sqlExec: this.#sqlStats.exec - sqlBefore,
        sqlRowsWritten: this.#sqlStats.rowsWritten - rowsBefore,
        storageSyncMs,
      })
    }
  }

  /** Evita `#withRpc` aninhado (ex.: alarm → expireDuePixCharges). */
  static #invokeRpcTimed<T>(
    inst: ClinicDurableObject,
    method: string,
    run: () => Promise<T>,
  ): Promise<T> {
    if (inst.#currentTimer) return run()
    return inst.#withRpc(method, async (timer) => {
      inst.#ensureReady()
      timer.markHandlerEntry(inst.#clock)
      return run()
    })
  }

  static #installRpcTimingPatches(): void {
    const skip = new Set([
      'constructor',
      'alarm',
      'webSocketMessage',
      'webSocketClose',
      'webSocketError',
      'runAutoDrafts',
    ])
    const proto = ClinicDurableObject.prototype
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (skip.has(key)) continue
      const desc = Object.getOwnPropertyDescriptor(proto, key)
      const fn = desc?.value
      if (typeof fn !== 'function' || fn.constructor.name !== 'AsyncFunction') continue
      const original = fn as (...args: unknown[]) => Promise<unknown>
      const wrapped = function (this: ClinicDurableObject, ...args: unknown[]) {
        return ClinicDurableObject.#invokeRpcTimed(this, key, () => original.apply(this, args))
      }
      Object.defineProperty(proto, key, {
        value: wrapped,
        writable: true,
        configurable: true,
      })
    }
  }

  static {
    ClinicDurableObject.#installRpcTimingPatches()
  }

  #assertInstanceTenant(caller: ClinicCaller): string {
    const name = this.ctx.id.name
    if (!name) {
      throw new TenantMismatchError('DO sem nome estável (idFromName obrigatório)')
    }
    // Demo pode usar idFromName com sufixo de geração (`:do-vN`); o tenantId
    // lógico do caller continua sem sufixo.
    assertClinicTenantId(caller.tenantId, { allowSynthetic: isDevelopmentEnv(this.env) })
    if (name !== clinicDurableObjectName(caller.tenantId)) {
      throw new TenantMismatchError(
        `instância=${name} chamador=${caller.tenantId}`,
      )
    }
    return caller.tenantId
  }

  /** Demo DO nova / vazia: seed idempotente para o Lab não depender do ops seed. */
  #ensureDemoSeededForLab(caller: ClinicCaller): void {
    if (!isDemoTenantId(caller.tenantId)) return
    if (getBoundTenant(this.#db)) return
    seedDemoClinicOp(this.#db, caller, this.#clock, {
      ownerClerkUserId: 'lab:auto-seed',
      ownerDisplayName: 'Lab',
    })
  }

  #authority(): AccessAuthority {
    if (this.#authorityOverride) return this.#authorityOverride
    return createD1AccessAuthority(fromD1(this.env.DB))
  }

  /**
   * Único caminho de entrega de um evento aos sockets da clínica. Regista no log os sockets que
   * ficaram sem o evento (autoridade indisponível ou acesso revogado) e soma as contagens à
   * medição do passo, para se saber o que um deploy ou uma falha do D1 deixou por entregar.
   */
  async #deliver(evt: RealtimeEventRow): Promise<DeliveryResult> {
    const result = await deliverEventToSockets(
      this.#db,
      this.#asDeliverySockets(),
      evt,
      this.#authority(),
      this.#clock,
    )
    this.#currentTimer?.addPhase('fanout_delivered', result.delivered.length)
    this.#currentTimer?.addPhase('fanout_skipped_unavailable', result.skippedUnavailable.length)
    this.#currentTimer?.addPhase('fanout_revoked', result.revoked.length)
    const entry = fanoutLogEntry(evt, result)
    if (entry) console.log(JSON.stringify(entry))
    return result
  }

  #asDeliverySockets(): DeliverySocket[] {
    return this.ctx.getWebSockets().map((ws) => ({
      send: (data: string) => ws.send(data),
      close: (code?: number, reason?: string) => {
        try {
          ws.close(code, reason)
        } catch {
          /* ignore */
        }
      },
      deserializeAttachment: () => {
        try {
          return (ws.deserializeAttachment() as SocketAttachment | null) ?? null
        } catch {
          return null
        }
      },
    }))
  }

  /** Harness F0/F1 — isolamento por instância. */
  async ping(tenantId: string): Promise<{ ok: true; tenantId: string; value: string }> {
    if (!isDevelopmentEnv(this.env)) {
      throw new TenantMismatchError('harness indisponível fora de development')
    }
    this.#ensureReady()
    assertSyntheticTenantId(tenantId)
    const caller = workerCaller(tenantId)
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)

    const now = this.#clock.nowMs()
    this.#db.run(
      `INSERT INTO f0_probe (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      'last_ping',
      tenantId,
      now,
    )
    const row = this.#db.get<{ value: string }>(
      'SELECT value FROM f0_probe WHERE key = ?',
      'last_ping',
    )
    return { ok: true, tenantId, value: row!.value }
  }

  async getStatus(caller: ClinicCaller): Promise<{
    tenantId: string
    schemaReady: true
    pendingOutbox: number
    contactCount: number
    eventSeq: number
  }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    return {
      tenantId: meta.tenantId,
      schemaReady: true,
      pendingOutbox: listPendingOutbox(this.#db, meta.tenantId).length,
      contactCount: listContacts(this.#db, meta.tenantId).length,
      eventSeq: getLastEventSeq(this.#db),
    }
  }

  /**
   * Snapshot operacional (#44) — contagens técnicas sem PII / corpos.
   * Usado por harness de carga, alertas e ensaio de recuperação.
   */
  async getOpsSnapshot(caller: ClinicCaller): Promise<{
    tenantId: string
    schemaVersion: number | null
    schemaReady: boolean
    pendingOutbox: number
    failedOutbox: number
    uncertainOutbound: number
    contactCount: number
    messageCount: number
    appointmentCount: number
    attachmentMetaCount: number
    /** DEC-188: jobs de IA abertos (queued/claimed) e falhados na última hora — só contagens. */
    llmJobsOpen: number
    llmJobsFailed1h: number
    /** DEC-269 (passo 6): mensagens do mês corrente e do anterior, divisor do rateio da infra. */
    messagesByMonth: MonthlyMessageCount[]
    eventSeq: number
  }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    const schema = this.#db.get<{ version: number; status: string }>(
      'SELECT version, status FROM clinic_schema_state WHERE id = 1',
    )
    const failedOutbox =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbox_events
         WHERE tenant_id = ? AND processing_state = 'failed'`,
        meta.tenantId,
      )?.n ?? 0
    const uncertainOutbound =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbound_messages
         WHERE tenant_id = ? AND delivery_state = 'unknown'`,
        meta.tenantId,
      )?.n ?? 0
    const messageCount =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM messages WHERE tenant_id = ?`,
        meta.tenantId,
      )?.n ?? 0
    const appointmentCount =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ?`,
        meta.tenantId,
      )?.n ?? 0
    const attachmentMetaCount =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM attachments WHERE tenant_id = ?`,
        meta.tenantId,
      )?.n ?? 0
    const llmJobsOpen =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM llm_jobs
         WHERE tenant_id = ? AND state IN ('queued', 'claimed')`,
        meta.tenantId,
      )?.n ?? 0
    const llmJobsFailed1h =
      this.#db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM llm_jobs
         WHERE tenant_id = ? AND state = 'failed' AND updated_at >= ?`,
        meta.tenantId,
        this.#clock.nowMs() - 60 * 60 * 1000,
      )?.n ?? 0
    const messagesByMonth = monthlyVolume(this.#db, meta.tenantId, usageMonthWindows(this.#clock.nowMs()))
    return {
      tenantId: meta.tenantId,
      schemaVersion: schema?.version ?? null,
      schemaReady: schema?.status === 'ready',
      pendingOutbox: listPendingOutbox(this.#db, meta.tenantId).length,
      failedOutbox,
      uncertainOutbound,
      contactCount: listContacts(this.#db, meta.tenantId).length,
      messageCount,
      appointmentCount,
      attachmentMetaCount,
      llmJobsOpen,
      llmJobsFailed1h,
      messagesByMonth,
      eventSeq: getLastEventSeq(this.#db),
    }
  }

  async listEventsAfter(
    caller: ClinicCaller,
    afterSeq: number,
  ): Promise<{
    eventSeq: number
    events: Array<{
      seq: number
      tenantId: string
      eventId: string
      type: string
      entityType: string
      entityId: string
      payload: Record<string, unknown>
      occurredAt: number
    }>
  }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    return {
      eventSeq: getLastEventSeq(this.#db),
      events: listRealtimeEventsAfter(this.#db, meta.tenantId, afterSeq),
    }
  }

  /**
   * Bilhete curto de uso único para o upgrade WS do browser (sem headers).
   * Chamado só pelo Worker depois de autenticar Clerk + membership D1.
   */
  async issueWsTicket(
    caller: ClinicCaller,
    identity: { clerkUserId: string; sessionId: string; role: 'owner' | 'attendant' | 'professional'; supportSessionId?: string },
  ): Promise<{ ticket: string; expiresAt: number }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return issueWsTicket(
      this.#ticketStorage(),
      {
        tenantId: caller.tenantId,
        clerkUserId: identity.clerkUserId,
        sessionId: identity.sessionId,
        role: identity.role,
        ...(identity.supportSessionId ? { supportSessionId: identity.supportSessionId } : {}),
      },
      this.#clock.nowMs(),
    )
  }

  #ticketStorage(): WsTicketStorage {
    const storage = this.ctx.storage
    return {
      get: <T>(key: string) => storage.get<T>(key),
      put: <T>(key: string, value: T) => storage.put<T>(key, value),
      delete: (key: string) => storage.delete(key),
      list: <T>(opts: { prefix: string }) => storage.list<T>(opts),
    }
  }

  /**
   * Publica evento de domínio admin/clínica no log versionado + fan-out WS.
   * Usado por pedidos de suporte (#26) — audience `owners` filtra attendants.
   */
  async publishTenantEvent(
    caller: ClinicCaller,
    input: {
      type: string
      entityType: string
      entityId: string
      payload: Record<string, unknown>
      audience?: 'all' | 'owners' | 'subject' | 'owners_and_subject'
      eventId?: string
    },
  ): Promise<{
    seq: number
    eventId: string
    fanout: { delivered: string[]; revoked: string[]; skippedUnavailable: string[] }
  }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    const evt = appendRealtimeEvent(
      this.#db,
      {
        tenantId: caller.tenantId,
        type: input.type,
        entityType: input.entityType,
        entityId: input.entityId,
        payload: input.payload,
        audience: input.audience,
        eventId: input.eventId,
      },
      this.#clock,
    )
    const fanout = await this.#deliver(evt)
    return {
      seq: evt.seq,
      eventId: evt.eventId,
      fanout,
    }
  }

  /**
   * Ingestão operacional com outbox + evento realtime na mesma TX SQLite.
   * Fan-out WS ocorre depois do commit; publicação Queue no drain.
   */
  async ingestMessage(
    caller: ClinicCaller,
    input: IngestContactMessageInput,
    opts: { drain?: boolean; fanout?: boolean } = {},
  ): Promise<{
    duplicate: boolean
    contactId: string | null
    conversationId: string | null
    messageId: string | null
    inboundId: string
    outboxId: string | null
    eventSeq: number | null
    drained: string[]
    fanout: { delivered: string[]; revoked: string[]; skippedUnavailable: string[] } | null
    /** #42 — dispara push de nova conversa no Worker após ingest. */
    createdConversation: boolean
    /** DEC-099 — replay de evento já gravado; sem conversa nova. */
    suppressedTombstone: boolean
    /** Push: utilizadores com a app aberta e visível (não recebem push). */
    activeViewerUserIds: string[]
    /** Push: conversas com não lidas (badge do ícone). */
    unreadConversations: number
    /**
     * DEC-173 — inbound push só se Assumir (humano) ou handoff (IA pausada).
     */
    humanAttended: boolean
    /** Rótulo do contacto para o corpo do push (sem telefone). */
    contactLabel: string | null
  }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = ingestContactMessage(this.#db, caller, input, this.#clock)

    let eventSeq: number | null = null
    let fanoutResult: {
      delivered: string[]
      revoked: string[]
      skippedUnavailable: string[]
    } | null = null

    const createdConversation =
      !result.suppressedTombstone &&
      !result.duplicate &&
      result.outboxes.some((o) => o.type === 'conversation.created')

    if (!result.duplicate && result.message && result.conversation && result.message.direction === 'inbound') {
      const inboundBody = result.message.body ?? ''
      // Toque autenticado: handler dedicado (S5 / M5) — não competir com autodraft.
      if (clinicAi.isInteractiveReplyBody(inboundBody)) {
        try {
          clinicAi.cancelAutoDraft(this.#db, caller.tenantId, result.conversation.id)
        } catch {
          /* best-effort */
        }
      } else {
        // Rascunho automático da IA (debounce). Pausa DEC-083 não enfileira,
        // excepto «avaliar»/«feedback» (DEC-157 — orthogonal à pausa).
        try {
          const job = clinicAi.enqueueAutoDraft(
            this.#db,
            caller.tenantId,
            { conversationId: result.conversation.id, messageId: result.message.id },
            this.#clock,
          )
          if (job) {
            await this.#scheduleAlarmNoLaterThan(job.dueAt)
            // Lista: spinner desde o debounce (mesmo canal que `generating` / outcome).
            await this.#emitAiDraftEvent(caller, job.conversationId, { state: 'queued' })
          }
        } catch {
          /* best-effort: a ingestão nunca falha por causa da IA */
        }
      }
      try {
        const nextIdle = nextIdleDueAt(this.#db, caller.tenantId)
        if (nextIdle != null) await this.#scheduleAlarmNoLaterThan(nextIdle)
      } catch {
        /* best-effort DEC-087 */
      }
    }

    if (!result.duplicate && result.outboxes.length > 0) {
      const last = await this.#fanoutOutboxes(
        caller,
        result.outboxes,
        opts.fanout !== false,
      )
      eventSeq = last.eventSeq
      fanoutResult = last.fanout
    }

    let drained: string[] = []
    if (opts.drain !== false) {
      const pub = await this.#drain(caller)
      drained = pub.published
    }

    const contactLabel =
      !result.duplicate && result.contact?.displayName?.trim()
        ? result.contact.displayName.trim()
        : null
    let humanAttended = false
    if (!result.duplicate && result.conversation) {
      humanAttended = isHumanAttendedConversation(
        this.#db,
        caller.tenantId,
        result.conversation.id,
        result.conversation.assigneeClerkUserId,
      )
    }

    return {
      duplicate: result.duplicate,
      contactId: result.contact?.id ?? null,
      conversationId: result.conversation?.id ?? null,
      messageId: result.message?.id ?? null,
      inboundId: result.inbound.id,
      outboxId: result.outbox?.id ?? null,
      eventSeq,
      drained,
      fanout: fanoutResult,
      createdConversation,
      suppressedTombstone: result.suppressedTombstone,
      activeViewerUserIds: result.duplicate ? [] : this.#activeViewerUserIds(),
      unreadConversations: result.duplicate
        ? 0
        : countUnreadConversations(this.#db, caller.tenantId),
      humanAttended: result.duplicate ? false : humanAttended,
      contactLabel,
    }
  }

  #activeViewerUserIds(): string[] {
    try {
      return activeViewerUserIds(
        this.ctx.getWebSockets().map((ws) => {
          try {
            return ws.deserializeAttachment() as SocketAttachment | null
          } catch {
            return null
          }
        }),
        this.#clock.nowMs(),
      )
    } catch {
      return []
    }
  }

  /** Best-effort: fecha `proposal_send` cuja proposta/conversa já avançou. */
  #resolveSupersededProposalSend(tenantId: string, conversationId: string | null | undefined) {
    if (!conversationId) return
    try {
      clinicProposals.resolveSupersededProposalSendPendings(
        this.#db,
        tenantId,
        this.#clock,
        conversationId,
      )
    } catch {
      /* best-effort */
    }
  }

  /**
   * Status Meta (#32/#33): dedup inbound_events + reconciliação monotónica de outbound.
   */
  async recordInboundStatus(
    caller: ClinicCaller,
    input: {
      providerEventKey: string
      statusMessageId: string
      status: string
      providerTimestamp?: number | null
      /** Código de erro do provedor num estado `failed` (DEC-332 (vii)). */
      providerErrorCode?: number | null
      /** Nome de antes da F1 do ADR-0024: um Worker antigo durante a publicação. */
      metaErrorCode?: number | null
      pricingCategory?: string | null
      pricingType?: string | null
    },
  ): Promise<{ duplicate: boolean; inboundId: string; advanced: boolean }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { metaErrorCode, ...rest } = input
    const result = clinicInbox.reconcileOutboundStatusOp(
      this.#db,
      caller,
      { ...rest, providerErrorCode: input.providerErrorCode ?? metaErrorCode ?? null },
      this.#clock,
    )
    // sent/delivered/read do envio da proposta fecha o «Aguardando aceitação Meta».
    this.#resolveSupersededProposalSend(caller.tenantId, result.value.message?.conversationId)
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return {
      duplicate: result.value.duplicate,
      inboundId: result.value.inboundId,
      advanced: result.value.advanced,
    }
  }

  /** Resultado de um envio do canal (#33; ADR-0024 F1). */
  async applyOutboundSendResult(
    caller: ClinicCaller,
    input: {
      outboundId: string
      outboxEventId: string
      idempotencyKey: string
      outcome: 'succeeded' | 'failed' | 'uncertain'
      providerMessageId?: string | null
      errorCode?: string | null
      /** DEC-332 (vii): código do provedor quando recusou o envio. */
      providerErrorCode?: number | null
      /** Nome de antes da F1 do ADR-0024: um Worker antigo durante a publicação. */
      metaErrorCode?: number | null
    },
  ): Promise<{ deliveryState: string; advanced: boolean }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { metaErrorCode, ...rest } = input
    const result = clinicInbox.applyOutboundSendResultOp(
      this.#db,
      caller,
      { ...rest, providerErrorCode: input.providerErrorCode ?? metaErrorCode ?? null },
      this.#clock,
    )
    // S4 (#175): estado da proposta / resultado a partir do outbox (sem retry Meta).
    try {
      clinicProposals.reconcileProposalOutboundSend(
        this.#db,
        caller.tenantId,
        result.value.outbound,
        input.outcome,
        this.#clock,
      )
      // DEC-202 / DEC-220 / Meta: «Posso ajudar…» com cta_url Abrir agenda (evita reply →
      // «Para agendar, toque em Abrir agenda…»). Só emite o link se o Agendado for
      // o resultado que vai disparar o follow-up.
      let agendaUrl: string | null = null
      if (input.outcome === 'succeeded') {
        const bookedForFollowup = clinicProposals.findProposalByResultOutboundId(
          this.#db,
          caller.tenantId,
          result.value.outbound.id,
        )
        const needsPostBooking =
          bookedForFollowup?.resultKind === 'booked' &&
          Boolean(bookedForFollowup.appointmentId?.trim()) &&
          Boolean(bookedForFollowup.conversationId)
        if (needsPostBooking) {
          const prepare = this.#prepareClientWebOffer()
          if (prepare) {
            try {
              const offered = await prepare({
                tenantId: caller.tenantId,
                conversationId: bookedForFollowup!.conversationId,
                purpose: 'home',
                appointmentId: null,
                serviceId: null,
              })
              agendaUrl = offered?.url?.trim() || null
            } catch {
              agendaUrl = null
            }
          }
        }
      }
      const reconciled = clinicProposals.reconcileProposalResultOutboundSend(
        this.#db,
        caller.tenantId,
        result.value.outbound,
        input.outcome,
        this.#clock,
        caller,
        agendaUrl,
      )
      if (reconciled.outbox.length > 0) {
        await this.#fanoutOutboxes(caller, reconciled.outbox, true)
        await this.#drain(caller)
      }
    } catch {
      /* best-effort */
    }
    // Proposta que já avançou não fica com «Aguardando aceitação Meta» (16/11/2026).
    this.#resolveSupersededProposalSend(caller.tenantId, result.value.outbound.conversationId)
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return {
      deliveryState: result.value.message.deliveryState,
      advanced: result.value.advanced,
    }
  }

  /** S4: envia proposta versionada com botões Confirmar, Alterar detalhes e Falar com a equipe. */
  async sendProposalToWhatsApp(caller: ClinicCaller, input: { proposalId: string }) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicProposals.sendProposalToWhatsAppOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  /**
   * DEC-202: a equipe envia o link «Abrir agenda» à cliente (em vez da proposta com Confirmar).
   * Não marca nada: a cliente escolhe e confirma na página. Só dentro da janela de 24 h.
   */
  async sendClientWebLinkFromStaff(
    caller: ClinicCaller,
    input: {
      conversationId: string
      purpose?: 'home' | 'agendar' | 'remarcar' | 'cancelar'
      serviceId?: string | null
      appointmentId?: string | null
    },
  ): Promise<{ status: 'sent' | 'window_closed' | 'unavailable' | 'not_found' }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const tenantId = caller.tenantId
    const conv = getConversation(this.#db, tenantId, input.conversationId)
    if (!conv) return { status: 'not_found' }
    if (
      clinicInbox.canSpeak(this.#db, tenantId, input.conversationId, 'encaminhar_agenda', this.#clock.nowMs())
        .mode !== 'free'
    ) {
      return { status: 'window_closed' }
    }
    const prepare = this.#prepareClientWebOffer()
    const requested = input.purpose ?? 'home'
    // DEC-220: Abrir agenda → home; remarcar/cancelar deep-link.
    const linkPurpose = clientWebAbrirAgendaLinkPurpose(requested)
    const deepLink = linkPurpose === 'remarcar' || linkPurpose === 'cancelar'
    const offered = prepare
      ? await prepare({
          tenantId,
          conversationId: input.conversationId,
          purpose: linkPurpose,
          appointmentId: deepLink ? (input.appointmentId ?? null) : null,
          serviceId: null,
        })
      : null
    if (!offered) return { status: 'unavailable' }
    // DEC-274(4): a equipe escolheu o horário — a frase nomeia-o (só se for do contato da conversa).
    const chosen =
      deepLink && input.appointmentId
        ? this.#db.get<{ startsAt: number }>(
            `SELECT starts_at AS startsAt FROM appointments
             WHERE tenant_id = ? AND id = ? AND contact_id = ? AND status = 'confirmed'`,
            tenantId,
            input.appointmentId,
            conv.contactId,
          )
        : undefined
    const rescheduleWhen =
      linkPurpose === 'remarcar' && chosen
        ? formatBookedWhenAt(
            clinicConfig.ensureClinicSettings(this.#db, tenantId, this.#clock).timezone,
            chosen.startsAt,
          )
        : null
    const body =
      linkPurpose === 'remarcar' || linkPurpose === 'cancelar'
        ? clientWebRouteBody({ purpose: linkPurpose, rescheduleWhen })
        : CLIENT_WEB_BOOK_BODY
    const sent = clinicInbox.sendOutboundMessageOp(
      this.#db,
      caller,
      {
        conversationId: input.conversationId,
        intent: { purpose: 'encaminhar_agenda', text: body, link: offered },
        clientRequestId: `staff-web-link:${input.conversationId}:${this.#clock.nowMs()}`,
        authorClerkUserId: PROPOSAL_SEND_ACTOR,
        authorDisplayName: PROPOSAL_SEND_ACTOR_DISPLAY,
      },
      this.#clock,
    )
    writeOperationalAudit(
      this.#db,
      {
        tenantId,
        actor: caller.actorId ?? 'staff',
        action: 'client_web.link_sent_by_staff',
        objectType: 'conversation',
        objectId: input.conversationId,
        detail: { purpose: linkPurpose, serviceId: input.serviceId ?? null },
      },
      this.#clock,
    )
    await this.#fanoutOutboxes(caller, sent.outbox, true)
    await this.#drain(caller)
    return { status: 'sent' }
  }

  /**
   * Página web da cliente (ADR-0018): só leitura. Devolve o primeiro nome e as marcações
   * futuras do contacto da sessão. O contacto tem de ser o da conversa da sessão; qualquer
   * outra combinação devolve `null` (a rota responde 401).
   */
  async clientWebState(input: {
    tenantId: string
    contactId: string
    conversationId: string
  }): Promise<ClientWebClinicState | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    return readClientWebState(this.#db, this.#clock, input)
  }

  /** Página web da cliente (ADR-0018): catálogo marcável e horizonte. Só leitura. */
  async clientWebCatalog(input: { tenantId: string; contactId?: string | null }): Promise<ClientWebCatalog | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    return readClientWebCatalog(this.#db, input.tenantId, this.#clock, input.contactId ?? null)
  }

  /** Página web da cliente: horas livres de um intervalo. O contacto da sessão tem de ser o da conversa. */
  async clientWebSlots(input: {
    tenantId: string
    contactId: string
    conversationId: string
    serviceId: string
    variantIds: string[]
    from: string
    to: string
    daysOnly?: boolean
    professionalId?: string | null
  }): Promise<ClientWebSlotsResult | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    return listClientWebSlots(this.#db, input.tenantId, this.#clock, {
      serviceId: input.serviceId,
      variantIds: input.variantIds,
      from: input.from,
      to: input.to,
      contactId: input.contactId,
      daysOnly: input.daysOnly === true,
      professionalId: input.professionalId ?? null,
    })
  }

  /**
   * Página web da cliente: Confirmar (DEC-197). Cria a proposta versionada e passa-a pelo mesmo
   * executor do botão do WhatsApp, com `channel: 'web'`. A pausa da owner bloqueia a marcação.
   */
  async clientWebBook(input: {
    tenantId: string
    contactId: string
    conversationId: string
    serviceId: string
    variantIds: string[]
    line: 'feminino' | 'masculino' | null
    slotId: string
    professionalId?: string | null
  }): Promise<ClientWebBookResult | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    const already = findRecentWebBooking(this.#db, caller.tenantId, this.#clock, input, input)
    if (already) {
      await this.#resumeAiAfterClientWebIfNeeded(caller, input.conversationId)
      return { status: 'booked', appointment: already }
    }
    const autoBookPaused = clinicConfig.isClinicAutoBookPaused(this.#db, caller.tenantId, this.#clock)
    if (autoBookPaused) return { status: 'paused' }

    const env = this.#abuseEnv()
    const settings = clinicConfig.ensureClinicSettings(this.#db, caller.tenantId, this.#clock)
    const abuseLimits = clinicAi.resolveAbuseLimits(
      clinicAi.abuseLimitsFromEnv(env),
      clinicConfig.clinicAbuseRowFromSettings(settings),
      env,
    )
    // DEC-287: pede sinal e a clínica não consegue cobrar agora → não marca, chama a equipe.
    const bookedService = clinicConfig.getService(this.#db, caller.tenantId, input.serviceId)
    if (
      bookedService
      && resolveBookingSignal(
        this.#db,
        caller.tenantId,
        { contactId: input.contactId, service: bookedService },
        this.#clock,
      ) === 'team'
    ) {
      const team = await this.#clientWebCallTeam(caller, input.conversationId, 'web-signal-team', {
        afterHoursAlert: signalTeamAlertDetail(bookedService, input.variantIds, input.slotId),
      })
      // DEC-323 (3): o pedido fica guardado para o cliente o ver no Início e a equipe no painel.
      const stored = bookRequestFromWebInput(this.#db, caller.tenantId, input)
      if (stored) {
        openBookRequest(
          this.#db,
          caller.tenantId,
          { ...stored, contactId: input.contactId, conversationId: input.conversationId },
          this.#clock,
        )
      }
      return { status: 'signal_team', team }
    }

    const planned = await planWebProposal(
      this.#db,
      caller.tenantId,
      this.#clock,
      { contactId: input.contactId, conversationId: input.conversationId },
      {
        serviceId: input.serviceId,
        variantIds: input.variantIds,
        line: input.line,
        slotId: input.slotId,
        professionalId: input.professionalId ?? null,
      },
      { abuseLimits },
    )
    if (!planned.ok) {
      return planned.error === 'slot_unavailable' ? { status: 'slot_taken' } : { status: 'error', error: planned.error }
    }

    let pixAdapter: Awaited<ReturnType<typeof clinicPix.buildClinicPixAdapter>>['adapter'] | undefined
    if (planned.proposal.requiresSignal) {
      const pixMode = ((this.env as WorkerBindings).PIX_MODE ?? 'synthetic').toLowerCase()
      const environment = pixMode === 'live' ? 'live' : pixMode === 'sandbox' ? 'sandbox' : 'synthetic'
      try {
        pixAdapter = (
          await clinicPix.buildClinicPixAdapter(this.#db, caller.tenantId, {
            sealKeys: pixSealKeys(this.env as WorkerBindings),
            environment,
          })
        ).adapter
      } catch {
        pixAdapter = undefined
      }
    }
    const execution = await clinicProposals.executeProposalConfirmOp(
      this.#db,
      caller,
      {
        handoff: planned.handoff,
        capability: clinicAi.autoBookCapability() && !autoBookPaused,
        providerEventKey: `web:${planned.proposal.id}:v${planned.proposal.version}`,
        senderContactId: input.contactId,
        channel: 'web',
      },
      this.#clock,
      pixAdapter ? { pixAdapter } : {},
    )
    const outboxes = [...execution.outbox]
    if (execution.status === 'booked') {
      // DEC-225: sucesso na página → limpa handoff/Assumir e retoma IA.
      outboxes.push(
        ...resumeAiAfterClientWebSuccess(
          this.#db,
          caller.tenantId,
          input.conversationId,
          this.#clock,
        ),
      )
    }
    if (outboxes.length > 0) {
      await this.#fanoutOutboxes(caller, outboxes, true)
      await this.#drain(caller)
    }
    if (execution.status === 'pix_signal') {
      await this.#scheduleNextPixExpiry(caller)
      return { status: 'pix_signal' }
    }
    if (execution.status === 'booked') {
      return {
        status: 'booked',
        appointment: {
          id: execution.appointment.id,
          startsAt: execution.appointment.startsAt,
          endsAt: execution.appointment.endsAt,
          serviceName: planned.proposal.serviceName,
          professionalName: planned.proposal.professionalName,
        },
      }
    }
    if (execution.status === 'slot_refused') return { status: 'slot_taken' }
    if (execution.reason === 'capability_disabled') return { status: 'paused' }
    return { status: 'error', error: execution.authorizationReason === 'expired' ? 'expired' : 'not_allowed' }
  }

  /** Página web da cliente (DEC-227): horas escolhidas para a conveniência pedida. */
  async clientWebPick(input: {
    tenantId: string
    contactId: string
    conversationId: string
    serviceId: string
    variantIds: string[]
    professionalId?: string | null
    when: ClientWebWhen
    requestedTime?: string | null
    askTime?: string | null
  }): Promise<ClientWebPickResult | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    return pickClientWebSlots(this.#db, input.tenantId, this.#clock, input)
  }

  /** Página web da cliente (DEC-227): horas escolhidas para remarcar. */
  async clientWebReschedulePick(input: {
    tenantId: string
    contactId: string
    conversationId: string
    appointmentId: string
    professionalId?: string | null
    when: ClientWebWhen
    requestedTime?: string | null
    askTime?: string | null
  }): Promise<ReturnType<typeof pickRescheduleSlots> | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    return pickRescheduleSlots(this.#db, input.tenantId, this.#clock, input, input)
  }

  /** Página web da cliente: horas livres para remarcar (a própria marcação não ocupa a vaga). */
  async clientWebRescheduleSlots(input: {
    tenantId: string
    contactId: string
    conversationId: string
    appointmentId: string
    from: string
    to: string
    daysOnly?: boolean
    professionalId?: string | null
  }): Promise<RescheduleSlotsResult | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    return listRescheduleSlots(this.#db, input.tenantId, this.#clock, input, input)
  }

  /** Página web da cliente: Confirmar a remarcação (DEC-197). Mesmo executor do botão, canal web. */
  async clientWebReschedule(input: {
    tenantId: string
    contactId: string
    conversationId: string
    appointmentId: string
    slotId: string
    professionalId?: string | null
  }): Promise<ClientWebBookResult | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    const already = rescheduleAlreadyAt(this.#db, caller.tenantId, this.#clock, input, input)
    if (already) {
      await this.#resumeAiAfterClientWebIfNeeded(caller, input.conversationId)
      return { status: 'booked', appointment: already }
    }
    const autoBookPaused = clinicConfig.isClinicAutoBookPaused(this.#db, caller.tenantId, this.#clock)
    if (autoBookPaused) return { status: 'paused' }

    const env = this.#abuseEnv()
    const settings = clinicConfig.ensureClinicSettings(this.#db, caller.tenantId, this.#clock)
    const abuseLimits = clinicAi.resolveAbuseLimits(
      clinicAi.abuseLimitsFromEnv(env),
      clinicConfig.clinicAbuseRowFromSettings(settings),
      env,
    )
    const planned = await planWebReschedule(
      this.#db,
      caller.tenantId,
      this.#clock,
      { contactId: input.contactId, conversationId: input.conversationId },
      {
        appointmentId: input.appointmentId,
        slotId: input.slotId,
        professionalId: input.professionalId ?? null,
      },
      { abuseLimits },
    )
    if (!planned.ok) {
      return planned.error === 'slot_unavailable' ? { status: 'slot_taken' } : { status: 'error', error: planned.error }
    }
    const execution = await clinicProposals.executeProposalConfirmOp(
      this.#db,
      caller,
      {
        handoff: planned.handoff,
        capability: clinicAi.autoBookCapability() && !autoBookPaused,
        providerEventKey: `web:${planned.proposal.id}:v${planned.proposal.version}`,
        senderContactId: input.contactId,
        channel: 'web',
      },
      this.#clock,
    )
    const outboxes = [...execution.outbox]
    if (execution.status === 'booked') {
      outboxes.push(
        ...resumeAiAfterClientWebSuccess(
          this.#db,
          caller.tenantId,
          input.conversationId,
          this.#clock,
        ),
      )
    }
    if (outboxes.length > 0) {
      await this.#fanoutOutboxes(caller, outboxes, true)
      await this.#drain(caller)
    }
    if (execution.status === 'booked') {
      return {
        status: 'booked',
        appointment: {
          id: execution.appointment.id,
          startsAt: execution.appointment.startsAt,
          endsAt: execution.appointment.endsAt,
          serviceName: planned.proposal.serviceName,
          professionalName: planned.proposal.professionalName,
        },
      }
    }
    if (execution.status === 'slot_refused') return { status: 'slot_taken' }
    if (execution.status === 'denied' && execution.reason === 'capability_disabled') return { status: 'paused' }
    return { status: 'error', error: 'not_allowed' }
  }

  /**
   * Página web da cliente: cancelar (DEC-198). Só marcações sem sinal pago; com sinal pago devolve
   * `needs_team`. Um recibo «Não foi você?» + follow-up DEC-086 no chat (melhor esforço).
   */
  async clientWebCancel(input: {
    tenantId: string
    contactId: string
    conversationId: string
    appointmentId: string
  }): Promise<WebCancelResult | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId, WEB_CANCEL_ACTOR)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    const done = cancelFromWeb(this.#db, caller, this.#clock, input, input.appointmentId)
    if (done.result.status === 'cancelled') {
      const cancelled = done.result
      let agendaUrl: string | null = null
      const prepare = this.#prepareClientWebOffer()
      if (prepare) {
        try {
          const offered = await prepare({
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            purpose: 'home',
            appointmentId: null,
            serviceId: null,
          })
          agendaUrl = offered?.url?.trim() || null
        } catch {
          agendaUrl = null
        }
      }
      const outboxes = appendWebCancelChatEffects(
        this.#db,
        caller,
        {
          conversationId: input.conversationId,
          appointmentId: input.appointmentId,
          serviceName: cancelled.serviceName,
          startsAt: cancelled.startsAt,
          agendaUrl,
        },
        this.#clock,
        done.outbox,
      )
      // DEC-225: cancelamento na página também limpa handoff/Assumir.
      outboxes.push(
        ...resumeAiAfterClientWebSuccess(
          this.#db,
          caller.tenantId,
          input.conversationId,
          this.#clock,
        ),
      )
      if (outboxes.length > 0) {
        await this.#fanoutOutboxes(caller, outboxes, true)
        await this.#drain(caller)
      }
    }
    return done.result
  }

  /**
   * Página web da cliente: «Pedir à equipe» (marcação com sinal pago, DEC-198). Mesmo efeito que
   * «Falar com a equipe» no chat: em expediente pausa a IA e avisa a equipe; fora do expediente
   * só explica a próxima abertura (DEC-224 — sem alerta).
   */
  async clientWebAskTeam(input: {
    tenantId: string
    contactId: string
    conversationId: string
    /** DEC-323 (2)/(3): pedido de cancelamento de uma marcação com sinal pago; fica guardado. */
    appointmentId?: string | null
  }): Promise<{ status: 'asked' | 'after_hours' } | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    const status = await this.#clientWebCallTeam(caller, input.conversationId, 'web-ask-team')
    if (input.appointmentId) {
      openCancelRequest(
        this.#db,
        caller.tenantId,
        { contactId: input.contactId, conversationId: input.conversationId, appointmentId: input.appointmentId },
        this.#clock,
      )
    }
    return { status }
  }

  /** DEC-323 (3): «Desistir» do pedido na página. Só o próprio contacto, só um pedido aberto. */
  async clientWebWithdrawRequest(input: {
    tenantId: string
    contactId: string
    conversationId: string
    requestId: string
  }): Promise<{ status: 'withdrawn' | 'not_found' } | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    return { status: withdrawRequest(this.#db, caller.tenantId, input, this.#clock) }
  }

  /** DEC-349 — «Seus dados»: o que a página mostra à própria cliente. */
  async clientWebDetails(input: {
    tenantId: string
    contactId: string
    conversationId: string
  }): Promise<import('../clinic/profile/contact-details').ClientWebDetails | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    const { readClientWebDetails } = await import('../clientweb/details')
    return readClientWebDetails(this.#db, input.tenantId, input.contactId)
  }

  /** DEC-349 — a cliente muda nome de tratamento, aniversário ou ofertas. Campo inválido: `{ error }`. */
  async clientWebUpdateDetails(input: {
    tenantId: string
    contactId: string
    conversationId: string
    patch: import('../clinic/profile/contact-details').ClientDetailsPatch
  }): Promise<
    | { details: import('../clinic/profile/contact-details').ClientWebDetails }
    | { error: string }
    | null
  > {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    const { updateClientWebDetails } = await import('../clientweb/details')
    const result = updateClientWebDetails(this.#db, input.tenantId, input.contactId, input.patch, this.#clock)
    if ('details' in result) await this.#emitContactProfileChanged(workerCaller(input.tenantId), input.contactId)
    return result
  }

  /** DEC-349 — a cliente põe, troca ou remove a sua foto (o ficheiro já está no R2). */
  async clientWebSetPhoto(input: {
    tenantId: string
    contactId: string
    conversationId: string
    photoId: string | null
  }): Promise<{
    details: import('../clinic/profile/contact-details').ClientWebDetails
    previousPhotoId: string | null
  } | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    const { setClientWebPhoto } = await import('../clientweb/details')
    const result = setClientWebPhoto(this.#db, caller, input, this.#clock)
    await this.#emitContactProfileChanged(caller, input.contactId)
    return result
  }

  /** DEC-349 — id da foto da cliente da sessão (a página só a vê por aqui). */
  async clientWebPhotoId(input: { tenantId: string; contactId: string; conversationId: string }): Promise<string | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    const { contactPhotoId } = await import('../clinic/profile/contact-details')
    return contactPhotoId(this.#db, input.tenantId, input.contactId)
  }

  /**
   * DEC-349 — «Pedir para apagar meus dados»: marca o pedido e abre o alerta à equipe sem pausar
   * a IA. Nada se apaga sozinho: a equipe confirma com a cliente e exclui pelo caminho de sempre.
   */
  async clientWebRequestDataDeletion(input: {
    tenantId: string
    contactId: string
    conversationId: string
  }): Promise<{ status: 'requested' | 'already' } | null> {
    this.#ensureReady()
    const caller = workerCaller(input.tenantId)
    this.#assertInstanceTenant(caller)
    if (!sessionOwnsConversation(this.#db, input)) return null
    const { requestClientWebDataDeletion } = await import('../clientweb/details')
    const result = requestClientWebDataDeletion(this.#db, input, this.#clock)
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return { status: result.status }
  }

  /** Página web da cliente: chama a equipe (fora do horário, explica a próxima abertura, DEC-113). */
  async #clientWebCallTeam(
    caller: ClinicCaller,
    conversationId: string,
    requestPrefix: string,
    /**
     * DEC-287: fora do horário o «Falar com a equipe» não abre alerta (DEC-224). O pedido de
     * marcação com sinal sem conta Pix é exceção: abre o alerta à equipe sem pausar a IA, com
     * este texto (serviço e hora pedidos), para alguém retomar quando a clínica abrir.
     */
    opts: { afterHoursAlert?: string } = {},
  ): Promise<'asked' | 'after_hours'> {
    const call = callTeamFromWeb(
      this.#db,
      caller.tenantId,
      {
        conversationId,
        clientRequestId: `${requestPrefix}:${conversationId}:${this.#clock.nowMs()}`,
        afterHoursAlert: opts.afterHoursAlert ?? null,
      },
      this.#clock,
    )
    if (call.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, call.outbox, true)
      await this.#drain(caller)
    }
    if (call.status === 'asked') await this.#scheduleNextHandoffTimeout(caller.tenantId)
    return call.status
  }

  /**
   * DEC-252: a página pergunta «Foi fácil?» depois de marcar, remarcar ou cancelar. A clínica
   * decide se a pergunta aparece e regista que foi mostrada. Sem efeito na conversa.
   */
  async clientWebFeedbackOffer(input: {
    tenantId: string
    contactId: string
    conversationId: string
    purpose: unknown
    appointmentId?: unknown
    serviceId?: unknown
    pageVersion?: string | null
    pageVersionAt?: number | null
  }): Promise<OfferClientFeedbackResult | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    return offerClientFeedback(this.#db, input, this.#clock)
  }

  /** DEC-252: regista a escolha e o comentário opcional. Só registo; nada muda na conversa. */
  async clientWebFeedbackAnswer(input: {
    tenantId: string
    contactId: string
    conversationId: string
    feedbackId: unknown
    choice: unknown
    comment?: unknown
  }): Promise<AnswerClientFeedbackResult | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    if (!sessionOwnsConversation(this.#db, input)) return null
    return answerClientFeedback(this.#db, input, this.#clock)
  }

  /**
   * Clique em botão do WhatsApp. DEC-202: os botões do funil antigo (listas M5, cartão de proposta,
   * cancelar no chat, «Continuar» do FAQ) respondem com o link «Abrir agenda» e nunca marcam,
   * remarcam nem cancelam; «Falar com a equipe» passa à equipe (DEC-083).
   */
  async handleProposalButtonClick(
    caller: ClinicCaller,
    input: ProposalButtonClickInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    if (input.buttonId.trim() === HUMAN_HANDOFF_BUTTON_ID && input.conversationId) {
      const clientRequestId = `handoff.button:${input.providerEventKey ?? input.conversationId}`
      // DEC-224: fora do expediente → horário, IA activa, sem alerta/registo.
      if (!isHumanTeamOfferAllowed(this.#db, caller.tenantId, this.#clock)) {
        const afterHours = replyAfterHoursHumanRequest(
          this.#db,
          caller.tenantId,
          { conversationId: input.conversationId, clientRequestId },
          this.#clock,
        )
        if (afterHours.outbox.length > 0) {
          await this.#fanoutOutboxes(caller, afterHours.outbox, true)
          await this.#drain(caller)
        }
        return { handled: true, action: 'human' as const, paused: false as const }
      }
      const handoff = notifyHumanHandoff(
        this.#db,
        caller.tenantId,
        {
          conversationId: input.conversationId,
          reason: 'customer_requested',
          clientRequestId,
        },
        this.#clock,
      )
      if (handoff.outbox.length > 0) {
        await this.#fanoutOutboxes(caller, handoff.outbox, true)
        await this.#drain(caller)
      }
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
      return { handled: true, action: 'human' as const, paused: true as const }
    }
    const conversationId = input.conversationId
    if (!conversationId) return { handled: false as const }
    // Localização legado: reply «Abrir mapa» (bolhas antigas) → cta_url do Maps.
    // Caminho actual (DEC-211 revisão): 1.ª bolha já leva só cta_url — este toque é residual.
    if (parseOpenMapReplyButton(input.buttonId)) {
      cancelAutoDraft(this.#db, caller.tenantId, conversationId)
      const mapsUrl = clinicConfig
        .ensureClinicSettings(this.#db, caller.tenantId, this.#clock)
        .googleBusinessUrl.trim()
      if (mapsUrl) {
        try {
          const key = input.providerEventKey ?? `mapa:${this.#clock.nowMs()}`
          const sent = clinicInbox.sendOutboundMessageOp(
            this.#db,
            caller,
            {
              conversationId,
              intent: {
                purpose: 'resposta',
                text: LOCATION_MAP_CTA_BODY,
                link: locationMapLink(mapsUrl),
              },
              clientRequestId: `ai-map:${key}`,
              authorClerkUserId: 'system:ai-autodraft',
              authorDisplayName: 'Assistente',
            },
            this.#clock,
          )
          if (sent.outbox.length > 0) {
            await this.#fanoutOutboxes(caller, sent.outbox, true)
            await this.#drain(caller)
          }
        } catch {
          /* fail-soft: sem link válido / outbox */
        }
      }
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
      return { handled: true, action: 'map_link' as const }
    }
    // Reply legado «Abrir agenda» (`cw:abrir-agenda`) → envia o CTA URL home.
    // Bolhas novas com URL já saem como cta_url (DEC-220); este caminho cobre lab e
    // bolhas antigas ainda no WhatsApp. Texto inbound só «Abrir agenda» é ignorado no
    // autodraft (`open_agenda_title_already_offered`) — não reenvia outro CTA.
    const openAgendaTap = parseOpenAgendaReplyButton(input.buttonId)
    if (openAgendaTap) {
      cancelAutoDraft(this.#db, caller.tenantId, conversationId)
      // DEC-220: reply legado → cta_url purpose=home (não deep-link agendar/serviço).
      const outbox = await this.#offerWebLinkInChat(
        caller,
        conversationId,
        'home',
        input.providerEventKey,
        null,
      )
      if (outbox.length > 0) {
        await this.#fanoutOutboxes(caller, outbox, true)
        await this.#drain(caller)
      }
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
      return { handled: true, action: 'web_link' as const }
    }
    // DEC-202: os botões do funil antigo que ainda estão no WhatsApp (listas M5, Alterar, Confirmar,
    // cancelar no chat, «Continuar» do FAQ) respondem com o link «Abrir agenda» e nunca marcam,
    // remarcam nem cancelam.
    const legacy = parseLegacyFunnelButton(input.buttonId)
    // O «Falar com a equipe» do cartão de proposta continua a passar à equipe.
    if (legacy?.kind === 'proposal' && legacy.action === 'human') {
      const handoff = notifyHumanHandoff(
        this.#db,
        caller.tenantId,
        {
          conversationId,
          reason: 'customer_requested',
          clientRequestId: `handoff.proposal:${input.providerEventKey ?? conversationId}`,
        },
        this.#clock,
      )
      if (handoff.outbox.length > 0) {
        await this.#fanoutOutboxes(caller, handoff.outbox, true)
        await this.#drain(caller)
      }
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
      return { handled: true, action: 'human' as const, paused: true as const }
    }
    const legacyPurpose: 'agendar' | 'cancelar' | null = legacy
      ? legacy.kind === 'cancel_confirm'
        ? 'cancelar'
        : 'agendar'
      : null
    if (legacyPurpose) {
      const outbox = await this.#offerWebLinkInChat(caller, conversationId, legacyPurpose, input.providerEventKey)
      cancelAutoDraft(this.#db, caller.tenantId, conversationId)
      if (outbox.length > 0) {
        await this.#fanoutOutboxes(caller, outbox, true)
        await this.#drain(caller)
      }
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
      return { handled: true, action: 'web_link' as const }
    }
    // DEC-304: botão de um aviso da clínica. «Abrir agenda» envia agora o link da página
    // (remarcar o horário avisado, ou marcar outro se foi cancelado); «Pode falar» só abre a
    // janela: a conversa já passou a quem avisou no ingest, sem frase automática.
    const noticeTap = parseNoticeButtonId(input.buttonId)
    if (noticeTap) {
      cancelAutoDraft(this.#db, caller.tenantId, conversationId)
      const notice = loadAppointmentNotice(this.#db, caller.tenantId, noticeTap.noticeId)
      if (noticeTap.action === 'agenda' && notice && notice.conversationId === conversationId) {
        const apt = this.#db.get<{ status: string; starts_at: number }>(
          `SELECT status, starts_at FROM appointments WHERE tenant_id = ? AND id = ?`,
          caller.tenantId,
          notice.appointmentId,
        )
        const live = apt?.status === 'confirmed' && apt.starts_at > this.#clock.nowMs()
        const remarcar = live && notice.kind !== 'cancelled'
        const outbox = await this.#offerWebLinkInChat(
          caller,
          conversationId,
          remarcar ? 'remarcar' : 'home',
          input.providerEventKey,
          null,
          remarcar
            ? {
                appointmentId: notice.appointmentId,
                body: clientWebRouteBody({
                  purpose: 'remarcar',
                  rescheduleWhen: formatBookedWhenAt(
                    clinicConfig.ensureClinicSettings(this.#db, caller.tenantId, this.#clock).timezone,
                    apt!.starts_at,
                  ),
                }),
              }
            : { body: CLIENT_WEB_BOOK_BODY },
        )
        if (outbox.length > 0) {
          await this.#fanoutOutboxes(caller, outbox, true)
          await this.#drain(caller)
        }
        return { handled: true, action: 'web_link' as const }
      }
      return { handled: true, action: 'notice_reply' as const }
    }
    // DEC-234: confirmação de presença. «Confirmo presença» só regista a resposta;
    // «Remarcar ou cancelar» (ou um horário que já não existe) recebe o link da página.
    const presenceTap = handlePresenceButtonClick(
      this.#db,
      {
        tenantId: caller.tenantId,
        conversationId,
        buttonId: input.buttonId,
        providerEventKey: input.providerEventKey,
      },
      this.#clock,
    )
    if (presenceTap.handled) {
      const outbox = [...presenceTap.outbox]
      if (presenceTap.action === 'change') {
        outbox.push(
          ...(await this.#offerWebLinkInChat(
            caller,
            conversationId,
            'home',
            input.providerEventKey,
            null,
            { body: PRESENCE_CHANGE_BODY },
          )),
        )
      }
      if (outbox.length > 0) {
        await this.#fanoutOutboxes(caller, outbox, true)
        await this.#drain(caller)
      }
      if (presenceTap.action === 'confirmed' && presenceTap.appointmentId) {
        await this.#emitPresenceUpdated(caller, [presenceTap.appointmentId])
      }
      return { handled: true, action: presenceTap.action }
    }
    // Follow-ups que não dependem do funil: ack de revisão, idle, pós-preço e pós-agendamento.
    // «Continuar», «Abrir agenda» (pós-agendamento) e «Marcar outro» (pós-preço) → link; «Terminar» mantém-se.
    const followups = [
      handleReviewFlagAckButtonClick(
        this.#db,
        {
          tenantId: caller.tenantId,
          conversationId,
          buttonId: input.buttonId,
          providerEventKey: input.providerEventKey,
        },
        this.#clock,
      ),
      handleIdleButtonClick(
        this.#db,
        {
          tenantId: caller.tenantId,
          conversationId,
          buttonId: input.buttonId,
          providerEventKey: input.providerEventKey,
        },
        this.#clock,
      ),
      handlePriceFollowupButtonClick(
        this.#db,
        {
          tenantId: caller.tenantId,
          conversationId,
          buttonId: input.buttonId,
          providerEventKey: input.providerEventKey,
        },
        this.#clock,
      ),
      handlePostBookingButtonClick(
        this.#db,
        {
          tenantId: caller.tenantId,
          conversationId,
          buttonId: input.buttonId,
          providerEventKey: input.providerEventKey,
        },
        this.#clock,
      ),
    ]
    const postBookingTap = parsePostBookingButtonId(input.buttonId)
    for (const done of followups) {
      if (!done.handled) continue
      const outbox = [...done.outbox]
      if (done.action === 'continue' || done.action === 'another') {
        // Pós «Posso ajudar…»: corpo mínimo no cta_url (sem CLIENT_WEB_BOOK_BODY).
        const bodyOverride =
          postBookingTap?.action === 'another' ? CLIENT_WEB_CTA_MINIMAL_BODY : undefined
        outbox.push(
          ...(await this.#offerWebLinkInChat(
            caller,
            conversationId,
            'agendar',
            input.providerEventKey,
            null,
            bodyOverride ? { body: bodyOverride } : undefined,
          )),
        )
      }
      if (outbox.length > 0) {
        await this.#fanoutOutboxes(caller, outbox, true)
        await this.#drain(caller)
      }
      const nextIdle = nextIdleDueAt(this.#db, caller.tenantId)
      if (nextIdle != null) await this.#scheduleAlarmNoLaterThan(nextIdle)
      return { handled: true, action: done.action }
    }
    return { handled: false as const }
  }

  /**
   * DEC-202: envia ao chat o link «Abrir agenda» com o propósito certo. Pausa da owner ou sem link
   * possível (sem número ativo, base sem https) → passa à equipe. Devolve o outbox a despachar.
   */
  async #offerWebLinkInChat(
    caller: ClinicCaller,
    conversationId: string,
    purpose: 'home' | 'agendar' | 'remarcar' | 'cancelar',
    eventKey?: string | null,
    serviceId?: string | null,
    opts?: { body?: string; appointmentId?: string },
  ): Promise<OutboxRow[]> {
    const key = eventKey ?? `${purpose}:${this.#clock.nowMs()}`
    const prepare = this.#prepareClientWebOffer()
    const paused = clinicConfig.isClinicAutoBookPaused(this.#db, caller.tenantId, this.#clock)
    // DEC-220: Abrir agenda → home; remarcar/cancelar deep-link.
    const linkPurpose = clientWebAbrirAgendaLinkPurpose(purpose)
    let offered: OutboundLink | null = null
    if (prepare && !paused) {
      try {
        const conv = this.#db.get<{ contact_id: string }>(
          `SELECT contact_id FROM conversations WHERE tenant_id = ? AND id = ?`,
          caller.tenantId,
          conversationId,
        )
        const future = conv
          ? loadUpcomingAppointments(this.#db, caller.tenantId, conv.contact_id, this.#clock.nowMs(), 2)
          : []
        const deepLink = linkPurpose === 'remarcar' || linkPurpose === 'cancelar'
        offered = await prepare({
          tenantId: caller.tenantId,
          conversationId,
          purpose: linkPurpose,
          appointmentId: deepLink
            ? (opts?.appointmentId ?? (future.length === 1 ? (future[0]?.id ?? null) : null))
            : null,
          serviceId: null,
        })
      } catch {
        offered = null
      }
    }
    if (offered) {
      try {
        const bodyPurpose = purpose === 'home' ? 'agendar' : purpose === 'agendar' ? 'agendar' : purpose
        const serviceName =
          bodyPurpose === 'agendar' && serviceId
            ? (this.#db.get<{ name: string }>(
                `SELECT name FROM services WHERE tenant_id = ? AND id = ? AND active = 1`,
                caller.tenantId,
                serviceId,
              )?.name ?? null)
            : null
        const body =
          opts?.body ??
          (purpose === 'home'
            ? CLIENT_WEB_BOOK_BODY
            : clientWebRouteBody({ purpose: bodyPurpose, serviceName }))
        const sent = clinicInbox.sendOutboundMessageOp(
          this.#db,
          caller,
          {
            conversationId,
            intent: { purpose: 'encaminhar_agenda', text: body, link: offered },
            clientRequestId: `ai-web-${linkPurpose}:${key}`,
            authorClerkUserId: 'system:ai-autodraft',
            authorDisplayName: 'Assistente',
          },
          this.#clock,
        )
        return sent.outbox
      } catch {
        // Fora da janela de 24 h ou envio recusado: passa à equipe.
      }
    }
    return notifyHumanHandoff(
      this.#db,
      caller.tenantId,
      { conversationId, reason: 'human_only', clientRequestId: `ai-web-handoff:${key}` },
      this.#clock,
    ).outbox
  }

  /** Interrupção via webhook Meta (#32) — espelho DO + evento WS. */
  async applyWhatsappInterrupt(
    caller: ClinicCaller,
    input: { reason: string; phoneNumberId?: string | null },
  ): Promise<{ status: string }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    const channel = clinicWhatsapp.interruptWhatsappChannel(
      this.#db,
      caller.tenantId,
      input,
      this.#clock,
    )
    if (channel) {
      const evt = appendRealtimeEvent(
        this.#db,
        {
          tenantId: caller.tenantId,
          type: 'whatsapp.interrupted',
          entityType: 'whatsapp_channel',
          entityId: caller.tenantId,
          eventId: `rt:whatsapp.interrupted:${caller.tenantId}:${this.#clock.nowMs()}`,
          payload: {
            status: 'interrupted',
            reason: input.reason,
          },
        },
        this.#clock,
      )
      await this.#deliver(evt)
    }
    return { status: channel?.status ?? 'interrupted' }
  }

  /** P2 (#184): refetch idempotente da conversa após vínculo/estado do anexo. */
  async #fanoutAttachmentChange(caller: ClinicCaller, row: clinicAttachments.AttachmentRow) {
    const ob = clinicAttachments.emitAttachmentChanged(this.#db, caller.tenantId, row, this.#clock)
    if (!ob) return
    try {
      await this.#fanoutOutboxes(caller, [ob], true)
    } catch {
      // Tempo real é melhor esforço; o painel reconcilia ao reconectar/refetch.
    }
  }

  async #fanoutOutboxes(
    caller: ClinicCaller,
    outboxes: readonly OutboxRow[],
    fanout: boolean,
  ): Promise<{
    eventSeq: number | null
    fanout: { delivered: string[]; revoked: string[]; skippedUnavailable: string[] } | null
  }> {
    let eventSeq: number | null = null
    let fanoutResult: {
      delivered: string[]
      revoked: string[]
      skippedUnavailable: string[]
    } | null = null
    const needsPersonIds = new Set<string>()
    /** Terminar / Devolver à IA / timeout_resume — cancelar alarme DEC-155 órfão. */
    let handoffTimeoutCleared = false
    /** DEC-234: marcar, remarcar ou cancelar muda o plano da confirmação de presença. */
    let appointmentChanged = false
    const appointmentPushes: Array<{
      kind: AppointmentPushKind
      appointmentId: string
      conversationId: string | null
      serviceId: string | null
      contactId: string | null
    }> = []
    for (const ob of outboxes) {
      let payload: Record<string, unknown> = {}
      try {
        payload = JSON.parse(ob.payloadJson) as Record<string, unknown>
      } catch {
        payload = {}
      }
      // DEC-159: snapshot no D1 central no instante do flag (best-effort).
      if (ob.type === 'conversation.review_flagged') {
        await this.#copyReviewSampleBestEffort(caller.tenantId, payload)
      }
      // DEC-156: push ao entrar handoff (gancho DEC-155 `source: handoff`).
      if (
        ob.type === 'conversation.ai_pause' &&
        payload.aiReplyPaused === true &&
        (payload.source === 'handoff' || payload.source == null) &&
        typeof payload.conversationId === 'string'
      ) {
        needsPersonIds.add(payload.conversationId)
      }
      if (ob.type === 'conversation.ai_pause' && payload.aiReplyPaused === false) {
        handoffTimeoutCleared = true
      }
      if (ob.type.startsWith('appointment.') && ob.type !== 'appointment.presence_updated') {
        appointmentChanged = true
      }
      // DEC-173 + DEC-248(3): confirmado avisa sempre; remarcado e cancelado só pela cliente.
      const appointmentPushKind = appointmentPushKindFor(
        ob.type,
        typeof payload.actorClerkUserId === 'string' ? payload.actorClerkUserId : null,
      )
      if (appointmentPushKind && typeof payload.appointmentId === 'string') {
        appointmentPushes.push({
          kind: appointmentPushKind,
          appointmentId: payload.appointmentId,
          conversationId:
            typeof payload.conversationId === 'string' ? payload.conversationId : null,
          serviceId: typeof payload.serviceId === 'string' ? payload.serviceId : null,
          contactId: typeof payload.contactId === 'string' ? payload.contactId : null,
        })
      }
      const evt = appendRealtimeEvent(
        this.#db,
        {
          tenantId: caller.tenantId,
          type: ob.type,
          entityType: ob.aggregateType,
          entityId: ob.aggregateId,
          eventId: `rt:${ob.idempotencyKey}`,
          payload,
        },
        this.#clock,
      )
      eventSeq = evt.seq
      if (fanout) {
        const fanoutStarted = this.#clock.nowMs()
        const delivered = await this.#deliver(evt)
        fanoutResult = delivered
        this.#currentTimer?.addPhase('fanout_ws', this.#clock.nowMs() - fanoutStarted)
        this.#currentTimer?.addPhase('fanout_membership', delivered.membershipCheckMs ?? 0)
      }
    }
    for (const conversationId of needsPersonIds) {
      await this.#maybePushNeedsPerson(caller.tenantId, conversationId, false)
    }
    for (const apt of appointmentPushes) {
      await this.#maybePushAppointment(caller.tenantId, apt)
    }
    if (appointmentChanged) await this.#syncPresence(caller)
    // DEC-156: escalada aos 5 min — agendar o wake em `alert_after_at`
    // (não esperar só o timeout de 30 min / DEC-155).
    if (needsPersonIds.size > 0) {
      const nextAlert = this.#nextOpenPendingAlertAt(caller.tenantId)
      if (nextAlert != null) await this.#scheduleAlarmNoLaterThan(nextAlert + 500)
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
    } else if (handoffTimeoutCleared) {
      // Terminar / resume: limpa `ai_handoff_timeout_at` mas o setAlarm antigo
      // ficava órfão (#scheduleAlarmNoLaterThan nunca cancela).
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
    }
    return { eventSeq, fanout: fanoutResult }
  }

  /** DEC-234: avisa a agenda de que a presença de um compromisso mudou. */
  async #emitPresenceUpdated(caller: ClinicCaller, appointmentIds: readonly string[]): Promise<void> {
    for (const appointmentId of appointmentIds) {
      await this.#fanoutConfigEvent(caller, 'appointment.presence_updated', 'appointment', appointmentId, {
        appointmentId,
      })
    }
  }

  /**
   * DEC-234: refaz os planos de presença e garante que o alarme acorda na próxima hora de
   * envio ou no próximo prazo. Best-effort: nunca falha a operação que o chamou.
   */
  async #syncPresence(caller: ClinicCaller): Promise<void> {
    try {
      // Na demo o plano é calculado (agenda e laboratório mostram o estado), mas o alarme
      // nunca é armado (#scheduleAlarmNoLaterThan): a pergunta só sai por «Perguntar de novo».
      const changed = syncPresencePlans(this.#db, caller.tenantId, this.#clock)
      await this.#emitPresenceUpdated(caller, changed)
      const next = nextPresenceWakeAt(this.#db, caller.tenantId, this.#clock.nowMs())
      if (next != null) await this.#scheduleAlarmNoLaterThan(next + 500)
    } catch {
      /* best-effort DEC-234 */
    }
  }

  /** DEC-252 (M-107, M-108): números dos últimos 30 dias, comentários guardados e o interruptor. */
  async getClientFeedbackOverview(caller: ClinicCaller): Promise<ClientFeedbackOverview> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return readClientFeedbackOverviewOp(this.#db, caller, this.#clock)
  }

  async updateClientFeedbackSettings(caller: ClinicCaller, input: { enabled?: unknown }): Promise<ClientFeedbackSettings> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const settings = updateClientFeedbackSettingsOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.client_feedback_updated', 'clinic_settings', '1', {
      enabled: settings.enabled,
    })
    return settings
  }

  async getClinicPresenceSettings(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return getPresenceSettingsOp(this.#db, caller, this.#clock)
  }

  async updateClinicPresenceSettings(caller: ClinicCaller, input: UpdatePresenceSettingsInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const settings = updatePresenceSettingsOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.presence_updated', 'clinic_settings', '1', {
      enabled: settings.enabled,
      responseMinutes: settings.responseMinutes,
    })
    await this.#syncPresence(caller)
    return settings
  }

  /** DEC-234: a equipe regista que a cliente confirmou por outro meio, ou pergunta de novo. */
  async setClinicAppointmentPresence(caller: ClinicCaller, input: TeamPresenceInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = setPresenceByTeamOp(this.#db, caller, input, this.#clock, {
      clinicName: await this.#clinicName(caller.tenantId),
    })
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    await this.#emitPresenceUpdated(caller, [result.appointmentId])
    const next = nextPresenceWakeAt(this.#db, caller.tenantId, this.#clock.nowMs())
    if (next != null) await this.#scheduleAlarmNoLaterThan(next + 500)
    return { appointmentId: result.appointmentId, presence: result.presence }
  }

  /**
   * DEC-159 — copia snapshot da conversa flagged para o D1 central.
   * Best-effort: falha não reverte o flag local nem o ack WhatsApp.
   */
  async #copyReviewSampleBestEffort(
    tenantId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const conversationId =
      typeof payload.conversationId === 'string' ? payload.conversationId : null
    const source =
      payload.source === 'client' ||
      payload.source === 'staff' ||
      payload.source === 'auto'
        ? payload.source
        : null
    if (!conversationId || !source) return
    const reason =
      typeof payload.reason === 'string'
        ? payload.reason
        : typeof payload.reviewFlagReason === 'string'
          ? payload.reviewFlagReason
          : null
    const flaggedAt =
      typeof payload.reviewFlaggedAt === 'number'
        ? payload.reviewFlaggedAt
        : this.#clock.nowMs()
    const clientComment =
      typeof payload.clientComment === 'string' && payload.clientComment.trim() !== ''
        ? payload.clientComment.trim()
        : payload.clientComment === null
          ? null
          : undefined
    const clientComments = Array.isArray(payload.clientComments)
      ? payload.clientComments.filter(
          (c): c is string => typeof c === 'string' && c.trim() !== '',
        )
      : undefined
    try {
      const { copyReviewSampleBestEffort } = await import('../review-samples')
      let tenantName: string | null = null
      try {
        const row = await this.env.DB.prepare(
          `SELECT name FROM tenants WHERE id = ?`,
        )
          .bind(tenantId)
          .first<{ name: string }>()
        tenantName = row?.name ?? null
      } catch {
        tenantName = null
      }
      await copyReviewSampleBestEffort({
        clinicDb: this.#db,
        target: { kind: 'd1', db: this.env.DB },
        tenantId,
        tenantName,
        conversationId,
        source,
        reason,
        flaggedAt,
        clientComment,
        clientComments,
        nowMs: this.#clock.nowMs(),
      })
    } catch {
      // Best-effort — retry/dead-letter Em aberto na DEC-159.
    }
  }

  #conversationIdsFromContactDeletedOutbox(
    outboxes: readonly OutboxRow[],
  ): string[] {
    const ids: string[] = []
    for (const ob of outboxes) {
      if (ob.type !== 'contact.deleted') continue
      try {
        const payload = JSON.parse(ob.payloadJson) as {
          conversationIds?: unknown
        }
        if (Array.isArray(payload.conversationIds)) {
          for (const id of payload.conversationIds) {
            if (typeof id === 'string' && id) ids.push(id)
          }
        }
      } catch {
        /* ignore */
      }
    }
    return ids
  }

  async #purgeReviewSamplesForConversations(
    tenantId: string,
    conversationIds: readonly string[],
  ): Promise<void> {
    if (conversationIds.length === 0) return
    try {
      const { deleteReviewSamplesForConversationD1 } = await import(
        '../review-samples'
      )
      for (const conversationId of conversationIds) {
        await deleteReviewSamplesForConversationD1(
          this.env.DB,
          tenantId,
          conversationId,
        )
      }
    } catch {
      /* best-effort */
    }
    try {
      // DEC-252: a cópia central das avaliações sai com o contato.
      const { deleteCentralClientFeedbackForConversation } = await import('../client-feedback/central')
      const { fromD1 } = await import('../db/admin/async-store')
      for (const conversationId of conversationIds) {
        await deleteCentralClientFeedbackForConversation(fromD1(this.env.DB), tenantId, conversationId)
      }
    } catch {
      /* best-effort */
    }
  }

  /** Próximo `alert_after_at` de comunicação pendente aberta (H7 / DEC-156). */
  #nextOpenPendingAlertAt(tenantId: string): number | null {
    return (
      this.#db.get<{ t: number | null }>(
        `SELECT MIN(alert_after_at) AS t FROM pending_communications
         WHERE tenant_id = ? AND status = 'open'`,
        tenantId,
      )?.t ?? null
    )
  }

  /** DEC-156 — push «Precisa de alguém» / reforço (best-effort; app aberta = suppress). */
  async #maybePushNeedsPerson(
    tenantId: string,
    conversationId: string,
    escalate: boolean,
  ): Promise<void> {
    try {
      const row = this.#db.get<{
        display_name: string | null
        pause_reason: string | null
      }>(
        `SELECT ct.display_name AS display_name,
                c.ai_reply_pause_reason AS pause_reason
         FROM conversations c
         JOIN contacts ct
           ON ct.tenant_id = c.tenant_id AND ct.id = c.contact_id
         WHERE c.tenant_id = ? AND c.id = ?`,
        tenantId,
        conversationId,
      )
      const contactLabel = row?.display_name?.trim() || null
      const handoffReason = escalate ? null : row?.pause_reason ?? null
      const { maybeNotifyNeedsPersonPush } = await import('../push/queue-hook')
      await maybeNotifyNeedsPersonPush({
        env: this.env as WorkerBindings,
        clock: this.#clock,
        tenantId,
        conversationId,
        escalate,
        contactLabel,
        handoffReason,
        badgeCount: countUnreadConversations(this.#db, tenantId),
        suppressUserIds: this.#activeViewerUserIds(),
        log: (entry) => {
          console.log(JSON.stringify(entry))
        },
      })
    } catch {
      /* best-effort */
    }
  }

  /** DEC-173 — push de agendamento confirmado (best-effort). */
  async #maybePushAppointment(
    tenantId: string,
    apt: {
      kind: AppointmentPushKind
      appointmentId: string
      conversationId: string | null
      serviceId: string | null
      contactId: string | null
    },
  ): Promise<void> {
    try {
      const aptRow = this.#db.get<{
        contact_label: string | null
        service_id: string | null
        professional_id: string | null
        starts_at: number | null
      }>(
        `SELECT contact_label, service_id, professional_id, starts_at
         FROM appointments WHERE tenant_id = ? AND id = ?`,
        tenantId,
        apt.appointmentId,
      )
      let contactLabel: string | null = null
      if (apt.contactId) {
        contactLabel =
          this.#db.get<{ label: string | null }>(
            `SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULL) AS label
             FROM contacts WHERE tenant_id = ? AND id = ?`,
            tenantId,
            apt.contactId,
          )?.label ?? null
      }
      if (!contactLabel) {
        contactLabel = aptRow?.contact_label ?? null
      }

      const serviceId = apt.serviceId ?? aptRow?.service_id ?? null
      let serviceName: string | null = null
      if (serviceId) {
        const baseName =
          clinicConfig.getService(this.#db, tenantId, serviceId)?.name ?? null
        if (baseName) {
          const zones = clinicConfig.readZoneSnapshots(
            this.#db,
            tenantId,
            'appointment',
            apt.appointmentId,
          )
          serviceName = clinicConfig.zoneLabel(baseName, zones)
        }
      }

      const professionalId = aptRow?.professional_id ?? null
      const professionalName = professionalId
        ? clinicConfig.getResource(this.#db, tenantId, professionalId, this.#clock)
            ?.name ?? null
        : null
      const timezone = clinicConfig.ensureClinicSettings(
        this.#db,
        tenantId,
        this.#clock,
      ).timezone
      const startsAt =
        typeof aptRow?.starts_at === 'number' ? aptRow.starts_at : null

      const { maybeNotifyAppointmentPush } = await import('../push/queue-hook')
      await maybeNotifyAppointmentPush({
        kind: apt.kind,
        env: this.env as WorkerBindings,
        clock: this.#clock,
        tenantId,
        appointmentId: apt.appointmentId,
        conversationId: apt.conversationId,
        contactLabel,
        serviceName,
        startsAt,
        timezone,
        professionalName,
        badgeCount: countUnreadConversations(this.#db, tenantId),
        suppressUserIds: this.#activeViewerUserIds(),
        log: (entry) => {
          console.log(JSON.stringify(entry))
        },
      })
    } catch {
      /* best-effort */
    }
  }

  async listInboxConversations(caller: ClinicCaller, input: ListConversationsInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.listConversationsOp(this.#db, caller, input, this.#clock)
  }

  async getInboxConversation(
    caller: ClinicCaller,
    input: { conversationId: string; messageLimit?: number; before?: number | null },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.getConversationDetailOp(this.#db, caller, input, this.#clock)
  }

  async listInboxContacts(
    caller: ClinicCaller,
    input: {
      q?: string | null
      filter?: ContactDirectoryFilter
      limit?: number
    },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.listContactsDirectoryOp(this.#db, caller, input, this.#clock)
  }

  /** Busca única do painel (DEC-271(c)): pessoa + conversa, etapa e visitas. */
  async searchInboxPeople(caller: ClinicCaller, input: { q?: string | null; limit?: number }) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.searchPeopleOp(this.#db, caller, input, this.#clock)
  }

  async getInboxContact(caller: ClinicCaller, contactId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.getContactDetailOp(this.#db, caller, contactId, this.#clock)
  }

  /** DEC-323 (3): a equipe fecha um pedido da página do cliente. */
  async closeInboxClientWebRequest(caller: ClinicCaller, input: { contactId: string; requestId: string }) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.closeClientWebRequestOp(this.#db, caller, input, this.#clock)
  }

  async assignInboxConversation(caller: ClinicCaller, input: AssignConversationInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.assignConversationOp(this.#db, caller, input, this.#clock)
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    // Assumir limpa `ai_handoff_timeout_at` sem emitir ai_pause — sync do alarme.
    await this.#scheduleNextHandoffTimeout(caller.tenantId)
    return result.value
  }

  async resumeInboxAiReply(caller: ClinicCaller, conversationId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    // DEC-274(6): Devolver à IA avisa o contato; o rascunho da última mensagem do contato
    // enfileira-se antes de o aviso ficar como a última da conversa.
    let job: ReturnType<typeof clinicAi.enqueueLatestUnansweredInbound> = null
    const { outbox, handoverNotice } = clinicInbox.returnConversationToAiOp(
      this.#db,
      caller,
      conversationId,
      this.#clock,
      () => {
        try {
          job = clinicAi.enqueueLatestUnansweredInbound(
            this.#db,
            caller.tenantId,
            conversationId,
            this.#clock,
          )
        } catch {
          /* a retomada não falha se o rascunho não enfileirar */
        }
      },
    )
    const queued = job as ReturnType<typeof clinicAi.enqueueLatestUnansweredInbound>
    if (queued) {
      await this.#scheduleAlarmNoLaterThan(queued.dueAt)
      await this.#emitAiDraftEvent(caller, queued.conversationId, { state: 'queued' })
    }
    if (outbox.length > 0) {
      await this.#fanoutOutboxes(caller, outbox, true)
      await this.#drain(caller)
    } else {
      await this.#scheduleNextHandoffTimeout(caller.tenantId)
    }
    return { aiReplyPause: null as null, handoverNotice }
  }

  async markInboxConversationRead(caller: ClinicCaller, input: MarkReadInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.markConversationReadOp(this.#db, caller, input, this.#clock)
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  async closeInboxConversation(caller: ClinicCaller, input: CloseConversationInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.closeConversationOp(this.#db, caller, input, this.#clock)
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  async flagInboxConversationForReview(
    caller: ClinicCaller,
    input: { conversationId: string },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.flagConversationForReviewOp(
      this.#db,
      caller,
      { conversationId: input.conversationId, source: 'staff', reason: 'staff' },
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result.value
  }

  async clearInboxConversationReviewFlag(
    caller: ClinicCaller,
    input: { conversationId: string },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.clearConversationReviewFlagOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result.value
  }

  async getReviewConversation(
    caller: ClinicCaller,
    input: { conversationId: string; messageLimit?: number; before?: number | null },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.getReviewConversationDetailOp(this.#db, caller, input, this.#clock)
  }

  async listReviewConversations(caller: ClinicCaller, input: ListConversationsInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.listConversationsOp(
      this.#db,
      caller,
      { ...input, filter: 'for_review' },
      this.#clock,
    )
  }

  async blockInboxContact(caller: ClinicCaller, input: BlockContactInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.blockContactOp(this.#db, caller, input, this.#clock)
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  async unblockInboxContact(caller: ClinicCaller, input: UnblockContactInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicInbox.unblockContactOp(this.#db, caller, input, this.#clock)
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  /** DEC-281 — sexo do contato escolhido pela equipe. */
  async setInboxContactSex(
    caller: ClinicCaller,
    input: import('../clinic/profile/contact-sex').SetContactSexInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { setContactSexOp } = await import('../clinic/profile/contact-sex')
    const result = setContactSexOp(this.#db, caller, input, this.#clock)
    await this.#emitContactProfileChanged(caller, input.contactId)
    return result
  }

  /** DEC-349 — aniversário escrito pela equipe na ficha. */
  async setInboxContactBirthday(
    caller: ClinicCaller,
    input: import('../clinic/profile/contact-details').SetContactBirthdayInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { setContactBirthdayOp } = await import('../clinic/profile/contact-details')
    const result = setContactBirthdayOp(this.#db, caller, input, this.#clock)
    await this.#emitContactProfileChanged(caller, input.contactId)
    return result
  }

  /** DEC-349 — foto do contato (o ficheiro já está no R2; devolve o id anterior para apagar). */
  async setInboxContactPhoto(
    caller: ClinicCaller,
    input: import('../clinic/profile/contact-details').SetContactPhotoInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { setContactPhotoOp } = await import('../clinic/profile/contact-details')
    const result = setContactPhotoOp(this.#db, caller, input, this.#clock)
    await this.#emitContactProfileChanged(caller, input.contactId)
    return result
  }

  /** DEC-349 — id da foto atual (a rota do ficheiro só serve a foto em vigor). */
  async getInboxContactPhotoId(caller: ClinicCaller, input: { contactId: string }): Promise<string | null> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { contactPhotoId } = await import('../clinic/profile/contact-details')
    return contactPhotoId(this.#db, caller.tenantId, input.contactId)
  }

  /** DEC-180 — isenção durável do sinal no Contato. */
  async setInboxContactSignalWaive(
    caller: ClinicCaller,
    input: {
      contactId: string
      waived: boolean
      reason?: string | null
      actorClerkUserId: string
      actorDisplayName: string
    },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const { setContactSignalWaiveOp } = await import('../clinic/pix/contact-signal-waive')
    return setContactSignalWaiveOp(this.#db, caller, input, this.#clock)
  }

  /**
   * Envio manual (#33). Devolve `inlineDispatch` para o Worker chamar a Meta
   * já no pedido (ctx.waitUntil); a mensagem de fila de `channel.send` é
   * publicada com atraso e só envia se ninguém tiver reivindicado o envio.
   */
  async sendInboxOutbound(caller: ClinicCaller, input: SendOutboundInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    if (isDemoTenantId(caller.tenantId)) {
      // Contatos fictícios: nunca enfileirar envio WhatsApp.
      throw new ValidationError(
        'demo_clinic_outbound_disabled',
        'Clínica demo: o envio de mensagens está desativado.',
      )
    }
    await this.#sweepStuckOutbound(caller)
    const result = clinicInbox.sendOutboundMessageOp(this.#db, caller, input, this.#clock)
    await this.#fanoutOutboxes(caller, result.outbox, true)
    const sendRow = result.outbox.find((o) => isChannelSendType(o.type)) ?? null
    await this.#drain(
      caller,
      sendRow
        ? { delayed: new Set([sendRow.id]), delaySeconds: OUTBOUND_INLINE_FALLBACK_DELAY_S }
        : undefined,
    )
    if (sendRow) {
      // Rede de segurança: resolve o envio se nem o inline nem a fila trouxerem resultado.
      await this.#scheduleAlarmNoLaterThan(
        this.#clock.nowMs() + OUTBOUND_PENDING_STALE_MS + 5_000,
      )
    }
    try {
      const nextIdle = nextIdleDueAt(this.#db, caller.tenantId)
      if (nextIdle != null) await this.#scheduleAlarmNoLaterThan(nextIdle)
    } catch {
      /* best-effort DEC-087 */
    }
    const inlineDispatch: ClinicOutboxQueueMessage | null = sendRow
      ? {
          source: 'clinic_outbox',
          tenantId: caller.tenantId,
          eventId: sendRow.id,
          type: sendRow.type,
          idempotencyKey: sendRow.idempotencyKey,
          entity: { type: sendRow.aggregateType, id: sendRow.aggregateId },
          occurredAt: sendRow.occurredAt,
          payload: JSON.parse(sendRow.payloadJson) as Record<string, unknown>,
        }
      : null
    return { ...result.value, inlineDispatch }
  }

  /** Reivindica o envio de um outbox `channel.send` (inline ou fila). */
  async claimOutboundSend(
    caller: ClinicCaller,
    input: { outboxEventId: string; idempotencyKey: string },
  ): Promise<ClaimOutboundSendResult> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const r = claimOutboundSendOp(this.#db, caller, input, this.#clock)
    if (r.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, r.outbox, true)
      await this.#drain(caller)
    }
    return r.value
  }

  /** Liberta o claim quando a Meta não chegou a ser chamada. */
  async releaseOutboundSend(
    caller: ClinicCaller,
    input: { outboxEventId: string; idempotencyKey: string },
  ): Promise<{ released: boolean }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return releaseOutboundSendOp(this.#db, caller, input)
  }

  /** DEC-302 — recusa temporária da Meta: troca o claim por uma espera. */
  async deferOutboundSend(
    caller: ClinicCaller,
    input: { outboxEventId: string; idempotencyKey: string },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const r = deferOutboundSendOp(this.#db, caller, input, this.#clock)
    // O sweep tem de acordar depois da espera, caso ninguém volte a tentar.
    if (r.deferred) await this.#scheduleAlarmNoLaterThan(r.retryAt + OUTBOUND_CLAIM_STALE_MS + 1_000)
    return r
  }

  /** DEC-188 — reivindica job LLM antes do AI Gateway (consumer da fila). */
  async claimLlmJob(
    caller: ClinicCaller,
    input: { jobId: string; idempotencyKey: string },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = claimLlmJobForTenant(this.#db, caller.tenantId, input, this.#clock)
    if (result.status === 'claimed' || result.status === 'done' || result.status === 'in_flight') {
      return { status: result.status, job: result.job }
    }
    if (result.status === 'failed' || result.status === 'resolved_stale') {
      return { status: result.status, job: result.job }
    }
    return { status: 'missing' as const }
  }

  /**
   * DEC-188 — aplica resultado Claude (extract/redact) no DO.
   * Apply fica fino: sem `#runAutoDraftsWork` no mesmo isolate (Lab: CPU no
   * ca03/redact quando apply+resume empilhavam). O Worker chama
   * `runAutoDrafts` à parte quando `resumeAutodraft` é true.
   */
  async applyLlmResult(
    caller: ClinicCaller,
    input: ApplyLlmResultInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const usage = this.#aiUsageRecorder(caller.tenantId)
    const deps = this.#aiAssistDeps(
      clinicAi.toAiAssistDeps(await this.#aiRpcDeps(caller.tenantId), this.#aiGuards(caller.tenantId, usage)),
    )
    // DEC-239: etiqueta fechada → handler do código; aberta → redator validado.
    const outcome = await (closedIntentLabel(input.result.intent)
      ? applyClosedIntentOp(this.#db, caller, this.#clock, deps, input)
      : applyLlmResultOp(this.#db, caller, this.#clock, deps, input)
    ).finally(() => usage?.flush())
    if (outcome.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, outcome.outbox, true)
      await this.#drain(caller)
    }
    if (outcome.job) {
      await this.#emitAiDraftEvent(caller, outcome.job.conversationId, {
        state: outcome.status === 'applied' ? 'generating' : outcome.status,
      })
    }
    return {
      status: outcome.status,
      resumeAutodraft: outcome.resumeAutodraft,
      conversationId: outcome.job?.conversationId ?? null,
      reason: outcome.reason,
      ...(outcome.computedFacts ? { computedFacts: outcome.computedFacts } : {}),
      ...(outcome.faqFraming ? { faqFraming: outcome.faqFraming } : {}),
    }
  }

  /** DEC-188 — falha de Gateway/timeout/lease → DEC-107. */
  async failLlmJob(caller: ClinicCaller, input: FailLlmJobInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    // DEC-295: a falha de um job de enquadramento da FAQ envia a entrada inteira, não a DEC-107.
    const usage = this.#aiUsageRecorder(caller.tenantId)
    const deps = this.#aiAssistDeps(
      clinicAi.toAiAssistDeps(await this.#aiRpcDeps(caller.tenantId), this.#aiGuards(caller.tenantId, usage)),
    )
    const outcome =
      (await failFaqFramingJobOp(this.#db, caller, this.#clock, deps, input).finally(() => usage?.flush())) ??
      failLlmJobOp(this.#db, caller, this.#clock, input)
    if (outcome.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, outcome.outbox, true)
      await this.#drain(caller)
    }
    if (outcome.job) {
      await this.#emitAiDraftEvent(caller, outcome.job.conversationId, {
        state: 'failed',
      })
    }
    return { status: outcome.status, reason: outcome.reason }
  }

  /** DEC-188 / Lab — jobs LLM ainda abertos para poll no Worker. */
  async listOpenLlmJobs(
    caller: ClinicCaller,
    input: { conversationId: string },
  ): Promise<LlmQueueMessage[]> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return this.#db
      .all<{
        id: string
        conversation_id: string
        message_id: string
        purpose: string
        idempotency_key: string
      }>(
        `SELECT id, conversation_id, message_id, purpose, idempotency_key FROM llm_jobs
         WHERE tenant_id = ? AND conversation_id = ? AND state IN ('queued', 'claimed')
         ORDER BY created_at`,
        caller.tenantId,
        input.conversationId,
      )
      .map((r) => ({
        source: 'llm_job' as const,
        tenantId: caller.tenantId,
        jobId: r.id,
        conversationId: r.conversation_id,
        messageId: r.message_id,
        purpose: 'redact' as const,
        idempotencyKey: r.idempotency_key,
      }))
  }

  async #sweepStuckOutbound(caller: ClinicCaller): Promise<number | null> {
    try {
      const swept = sweepStuckOutboundOp(this.#db, caller, this.#clock)
      if (swept.outbox.length > 0) {
        await this.#fanoutOutboxes(caller, swept.outbox, true)
        await this.#drain(caller)
      }
      return swept.nextCheckAt
    } catch {
      return null
    }
  }

  /** DEC-225 — idempotente: limpa handoff/Assumir após sucesso na página (já booked). */
  async #resumeAiAfterClientWebIfNeeded(
    caller: ClinicCaller,
    conversationId: string,
  ): Promise<void> {
    const outbox = resumeAiAfterClientWebSuccess(
      this.#db,
      caller.tenantId,
      conversationId,
      this.#clock,
    )
    if (outbox.length === 0) return
    await this.#fanoutOutboxes(caller, outbox, true)
    await this.#drain(caller)
    await this.#scheduleNextHandoffTimeout(caller.tenantId)
  }

  /**
   * DEC-155 — agenda o alarme do timeout de handoff se houver prazo pendente.
   * Sem prazos: cancela o alarme órfão e volta a armar o próximo wake (idle/…).
   * Terminar / Assumir / resume precisam disto — `#scheduleAlarmNoLaterThan`
   * nunca apaga nem atrasa um setAlarm já feito no handoff.
   */
  async #scheduleNextHandoffTimeout(tenantId: string): Promise<void> {
    const nextTimeout = nextHandoffTimeoutAt(this.#db, tenantId)
    if (nextTimeout != null) {
      await this.#scheduleAlarmNoLaterThan(nextTimeout + 500)
      // DEC-208: timeout_resume (e outros outbound) podem ter rearmado idle_due_at
      // no mesmo sweep. Com outro handoff pendente, o early-return antigo nunca
      // lia o idle — o DO dormia até ao outro timeout e a conversa ficava aberta.
      const nextIdle = nextIdleDueAt(this.#db, tenantId)
      if (nextIdle != null) await this.#scheduleAlarmNoLaterThan(nextIdle + 500)
      return
    }
    await this.#rearmAlarmAfterHandoffCleared(tenantId)
  }

  /** Próximo wake que não é o timeout DEC-155 (alarme partilhado do DO). */
  #nextWakeAtExcludingHandoff(tenantId: string): number | null {
    const times: number[] = []
    const idle = nextIdleDueAt(this.#db, tenantId)
    if (idle != null) times.push(idle + 500)
    const alert = this.#nextOpenPendingAlertAt(tenantId)
    if (alert != null) times.push(alert + 500)
    const apt = nextOpenAppointmentEndAt(this.#db, tenantId, this.#clock.nowMs())
    if (apt != null) times.push(apt + 500)
    const presence = nextPresenceWakeAt(this.#db, tenantId, this.#clock.nowMs())
    if (presence != null) times.push(presence + 500)
    const draft = clinicAi.nextAutoDraftDueAt(this.#db, tenantId)
    if (draft != null) times.push(draft)
    try {
      const pix = clinicPix.peekNextPixExpiryOp(
        this.#db,
        workerCaller(tenantId),
        this.#clock,
      )
      if (pix != null) times.push(pix)
    } catch {
      /* best-effort */
    }
    if (times.length === 0) return null
    return Math.min(...times)
  }

  async #rearmAlarmAfterHandoffCleared(tenantId: string): Promise<void> {
    const storage = this.ctx.storage as {
      getAlarm?: () => Promise<number | null>
      setAlarm?: (t: number) => Promise<void>
      deleteAlarm?: () => Promise<void>
    }
    if (typeof storage.deleteAlarm !== 'function' && typeof storage.setAlarm !== 'function') {
      return
    }
    // Demo/Lab: nunca rearmar — o alarme apaga jobs e compete com labTurn inline.
    if (isDemoTenantId(tenantId)) {
      if (typeof storage.deleteAlarm === 'function') {
        await storage.deleteAlarm()
        this.#scheduledAlarmAt = null
      }
      return
    }
    const plan = planAlarmAfterHandoffCleared(this.#nextWakeAtExcludingHandoff(tenantId))
    if (typeof storage.deleteAlarm === 'function') {
      await storage.deleteAlarm()
      this.#scheduledAlarmAt = null
    }
    if (plan.action === 'set' && typeof storage.setAlarm === 'function') {
      await storage.setAlarm(plan.at)
      this.#scheduledAlarmAt = plan.at
    }
  }

  async #scheduleAlarmNoLaterThan(at: number): Promise<void> {
    const storage = this.ctx.storage as {
      getAlarm?: () => Promise<number | null>
      setAlarm?: (t: number) => Promise<void>
    }
    if (typeof storage.setAlarm !== 'function') return
    // Demo/Lab: labTurn corre autodrafts inline. O alarme na demo faz
    // DELETE ai_autodraft_jobs e, com debounce pending 300 ms, dispara
    // entre o enqueue e o runAutoDrafts → aiOutcomes [] (silêncio opaco).
    const bound = getBoundTenant(this.#db)
    if (bound && isDemoTenantId(bound.tenantId)) return
    // Cache só vale para um alarme ainda futuro: quando o alarme dispara o runtime
    // apaga-o, e um valor passado aqui suprimia todos os setAlarm seguintes.
    if (canSkipAlarmSchedule(this.#scheduledAlarmAt, at, this.#clock.nowMs())) return
    const startedMs = this.#clock.nowMs()
    let getMs = 0
    let setMs = 0
    const current =
      typeof storage.getAlarm === 'function'
        ? await (async () => {
            const t0 = this.#clock.nowMs()
            const v = await storage.getAlarm!()
            getMs = this.#clock.nowMs() - t0
            return v
          })()
        : null
    if (current != null && current <= at) {
      this.#scheduledAlarmAt = current
      this.#currentTimer?.addPhase('storage_get_alarm', getMs)
      this.#currentTimer?.addPhase('storage_set_alarm', 0)
      return
    }
    const tSet = this.#clock.nowMs()
    await storage.setAlarm(at)
    setMs = this.#clock.nowMs() - tSet
    this.#scheduledAlarmAt = at
    this.#currentTimer?.addPhase('storage_get_alarm', getMs)
    this.#currentTimer?.addPhase('storage_set_alarm', setMs)
    this.#currentTimer?.addPhase('alarm_schedule_total', this.#clock.nowMs() - startedMs)
  }

  /**
   * Clínica demo de staging (backlog item 3). Só para `isDemoTenantId`;
   * a rota Worker exige staging + DEMO_SEED_ENABLED + DEMO_SEED_TOKEN.
   */
  async seedDemoClinic(
    caller: ClinicCaller,
    opts: { ownerClerkUserId: string; ownerDisplayName?: string },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    if (!isDemoTenantId(caller.tenantId)) {
      throw new TenantMismatchError('seed demo só para a clínica demo')
    }
    return seedDemoClinicOp(this.#db, caller, this.#clock, opts)
  }

  /**
   * DEC-186 — turno do laboratório: a cliente fictícia fala (texto) ou toca (botão/lista)
   * sem passar pelo WhatsApp. Só tenant demo em staging; nada sai para a Meta.
   */
  async labTurn(caller: ClinicCaller, input: LabTurnInput): Promise<LabTurnResult> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    this.#assertLabAllowed(caller)
    this.#ensureDemoSeededForLab(caller)
    // Cancelar alarme órfão: na demo o handler competia com o autodraft inline.
    try {
      await this.ctx.storage.deleteAlarm()
      this.#scheduledAlarmAt = null
    } catch {
      /* best-effort */
    }
    const key = `lab:turns:${labDay(this.#clock.nowMs())}`
    const used = (await this.ctx.storage.get<number>(key)) ?? 0
    return runLabTurn(
      this.#db,
      caller.tenantId,
      input,
      {
        nowMs: () => this.#clock.nowMs(),
        newId: () => crypto.randomUUID(),
        ingest: async (i) => {
          const r = await this.ingestMessage(
            caller,
            {
              providerEventKey: i.providerEventKey,
              channel: WHATSAPP_CHANNEL_ID,
              address: i.waId,
              displayName: i.displayName,
              body: i.body,
            },
            i.quiet ? { drain: false, fanout: false } : {},
          )
          return { conversationId: r.conversationId, contactId: r.contactId }
        },
        click: (i) =>
          this.handleProposalButtonClick(caller, {
            tenantId: caller.tenantId,
            contactId: i.contactId,
            conversationId: i.conversationId,
            buttonId: i.buttonId,
            buttonTitle: i.buttonTitle,
            providerEventKey: i.providerEventKey,
          }),
        runAutoDrafts: async (opts) =>
          (
            await this.#runAutoDraftsWork(caller, null, {
              conversationId: opts.conversationId,
              limit: opts.limit ?? 1,
            })
          ).map((o) => ({
            status: o.status,
            conversationId: o.conversationId,
            ...(o.reason ? { reason: o.reason } : {}),
          })),
        settleOutbound: async (row) => {
          await this.applyOutboundSendResult(caller, labApplyInput(row))
        },
      },
      {
        used,
        cap: labMaxTurnsDaily(this.env),
        commit: (n) => this.ctx.storage.put(key, n),
      },
    )
  }

  /** DEC-186 — instantâneo do estado da clínica demo para o laboratório (só leitura). */
  async labState(
    caller: ClinicCaller,
    input: { waId: string; messageLimit?: number },
  ): Promise<LabStateResult> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    this.#assertLabAllowed(caller)
    this.#ensureDemoSeededForLab(caller)
    const used = (await this.ctx.storage.get<number>(`lab:turns:${labDay(this.#clock.nowMs())}`)) ?? 0
    return readLabState(this.#db, caller.tenantId, input, { used, cap: labMaxTurnsDaily(this.env) })
  }

  /**
   * DEC-188 — depois do wait LLM no Worker: settle outbound + mensagens do turno.
   */
  async labCollectAfterLlm(
    caller: ClinicCaller,
    input: { conversationId: string; sinceMs: number; cursor?: LabTurnCursor; waId: string },
  ): Promise<LabTurnResult> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    this.#assertLabAllowed(caller)
    const used = (await this.ctx.storage.get<number>(`lab:turns:${labDay(this.#clock.nowMs())}`)) ?? 0
    return collectLabTurnAfterLlm(
      this.#db,
      caller.tenantId,
      { conversationId: input.conversationId, sinceMs: input.sinceMs, cursor: input.cursor },
      {
        nowMs: () => this.#clock.nowMs(),
        settleOutbound: async (row) => {
          await this.applyOutboundSendResult(caller, labApplyInput(row))
        },
      },
      { used, cap: labMaxTurnsDaily(this.env) },
    )
  }

  /**
   * DEC-186 fase 2 — configuração da clínica demo pelo laboratório. Lista fechada de
   * operações que reutilizam os métodos do painel (validação, auditoria e eventos iguais).
   * Sem apagar serviços ou salas: desativar chega para ajustar um teste.
   */
  /** DEC-186 — repõe agenda futura da demo (marcações, propostas e holds pendentes). */
  async labReset(
    caller: ClinicCaller,
    input: { dryRun?: boolean; waId?: string },
  ): Promise<unknown> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    this.#assertLabResetTenant(caller)
    if (isDemoTenantId(caller.tenantId)) {
      this.#ensureDemoSeededForLab(caller)
    }
    const { labResetAgenda } = await import('../lab/reset')
    return labResetAgenda(this.#db, caller, this.#clock, {
      ...input,
      protectionEnv: { LAB_RESET_PROTECTED_WAIDS: this.env.LAB_RESET_PROTECTED_WAIDS },
    })
  }

  async labConfig(caller: ClinicCaller, op: string, payload: Record<string, unknown>): Promise<unknown> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    this.#assertLabAllowed(caller)
    this.#ensureDemoSeededForLab(caller)
    switch (op) {
      case 'get':
        return this.getConfigSnapshot(caller)
      case 'readiness':
        return this.getConfigReadiness(caller)
      case 'service':
        return this.upsertClinicService(caller, payload as unknown as UpsertServiceInput)
      case 'service_active':
        return this.setClinicServiceActive(caller, String(payload.serviceId ?? ''), payload.active === true)
      case 'zones': {
        const serviceId = String(payload.serviceId ?? '').trim()
        if (!serviceId) {
          throw new ValidationError('invalid_zones', 'serviceId obrigatório')
        }
        if (!Array.isArray(payload.zones)) {
          throw new ValidationError('invalid_zones', 'zones deve ser uma lista')
        }
        return this.replaceClinicServiceZones(
          caller,
          serviceId,
          payload.zones as ServiceZoneInput[],
        )
      }
      case 'combos': {
        const serviceId = String(payload.serviceId ?? '').trim()
        if (!serviceId) {
          throw new ValidationError('invalid_combos', 'serviceId obrigatório')
        }
        return this.replaceClinicServiceCombos(caller, serviceId, parseServiceComboInputs(payload.combos))
      }
      case 'resource':
        return this.upsertClinicResource(caller, payload as unknown as UpsertResourceInput)
      case 'resource_active':
        return this.setClinicResourceActive(caller, String(payload.resourceId ?? ''), payload.active === true)
      case 'windows':
        return this.setClinicWeeklyWindows(caller, payload as unknown as SetWeeklyWindowsInput)
      case 'block':
        return this.createClinicBlock(caller, payload as unknown as CreateBlockInput)
      case 'ai_assist': {
        const settings = await this.setClinicAiAssistEnabled(caller, payload.enabled === true)
        // Lab: canal sintético para o outbound e o readiness (nada para a Meta).
        if (payload.enabled === true) {
          clinicWhatsapp.syncWhatsappChannel(
            this.#db,
            caller.tenantId,
            {
              status: 'connected',
              bindingId: 'lab-demo-binding',
              phoneNumberId: 'lab-demo-phone',
              wabaId: 'lab-demo-waba',
              displayPhone: '+550000000000',
              displayName: 'Clínica Demo Lab',
              connectedBy: caller.actorId ?? 'lab:mcp',
              connectedAt: this.#clock.nowMs(),
              action: 'channel_connected',
            },
            this.#clock,
          )
        }
        return settings
      }
      case 'signal':
        // DEC-292: só o interruptor global; valor, prazo e regras ficam como estão.
        return this.updatePixSignalSettings(caller, { enabled: payload.enabled === true })
      case 'unmatched_terms':
        return this.listClinicUnmatchedTerms(caller)
      default:
        throw new ValidationError('lab_config_op_unknown', `Operação desconhecida: ${op}`)
    }
  }

  #assertLabAllowed(caller: ClinicCaller): void {
    if (!isDemoTenantId(caller.tenantId) || this.env.ENVIRONMENT !== 'staging') {
      throw new TenantMismatchError('laboratório só para a clínica demo em staging')
    }
  }

  #assertLabResetTenant(caller: ClinicCaller): void {
    assertLabResetEnvironment(this.env)
    assertLabResetTenant(caller.tenantId)
  }

  async seedInboxDemo(caller: ClinicCaller, opts: { force?: boolean } = {}) {
    if (!isDevelopmentEnv(this.env)) {
      throw new TenantMismatchError('harness indisponível fora de development')
    }
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicInbox.seedSyntheticInboxOp(this.#db, caller, this.#clock, opts)
  }

  /** Metadados de anexo (#34) — sem I/O R2 neste DO. */
  async createPendingAttachment(
    caller: ClinicCaller,
    input: CreatePendingAttachmentInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicAttachments.createPendingAttachmentOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
  }

  async markAttachmentReady(caller: ClinicCaller, input: MarkAttachmentReadyInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicAttachments.markAttachmentReadyOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutAttachmentChange(caller, row)
    return row
  }

  async markAttachmentFailed(caller: ClinicCaller, input: MarkAttachmentFailedInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicAttachments.markAttachmentFailedOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutAttachmentChange(caller, row)
    return row
  }

  async linkAttachmentToMessage(
    caller: ClinicCaller,
    input: LinkAttachmentToMessageInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicAttachments.linkAttachmentToMessageOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutAttachmentChange(caller, row)
    return row
  }

  async getAttachment(caller: ClinicCaller, attachmentId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicAttachments.getAttachmentOp(
      this.#db,
      caller,
      attachmentId,
      this.#clock,
    )
  }

  async listMessageAttachments(caller: ClinicCaller, messageId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    return clinicAttachments.listAttachmentsForMessage(
      this.#db,
      meta.tenantId,
      messageId,
    )
  }

  async listConversationAttachments(caller: ClinicCaller, conversationId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    return clinicAttachments.listAttachmentsForConversation(
      this.#db,
      meta.tenantId,
      conversationId,
    )
  }

  async listOrphanAttachments(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    return clinicAttachments.listOrphanCandidates(
      this.#db,
      meta.tenantId,
      this.#clock.nowMs(),
    )
  }

  async softDeleteAttachment(caller: ClinicCaller, attachmentId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicAttachments.softDeleteAttachmentOp(
      this.#db,
      caller,
      attachmentId,
      this.#clock,
    )
    await this.#fanoutAttachmentChange(caller, row)
    return row
  }

  /**
   * Exclusão de contacto (#43 / REQ-071). R2 fica a cargo do Worker
   * com `deletedAttachmentIds` (fora de transactionSync).
   */
  async deleteContact(caller: ClinicCaller, contactId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicRetention.deleteContactOp(
      this.#db,
      caller,
      contactId,
      this.#clock,
    )
    // DEC-159 / REQ-071: apagar amostras centrais das conversas removidas.
    const deletedConversationIds = this.#conversationIdsFromContactDeletedOutbox(
      result.outbox,
    )
    await this.#purgeReviewSamplesForConversations(
      caller.tenantId,
      deletedConversationIds,
    )
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  /** STAGING-ONLY: gate de ambiente/papel/confirmação no Worker (src/clinic-reset). */
  async resetClinicOperationalData(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicRetention.resetClinicOperationalData(this.#db, caller, this.#clock)
  }

  /** STAGING-ONLY: apaga todos os compromissos da clínica (painel / clear-appointments). */
  async clearClinicAppointments(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicRetention.clearClinicAppointments(this.#db, caller, this.#clock)
  }

  async wipeClinicOperationalData(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicRetention.wipeClinicOperationalData(this.#db, caller, this.#clock)
  }

  async getClinicPurgeState(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    return clinicRetention.getClinicPurgeState(this.#db)
  }

  /** Resumo do Início (TEL-14 / DEC-240). */
  async getHomeSummary(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicHome.homeSummaryOp(this.#db, caller, this.#clock)
  }

  async listPipelineOpportunities(caller: ClinicCaller, input: ListOpportunitiesInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPipeline.listOpportunitiesOp(this.#db, caller, input, this.#clock)
  }

  async getPipelineOpportunity(caller: ClinicCaller, opportunityId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPipeline.getOpportunityOp(this.#db, caller, opportunityId, this.#clock)
  }

  async movePipelineStage(caller: ClinicCaller, input: MoveStageInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPipeline.moveOpportunityStageOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  async linkPipelineAppointment(caller: ClinicCaller, input: LinkAppointmentInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPipeline.linkAppointmentOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  async reopenPipelineOpportunity(caller: ClinicCaller, input: ReopenOpportunityInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPipeline.reopenOpportunityCycleOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutOutboxes(caller, result.outbox, true)
    await this.#drain(caller)
    return result.value
  }

  async seedPipelineDemo(caller: ClinicCaller, opts: { force?: boolean } = {}) {
    if (!isDevelopmentEnv(this.env)) {
      throw new TenantMismatchError('harness indisponível fora de development')
    }
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPipeline.seedSyntheticPipelineOp(this.#db, caller, this.#clock, opts)
  }

  /** Snapshot de reconciliação — lista recente + seq (REQ-021 / #23/#30). */
  async listInboxSnapshot(caller: ClinicCaller, viewerClerkUserId?: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const listed = clinicInbox.listConversationsOp(
      this.#db,
      caller,
      { filter: 'all', limit: 50, viewerClerkUserId },
      this.#clock,
    )
    const pipeline = clinicPipeline.listOpportunitiesOp(
      this.#db,
      caller,
      { limit: 100 },
      this.#clock,
    )
    return {
      eventSeq: getLastEventSeq(this.#db),
      conversations: listed.items,
      counts: listed.counts,
      opportunities: pipeline.items,
      opportunityCounts: pipeline.counts,
    }
  }

  async drainOutbox(caller: ClinicCaller): Promise<{ published: string[]; failed: string[] }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return this.#drain(caller)
  }

  async acknowledgeResult(
    caller: ClinicCaller,
    result: ConsumerResult,
  ): Promise<{ processingState: string }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    if (result.tenantId !== caller.tenantId) {
      throw new TenantMismatchError(
        `result.tenantId=${result.tenantId} caller=${caller.tenantId}`,
      )
    }
    const row = acknowledgeOutboxResult(this.#db, result)
    return { processingState: row.processingState }
  }

  async listSyntheticContacts(caller: ClinicCaller): Promise<
    Array<{ id: string; waId: string; displayName: string | null }>
  > {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    return listContacts(this.#db, meta.tenantId).map((c) => ({
      id: c.id,
      waId: c.address,
      displayName: c.displayName,
    }))
  }

  /**
   * Fence local + fecho de sockets (ADR-0009).
   * Chamado pelo Worker após commit D1; best-effort.
   */
  async applyUserFence(input: {
    tenantId: string
    clerkUserId: string
    reason: string
    source: FenceSource
  }): Promise<{ ok: true; closedConnections: string[]; authEpoch: number }> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    bindOrAssertTenant(this.#db, workerCaller(input.tenantId), this.#clock)

    const denial = denyUserAccess(this.#db, this.#clock, {
      clerkUserId: input.clerkUserId,
      reason: input.reason,
      source: input.source,
    })
    // DEC-248(2): o membro revogado não fica com estado de «visto» na agenda.
    clinicScheduling.forgetMemberAgendaSeen(this.#db, input.tenantId, input.clerkUserId)
    const closed = closeUserSockets(
      this.#asDeliverySockets(),
      input.tenantId,
      input.clerkUserId,
      input.reason === 'support_revoked' ? 'support_revoked' : 'membership_revoked',
    )
    return { ok: true, closedConnections: closed, authEpoch: denial.authEpoch }
  }

  /**
   * Fecha só as ligações de uma sessão de suporte (ADR-0017 §4). Não cria denial: o subject real,
   * ligado em simultâneo, mantém o acesso.
   */
  async applySupportSessionFence(input: {
    tenantId: string
    supportSessionId: string
    reason: 'support_revoked' | 'session_expired'
  }): Promise<{ ok: true; closedConnections: string[] }> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    const closed = closeSupportSessionSockets(
      this.#asDeliverySockets(),
      input.tenantId,
      input.supportSessionId,
      input.reason,
    )
    return { ok: true, closedConnections: closed }
  }

  async applyTenantSuspended(input: {
    tenantId: string
    source: FenceSource
  }): Promise<{ ok: true; closedConnections: string[]; authEpoch: number }> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    bindOrAssertTenant(this.#db, workerCaller(input.tenantId), this.#clock)

    const fence = setTenantSuspendedFence(this.#db, this.#clock, true)
    const closed = closeAllSockets(
      this.#asDeliverySockets(),
      input.tenantId,
      'tenant_not_active',
    )
    return { ok: true, closedConnections: closed, authEpoch: fence.authEpoch }
  }

  /** Reativação: limpa fence de tenant; não reabre memberships revogados. */
  async applyTenantReactivated(input: {
    tenantId: string
    source: FenceSource
  }): Promise<{ ok: true; closedConnections: string[]; authEpoch: number }> {
    this.#ensureReady()
    this.#assertInstanceTenant(workerCaller(input.tenantId))
    bindOrAssertTenant(this.#db, workerCaller(input.tenantId), this.#clock)

    const fence = setTenantSuspendedFence(this.#db, this.#clock, false)
    return { ok: true, closedConnections: [], authEpoch: fence.authEpoch }
  }

  /**
   * Test harness: força authority map (cache positivo antigo / unavailable).
   * Não expor em rotas de produto.
   */
  async setAuthorityOverrideForTests(
    grants: Record<string, 'owner' | 'attendant' | 'deny' | 'unavailable'>,
  ): Promise<{ ok: true }> {
    if (!isDevelopmentEnv(this.env)) {
      throw new TenantMismatchError('harness indisponível fora de development')
    }
    this.#ensureReady()
    const map = new Map(
      Object.entries(grants) as Array<[string, 'owner' | 'attendant' | 'deny' | 'unavailable']>,
    )
    this.#authorityOverride = createMapAccessAuthority(map)
    return { ok: true }
  }

  async clearAuthorityOverrideForTests(): Promise<{ ok: true }> {
    this.#authorityOverride = null
    return { ok: true }
  }

  /**
   * Harness #472: grava ou limpa BookingFrame e faz fan-out de `booking_frame.updated`
   * (inclui clear sem resposta à cliente). Só development + clinic-demo-*.
   */
  async harnessBookingFrameUpdated(
    caller: ClinicCaller,
    input: {
      conversationId: string
      action: 'save' | 'clear'
      serviceId?: string
    },
  ): Promise<{
    ok: true
    action: 'save' | 'clear'
    outboxType: string | null
    fanout: { delivered: string[]; revoked: string[]; skippedUnavailable: string[] } | null
  }> {
    if (!isDevelopmentEnv(this.env)) {
      throw new TenantMismatchError('harness indisponível fora de development')
    }
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    const outboxes: OutboxRow[] = []
    if (input.action === 'clear') {
      const ob = clearBookingFrame(
        this.#db,
        caller.tenantId,
        input.conversationId,
        this.#clock,
      )
      if (ob) outboxes.push(ob)
    } else {
      const serviceId = input.serviceId?.trim() || 'svc_harness_bf'
      const { outbox } = saveBookingFrame(
        this.#db,
        caller.tenantId,
        input.conversationId,
        {
          serviceId,
          phase: 'coletando',
          date: '2026-11-06',
          time: '14:00',
          catalogVersion: 'harness:1',
        },
        this.#clock,
      )
      if (outbox) outboxes.push(outbox)
    }
    const fanout =
      outboxes.length > 0
        ? (await this.#fanoutOutboxes(caller, outboxes, true)).fanout
        : null
    return {
      ok: true,
      action: input.action,
      outboxType: outboxes[0]?.type ?? null,
      fanout,
    }
  }

  /** Revalida sockets hibernados/ativos sem fan-out de domínio. */
  async revalidateOpenSockets(caller: ClinicCaller): Promise<{
    live: number
    revoked: number
    skippedUnavailable: number
  }> {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)

    let live = 0
    let revoked = 0
    let skippedUnavailable = 0
    const authority = this.#authority()

    for (const ws of this.#asDeliverySockets()) {
      const attachment = ws.deserializeAttachment()
      if (!attachment || attachment.tenantId !== caller.tenantId) continue

      if (attachment.supportSessionId) {
        const sess = authority.checkSupportSession
          ? await authority.checkSupportSession(attachment.tenantId, attachment.supportSessionId, this.#clock.nowMs())
          : ({ status: 'unavailable' } as const)
        if (sess.status === 'unavailable') {
          skippedUnavailable += 1
          continue
        }
        if (sess.status === 'deny') {
          closeSupportSessionSockets([ws], caller.tenantId, attachment.supportSessionId, sess.reason)
          revoked += 1
          continue
        }
      }
      const decision = await authority.checkMembership(
        attachment.tenantId,
        attachment.clerkUserId,
      )
      if (decision.status === 'unavailable') {
        skippedUnavailable += 1
        continue
      }
      if (decision.status === 'deny') {
        denyUserAccess(this.#db, this.#clock, {
          clerkUserId: attachment.clerkUserId,
          reason: decision.reason,
          source: 'authority_recheck',
        })
        closeUserSockets(
          [ws],
          caller.tenantId,
          attachment.clerkUserId,
          decision.reason,
        )
        revoked += 1
        continue
      }
      live += 1
    }

    return { live, revoked, skippedUnavailable }
  }

  /**
   * O perfil do contato (foto, aniversário, sexo, nome de tratamento) mudou, pela equipe ou pela
   * cliente na página. Cada tela do painel guarda a sua cópia do contato (ficha, cabeçalho da
   * conversa, lista): sem este sinal só relia quem fez a mudança. Sem PII no payload. Best-effort:
   * a mudança já está gravada e nunca falha por causa do aviso.
   */
  async #emitContactProfileChanged(caller: ClinicCaller, contactId: string): Promise<void> {
    try {
      await this.#fanoutConfigEvent(caller, 'contact.profile_changed', 'contact', contactId, { contactId })
    } catch {
      /* best-effort */
    }
  }

  async #fanoutConfigEvent(
    caller: ClinicCaller,
    type: string,
    entityType: string,
    entityId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const evt = appendRealtimeEvent(
      this.#db,
      {
        tenantId: caller.tenantId,
        type,
        entityType,
        entityId,
        payload,
        audience: 'all',
      },
      this.#clock,
    )
    await this.#deliver(evt)
  }

  async getConfigSnapshot(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.getConfigSnapshotOp(this.#db, caller, this.#clock)
  }

  async getConfigReadiness(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.getReadinessOp(this.#db, caller, this.#clock)
  }

  async reviewClinicServices(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.reviewClinicServicesOp(this.#db, caller, this.#clock)
  }

  /**
   * Espelho do canal WhatsApp (#31). Chamado pelo Worker após bind/release no D1.
   * Não armazena tokens — só estado de UI/readiness.
   */
  async syncWhatsappChannel(
    caller: ClinicCaller,
    input: {
      status: 'disconnected' | 'connected' | 'interrupted'
      bindingId?: string | null
      phoneNumberId?: string | null
      wabaId?: string | null
      displayPhone?: string | null
      displayName?: string | null
      connectedBy?: string | null
      connectedAt?: number | null
      interruptedAt?: number | null
      interruptReason?: string | null
      actor?: string | null
      action: string
    },
  ) {
    this.#ensureReady()
    const tenantId = this.#assertInstanceTenant(caller)
    const row = clinicWhatsapp.syncWhatsappChannel(
      this.#db,
      tenantId,
      input,
      this.#clock,
    )
    // DEC-310: catálogo de modelos no connect/reconnect. Sintético = aprovado; Meta = pendente
    // até a leitura da conta (o Worker chama `applyWhatsappTemplateStatuses` a seguir).
    if (input.status === 'connected') {
      clinicWhatsapp.reconcileWhatsappTemplateCatalog(this.#db, tenantId, this.#templateMode(), this.#clock)
    }
    await this.#fanoutConfigEvent(
      caller,
      'whatsapp.channel_updated',
      'whatsapp_channel',
      tenantId,
      {
        status: row.status,
        phoneNumberId: row.phoneNumberId,
        displayPhone: row.displayPhone,
        interruptedAt: row.interruptedAt,
        interruptReason: row.interruptReason,
      },
    )
    return row
  }

  /** Leitura do espelho WhatsApp (last_inbound_at para GET /whatsapp). */
  async getWhatsappChannel(caller: ClinicCaller) {
    this.#ensureReady()
    const tenantId = this.#assertInstanceTenant(caller)
    return clinicWhatsapp.getWhatsappChannel(this.#db, tenantId)
  }

  /** DEC-332: mensagens do mês (só leitura). A rota só chama isto para a responsável. */
  async getWhatsappMonthUsage(caller: ClinicCaller) {
    this.#ensureReady()
    const tenantId = this.#assertInstanceTenant(caller)
    return clinicWhatsapp.readWhatsappMonthUsage(this.#db, tenantId, this.#clock)
  }

  async listWhatsappTemplates(
    caller: ClinicCaller,
    opts: { approvedOnly?: boolean } = {},
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const meta = bindOrAssertTenant(this.#db, caller, this.#clock)
    if (clinicWhatsapp.listWhatsappTemplates(this.#db, meta.tenantId).length === 0) {
      clinicWhatsapp.reconcileWhatsappTemplateCatalog(this.#db, meta.tenantId, this.#templateMode(), this.#clock)
    }
    return clinicWhatsapp.listWhatsappTemplates(this.#db, meta.tenantId, opts)
  }

  /**
   * DEC-310: estado dos modelos lido da conta Meta da clínica (ligação e cron diário).
   * Modelo do catálogo ausente da conta fica pendente.
   */
  async applyWhatsappTemplateStatuses(
    caller: ClinicCaller,
    entries: clinicWhatsapp.MetaTemplateStatusEntry[],
    createErrors: clinicWhatsapp.MetaTemplateCreateError[] = [],
  ) {
    this.#ensureReady()
    const tenantId = this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    const rows = clinicWhatsapp.applyMetaTemplateStatuses(
      this.#db,
      tenantId,
      entries,
      this.#clock,
      createErrors,
    )
    await this.#fanoutConfigEvent(caller, 'whatsapp.templates_updated', 'whatsapp_channel', tenantId, {
      approved: rows.filter((r) => r.status === 'approved').map((r) => r.name),
    })
    return rows
  }

  /**
   * DEC-311: estado dos modelos desta clínica para o Platform Admin (aba Saúde), com o motivo
   * da Meta e o erro de criação. Só estados e códigos: nenhuma mensagem nem dado de cliente.
   */
  async getWhatsappTemplateStates(caller: ClinicCaller): Promise<clinicWhatsapp.WhatsappTemplateAdminState[]> {
    this.#ensureReady()
    const tenantId = this.#assertInstanceTenant(caller)
    return clinicWhatsapp.whatsappTemplateStatesForAdmin(this.#db, tenantId)
  }

  /** DEC-310: mudança de estado de um modelo avisada pela Meta (webhook). */
  async applyWhatsappTemplateStatusEvent(
    caller: ClinicCaller,
    event: clinicWhatsapp.MetaTemplateStatusEntry,
  ) {
    this.#ensureReady()
    const tenantId = this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    const changed = clinicWhatsapp.applyMetaTemplateStatusEvent(this.#db, tenantId, event, this.#clock)
    if (changed) {
      const rows = clinicWhatsapp.listWhatsappTemplates(this.#db, tenantId)
      await this.#fanoutConfigEvent(caller, 'whatsapp.templates_updated', 'whatsapp_channel', tenantId, {
        approved: rows.filter((r) => r.status === 'approved').map((r) => r.name),
      })
    }
    return { changed }
  }

  async setClinicAiAssistEnabled(caller: ClinicCaller, enabled: boolean) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const settings = clinicConfig.setAiAssistEnabledOp(
      this.#db,
      caller,
      enabled,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      'config.settings_updated',
      'clinic_settings',
      '1',
      { aiAssistEnabled: settings.aiAssistEnabled },
    )
    return settings
  }

  #abuseEnv(): Record<string, string | undefined> {
    return this.env as unknown as Record<string, string | undefined>
  }

  async getClinicAbuseLimits(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const env = this.#abuseEnv()
    const platform = clinicAi.abuseLimitsFromEnv(env)
    return clinicConfig.getAbuseLimitsOp(this.#db, caller, this.#clock, platform, env)
  }

  async updateClinicAbuseLimits(
    caller: ClinicCaller,
    input: clinicConfig.UpdateAbuseLimitsInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const env = this.#abuseEnv()
    const platform = clinicAi.abuseLimitsFromEnv(env)
    const view = clinicConfig.updateAbuseLimitsOp(
      this.#db,
      caller,
      input,
      this.#clock,
      platform,
      env,
    )
    await this.#fanoutConfigEvent(
      caller,
      'config.abuse_limits_updated',
      'clinic_settings',
      '1',
      {
        enabled: view.enabled,
        autoBookPaused: view.autoBookPaused,
        limits: view.limits,
      },
    )
    return view
  }

  async setClinicAiProfile(
    caller: ClinicCaller,
    input: {
      googleBusinessUrl?: string | null
      reschedulePolicy?: string | null
    },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const settings = clinicConfig.setAiProfileOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.settings_updated', 'clinic_settings', '1', {})
    return settings
  }

  async updateClinicTimezone(caller: ClinicCaller, timezone: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const settings = clinicConfig.updateTimezoneOp(
      this.#db,
      caller,
      timezone,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      'config.settings_updated',
      'clinic_settings',
      '1',
      { timezone: settings.timezone },
    )
    return settings
  }

  async upsertClinicService(caller: ClinicCaller, input: UpsertServiceInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.upsertServiceOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(
      caller,
      input.id ? 'config.service_updated' : 'config.service_created',
      'service',
      row.id,
      { name: row.name, active: row.active },
    )
    return row
  }

  async replaceClinicServiceZones(
    caller: ClinicCaller,
    serviceId: string,
    zones: ServiceZoneInput[],
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    clinicConfig.replaceServiceZonesOp(this.#db, caller, serviceId, zones, this.#clock)
    const row = clinicConfig.getService(this.#db, caller.tenantId, serviceId)
    if (!row) throw new Error('service_not_found')
    await this.#fanoutConfigEvent(
      caller,
      'config.service_updated',
      'service',
      row.id,
      { name: row.name, zones: row.zones.length },
    )
    return row
  }

  async replaceClinicServiceCombos(
    caller: ClinicCaller,
    serviceId: string,
    combos: ServiceComboInput[],
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    clinicConfig.replaceServiceCombosOp(this.#db, caller, serviceId, combos, this.#clock)
    const row = clinicConfig.getService(this.#db, caller.tenantId, serviceId)
    if (!row) throw new Error('service_not_found')
    await this.#fanoutConfigEvent(
      caller,
      'config.service_updated',
      'service',
      row.id,
      { name: row.name, combos: row.combos.length },
    )
    return row
  }

  async setClinicServiceActive(
    caller: ClinicCaller,
    serviceId: string,
    active: boolean,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.setServiceActiveOp(
      this.#db,
      caller,
      serviceId,
      active,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      active ? 'config.service_activated' : 'config.service_deactivated',
      'service',
      row.id,
      { active: row.active },
    )
    return row
  }

  async deleteClinicService(caller: ClinicCaller, serviceId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const out = clinicConfig.deleteServiceOp(this.#db, caller, serviceId, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.service_deleted', 'service', out.id, {})
    return out
  }

  /** DEC-141: sugestões de sinónimo (termos não reconhecidos). */
  async listClinicUnmatchedTerms(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.listUnmatchedTermsOp(this.#db, caller, this.#clock)
  }

  async acceptClinicUnmatchedTerm(caller: ClinicCaller, input: { id: string; serviceId: string }) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.acceptUnmatchedTermOp(this.#db, caller, input, this.#clock)
    // Sem o termo no payload: o evento vai a toda a equipe; o painel relê a config.
    await this.#fanoutConfigEvent(caller, 'config.service_updated', 'service', row.id, {
      name: row.name,
      active: row.active,
    })
    return row
  }

  async dismissClinicUnmatchedTerm(caller: ClinicCaller, id: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.dismissUnmatchedTermOp(this.#db, caller, id, this.#clock)
  }

  /** DEC-185: FAQ / conhecimento institucional (owner). */
  async listClinicKnowledgeCategories(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.listKnowledgeCategoriesOp(this.#db, caller, this.#clock)
  }

  async listClinicKnowledgeEntries(
    caller: ClinicCaller,
    opts?: { status?: 'draft' | 'published' },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.listKnowledgeEntriesOp(this.#db, caller, this.#clock, opts)
  }

  async upsertClinicKnowledgeCategory(
    caller: ClinicCaller,
    input: { id?: string; name: string; sortOrder?: number },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.upsertKnowledgeCategoryOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(
      caller,
      input.id ? 'config.knowledge_category_updated' : 'config.knowledge_category_created',
      'knowledge_category',
      row.id,
      { name: row.name },
    )
    return row
  }

  async deleteClinicKnowledgeCategory(caller: ClinicCaller, id: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const out = clinicConfig.deleteKnowledgeCategoryOp(this.#db, caller, id, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.knowledge_category_deleted', 'knowledge_category', id, {})
    return out
  }

  async upsertClinicKnowledgeEntry(
    caller: ClinicCaller,
    input: {
      id?: string
      categoryId: string
      question: string
      answer: string
      matchCues?: unknown
      status?: 'draft' | 'published'
    },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.upsertKnowledgeEntryOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(
      caller,
      input.id ? 'config.knowledge_entry_updated' : 'config.knowledge_entry_created',
      'knowledge_entry',
      row.id,
      { status: row.status, categoryId: row.categoryId },
    )
    return row
  }

  async deleteClinicKnowledgeEntry(caller: ClinicCaller, id: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const out = clinicConfig.deleteKnowledgeEntryOp(this.#db, caller, id, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.knowledge_entry_deleted', 'knowledge_entry', id, {})
    return out
  }

  async upsertClinicResource(caller: ClinicCaller, input: UpsertResourceInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.upsertResourceOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(
      caller,
      input.id ? 'config.resource_updated' : 'config.resource_created',
      'resource',
      row.id,
      { kind: row.kind, name: row.name, active: row.active },
    )
    return row
  }

  async setClinicResourceActive(
    caller: ClinicCaller,
    resourceId: string,
    active: boolean,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.setResourceActiveOp(
      this.#db,
      caller,
      resourceId,
      active,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      active ? 'config.resource_activated' : 'config.resource_deactivated',
      'resource',
      row.id,
      {
        active: row.active,
        futureAppointmentCount: row.futureAppointmentCount,
        servicesWithoutResource: row.servicesWithoutResource,
      },
    )
    return row
  }

  async listClinicResourceFutureAppointments(caller: ClinicCaller, resourceId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.listResourceFutureAppointmentsOp(
      this.#db,
      caller,
      resourceId,
      this.#clock,
    )
  }

  async deactivateClinicResource(
    caller: ClinicCaller,
    input: clinicConfig.DeactivateResourceInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicConfig.deactivateResourceOp(this.#db, caller, input, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.resource_deactivated', 'resource', row.id, {
      active: row.active,
      futureAppointmentCount: row.futureAppointmentCount,
      reassignedCount: row.reassigned.length,
      servicesWithoutResource: row.servicesWithoutResource,
    })
    return row
  }

  async deleteClinicResource(caller: ClinicCaller, resourceId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const out = clinicConfig.deleteResourceOp(this.#db, caller, resourceId, this.#clock)
    await this.#fanoutConfigEvent(caller, 'config.resource_deleted', 'resource', out.id, {})
    return out
  }

  async setClinicWeeklyWindows(caller: ClinicCaller, input: SetWeeklyWindowsInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const windows = clinicConfig.setWeeklyWindowsOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      'config.weekly_updated',
      'resource',
      input.resourceId,
      { windowCount: windows.length },
    )
    return windows
  }

  /** DEC-369: horário diferente numa data; `dryRun` só pré-visualiza (marcações fora, ninguém atende). */
  async setClinicDateHours(caller: ClinicCaller, input: SetDateHoursInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicConfig.setDateHoursOp(this.#db, caller, input, this.#clock)
    if (result.saved) {
      await this.#fanoutConfigEvent(
        caller,
        'config.date_hours_updated',
        'resource',
        input.resourceId,
        { civilDate: input.civilDate, windowCount: result.windows.length },
      )
    }
    return result
  }

  async exportClinicCatalog(
    caller: ClinicCaller,
    scopes: clinicConfig.CatalogTransferScopes,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicConfig.exportClinicCatalogOp(this.#db, caller, scopes, this.#clock)
  }

  async importClinicCatalog(
    caller: ClinicCaller,
    document: unknown,
    opts: { dryRun: boolean; scopes?: clinicConfig.CatalogTransferScopes },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicConfig.importClinicCatalogOp(
      this.#db,
      caller,
      document,
      this.#clock,
      opts,
    )
    if (!opts.dryRun) {
      await this.#fanoutConfigEvent(
        caller,
        'config.catalog_imported',
        'clinic_catalog',
        caller.tenantId,
        { items: result.items.length, warnings: result.warnings.length },
      )
      // DEC-303: a confirmação de presença pode ter mudado com as regras da clínica.
      if (result.scopes.clinicRules) await this.#syncPresence(caller)
    }
    return result
  }

  async createClinicBlock(caller: ClinicCaller, input: CreateBlockInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicConfig.createBlockOp(this.#db, caller, input, this.#clock)
    if (result.created && result.block) {
      await this.#fanoutConfigEvent(
        caller,
        'config.block_created',
        'resource_block',
        result.block.id,
        {
          resourceId: result.block.resourceId,
          affectedCount: result.affectedAppointments.length,
        },
      )
    }
    return result
  }

  async deleteClinicBlock(caller: ClinicCaller, blockId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicConfig.deleteBlockOp(this.#db, caller, blockId, this.#clock)
    await this.#fanoutConfigEvent(
      caller,
      'config.block_deleted',
      'resource_block',
      blockId,
      {},
    )
    return result
  }

  /** DEC-075 / S5 — «Permitir os dois» (só responsável via clinic.config.write). */
  async allowBothSexesInClinicBlock(
    caller: ClinicCaller,
    input: clinicScheduling.AllowBothSexesInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const row = clinicScheduling.allowBothSexesInBlockOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    // appointment.* → a grade de disponibilidade recarrega (DEC-057).
    await this.#fanoutConfigEvent(
      caller,
      'appointment.room_sex_exception',
      'room',
      row.roomResourceId,
      {
        exceptionId: row.id,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
      },
    )
    return row
  }

  async insertSyntheticAppointmentForTests(
    caller: ClinicCaller,
    input: {
      serviceId: string
      professionalId: string
      roomResourceId?: string | null
      startsAt: number
      endsAt: number
      contactLabel?: string | null
    },
  ) {
    if (!isDevelopmentEnv(this.env)) {
      throw new TenantMismatchError('harness indisponível fora de development')
    }
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    bindOrAssertTenant(this.#db, caller, this.#clock)
    return clinicConfig.insertSyntheticAppointment(
      this.#db,
      caller.tenantId,
      input,
      this.#clock,
    )
  }

  /** Consulta de disponibilidade (#35) — leitura pura, sem reserva. */
  async queryClinicAvailability(caller: ClinicCaller, input: AvailabilityQueryInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.queryAvailabilityOp(this.#db, caller, input, this.#clock)
  }

  /** Revalidação de horário (#35; usada no confirmar #36). */
  async checkClinicSlot(caller: ClinicCaller, input: CheckSlotInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.checkSlotAvailabilityOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
  }


  /** Confirmação atómica (#36 / REQ-031) — TX: apt + alocações + histórico + outbox. */
  async confirmClinicAppointment(
    caller: ClinicCaller,
    input: ConfirmAppointmentInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicScheduling.confirmAppointmentOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    const nextEnd = nextOpenAppointmentEndAt(this.#db, caller.tenantId, this.#clock.nowMs())
    if (nextEnd != null) await this.#scheduleAlarmNoLaterThan(nextEnd + 500)
    return result
  }

  async cancelClinicAppointment(
    caller: ClinicCaller,
    input: CancelAppointmentInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicScheduling.cancelAppointmentOp(
      this.#db,
      caller,
      // DEC-304: o modelo fora da janela leva o nome da clínica.
      input.noticeByTemplate ? { ...input, clinicName: await this.#clinicName(caller.tenantId) } : input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    const nextEnd = nextOpenAppointmentEndAt(this.#db, caller.tenantId, this.#clock.nowMs())
    if (nextEnd != null) await this.#scheduleAlarmNoLaterThan(nextEnd + 500)
    return result
  }

  /** DEC-304: folha «Avisar sobre este horário» — texto na janela, modelo fora dela. */
  async sendClinicAppointmentNotice(caller: ClinicCaller, input: StaffNoticeInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = staffNoticeOp(
      this.#db,
      caller,
      input,
      { clinicName: await this.#clinicName(caller.tenantId) },
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result.value
  }

  async rescheduleClinicAppointment(
    caller: ClinicCaller,
    input: RescheduleAppointmentInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicScheduling.rescheduleAppointmentOp(
      this.#db,
      caller,
      input.noticeByTemplate ? { ...input, clinicName: await this.#clinicName(caller.tenantId) } : input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    const nextEnd = nextOpenAppointmentEndAt(this.#db, caller.tenantId, this.#clock.nowMs())
    if (nextEnd != null) await this.#scheduleAlarmNoLaterThan(nextEnd + 500)
    return result
  }

  async getClinicAppointment(caller: ClinicCaller, appointmentId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.getAppointmentDetailOp(
      this.#db,
      caller,
      appointmentId,
      this.#clock,
    )
  }

  async queryClinicAgenda(caller: ClinicCaller, input: AgendaViewInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.queryAgendaViewOp(this.#db, caller, input, this.#clock)
  }

  /** DEC-248(2) — novidades da agenda do membro que chama. */
  async listClinicAgendaNovelties(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.listAgendaNoveltiesOp(this.#db, caller, this.#clock)
  }

  async markClinicAgendaSeen(caller: ClinicCaller, input: clinicScheduling.MarkAgendaSeenInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.markAgendaSeenOp(this.#db, caller, input, this.#clock)
  }

  /** DEC-205 — chegou / não veio. */
  async setClinicAppointmentAttendance(
    caller: ClinicCaller,
    input: {
      appointmentId: string
      attendance: 'arrived' | 'no_show' | null
      restrictToProfessionalId?: string | null
    },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicScheduling.setAppointmentAttendanceOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      'appointment.attendance_updated',
      'appointment',
      result.appointmentId,
      {
        attendance: result.attendance,
        version: result.version,
        professionalId: result.professionalId,
      },
    )
    return result
  }

  /** DEC-326 (6)(vi) — valor cobrado; sem evento em tempo real (só a responsável o lê). */
  async setClinicAppointmentCharged(
    caller: ClinicCaller,
    input: { appointmentId: string; chargedCents: number | null },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.setAppointmentChargedOp(this.#db, caller, input, this.#clock)
  }

  async #afterHoldMutation(caller: ClinicCaller, outbox: OutboxRow[]): Promise<void> {
    if (outbox.length > 0) {
      await this.#fanoutOutboxes(caller, outbox, true)
      await this.#drain(caller)
    }
  }

  async previewClinicHold(caller: ClinicCaller, input: HoldPreviewInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.previewHoldOp(this.#db, caller, input, this.#clock)
  }

  async createClinicHold(caller: ClinicCaller, input: CreateHoldInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicScheduling.createHoldOp(this.#db, caller, input, this.#clock)
    await this.#afterHoldMutation(caller, result.outbox)
    return result
  }

  async listClinicHolds(caller: ClinicCaller, input: ListHoldsInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicScheduling.listHoldsOp(this.#db, caller, input, this.#clock)
  }

  /** Conta Pix + sinais (#37) + cobrança na conversa (#38). */
  async getPixAccount(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.getPixAccountOp(this.#db, caller, this.#clock)
  }

  async getPayablePixChargesSummary(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.getPayablePixChargesSummaryOp(this.#db, caller, this.#clock)
  }

  async connectPixAccount(
    caller: ClinicCaller,
    input: ConnectPixInput,
    deps: PixConnectDeps,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const account = await clinicPix.connectPixAccountOp(
      this.#db,
      caller,
      input,
      this.#clock,
      deps,
    )
    await this.#fanoutConfigEvent(
      caller,
      'pix.account_connected',
      'pix_account',
      account.accountId ?? '1',
      { status: account.status, credentialVersion: account.credentialVersion },
    )
    return account
  }

  async disconnectPixAccount(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPix.disconnectPixAccountOp(this.#db, caller, this.#clock)
    await this.#fanoutConfigEvent(
      caller,
      'pix.account_disconnected',
      'pix_account',
      result.account.accountId ?? '1',
      { chargesPreserved: result.chargesPreserved },
    )
    return result
  }

  async revokePixCredential(caller: ClinicCaller, reason: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const account = clinicPix.revokePixCredentialOp(
      this.#db,
      caller,
      reason,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      'pix.credential_revoked',
      'pix_account',
      account.accountId ?? '1',
      { status: account.status },
    )
    return account
  }

  async getPixSignalSettings(caller: ClinicCaller) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.getPixSignalSettingsOp(this.#db, caller, this.#clock)
  }

  async updatePixSignalSettings(
    caller: ClinicCaller,
    input: UpdateSignalSettingsInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const settings = clinicPix.updatePixSignalSettingsOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    await this.#fanoutConfigEvent(
      caller,
      'pix.signal_settings_updated',
      'clinic_settings',
      '1',
      { deadlineSeconds: settings.deadlineSeconds },
    )
    return settings
  }

  async listPixCharges(caller: ClinicCaller, accountId?: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.listPixChargesOp(this.#db, caller, this.#clock, accountId)
  }

  async recordPixChargeForTests(caller: ClinicCaller, input: RecordChargeInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.recordLocalPixChargeOp(this.#db, caller, input, this.#clock)
  }

  /**
   * Cria cobrança + envia sinal WhatsApp sem alocar horário (#38 / AC-46).
   * Adaptador: Woovi via deps, ou Simulated injectável nos testes do DO.
   */
  async createSignalChargeAndSend(
    caller: ClinicCaller,
    input: CreateSignalChargeInput,
    deps: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = deps.simulatedAdapter
      ? deps.simulatedAdapter
      : (await clinicPix.buildClinicPixAdapter(this.#db, caller.tenantId, deps))
          .adapter
    const result = await clinicPix.createSignalChargeAndSendOp(
      this.#db,
      caller,
      input,
      this.#clock,
      { adapter, clinicName: await this.#clinicName(caller.tenantId) },
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    await this.#scheduleNextPixExpiry(caller)
    return result
  }

  async reconcilePixChargeCreate(
    caller: ClinicCaller,
    chargeId: string,
    deps: PixConnectDeps & {
      simulatedAdapter?: PixProviderAdapter & {
        findChargeByIdempotencyKey?(
          key: string,
        ): Promise<
          | { ok: true; value: import('../pix').PixCharge }
          | { ok: false; code?: string; message?: string }
        >
      }
    },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = deps.simulatedAdapter
      ? deps.simulatedAdapter
      : (await clinicPix.buildClinicPixAdapter(this.#db, caller.tenantId, deps))
          .adapter
    const findByIdempotencyKey = deps.simulatedAdapter?.findChargeByIdempotencyKey
      ? (key: string) =>
          deps.simulatedAdapter!.findChargeByIdempotencyKey!(key) as Promise<
            | { ok: true; value: import('../pix').PixCharge }
            | { ok: false }
          >
      : undefined
    return clinicPix.reconcileUncertainChargeOp(
      this.#db,
      caller,
      chargeId,
      this.#clock,
      { adapter, findByIdempotencyKey },
    )
  }

  async confirmAppointmentWithoutSignal(
    caller: ClinicCaller,
    input: ConfirmWithoutSignalInput,
    deps?: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    let adapterDeps: { adapter: PixProviderAdapter } | undefined
    if (deps?.simulatedAdapter) {
      adapterDeps = { adapter: deps.simulatedAdapter }
    } else if (deps) {
      try {
        const built = await clinicPix.buildClinicPixAdapter(
          this.#db,
          caller.tenantId,
          deps,
        )
        adapterDeps = { adapter: built.adapter }
      } catch {
        adapterDeps = undefined
      }
    }
    const result = await clinicPix.confirmWithoutSignalOp(
      this.#db,
      caller,
      input,
      this.#clock,
      adapterDeps,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async getPixChargeDetail(caller: ClinicCaller, chargeId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.getPixChargeDetailOp(this.#db, caller, chargeId, this.#clock)
  }

  async listConversationPixCharges(caller: ClinicCaller, conversationId: string) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.listConversationPixChargesOp(
      this.#db,
      caller,
      conversationId,
      this.#clock,
    )
  }

  /**
   * Pagamento Pix validado (#39) — regista pagamento e disputa slot na mesma TX.
   */
  async processPixPayment(caller: ClinicCaller, input: ProcessPixPaymentInput) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPix.processPixPaymentOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async listOpenPixPaymentAlerts(
    caller: ClinicCaller,
    conversationId?: string,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.listOpenPaymentAlertsOp(
      this.#db,
      caller,
      this.#clock,
      conversationId,
    )
  }

  async #resolvePixAdapter(
    caller: ClinicCaller,
    deps?: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ): Promise<PixProviderAdapter | undefined> {
    if (deps?.simulatedAdapter) return deps.simulatedAdapter
    if (!deps) return undefined
    try {
      const built = await clinicPix.buildClinicPixAdapter(
        this.#db,
        caller.tenantId,
        deps,
      )
      return built.adapter
    } catch {
      return undefined
    }
  }

  async #scheduleNextPixExpiry(caller: ClinicCaller): Promise<void> {
    const next = clinicPix.peekNextPixExpiryOp(this.#db, caller, this.#clock)
    if (next != null) {
      await this.#scheduleAlarmNoLaterThan(next)
    }
  }

  /** Expirar cobranças vencidas (#40) — local + provedor. */
  async expireDuePixCharges(
    caller: ClinicCaller,
    deps?: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = await this.#resolvePixAdapter(caller, deps)
    const result = await clinicPix.expireDueChargesOp(
      this.#db,
      caller,
      this.#clock,
      { adapter },
    )
    const outboxes = result.expired.flatMap((e) => e.outbox)
    if (outboxes.length > 0) {
      await this.#fanoutOutboxes(caller, outboxes, true)
      await this.#drain(caller)
    }
    await this.#scheduleNextPixExpiry(caller)
    return result
  }

  /** «Lembrar» da fila do Início (DEC-271(a)): reenvia a cobrança à espera. */
  async remindPixCharge(caller: ClinicCaller, input: { chargeId: string; authorDisplayName?: string | null }) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPix.remindPixChargeOp(this.#db, caller, input, this.#clock, {
      clinicName: await this.#clinicName(caller.tenantId),
    })
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async cancelUnpaidPixCharge(
    caller: ClinicCaller,
    input: CancelUnpaidChargeInput,
    deps?: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = await this.#resolvePixAdapter(caller, deps)
    const result = await clinicPix.cancelUnpaidChargeOp(
      this.#db,
      caller,
      input,
      this.#clock,
      { adapter },
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    await this.#scheduleNextPixExpiry(caller)
    return result
  }

  async resolvePixAlertAltSlot(
    caller: ClinicCaller,
    input: ResolveAlertAltSlotInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const result = clinicPix.resolveAlertAltSlotOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async resolvePixAlertRefund(
    caller: ClinicCaller,
    input: ResolveAlertRefundInput,
    deps: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = await this.#resolvePixAdapter(caller, deps)
    if (!adapter) {
      throw new Error('pix_adapter_unavailable')
    }
    const result = await clinicPix.resolveAlertRefundOp(
      this.#db,
      caller,
      input,
      this.#clock,
      { adapter },
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async requestPixRefund(
    caller: ClinicCaller,
    input: RequestRefundInput,
    deps: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = await this.#resolvePixAdapter(caller, deps)
    if (!adapter) {
      throw new Error('pix_adapter_unavailable')
    }
    const result = await clinicPix.requestRefundOp(
      this.#db,
      caller,
      input,
      this.#clock,
      { adapter },
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async cancelPaidAppointmentWithSignal(
    caller: ClinicCaller,
    input: CancelPaidWithSignalInput,
    deps?: PixConnectDeps & { simulatedAdapter?: PixProviderAdapter },
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    const adapter = await this.#resolvePixAdapter(caller, deps)
    const result = await clinicPix.cancelPaidAppointmentWithSignalOp(
      this.#db,
      caller,
      input,
      this.#clock,
      { adapter },
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async getPaidSignalForAppointment(
    caller: ClinicCaller,
    appointmentId: string,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    return clinicPix.getPaidSignalForAppointmentOp(
      this.#db,
      caller,
      appointmentId,
      this.#clock,
    )
  }

  /**
   * Webhooks charge.expired / charge.cancelled / refund.updated (#40).
   */
  async processPixLifecycle(
    caller: ClinicCaller,
    input: ProcessPixLifecycleInput,
  ) {
    this.#ensureReady()
    this.#assertInstanceTenant(caller)
    if (
      input.eventType === 'charge.expired' ||
      input.eventType === 'charge.cancelled'
    ) {
      const result = clinicPix.processPixLifecycleExpireCancelOp(
        this.#db,
        caller,
        input,
        this.#clock,
      )
      if (result.outbox.length > 0) {
        await this.#fanoutOutboxes(caller, result.outbox, true)
        await this.#drain(caller)
      }
      await this.#scheduleNextPixExpiry(caller)
      return result
    }
    const result = clinicPix.processPixLifecycleRefundOp(
      this.#db,
      caller,
      input,
      this.#clock,
    )
    if (result.outbox.length > 0) {
      await this.#fanoutOutboxes(caller, result.outbox, true)
      await this.#drain(caller)
    }
    return result
  }

  async #drain(
    caller: ClinicCaller,
    opts?: { delayed: ReadonlySet<string>; delaySeconds: number },
  ): Promise<{ published: string[]; failed: string[] }> {
    const queue = this.env.INBOUND_EVENTS
    const startedMs = this.#clock.nowMs()
    let queueSendMs = 0
    let queueSendCount = 0
    const result = await publishPendingEffects(
      this.#db,
      caller,
      {
        async publish(envelope: EventEnvelope) {
          const sendOpts = opts?.delayed.has(envelope.eventId)
            ? { delaySeconds: opts.delaySeconds }
            : undefined
          const t0 = Date.now()
          await queue.send(
            {
              source: 'clinic_outbox',
              tenantId: envelope.tenantId,
              eventId: envelope.eventId,
              type: envelope.type,
              idempotencyKey: envelope.idempotencyKey,
              entity: envelope.entity,
              occurredAt: envelope.occurredAt,
              payload: envelope.payload,
            },
            sendOpts,
          )
          queueSendMs += Date.now() - t0
          queueSendCount += 1
        },
      },
      this.#clock,
    )
    this.#currentTimer?.addPhase('drain_total', this.#clock.nowMs() - startedMs)
    this.#currentTimer?.addPhase('drain_queue_send', queueSendMs)
    if (queueSendCount > 0) {
      this.#currentTimer?.addPhase('drain_queue_send_count', queueSendCount)
    }
    return result
  }

  async alarm(): Promise<void> {
    // O alarme que está a disparar já não está agendado; esquecer o cache.
    this.#scheduledAlarmAt = null
    return this.#withRpc('alarm', async (timer) => {
      this.#ensureReady()
      timer.markHandlerEntry(this.#clock)
      const meta = getBoundTenant(this.#db)
      if (!meta) return
      const caller = workerCaller(meta.tenantId)
      // Demo/Lab: o alarme (idle + autodraft stale + sombra) reentrou em espiral
      // de CPU mesmo com uma só conversa. O Lab corre autodrafts inline em
      // labTurn; na demo o alarme só limpa backlog barato e não reagenda.
      if (isDemoTenantId(meta.tenantId)) {
        const shedStarted = this.#clock.nowMs()
        const shed = shedDueAlarmBacklog(this.#db, meta.tenantId, shedStarted)
        // Forçar limpeza mesmo abaixo do limiar (idle futuro não dispara).
        this.#db.run(
          `UPDATE conversations
           SET idle_due_at = NULL, idle_phase = NULL, idle_prompt_sent_at = NULL, updated_at = ?
           WHERE tenant_id = ? AND idle_due_at IS NOT NULL`,
          shedStarted,
          meta.tenantId,
        )
        // Não apagar ai_autodraft_jobs: o Lab força due_at e corre runAutoDrafts
        // inline; um alarme órfão (pré-do-v17) a apagar jobs causava silêncio.
        timer.addPhase('alarm_demo_noop', this.#clock.nowMs() - shedStarted)
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'clinic.alarm_demo_noop',
            tenantId: meta.tenantId,
            shed: shed.shed,
            idleDue: shed.idleDue,
            autodraftDue: shed.autodraftDue,
            autodraftJobsPreserved: true,
          }),
        )
        try {
          await this.ctx.storage.deleteAlarm()
        } catch {
          /* best-effort */
        }
        this.#scheduledAlarmAt = null
        return
      }
      // Quebra espiral de CPU: backlog vencido (Lab paralelo / muitos idle) é
      // limpo com SQL barato; a passagem seguinte corre o caminho normal.
      const shedStarted = this.#clock.nowMs()
      const shed = shedDueAlarmBacklog(this.#db, meta.tenantId, shedStarted)
      timer.addPhase('alarm_shed_backlog', this.#clock.nowMs() - shedStarted)
      let skipIdleSweep = false
      if (shed.shed) {
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'clinic.alarm_shed_backlog',
            tenantId: meta.tenantId,
            idleDue: shed.idleDue,
            autodraftDue: shed.autodraftDue,
            idleCleared: shed.idleCleared,
            autodraftDropped: shed.autodraftDropped,
            idleDeferred: shed.idleDeferred,
          }),
        )
        if (shed.idleDeferred) {
          skipIdleSweep = true
          await this.#scheduleAlarmNoLaterThan(this.#clock.nowMs() + 60_000)
        }
      }
      let phase = this.#clock.nowMs()
      try {
        await this.expireDuePixCharges(caller)
      } catch {
        /* best-effort: drain outbox mesmo assim */
      }
      timer.addPhase('alarm_pix', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      try {
      // H7 / S4: alerta de comunicação pendente após 5 min.
      const alerted = clinicProposals.sweepPendingCommunicationAlerts(
        this.#db,
        meta.tenantId,
        this.#clock,
      )
      for (const pending of alerted) {
        const label =
          pending.kind === 'alter_awaiting_team'
            ? 'Comunicação pendente: cliente pediu a equipe há mais de 5 min'
            : pending.kind === 'result_send'
              ? 'Comunicação pendente: resultado do agendamento não enviado há mais de 5 min'
              : 'Comunicação pendente: proposta WhatsApp sem confirmação de envio há mais de 5 min'
        const now = this.#clock.nowMs()
        const sys = insertMessage(
          this.#db,
          {
            tenantId: meta.tenantId,
            conversationId: pending.conversationId,
            direction: 'system',
            body: label,
            externalMessageId: null,
            deliveryState: 'received',
            authorClerkUserId: PROPOSAL_SEND_ACTOR,
            authorDisplayName: PROPOSAL_SEND_ACTOR_DISPLAY,
            createdAt: now,
          },
          this.#clock,
        )
        touchConversationMessage(this.#db, {
          tenantId: meta.tenantId,
          conversationId: pending.conversationId,
          preview: sys.body,
          direction: 'system',
          at: now,
          bumpUnread: true,
          reopenIfClosed: true,
        })
        const outboxes = [
          insertOutboxEvent(
            this.#db,
            {
              tenantId: meta.tenantId,
              type: 'message.created',
              aggregateType: 'message',
              aggregateId: sys.id,
              idempotencyKey: `pending_comm.alert:${pending.id}`,
              payload: {
                conversationId: pending.conversationId,
                messageId: sys.id,
                pendingCommunicationId: pending.id,
                kind: pending.kind,
                direction: 'system',
              },
            },
            this.#clock,
          ),
        ]
        // DEC-156: reforço som/destaque/push aos 5 min sem Assumir.
        if (pending.kind === 'alter_awaiting_team') {
          outboxes.push(
            insertOutboxEvent(
              this.#db,
              {
                tenantId: meta.tenantId,
                type: 'conversation.needs_person_escalate',
                aggregateType: 'conversation',
                aggregateId: pending.conversationId,
                idempotencyKey: `needs_person.escalate:${pending.id}`,
                payload: {
                  conversationId: pending.conversationId,
                  pendingCommunicationId: pending.id,
                  escalate: true,
                  handoffTimeoutAt: this.#db.get<{ t: number | null }>(
                    `SELECT ai_handoff_timeout_at AS t FROM conversations
                     WHERE tenant_id = ? AND id = ?`,
                    meta.tenantId,
                    pending.conversationId,
                  )?.t ?? null,
                },
              },
              this.#clock,
            ),
          )
        }
        await this.#fanoutOutboxes(caller, outboxes, true)
        if (pending.kind === 'alter_awaiting_team') {
          await this.#maybePushNeedsPerson(meta.tenantId, pending.conversationId, true)
        }
      }
      const nextAlert = this.#nextOpenPendingAlertAt(meta.tenantId)
      if (nextAlert != null) await this.#scheduleAlarmNoLaterThan(nextAlert + 500)
      } catch {
        /* best-effort H7 */
      }
      timer.addPhase('alarm_alerts', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      try {
      // DEC-087 / DEC-208: idle 30 min → fecho directo.
      if (!skipIdleSweep) {
        const idleItems = sweepDueIdleConversations(
          this.#db,
          meta.tenantId,
          this.#clock,
        )
        for (const item of idleItems) {
          if (
            (item.action === 'prompted' || item.action === 'closed') &&
            item.outbox.length > 0
          ) {
            await this.#fanoutOutboxes(caller, item.outbox, true)
          }
        }
        const nextIdle = nextIdleDueAt(this.#db, meta.tenantId)
        if (nextIdle != null) await this.#scheduleAlarmNoLaterThan(nextIdle + 500)
      }
      } catch {
        /* best-effort idle */
      }
      timer.addPhase('alarm_idle', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      try {
      // DEC-155: 30 min sem Assumir → aviso + devolver à IA (fim da escalada de alertas).
      const timeoutItems = sweepDueHandoffTimeouts(this.#db, meta.tenantId, this.#clock)
      for (const item of timeoutItems) {
        if (item.outbox.length > 0) {
          await this.#fanoutOutboxes(caller, item.outbox, true)
        }
      }
      await this.#scheduleNextHandoffTimeout(meta.tenantId)
      // timeout_resume rearma idle_due_at *depois* do bloco idle acima — garantir wake.
      const nextIdleAfterHandoff = nextIdleDueAt(this.#db, meta.tenantId)
      if (nextIdleAfterHandoff != null) {
        await this.#scheduleAlarmNoLaterThan(nextIdleAfterHandoff + 500)
      }
      } catch {
        /* best-effort handoff timeout */
      }
      timer.addPhase('alarm_handoff', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      try {
      const ended = sweepEndedAppointments(this.#db, meta.tenantId, this.#clock)
      if (ended.length > 0) await this.#fanoutOutboxes(caller, ended, true)
      const nextEnd = nextOpenAppointmentEndAt(this.#db, meta.tenantId, this.#clock.nowMs())
      if (nextEnd != null) await this.#scheduleAlarmNoLaterThan(nextEnd + 500)
      } catch {
        /* best-effort DEC-094 */
      }
      timer.addPhase('alarm_appointment_sweep', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      try {
        // DEC-234: perguntas de presença vencidas e prazos sem resposta.
        const presence = sweepPresence(this.#db, meta.tenantId, this.#clock, {
          clinicName: await this.#clinicName(meta.tenantId),
        })
        if (presence.outbox.length > 0) await this.#fanoutOutboxes(caller, presence.outbox, true)
        await this.#emitPresenceUpdated(caller, presence.changed)
        const nextPresence = nextPresenceWakeAt(this.#db, meta.tenantId, this.#clock.nowMs())
        if (nextPresence != null) await this.#scheduleAlarmNoLaterThan(nextPresence + 500)
      } catch {
        /* best-effort DEC-234 */
      }
      timer.addPhase('alarm_presence', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      const nextSweep = await this.#sweepStuckOutbound(caller)
      timer.addPhase('alarm_stuck_outbound', this.#clock.nowMs() - phase)
      phase = this.#clock.nowMs()
      await this.#drain(caller)
      timer.addPhase('alarm_drain', this.#clock.nowMs() - phase)
      if (nextSweep != null) await this.#scheduleAlarmNoLaterThan(nextSweep + 1_000)
      phase = this.#clock.nowMs()
      // No alarme: no máximo 1 job (LLM) por passagem — evita N× timeout no isolate.
      await this.#runAutoDraftsWork(caller, timer, { limit: 1 })
      timer.addPhase('alarm_run_autodrafts', this.#clock.nowMs() - phase)
    })
  }

  /** Teste: substitui deps da IA usadas pelo alarme. */
  #aiDepsOverride: AiAssistRpcDeps | null = null
  setAiDepsForTesting(deps: AiAssistRpcDeps | null): void {
    this.#aiDepsOverride = deps
  }

  #clinicNameCache: string | null = null
  async #clinicName(tenantId: string): Promise<string | null> {
    if (this.#clinicNameCache) return this.#clinicNameCache
    try {
      const row = await this.env.DB.prepare('SELECT name FROM tenants WHERE id = ?')
        .bind(tenantId)
        .first<{ name: string }>()
      this.#clinicNameCache = row?.name ?? null
    } catch {
      return null
    }
    return this.#clinicNameCache
  }

  /**
   * DEC-269: razão de uso do modelo desta clínica no D1 central. Sem D1 (testes
   * do DO sem binding) não mede; a gravação nunca bloqueia nem parte o turno.
   */
  #aiUsageRecorder(tenantId: string): D1AiUsageRecorder | null {
    const db = (this.env as WorkerBindings).DB
    return db ? new D1AiUsageRecorder(fromD1(db), tenantId, 'clinic_do') : null
  }

  /**
   * DEC-285: medidor e interruptor de emergência para o adaptador. Sem D1 da plataforma (testes
   * do DO sem binding) não há nenhum dos dois e o gateway real recusa a chamada.
   */
  #aiGuards(tenantId: string, usage: D1AiUsageRecorder | null): { meter?: AiUsageSink; gate?: AiGate } {
    const db = (this.env as WorkerBindings).DB
    if (!db || !usage) return {}
    return { meter: usage.sink, gate: aiGateFor(db, fromD1(db), tenantId) }
  }

  async #aiRpcDeps(tenantId: string, rpcDeps?: AiAssistRpcDeps): Promise<AiAssistRpcDeps> {
    const base = rpcDeps ?? this.#aiDepsOverride ?? clinicAi.rpcDepsFromEnv(this.env)
    const env = this.#abuseEnv()
    const platform = base.abuseLimits ?? clinicAi.abuseLimitsFromEnv(env)
    const settings = clinicConfig.ensureClinicSettings(this.#db, tenantId, this.#clock)
    const clinic = clinicConfig.clinicAbuseRowFromSettings(settings)
    return {
      ...base,
      clinicName: base.clinicName ?? (await this.#clinicName(tenantId)),
      abuseLimits: clinicAi.resolveAbuseLimits(platform, clinic, env),
      autoBookPaused: clinic.autoBookPaused,
    }
  }

  async #emitAiDraftEvent(
    caller: ClinicCaller,
    conversationId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const evt = appendRealtimeEvent(
      this.#db,
      {
        tenantId: caller.tenantId,
        type: 'conversation.ai_draft',
        entityType: 'conversation',
        entityId: conversationId,
        eventId: `rt:ai_draft:${conversationId}:${newId('evt')}`,
        payload: { conversationId, ...payload },
      },
      this.#clock,
    )
    await this.#deliver(evt)
  }

  /** Processa rascunhos automáticos vencidos (alarme). Público para testes. */
  /**
   * DEC-202: emite o link pessoal da página web da cliente e devolve o botão «Abrir agenda» com o
   * propósito pedido (e a marcação ou o serviço alvo, se houver). `null` = sem link possível
   * (sem número ativo ou base sem https): quem chama passa à equipe.
   */
  #prepareClientWebOffer(): PrepareClientWebOffer | undefined {
    const env = this.env as WorkerBindings
    if (!env.DB || !isHttpsBase(env.APP_BASE_URL)) return undefined
    const baseUrl = env.APP_BASE_URL
    return async (input) => {
      const conv = this.#db.get<{ contact_id: string }>(
        'SELECT contact_id FROM conversations WHERE tenant_id = ? AND id = ?',
        input.tenantId,
        input.conversationId,
      )
      if (!conv) return null
      const binding = await env.DB!
        .prepare(`SELECT id FROM whatsapp_phone_bindings WHERE tenant_id = ? AND status = 'active' LIMIT 1`)
        .bind(input.tenantId)
        .first<{ id: string }>()
      // A clínica demo (laboratório) não tem número WhatsApp ativo: usa um id sintético para o link.
      if (!binding && !isDemoTenantId(input.tenantId)) return null
      const services = clinicConfig.listServices(this.#db, input.tenantId)
      const preset = resolveClientWebLinkPreset(services, {
        serviceId: input.serviceId ?? null,
        audienceLine: input.audienceLine ?? null,
        variantIds: input.variantIds ?? [],
        preferredDate: input.preferredDate ?? null,
        dayPart: input.dayPart ?? null,
      })
      const link = await issueClientWebLink(env.DB!, this.#clock, {
        tenantId: input.tenantId,
        bindingId: binding?.id ?? 'lab-demo-binding',
        contactId: conv.contact_id,
        conversationId: input.conversationId,
        purpose: input.purpose,
        appointmentId: input.appointmentId ?? null,
        serviceId: preset.serviceId,
        audienceLine: preset.audienceLine,
        variantIds: preset.variantIds,
        preferredDate: preset.preferredDate,
        dayPart: preset.dayPart,
      })
      return clientWebOfferLink(clientWebUrl(baseUrl, link.token))
    }
  }

  #aiAssistDeps(
    base: ReturnType<typeof clinicAi.toAiAssistDeps>,
  ): ReturnType<typeof clinicAi.toAiAssistDeps> {
    const web = this.#prepareClientWebOffer()
    const env = this.env as WorkerBindings
    let withIntent = base
    if (isIntentLlmEnabled(env)) withIntent = { ...withIntent, intentLlmEnabled: true }
    if (isFaqFramingEnabled(env)) withIntent = { ...withIntent, faqFramingEnabled: true }
    if (isIntentLlmShadowEnabled(env) && !isIntentLlmEnabled(env)) {
      withIntent = { ...withIntent, intentLlmShadow: true }
    }
    return web ? { ...withIntent, prepareClientWebOffer: web } : withIntent
  }

  async runAutoDrafts(
    caller: ClinicCaller,
    opts: { conversationId?: string; limit?: number } = {},
  ): Promise<clinicAi.AutoDraftOutcome[]> {
    return this.#withRpc('runAutoDrafts', async (timer) => {
      this.#ensureReady()
      timer.markHandlerEntry(this.#clock)
      return this.#runAutoDraftsWork(caller, timer, opts)
    })
  }

  async #runAutoDraftsWork(
    caller: ClinicCaller,
    timer: DoInvocationTimer | null,
    opts: { limit?: number; conversationId?: string } = {},
  ): Promise<clinicAi.AutoDraftOutcome[]> {
    this.#ensureReady()
    let outcomes: clinicAi.AutoDraftOutcome[] = []
    const turnPhase = (name: string, ms: number) => {
      timer?.addPhase(name, ms)
    }
    const usage = this.#aiUsageRecorder(caller.tenantId)
    try {
      const deps = this.#aiAssistDeps(
        clinicAi.toAiAssistDeps(await this.#aiRpcDeps(caller.tenantId), this.#aiGuards(caller.tenantId, usage)),
      )
      const llmOut = llmOutOfDoEnabled(this.env, caller.tenantId)
      outcomes = await clinicAi.runDueAutoDrafts(
        this.#db,
        caller,
        this.#clock,
        {
          ...deps,
          llmOutOfDo: llmOut,
          enqueueLlmJob: llmOut
            ? async (msg) => {
                const q = this.env.LLM_JOBS
                if (!q) throw new Error('LLM_JOBS_binding_missing')
                await q.send(msg)
              }
            : undefined,
        },
        {
          limit: opts.limit,
          conversationId: opts.conversationId,
          onStart: async (job) => {
            const t0 = this.#clock.nowMs()
            await this.#emitAiDraftEvent(caller, job.conversationId, { state: 'generating' })
            // Demo: alarme é no-op e reagendar só desperta a espiral.
            if (!isDemoTenantId(caller.tenantId)) {
              await this.#scheduleAlarmNoLaterThan(this.#clock.nowMs() + clinicAi.AUTODRAFT_STALE_MS)
            }
            turnPhase('autodraft_on_start', this.#clock.nowMs() - t0)
          },
          onTyping: async (typingOb) => {
            const t0 = this.#clock.nowMs()
            try {
              await this.#fanoutOutboxes(caller, [typingOb], true)
              await this.#drain(caller)
              turnPhase('autodraft_signal_typing', this.#clock.nowMs() - t0)
            } catch (err) {
              console.warn(
                JSON.stringify({
                  level: 'warn',
                  event: 'whatsapp_typing.flush_failed',
                  tenantId: caller.tenantId,
                  error: err instanceof Error ? err.message : 'unknown',
                }),
              )
            }
          },
          onTurnPhase: (phase, ms) => turnPhase(`autodraft_${phase}`, ms),
        },
      )
      for (const o of outcomes) {
        const queued = [...(o.replyOutbox ?? [])]
        if (queued.length > 0) {
          const fanoutStartedMs = this.#clock.nowMs()
          await this.#fanoutOutboxes(caller, queued, true)
          turnPhase('autodraft_dispatch_fanout', this.#clock.nowMs() - fanoutStartedMs)
          const drainStartedMs = this.#clock.nowMs()
          await this.#drain(caller)
          turnPhase('autodraft_dispatch_drain', this.#clock.nowMs() - drainStartedMs)
        }
        await this.#emitAiDraftEvent(caller, o.conversationId, {
          state: o.status === 'awaiting_llm' ? 'generating' : o.status,
          suggestionId: o.suggestion?.id ?? null,
          autoBook: null,
        })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown'
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'ai.autodraft_error',
          tenantId: caller.tenantId,
          error: message,
        }),
      )
      // Lab H1: não devolver [] — o MCP via aiOutcomes vazios como silêncio opaco.
      if (outcomes.length === 0) {
        outcomes = [
          {
            status: 'failed',
            conversationId: '',
            messageId: '',
            suggestion: null,
            reason: `autodraft_error:${message}`.slice(0, 200),
          },
        ]
      }
    }
    await usage?.flush()
    const next = clinicAi.nextAutoDraftDueAt(this.#db, caller.tenantId)
    if (next != null) await this.#scheduleAlarmNoLaterThan(next)
    await this.#scheduleNextHandoffTimeout(caller.tenantId)
    return outcomes
  }

  async fetch(request: Request): Promise<Response> {
    this.#ensureReady()
    const upgrade = request.headers.get('Upgrade')
    if (upgrade?.toLowerCase() === 'websocket') {
      return this.#acceptProductWebSocket(request)
    }

    const url = new URL(request.url)
    if (url.pathname.endsWith('/ping')) {
      const tenantId = request.headers.get('x-tenant-id') ?? 'unknown'
      try {
        return Response.json(await this.ping(tenantId))
      } catch (err) {
        return Response.json(
          { error: err instanceof Error ? err.message : 'ping_failed' },
          { status: 400 },
        )
      }
    }

    return Response.json({ error: 'not_found', phase: 'f1-clinic-do' }, { status: 404 })
  }

  async #parseWsIdentity(request: Request): Promise<WsUpgradeIdentity | Response> {
    const assertion = request.headers.get(WS_INTERNAL_HEADERS.assertion)
    if (assertion !== WORKER_WS_ASSERTION) {
      return Response.json({ error: 'unauthorized_ws' }, { status: 403 })
    }
    const ticket = request.headers.get(WS_TICKET_HEADER)
    if (ticket !== null) {
      const tenantId = request.headers.get(WS_INTERNAL_HEADERS.tenantId)
      if (!tenantId) {
        return Response.json({ error: 'invalid_ws_identity' }, { status: 400 })
      }
      try {
        this.#assertInstanceTenant(workerCaller(tenantId))
      } catch (err) {
        return Response.json(
          { error: err instanceof Error ? err.message : 'tenant_mismatch' },
          { status: 403 },
        )
      }
      const redeemed = await redeemWsTicket(
        this.#ticketStorage(),
        ticket,
        tenantId,
        this.#clock.nowMs(),
      )
      if (!redeemed.ok) {
        return Response.json({ error: redeemed.reason }, { status: 401 })
      }
      return {
        tenantId,
        clerkUserId: redeemed.grant.clerkUserId,
        sessionId: redeemed.grant.sessionId,
        role: redeemed.grant.role,
        ...(redeemed.grant.supportSessionId ? { supportSessionId: redeemed.grant.supportSessionId } : {}),
      }
    }
    const tenantId = request.headers.get(WS_INTERNAL_HEADERS.tenantId)
    const clerkUserId = request.headers.get(WS_INTERNAL_HEADERS.clerkUserId)
    const sessionId = request.headers.get(WS_INTERNAL_HEADERS.sessionId)
    const role = request.headers.get(WS_INTERNAL_HEADERS.role)
    if (!tenantId || !clerkUserId || !sessionId || (role !== 'owner' && role !== 'attendant' && role !== 'professional')) {
      return Response.json({ error: 'invalid_ws_identity' }, { status: 400 })
    }
    try {
      this.#assertInstanceTenant(workerCaller(tenantId))
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : 'tenant_mismatch' },
        { status: 403 },
      )
    }
    return { tenantId, clerkUserId, sessionId, role }
  }

  async #acceptProductWebSocket(request: Request): Promise<Response> {
    const identityOrErr = await this.#parseWsIdentity(request)
    if (identityOrErr instanceof Response) {
      // Harness legado F0: sem headers internos → eco mínimo (sem fan-out clínico).
      if (!request.headers.get(WS_INTERNAL_HEADERS.assertion) && isDevelopmentEnv(this.env)) {
        return this.#acceptHarnessEcho()
      }
      return identityOrErr
    }

    const identity = identityOrErr
    bindOrAssertTenant(this.#db, workerCaller(identity.tenantId), this.#clock)
    const fence = ensureRealtimeFence(this.#db, this.#clock)

    // Revalidação D1 no accept (não confiar só no Worker se fence local já nega).
    const decision = await this.#authority().checkMembership(
      identity.tenantId,
      identity.clerkUserId,
    )
    if (decision.status === 'unavailable') {
      return Response.json({ error: 'authority_unavailable' }, { status: 503 })
    }
    if (decision.status === 'deny') {
      return Response.json({ error: decision.reason }, { status: 403 })
    }
    if (identity.supportSessionId) {
      // Ligação de suporte (ADR-0017 §4): a sessão tem de estar ativa agora; sem verificação possível, recusa.
      const authority = this.#authority()
      const sess = authority.checkSupportSession
        ? await authority.checkSupportSession(identity.tenantId, identity.supportSessionId, this.#clock.nowMs())
        : ({ status: 'unavailable' } as const)
      if (sess.status === 'unavailable') {
        return Response.json({ error: 'authority_unavailable' }, { status: 503 })
      }
      if (sess.status === 'deny') {
        return Response.json({ error: sess.reason }, { status: 403 })
      }
    }
    // Role autoritativa = D1 no momento do accept (não a do bilhete/header).
    const role: 'owner' | 'attendant' | 'professional' =
      decision.role === 'owner' || decision.role === 'attendant' || decision.role === 'professional'
        ? decision.role
        : identity.role

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    const connectionId = newId('ws')
    const attachment: SocketAttachment = {
      connectionId,
      clerkUserId: identity.clerkUserId,
      sessionId: identity.sessionId,
      role,
      tenantId: identity.tenantId,
      authEpoch: fence.authEpoch,
      connectedAt: this.#clock.nowMs(),
      ...(identity.supportSessionId ? { supportSessionId: identity.supportSessionId } : {}),
    }

    this.ctx.acceptWebSocket(server, [identity.clerkUserId, identity.tenantId])
    server.serializeAttachment(attachment)

    server.send(
      encodeServerMessage({
        v: 1,
        type: 'hello',
        connectionId,
        tenantId: identity.tenantId,
        eventSeq: fence.lastEventSeq,
        role,
        connectionState: 'live',
      }),
    )

    return new Response(null, { status: 101, webSocket: client })
  }

  #acceptHarnessEcho(): Response {
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ harness: true, phase: 'f1' })
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message)
  const parsedEarly = parseClientMessage(text)
  const wsMethod =
    parsedEarly?.type === 'ping'
      ? 'webSocketMessage:ping'
      : parsedEarly?.type === 'presence'
        ? 'webSocketMessage:presence'
        : 'webSocketMessage'
    return this.#withRpc(wsMethod, async (timer) => {
      this.#ensureReady()
      timer.markHandlerEntry(this.#clock)
      const attachment = (() => {
        try {
          return ws.deserializeAttachment() as SocketAttachment | { harness?: boolean } | null
        } catch {
          return null
        }
      })()

      if (attachment && 'harness' in attachment && attachment.harness) {
        ws.send(JSON.stringify({ echo: text, phase: 'f1' }))
        return
      }

      const parsed = parsedEarly
      if (parsed?.type === 'ping') {
        const t0 = this.#clock.nowMs()
        ws.send(JSON.stringify({ v: 1, type: 'pong' }))
        timer.addPhase('ws_pong', this.#clock.nowMs() - t0)
        return
      }
      if (parsed?.type === 'presence') {
        const t0 = this.#clock.nowMs()
        // Ligação de suporte nunca conta como presença do subject (suprimiria o push dele).
        if (attachment && 'clerkUserId' in attachment && !('supportSessionId' in attachment && attachment.supportSessionId)) {
          ws.serializeAttachment({
            ...attachment,
            visible: parsed.visible,
            presenceAt: this.#clock.nowMs(),
          } satisfies SocketAttachment)
        }
        timer.addPhase('ws_presence', this.#clock.nowMs() - t0)
        return
      }

      ws.send(
        encodeServerMessage({
          v: 1,
          type: 'error',
          code: 'unknown_message',
          message: 'mensagem não reconhecida',
        }),
      )
    })
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    void wasClean
    try {
      ws.close(code, reason)
    } catch {
      // Já fechado.
    }
  }
}
