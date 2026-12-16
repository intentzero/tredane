/**
 * Adaptador WhatsApp do canal (ADR-0024 F1; envio da Cloud API desde #33).
 *
 * Só o que é da Meta: credenciais no D1, a chamada à Graph com a forma de cada
 * mensagem, o recibo de leitura e a leitura do erro (que recusa é temporária,
 * DEC-302). Reivindicar, esperar e gravar o resultado no DO é do despacho
 * genérico em `src/channel/dispatch.ts`.
 */
import { isDemoTenantId } from '../clinic/demo/ids'
import { systemClock, type Clock } from '../db/clock'
import type { AdminDb } from '../db/admin/store'
import type {
  ChannelAdapter,
  ChannelOutboxRequest,
  ChannelSendOutcome,
} from '../clinic/channel/port'
import {
  dispatchChannelOutbox,
  type ChannelDispatchDeps,
  type OutboxProcessOutcome,
} from '../channel/dispatch'
import {
  getActiveBindingForTenant,
  getCredentialCipher,
} from './bindings'
import { openAccessToken } from './crypto'
import { metaSealKeys } from '../security/sealed-secret'
import { createMetaSendAdapter, type MetaAdapter, type MetaSendResult } from './meta'
import type { ClinicOutboxQueueMessage } from './queue-types'
import { catalogTemplateForMetaName } from '../clinic/whatsapp/templates'
import { temporarySendRefusalOf } from './send-refusals'

export {
  SEND_RESULT_TYPE,
  type OutboundSendClinicStub,
  type OutboxProcessOutcome,
} from '../channel/dispatch'

export type ProcessOutboundSendDeps = ChannelDispatchDeps & {
  clock?: Clock
  syncAdminDb?: AdminDb | null
  metaAdapter?: MetaAdapter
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

/** Uma chamada à Graph com a forma da mensagem guardada no payload. */
async function sendViaMeta(
  meta: MetaAdapter,
  creds: { phoneNumberId: string; accessToken: string },
  payload: Readonly<Record<string, unknown>>,
): Promise<MetaSendResult> {
  const clientRequestId =
    typeof payload.clientRequestId === 'string' ? payload.clientRequestId : ''
  const kind =
    payload.kind === 'template'
      ? 'template'
      : payload.kind === 'interactive'
        ? 'interactive'
        : 'text'
  // F4: o envio grava `address`; `waId` fica para mensagens já na fila antes do deploy.
  const waId = payloadAddress(payload)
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

  let sendResult: MetaSendResult
  {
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
  return sendResult
}

/** O resultado da Meta sem o vocabulário da Meta. */
export function toChannelSendOutcome(result: MetaSendResult): ChannelSendOutcome {
  if (result.outcome === 'succeeded') {
    return { outcome: 'succeeded', providerRef: result.providerMessageId }
  }
  if (result.outcome === 'uncertain') {
    return { outcome: 'uncertain', errorCode: result.errorCode }
  }
  const refusal = temporarySendRefusalOf(result)
  return {
    outcome: 'failed',
    errorCode: result.errorCode,
    providerErrorCode: result.metaCode ?? null,
    retryable: refusal ? { reason: refusal.reason } : null,
  }
}

/** Estado de um webhook da Meta no vocabulário do canal: `sent` é `accepted`; o resto passa igual. */
export function whatsappStatusToChannel(status: string): string {
  return status.trim().toLowerCase() === 'sent' ? 'accepted' : status
}

export function createWhatsappChannelAdapter(deps: ProcessOutboundSendDeps): ChannelAdapter {
  const log = deps.log ?? (() => undefined)
  return {
    name: 'whatsapp',
    canAttempt(payload) {
      return payloadAddress(payload).length > 0
    },
    async send(request) {
      // Falha a ler credenciais lança: a Meta não foi chamada e o despacho liberta o envio.
      const creds = await resolveAccessToken(deps, request.tenantId)
      if ('errorCode' in creds) {
        return toChannelSendOutcome({ outcome: 'failed', errorCode: creds.errorCode })
      }
      const meta = deps.metaAdapter ?? createMetaSendAdapter(deps.env)
      return toChannelSendOutcome(await sendViaMeta(meta, creds, request.payload))
    },
    /**
     * Recibo de leitura / typing indicator para a Meta.
     * - recibo: só quando a atendente abre a conversa (sem typing).
     * - typing: o bot vai responder (DEC-136) — read + typing nativo.
     * Best-effort: falha não volta a tentar (não afeta o atendimento nem o envio).
     */
    async markRead(request: ChannelOutboxRequest, opts: { typingIndicator: boolean }) {
      const msg = request
  const messageId =
    typeof msg.payload?.providerMessageId === 'string' ? msg.payload.providerMessageId : ''
  const eventPrefix = opts.typingIndicator ? 'whatsapp_typing' : 'whatsapp_read'
  if (isDemoTenantId(msg.tenantId)) {
    log({
      level: 'info',
      event: `${eventPrefix}.demo_tenant_skip`,
      detail: { tenantId: msg.tenantId },
    })
    return
  }
  if (!messageId) return
  let creds: Awaited<ReturnType<typeof resolveAccessToken>>
  try {
    creds = await resolveAccessToken(deps, msg.tenantId)
  } catch {
    return
  }
  if ('errorCode' in creds) {
    log({
      level: 'warn',
      event: `${eventPrefix}.no_credentials`,
      detail: { tenantId: msg.tenantId, errorCode: creds.errorCode },
    })
    return
  }
  const meta = deps.metaAdapter ?? createMetaSendAdapter(deps.env)
  if (typeof meta.markMessageRead !== 'function') return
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
    },
  }
}

/**
 * Processa uma mensagem de fila `clinic_outbox` pelo adaptador WhatsApp.
 * Outros tipos → ack (message.created / delivery_updated são fan-out já feito no DO).
 */
export async function processClinicOutboxMessage(
  msg: ClinicOutboxQueueMessage,
  deps: ProcessOutboundSendDeps,
): Promise<OutboxProcessOutcome> {
  return dispatchChannelOutbox(msg, createWhatsappChannelAdapter(deps), deps)
}

/** Endereço do contato no pedido de envio (ADR-0024 F4); aceita o nome antigo na transição. */
function payloadAddress(payload: Readonly<Record<string, unknown>>): string {
  if (typeof payload.address === 'string' && payload.address.length > 0) return payload.address
  return typeof payload.waId === 'string' ? payload.waId : ''
}
