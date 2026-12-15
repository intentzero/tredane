/**
 * Consumo de outbox `whatsapp.send` (#33).
 * Carrega credenciais D1, chama Meta (synthetic/live), devolve resultado ao DO.
 * Timeout → uncertain (Desconhecido); sem retry automático de efeito externo.
 */
import { isDemoTenantId } from '../clinic/demo/ids'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { queueCaller } from '../clinic'
import { systemClock, type Clock } from '../db/clock'
import type { AdminDb } from '../db/admin/store'
import type { WorkerBindings } from '../worker/bindings'
import type { ClinicDurableObject } from '../worker/clinic-do'
import {
  getActiveBindingForTenant,
  getCredentialCipher,
} from './bindings'
import { openAccessToken } from './crypto'
import { metaSealKeys } from '../security/sealed-secret'
import { createMetaSendAdapter, type MetaAdapter, type MetaSendResult } from './meta'
import type { ClinicOutboxQueueMessage } from './queue-types'
import { catalogTemplateForMetaName } from '../clinic/inbox/templates'
import type { ClaimOutboundSendResult, DeferOutboundSendResult } from '../clinic/inbox/dispatch'
import { temporarySendRefusalOf } from './send-refusals'

export type OutboundSendClinicStub = {
  applyOutboundSendResult: (
    ...args: Parameters<ClinicDurableObject['applyOutboundSendResult']>
  ) => ReturnType<ClinicDurableObject['applyOutboundSendResult']> | Promise<unknown>
  /** Opcional em stubs de teste antigos; o DO real implementa sempre. */
  claimOutboundSend?: (
    ...args: Parameters<ClinicDurableObject['claimOutboundSend']>
  ) => Promise<ClaimOutboundSendResult>
  releaseOutboundSend?: (
    ...args: Parameters<ClinicDurableObject['releaseOutboundSend']>
  ) => Promise<unknown>
  /** DEC-302: recusa temporária da Meta → espera e nova tentativa. */
  deferOutboundSend?: (
    ...args: Parameters<ClinicDurableObject['deferOutboundSend']>
  ) => Promise<DeferOutboundSendResult>
}

/** Resultado para o consumer da fila. */
export type OutboxProcessOutcome = 'ack' | { retryDelaySeconds: number }

/** Tipo de mensagem de fila que só transporta o resultado Meta (fallback). */
export const SEND_RESULT_TYPE = 'whatsapp.send_result'

const APPLY_ATTEMPTS = 3

export type ProcessOutboundSendDeps = {
  env: WorkerBindings
  clock?: Clock
  syncAdminDb?: AdminDb | null
  metaAdapter?: MetaAdapter
  clinicStub?: (tenantId: string) => OutboundSendClinicStub
  /** 'inline' = chamada no pedido HTTP de envio; 'queue' = consumer (fallback). */
  mode?: 'inline' | 'queue'
  /** Fila para publicar resultado/reintento quando o DO falha (por omissão INBOUND_EVENTS). */
  resultQueue?: { send(body: ClinicOutboxQueueMessage, opts?: { delaySeconds?: number }): Promise<void> }
  sleep?: (ms: number) => Promise<void>
  log?: (entry: {
    level: 'info' | 'warn' | 'error'
    event: string
    detail: Record<string, unknown>
  }) => void
}

function clinicFromEnv(env: WorkerBindings, tenantId: string) {
  const id = env.CLINIC.idFromName(clinicDurableObjectName(tenantId))
  return env.CLINIC.get(id)
}

async function resolveAccessToken(
  deps: ProcessOutboundSendDeps,
  tenantId: string,
): Promise<{ phoneNumberId: string; accessToken: string } | { errorCode: string }> {
  const clock = deps.clock ?? systemClock
  if (deps.syncAdminDb) {
    const binding = getActiveBindingForTenant(deps.syncAdminDb, tenantId)
    if (!binding || binding.status !== 'active') {
      return { errorCode: 'whatsapp_binding_inactive' }
    }
    const cipher = getCredentialCipher(deps.syncAdminDb, binding.id)
    if (!cipher) return { errorCode: 'whatsapp_credential_missing' }
    const accessToken = await openAccessToken(
      cipher,
      metaSealKeys(deps.env),
    )
    return { phoneNumberId: binding.phoneNumberId, accessToken }
  }

  // D1 async — consulta mínima via prepare (sem ops dedicadas ainda).
  const row = await deps.env.DB.prepare(
    `SELECT b.phone_number_id AS phone_number_id, b.status AS status,
            c.access_token_cipher AS access_token_cipher, b.id AS binding_id
     FROM whatsapp_phone_bindings b
     LEFT JOIN whatsapp_credentials c ON c.binding_id = b.id
     WHERE b.tenant_id = ? AND b.status IN ('active', 'interrupted')
     LIMIT 1`,
  )
    .bind(tenantId)
    .first<{
      phone_number_id: string
      status: string
      access_token_cipher: string | null
      binding_id: string
    }>()

  void clock
  if (!row || row.status !== 'active') {
    return { errorCode: 'whatsapp_binding_inactive' }
  }
  if (!row.access_token_cipher) {
    return { errorCode: 'whatsapp_credential_missing' }
  }
  const accessToken = await openAccessToken(
    row.access_token_cipher,
    metaSealKeys(deps.env),
  )
  return { phoneNumberId: row.phone_number_id, accessToken }
}

function orderedTemplateParams(
  templateName: string,
  language: string,
  params: Record<string, string> | null | undefined,
): string[] {
  // DEC-311: o nome é o da versão na Meta; as variáveis seguem a ordem dessa versão.
  const catalog = catalogTemplateForMetaName(templateName, language)
  const keys = catalog?.version.paramKeys ?? Object.keys(params ?? {})
  return keys.map((k) => (params?.[k] ?? '').trim())
}

type ApplyInput = Parameters<OutboundSendClinicStub['applyOutboundSendResult']>[1]

async function applyWithRetry(
  stub: OutboundSendClinicStub,
  tenantId: string,
  input: ApplyInput,
  deps: ProcessOutboundSendDeps,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let last = 'apply_failed'
  for (let i = 0; i < APPLY_ATTEMPTS; i++) {
    try {
      await stub.applyOutboundSendResult(queueCaller(tenantId), input)
      return { ok: true }
    } catch (err) {
      last = err instanceof Error ? err.message : 'apply_failed'
      // Intenção/outbox inexistente não melhora com retry.
      if (last.includes('outbound_not_found') || last.includes('outbox_not_found')) break
      if (i < APPLY_ATTEMPTS - 1) await sleep(200 * (i + 1))
    }
  }
  return { ok: false, error: last }
}

function stubFor(deps: ProcessOutboundSendDeps, tenantId: string): OutboundSendClinicStub {
  return (
    deps.clinicStub?.(tenantId) ??
    (clinicFromEnv(deps.env, tenantId) as unknown as OutboundSendClinicStub)
  )
}

function resultQueueFor(deps: ProcessOutboundSendDeps) {
  if (deps.resultQueue) return deps.resultQueue
  const q = deps.env?.INBOUND_EVENTS
  if (!q) return null
  return {
    send: (body: ClinicOutboxQueueMessage, opts?: { delaySeconds?: number }) =>
      q.send(body, opts),
  }
}

/**
 * Resultado Meta que não conseguiu ser gravado no DO: a fila só reaplica
 * (nunca chama a Meta de novo).
 */
async function processSendResultMessage(
  msg: ClinicOutboxQueueMessage,
  deps: ProcessOutboundSendDeps,
): Promise<OutboxProcessOutcome> {
  const log = deps.log ?? (() => undefined)
  const p = msg.payload ?? {}
  const input: ApplyInput = {
    outboundId: String(p.outboundId ?? ''),
    outboxEventId: String(p.outboxEventId ?? ''),
    idempotencyKey: String(p.idempotencyKey ?? ''),
    outcome:
      p.outcome === 'succeeded' || p.outcome === 'failed' ? p.outcome : 'uncertain',
    providerMessageId: typeof p.providerMessageId === 'string' ? p.providerMessageId : null,
    errorCode: typeof p.errorCode === 'string' ? p.errorCode : null,
    metaErrorCode:
      typeof p.metaErrorCode === 'number' && Number.isInteger(p.metaErrorCode) ? p.metaErrorCode : null,
  }
  if (!input.outboundId || !input.outboxEventId) return 'ack'
  const applied = await applyWithRetry(stubFor(deps, msg.tenantId), msg.tenantId, input, {
    ...deps,
    sleep: deps.sleep ?? (async () => undefined),
  })
  log({
    level: applied.ok ? 'info' : 'error',
    event: applied.ok ? 'queue.whatsapp_send_result_applied' : 'queue.whatsapp_send_result_failed',
    detail: {
      tenantId: msg.tenantId,
      eventId: input.outboxEventId,
      errorCode: applied.ok ? null : applied.error.slice(0, 80),
    },
  })
  if (applied.ok) return 'ack'
  // Retry da fila (→ DLQ após max_retries). O sweep do DO resolve se nunca aplicar.
  throw new Error(applied.error)
}

/**
 * Recibo de leitura / typing indicator para a Meta.
 * - `whatsapp.mark_read`: só quando a atendente abre a conversa (sem typing).
 * - `whatsapp.typing_indicator`: bot vai responder (DEC-136) — read + typing nativo.
 * Best-effort: falha não volta a tentar (não afeta o atendimento nem o envio).
 */
async function processMarkReadMessage(
  msg: ClinicOutboxQueueMessage,
  deps: ProcessOutboundSendDeps,
  opts: { typingIndicator: boolean } = { typingIndicator: false },
): Promise<OutboxProcessOutcome> {
  const log = deps.log ?? (() => undefined)
  const messageId =
    typeof msg.payload?.providerMessageId === 'string' ? msg.payload.providerMessageId : ''
  const eventPrefix = opts.typingIndicator ? 'whatsapp_typing' : 'whatsapp_read'
  if (isDemoTenantId(msg.tenantId)) {
    log({
      level: 'info',
      event: `${eventPrefix}.demo_tenant_skip`,
      detail: { tenantId: msg.tenantId },
    })
    return 'ack'
  }
  if (!messageId) return 'ack'
  let creds: Awaited<ReturnType<typeof resolveAccessToken>>
  try {
    creds = await resolveAccessToken(deps, msg.tenantId)
  } catch {
    return 'ack'
  }
  if ('errorCode' in creds) {
    log({
      level: 'warn',
      event: `${eventPrefix}.no_credentials`,
      detail: { tenantId: msg.tenantId, errorCode: creds.errorCode },
    })
    return 'ack'
  }
  const meta = deps.metaAdapter ?? createMetaSendAdapter(deps.env)
  if (typeof meta.markMessageRead !== 'function') return 'ack'
  try {
    const r = await meta.markMessageRead({
      phoneNumberId: creds.phoneNumberId,
      accessToken: creds.accessToken,
      messageId,
      typingIndicator: opts.typingIndicator || undefined,
    })
    log({
      level: r.ok ? 'info' : 'warn',
      event: r.ok ? `${eventPrefix}.sent` : `${eventPrefix}.failed`,
      detail: { tenantId: msg.tenantId, eventId: msg.eventId, errorCode: r.errorCode ?? null },
    })
  } catch (err) {
    // Fail-soft DEC-136: erro no typing nunca bloqueia a resposta.
    log({
      level: 'warn',
      event: `${eventPrefix}.failed`,
      detail: {
        tenantId: msg.tenantId,
        eventId: msg.eventId,
        errorCode: err instanceof Error ? err.message.slice(0, 80) : 'meta_read_error',
      },
    })
  }
  return 'ack'
}

/**
 * Processa uma mensagem de fila `clinic_outbox` do tipo `whatsapp.send`.
 * Outros tipos → ack (message.created / delivery_updated são fan-out já feito no DO).
 */
export async function processClinicOutboxMessage(
  msg: ClinicOutboxQueueMessage,
  deps: ProcessOutboundSendDeps,
): Promise<OutboxProcessOutcome> {
  const log = deps.log ?? (() => undefined)
  const clock = deps.clock ?? systemClock

  if (msg.type === SEND_RESULT_TYPE) {
    return processSendResultMessage(msg, deps)
  }

  if (msg.type === 'whatsapp.mark_read') {
    return processMarkReadMessage(msg, deps, { typingIndicator: false })
  }

  if (msg.type === 'whatsapp.typing_indicator') {
    return processMarkReadMessage(msg, deps, { typingIndicator: true })
  }

  if (msg.type !== 'whatsapp.send') {
    log({
      level: 'info',
      event: 'queue.clinic_outbox_skip',
      detail: { tenantId: msg.tenantId, eventId: msg.eventId, type: msg.type },
    })
    return 'ack'
  }

  const payload = msg.payload ?? {}
  const outboundId = typeof payload.outboundId === 'string' ? payload.outboundId : ''
  const clientRequestId =
    typeof payload.clientRequestId === 'string' ? payload.clientRequestId : ''
  const kind =
    payload.kind === 'template'
      ? 'template'
      : payload.kind === 'interactive'
        ? 'interactive'
        : 'text'
  const waId = typeof payload.waId === 'string' ? payload.waId : ''
  const body = typeof payload.body === 'string' ? payload.body : ''
  const templateName =
    typeof payload.templateName === 'string' ? payload.templateName : ''
  const templateLanguage =
    typeof payload.templateLanguage === 'string' ? payload.templateLanguage : 'pt_BR'
  const templateParams =
    payload.templateParams && typeof payload.templateParams === 'object'
      ? (payload.templateParams as Record<string, string>)
      : null
  const templateQuickReplies = Array.isArray(payload.templateQuickReplies)
    ? (payload.templateQuickReplies as unknown[]).filter((p): p is string => typeof p === 'string' && p.length > 0)
    : []
  const interactiveButtons = Array.isArray(payload.interactiveButtons)
    ? (payload.interactiveButtons as Array<{ id?: unknown; title?: unknown }>)
        .map((b) => ({
          id: typeof b?.id === 'string' ? b.id : '',
          title: typeof b?.title === 'string' ? b.title : '',
        }))
        .filter((b) => b.id && b.title)
    : []
  const interactiveListRaw =
    payload.interactiveList && typeof payload.interactiveList === 'object'
      ? (payload.interactiveList as {
          button?: unknown
          sections?: Array<{
            title?: unknown
            rows?: Array<{ id?: unknown; title?: unknown; description?: unknown }>
          }>
        })
      : null
  const interactiveList = interactiveListRaw
    ? {
        button:
          typeof interactiveListRaw.button === 'string' ? interactiveListRaw.button.trim() : '',
        sections: (interactiveListRaw.sections ?? [])
          .map((sec) => ({
            title: typeof sec.title === 'string' ? sec.title : undefined,
            rows: (sec.rows ?? [])
              .map((r) => ({
                id: typeof r?.id === 'string' ? r.id : '',
                title: typeof r?.title === 'string' ? r.title : '',
                description:
                  typeof r?.description === 'string' ? r.description : undefined,
              }))
              .filter((r) => r.id && r.title),
          }))
          .filter((sec) => sec.rows.length > 0),
      }
    : null
  const hasInteractiveList =
    Boolean(interactiveList?.button) && (interactiveList?.sections.length ?? 0) > 0
  const interactiveFlowRaw =
    payload.interactiveFlow && typeof payload.interactiveFlow === 'object'
      ? (payload.interactiveFlow as {
          flowId?: unknown
          flowCta?: unknown
          flowToken?: unknown
          flowAction?: unknown
          flowMessageVersion?: unknown
          mode?: unknown
        })
      : null
  const interactiveFlow = interactiveFlowRaw
    ? {
        flowId:
          typeof interactiveFlowRaw.flowId === 'string' ? interactiveFlowRaw.flowId.trim() : '',
        flowCta:
          typeof interactiveFlowRaw.flowCta === 'string' ? interactiveFlowRaw.flowCta.trim() : '',
        flowToken:
          typeof interactiveFlowRaw.flowToken === 'string'
            ? interactiveFlowRaw.flowToken.trim()
            : '',
        flowAction: 'data_exchange' as const,
        flowMessageVersion:
          typeof interactiveFlowRaw.flowMessageVersion === 'string'
            ? interactiveFlowRaw.flowMessageVersion
            : '3',
        mode: interactiveFlowRaw.mode === 'draft' ? ('draft' as const) : ('published' as const),
      }
    : null
  const hasInteractiveFlow = Boolean(
    interactiveFlow?.flowId && interactiveFlow.flowCta && interactiveFlow.flowToken,
  )
  const ctaUrlRaw =
    payload.interactiveCtaUrl && typeof payload.interactiveCtaUrl === 'object'
      ? (payload.interactiveCtaUrl as { displayText?: unknown; url?: unknown })
      : null
  const interactiveCtaUrl = ctaUrlRaw
    ? {
        displayText: typeof ctaUrlRaw.displayText === 'string' ? ctaUrlRaw.displayText.trim() : '',
        url: typeof ctaUrlRaw.url === 'string' ? ctaUrlRaw.url.trim() : '',
      }
    : null
  const hasInteractiveCtaUrl = Boolean(interactiveCtaUrl?.displayText && interactiveCtaUrl.url)

  if (isDemoTenantId(msg.tenantId)) {
    // Clínica demo (contatos fictícios): nunca chamar a Meta.
    log({
      level: 'warn',
      event: 'whatsapp_send.demo_tenant_skip',
      detail: { tenantId: msg.tenantId, eventId: msg.eventId },
    })
    return 'ack'
  }

  if (!outboundId || !waId) {
    log({
      level: 'error',
      event: 'queue.clinic_outbox_invalid',
      detail: { tenantId: msg.tenantId, eventId: msg.eventId },
    })
    return 'ack'
  }

  const mode = deps.mode ?? 'queue'
  const stub = stubFor(deps, msg.tenantId)
  const claimInput = { outboxEventId: msg.eventId, idempotencyKey: msg.idempotencyKey }

  // 1) Idempotência: só quem reivindica chama a Meta (inline vs fila).
  if (typeof stub.claimOutboundSend === 'function') {
    const claim = await stub.claimOutboundSend(queueCaller(msg.tenantId), claimInput)
    if (claim.status !== 'claimed') {
      log({
        level: 'info',
        event: 'whatsapp_send.claim_skip',
        detail: { tenantId: msg.tenantId, eventId: msg.eventId, mode, status: claim.status },
      })
      if (claim.status === 'in_flight') {
        // Outro envio em curso: volta mais tarde (sweep resolve se ficar órfão).
        return { retryDelaySeconds: 60 }
      }
      if (claim.status === 'deferred') {
        // À espera depois de uma recusa temporária (DEC-302): volta à hora marcada.
        return { retryDelaySeconds: Math.max(1, Math.ceil((claim.retryAt - clock.nowMs()) / 1000)) }
      }
      return 'ack'
    }
  }

  const startedAt = clock.nowMs()
  // 2) Credenciais. Falha aqui = Meta não chamada → liberta o claim e deixa a fila tentar.
  let creds: Awaited<ReturnType<typeof resolveAccessToken>>
  try {
    creds = await resolveAccessToken(deps, msg.tenantId)
  } catch (err) {
    if (typeof stub.releaseOutboundSend === 'function') {
      try {
        await stub.releaseOutboundSend(queueCaller(msg.tenantId), claimInput)
      } catch {
        /* claim fica e o sweep resolve */
      }
    }
    throw err
  }

  // 3) Meta (uma única chamada por claim).
  let sendResult: MetaSendResult
  if ('errorCode' in creds) {
    sendResult = { outcome: 'failed', errorCode: creds.errorCode }
  } else {
    const meta = deps.metaAdapter ?? createMetaSendAdapter(deps.env)
    try {
      if (kind === 'template') {
        sendResult = await meta.sendTemplateMessage({
          phoneNumberId: creds.phoneNumberId,
          accessToken: creds.accessToken,
          toWaId: waId,
          templateName,
          language: templateLanguage,
          bodyParams: orderedTemplateParams(templateName, templateLanguage, templateParams),
          ...(templateQuickReplies.length > 0 ? { quickReplyPayloads: templateQuickReplies } : {}),
          clientRequestId,
        })
      } else if (kind === 'interactive') {
        if (hasInteractiveCtaUrl && interactiveCtaUrl) {
          sendResult = await meta.sendInteractiveCtaUrlMessage({
            phoneNumberId: creds.phoneNumberId,
            accessToken: creds.accessToken,
            toWaId: waId,
            body,
            displayText: interactiveCtaUrl.displayText,
            url: interactiveCtaUrl.url,
            clientRequestId,
          })
        } else if (hasInteractiveFlow && interactiveFlow) {
          sendResult = await meta.sendInteractiveFlowMessage({
            phoneNumberId: creds.phoneNumberId,
            accessToken: creds.accessToken,
            toWaId: waId,
            body,
            flowId: interactiveFlow.flowId,
            flowCta: interactiveFlow.flowCta,
            flowToken: interactiveFlow.flowToken,
            flowAction: interactiveFlow.flowAction,
            flowMessageVersion: interactiveFlow.flowMessageVersion,
            mode: interactiveFlow.mode,
            clientRequestId,
          })
        } else if (hasInteractiveList && interactiveList) {
          sendResult = await meta.sendInteractiveListMessage({
            phoneNumberId: creds.phoneNumberId,
            accessToken: creds.accessToken,
            toWaId: waId,
            body,
            button: interactiveList.button,
            sections: interactiveList.sections,
            clientRequestId,
          })
        } else {
          sendResult = await meta.sendInteractiveButtonsMessage({
            phoneNumberId: creds.phoneNumberId,
            accessToken: creds.accessToken,
            toWaId: waId,
            body,
            buttons: interactiveButtons,
            clientRequestId,
          })
        }
      } else {
        sendResult = await meta.sendTextMessage({
          phoneNumberId: creds.phoneNumberId,
          accessToken: creds.accessToken,
          toWaId: waId,
          body,
          clientRequestId,
        })
      }
    } catch {
      sendResult = { outcome: 'uncertain', errorCode: 'meta_adapter_error' }
    }
  }
  const metaMs = clock.nowMs() - startedAt

  // 3b) Recusa temporária (DEC-302): a Meta recusou com certeza, por isso tentar
  // de novo não duplica. O DO guarda a espera e a contagem; esgotada, segue como falha.
  const refusal = temporarySendRefusalOf(sendResult)
  if (refusal && typeof stub.deferOutboundSend === 'function') {
    let deferred: DeferOutboundSendResult | null = null
    try {
      deferred = await stub.deferOutboundSend(queueCaller(msg.tenantId), claimInput)
    } catch {
      deferred = null
    }
    if (deferred?.deferred) {
      const delaySeconds = Math.max(1, Math.ceil((deferred.retryAt - clock.nowMs()) / 1000))
      log({
        level: 'warn',
        event: 'whatsapp_send.temporary_refusal',
        detail: {
          tenantId: msg.tenantId,
          eventId: msg.eventId,
          mode,
          metaErrorCode: refusal.metaCode,
          reason: refusal.reason,
          attempt: deferred.attempt,
          delaySeconds,
        },
      })
      const rq = resultQueueFor(deps)
      if (rq) {
        try {
          await rq.send({ ...msg }, { delaySeconds })
          return 'ack'
        } catch {
          /* cai no retry da própria mensagem */
        }
      }
      // Sem fila: na fila, a própria mensagem volta; inline, o fallback da fila tenta depois.
      return mode === 'queue' ? { retryDelaySeconds: delaySeconds } : 'ack'
    }
    if (deferred && !deferred.deferred) {
      log({
        level: 'warn',
        event: 'whatsapp_send.temporary_refusal_final',
        detail: {
          tenantId: msg.tenantId,
          eventId: msg.eventId,
          mode,
          metaErrorCode: refusal.metaCode,
          reason: deferred.reason,
        },
      })
    }
  }

  // 4) Persistir resultado no DO (fan-out WS acontece lá). Nunca descartar.
  const applyInput: ApplyInput = {
    outboundId,
    outboxEventId: msg.eventId,
    idempotencyKey: msg.idempotencyKey,
    outcome: sendResult.outcome,
    providerMessageId:
      sendResult.outcome === 'succeeded' ? sendResult.providerMessageId : null,
    errorCode: sendResult.outcome === 'succeeded' ? null : sendResult.errorCode,
    metaErrorCode: sendResult.outcome === 'failed' ? (sendResult.metaCode ?? null) : null,
  }
  const rq = resultQueueFor(deps)
  if (mode === 'queue' && rq) {
    try {
      await rq.send({
        source: 'clinic_outbox',
        tenantId: msg.tenantId,
        eventId: `${msg.eventId}:result`,
        type: SEND_RESULT_TYPE,
        idempotencyKey: `${msg.idempotencyKey}:result`,
        payload: { ...applyInput },
        occurredAt: startedAt,
      })
      log({
        level: 'info',
        event: 'queue.whatsapp_send_done',
        detail: {
          tenantId: msg.tenantId,
          eventId: msg.eventId,
          mode,
          outcome: sendResult.outcome,
          errorCode: sendResult.outcome === 'succeeded' ? null : sendResult.errorCode,
          metaMs,
          queueLagMs: typeof msg.occurredAt === 'number' ? startedAt - msg.occurredAt : null,
          applied: 'deferred',
          occurredAt: clock.nowMs(),
        },
      })
      return 'ack'
    } catch {
      /* cai no apply síncrono */
    }
  }
  const applied = await applyWithRetry(stub, msg.tenantId, applyInput, deps)
  if (!applied.ok) {
    log({
      level: 'error',
      event: 'whatsapp_send.apply_failed',
      detail: {
        tenantId: msg.tenantId,
        eventId: msg.eventId,
        mode,
        errorCode: applied.error.slice(0, 80),
      },
    })
    const rq = resultQueueFor(deps)
    if (!rq) throw new Error(applied.error)
    await rq.send({
      source: 'clinic_outbox',
      tenantId: msg.tenantId,
      eventId: `${msg.eventId}:result`,
      type: SEND_RESULT_TYPE,
      idempotencyKey: `${msg.idempotencyKey}:result`,
      payload: { ...applyInput },
    })
  }

  log({
    level: 'info',
    event: 'queue.whatsapp_send_done',
    detail: {
      tenantId: msg.tenantId,
      eventId: msg.eventId,
      mode,
      outcome: sendResult.outcome,
      errorCode: sendResult.outcome === 'succeeded' ? null : sendResult.errorCode,
      metaMs,
      queueLagMs: typeof msg.occurredAt === 'number' ? startedAt - msg.occurredAt : null,
      applied: applied.ok,
      // Sem corpo, waId ou token.
      occurredAt: clock.nowMs(),
    },
  })

  return 'ack'
}
