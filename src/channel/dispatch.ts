/**
 * Despacho do outbox do canal (ADR-0024 F1; antes em `src/whatsapp/outbound-send.ts`, #33).
 *
 * A parte que não depende do provedor: reivindicar o envio no DO (só um envia),
 * esperar depois de uma recusa temporária (DEC-302), gravar o resultado no DO e,
 * se o DO falhar, deixá-lo na fila para reaplicar sem chamar o provedor de novo.
 * O adaptador do canal (`ChannelAdapter`) só envia e lê o recibo de leitura.
 *
 * Timeout → uncertain (Desconhecido); sem retry automático de efeito externo.
 */
import { isDemoTenantId } from '../clinic/demo/ids'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { queueCaller } from '../clinic'
import {
  CHANNEL_MARK_READ_TYPE,
  CHANNEL_TYPING_INDICATOR_TYPE,
  readProviderErrorCode,
  type ChannelAdapter,
  type ChannelSendOutcome,
} from '../clinic/channel/port'
import { isChannelSendType } from '../clinic/inbox/dispatch'
import type { ClaimOutboundSendResult, DeferOutboundSendResult } from '../clinic/inbox/dispatch'
import { systemClock, type Clock } from '../db/clock'
import type { WorkerBindings } from '../worker/bindings'
import type { ClinicDurableObject } from '../worker/clinic-do'
import type { ClinicOutboxQueueMessage } from '../whatsapp/queue-types'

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
  /** DEC-302: recusa temporária → espera e nova tentativa. */
  deferOutboundSend?: (
    ...args: Parameters<ClinicDurableObject['deferOutboundSend']>
  ) => Promise<DeferOutboundSendResult>
}

/** Resultado para o consumer da fila. */
export type OutboxProcessOutcome = 'ack' | { retryDelaySeconds: number }

/**
 * Mensagem de fila que só transporta o resultado de um envio (fallback quando o DO falhou).
 * O nome é anterior à F1 e fica: há mensagens destas na fila.
 */
export const SEND_RESULT_TYPE = 'whatsapp.send_result'

const APPLY_ATTEMPTS = 3

/**
 * Nomes de antes da F1 para o recibo de leitura e a digitação. Há mensagens destas na fila
 * no dia da publicação; o envio tem o seu em `src/clinic/inbox/dispatch.ts`, porque o DO
 * também o lê. Retirar depois de uma semana em produção sem os ver nos logs.
 */
const LEGACY_MARK_READ_TYPE = 'whatsapp.mark_read'
const LEGACY_TYPING_INDICATOR_TYPE = 'whatsapp.typing_indicator'

export type ChannelLog = (entry: {
  level: 'info' | 'warn' | 'error'
  event: string
  detail: Record<string, unknown>
}) => void

export type ChannelDispatchDeps = {
  env: WorkerBindings
  clock?: Clock
  clinicStub?: (tenantId: string) => OutboundSendClinicStub
  /** 'inline' = chamada no pedido HTTP de envio; 'queue' = consumer (fallback). */
  mode?: 'inline' | 'queue'
  /** Fila para publicar resultado/reintento quando o DO falha (por omissão INBOUND_EVENTS). */
  resultQueue?: { send(body: ClinicOutboxQueueMessage, opts?: { delaySeconds?: number }): Promise<void> }
  sleep?: (ms: number) => Promise<void>
  log?: ChannelLog
}

type ApplyInput = Parameters<OutboundSendClinicStub['applyOutboundSendResult']>[1]

function clinicFromEnv(env: WorkerBindings, tenantId: string) {
  const id = env.CLINIC.idFromName(clinicDurableObjectName(tenantId))
  return env.CLINIC.get(id)
}

async function applyWithRetry(
  stub: OutboundSendClinicStub,
  tenantId: string,
  input: ApplyInput,
  deps: ChannelDispatchDeps,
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

function stubFor(deps: ChannelDispatchDeps, tenantId: string): OutboundSendClinicStub {
  return (
    deps.clinicStub?.(tenantId) ??
    (clinicFromEnv(deps.env, tenantId) as unknown as OutboundSendClinicStub)
  )
}

function resultQueueFor(deps: ChannelDispatchDeps) {
  if (deps.resultQueue) return deps.resultQueue
  const q = deps.env?.INBOUND_EVENTS
  if (!q) return null
  return {
    send: (body: ClinicOutboxQueueMessage, opts?: { delaySeconds?: number }) =>
      q.send(body, opts),
  }
}

/**
 * Resultado que não conseguiu ser gravado no DO: a fila só reaplica
 * (nunca chama o provedor de novo).
 */
async function processSendResultMessage(
  msg: ClinicOutboxQueueMessage,
  deps: ChannelDispatchDeps,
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
    // `metaErrorCode`: resultados postos na fila antes da F1.
    providerErrorCode: readProviderErrorCode(p.providerErrorCode ?? p.metaErrorCode),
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

function applyInputOf(
  msg: ClinicOutboxQueueMessage,
  outboundId: string,
  result: ChannelSendOutcome,
): ApplyInput {
  return {
    outboundId,
    outboxEventId: msg.eventId,
    idempotencyKey: msg.idempotencyKey,
    outcome: result.outcome,
    providerMessageId: result.outcome === 'succeeded' ? result.providerRef : null,
    errorCode: result.outcome === 'succeeded' ? null : result.errorCode,
    providerErrorCode: result.outcome === 'failed' ? result.providerErrorCode : null,
  }
}

/**
 * Processa uma mensagem de fila `clinic_outbox` de um tipo que o canal executa.
 * Outros tipos → ack (message.created / delivery_updated são fan-out já feito no DO).
 */
export async function dispatchChannelOutbox(
  msg: ClinicOutboxQueueMessage,
  adapter: ChannelAdapter,
  deps: ChannelDispatchDeps,
): Promise<OutboxProcessOutcome> {
  const log = deps.log ?? (() => undefined)
  const clock = deps.clock ?? systemClock

  if (msg.type === SEND_RESULT_TYPE) {
    return processSendResultMessage(msg, deps)
  }

  const request = { tenantId: msg.tenantId, eventId: msg.eventId, payload: msg.payload ?? {} }

  if (msg.type === CHANNEL_MARK_READ_TYPE || msg.type === LEGACY_MARK_READ_TYPE) {
    await adapter.markRead(request, { typingIndicator: false })
    return 'ack'
  }

  if (msg.type === CHANNEL_TYPING_INDICATOR_TYPE || msg.type === LEGACY_TYPING_INDICATOR_TYPE) {
    await adapter.markRead(request, { typingIndicator: true })
    return 'ack'
  }

  if (!isChannelSendType(msg.type)) {
    log({
      level: 'info',
      event: 'queue.clinic_outbox_skip',
      detail: { tenantId: msg.tenantId, eventId: msg.eventId, type: msg.type },
    })
    return 'ack'
  }

  const outboundId = typeof request.payload.outboundId === 'string' ? request.payload.outboundId : ''

  if (isDemoTenantId(msg.tenantId)) {
    // Clínica demo (contatos fictícios): nunca chamar o provedor. O laboratório liquida no DO.
    log({
      level: 'warn',
      event: 'whatsapp_send.demo_tenant_skip',
      detail: { tenantId: msg.tenantId, eventId: msg.eventId },
    })
    return 'ack'
  }

  if (!outboundId || !adapter.canAttempt(request.payload)) {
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

  // 1) Idempotência: só quem reivindica chama o provedor (inline vs fila).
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
  // 2) Envio. Se o adaptador lança, o provedor não foi chamado → liberta o claim e deixa a fila tentar.
  let sendResult: ChannelSendOutcome
  try {
    sendResult = await adapter.send(request)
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
  const metaMs = clock.nowMs() - startedAt

  // 3) Recusa temporária (DEC-302): o provedor recusou com certeza, por isso tentar
  // de novo não duplica. O DO guarda a espera e a contagem; esgotada, segue como falha.
  const refusal = sendResult.outcome === 'failed' ? sendResult.retryable : null
  if (refusal && typeof stub.deferOutboundSend === 'function') {
    const providerErrorCode = sendResult.outcome === 'failed' ? sendResult.providerErrorCode : null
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
          metaErrorCode: providerErrorCode,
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
          metaErrorCode: providerErrorCode,
          reason: deferred.reason,
        },
      })
    }
  }

  // 4) Persistir resultado no DO (fan-out WS acontece lá). Nunca descartar.
  const applyInput = applyInputOf(msg, outboundId, sendResult)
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
      // Sem corpo, endereço ou token.
      occurredAt: clock.nowMs(),
    },
  })

  return 'ack'
}
