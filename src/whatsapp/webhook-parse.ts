/**
 * Normalização do payload oficial WhatsApp Cloud API (#32/#34).
 * Não cria tenant a partir de clinicId externo — só extrai phone_number_id / wamid.
 * Mídia piloto (image/document/audio) → kind `media`; restantes → unsupported.
 */
import {
  defaultMimeForWhatsappType,
  isWhatsappPilotMediaType,
  previewLabelForMedia,
  type WhatsappMediaType,
} from '../attachments/policy'
import {
  classifyAccountEvent,
  type AccountEventContext,
  type AccountEventField,
  type InterruptCode,
} from './account-events'

export type ParsedWebhookMedia = {
  mediaId: string
  mediaType: WhatsappMediaType
  mimeType: string | null
  filename: string | null
  caption: string | null
}

export type ParsedWebhookItem =
  | {
      kind: 'message'
      providerEventKey: string
      phoneNumberId: string
      waId: string
      displayName?: string
      body: string
      messageType: 'text'
      providerTimestamp: number | null
    }
  | {
      kind: 'media'
      providerEventKey: string
      phoneNumberId: string
      waId: string
      displayName?: string
      body: string
      messageType: WhatsappMediaType
      media: ParsedWebhookMedia
      providerTimestamp: number | null
    }
  | {
      /** Clique em botão reply (proposta S4/S5) — Cloud API interactive.button_reply. */
      kind: 'button_reply'
      providerEventKey: string
      phoneNumberId: string
      waId: string
      displayName?: string
      buttonId: string
      buttonTitle: string
      /** context.id da mensagem interactive da clínica, quando Meta envia. */
      contextMessageId: string | null
      providerTimestamp: number | null
    }
  | {
      /** Clique em linha de lista (M5 / #415) — Cloud API interactive.list_reply. */
      kind: 'list_reply'
      providerEventKey: string
      phoneNumberId: string
      waId: string
      displayName?: string
      /** Mesmo contrato que buttonId: id opaco da opção. */
      buttonId: string
      buttonTitle: string
      contextMessageId: string | null
      providerTimestamp: number | null
    }
  | {
      /** Fecho do WhatsApp Flow (#514 / ADR-0016) — interactive.nfm_reply. */
      kind: 'nfm_reply'
      providerEventKey: string
      phoneNumberId: string
      waId: string
      displayName?: string
      /** String JSON com flow_token + params do SUCCESS. */
      responseJson: string
      contextMessageId: string | null
      providerTimestamp: number | null
    }
  | {
      kind: 'unsupported'
      providerEventKey: string
      phoneNumberId: string
      waId: string
      displayName?: string
      body: string
      messageType: string
      providerTimestamp: number | null
    }
  | {
      kind: 'status'
      providerEventKey: string
      phoneNumberId: string
      statusMessageId: string
      status: string
      providerTimestamp: number | null
      /** DEC-332 (vii): `errors[0].code` de um estado (por exemplo 131042), ou `null`. */
      metaErrorCode: number | null
      /** DEC-332 (ix): `pricing.category` e `pricing.type`, só palavras curtas; `null` se faltar. */
      pricingCategory: string | null
      pricingType: string | null
    }
  | ParsedAccountInterrupt

/**
 * O número deixou de funcionar do lado da Meta (tabela em `account-events.ts`).
 * Eventos de um número trazem `phoneNumberId`; eventos da conta (WABA) trazem só `wabaId`,
 * e a ingestão interrompe cada número ligado a essa conta.
 */
export type ParsedAccountInterrupt = {
  kind: 'account_interrupt'
  providerEventKey: string
  phoneNumberId: string | null
  wabaId: string | null
  /** Código estável (`InterruptCode`); o painel traduz em frase, nunca mostra o evento cru. */
  interruptReason: InterruptCode
  /** Evento cru da Meta, para log e recibo. */
  metaEvent: string
  providerTimestamp: number | null
}

export type ParseWebhookOptions = AccountEventContext

export type ParseWebhookResult = {
  items: ParsedWebhookItem[]
  /** Entradas sem phone_number_id / estrutura — não entram em clínica. */
  discarded: Array<{ reason: string; providerEventKey: string }>
  /**
   * DEC-310: mudanças de estado de modelos (`message_template_status_update`). Vêm por conta
   * (WABA), sem número; não têm recibo: aplicar duas vezes dá o mesmo estado.
   */
  templateStatus?: ParsedTemplateStatus[]
}

export type ParsedTemplateStatus = {
  wabaId: string
  name: string
  language: string
  /** Estado cru da Meta (`APPROVED`, `REJECTED`, `PAUSED`, …); o DO traduz. */
  status: string
  /** DEC-311: motivo da Meta (`reason`, por exemplo `INVALID_FORMAT`); `NONE` ou ausente = null. */
  rejectedReason?: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Código inteiro do primeiro erro de um estado da Meta (`errors[0].code`), ou `null`. */
function statusErrorCode(value: unknown): number | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const first = asRecord(value[0])
  const code = first?.code
  if (typeof code === 'number' && Number.isInteger(code) && code > 0) return code
  if (typeof code === 'string' && /^[0-9]{1,9}$/.test(code)) return Number(code)
  return null
}

/** Palavra curta do `pricing` (`service`, `free_customer_service`…); qualquer outra coisa é `null`. */
function pricingWord(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z_]{1,40}$/.test(value) ? value : null
}

function parseUnixSeconds(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? Math.floor(value) : Math.floor(value * 1000)
  }
  if (typeof value === 'string' && value.length > 0) {
    const n = Number(value)
    if (!Number.isFinite(n)) return null
    return n > 1e12 ? Math.floor(n) : Math.floor(n * 1000)
  }
  return null
}

function textBody(message: Record<string, unknown>): string | null {
  const text = asRecord(message.text)
  const body = text ? asString(text.body) : null
  return body
}

function unsupportedBody(messageType: string): string {
  return `[Tipo não suportado: ${messageType}] — fora da política piloto de anexos; mensagem registada para não ser ignorada.`
}

function extractMedia(
  message: Record<string, unknown>,
  messageType: WhatsappMediaType,
): ParsedWebhookMedia | null {
  const block = asRecord(message[messageType])
  if (!block) return null
  const mediaId = asString(block.id)
  if (!mediaId) return null
  return {
    mediaId,
    mediaType: messageType,
    mimeType: asString(block.mime_type),
    filename: asString(block.filename),
    caption: asString(block.caption),
  }
}

function mediaBody(media: ParsedWebhookMedia): string {
  const caption = media.caption?.trim()
  if (caption) return caption
  return previewLabelForMedia(media.mediaType)
}

/**
 * `account_update` / `account_alerts` → interrupção, ou descarte com o motivo:
 * `account_event_info:*`, `account_event_ignored:*`, `account_event_unknown:*`
 * (fora da tabela: rever `account-events.ts`) ou `account_without_target`.
 */
function parseAccountChange(input: {
  field: AccountEventField
  value: Record<string, unknown>
  entryObj: Record<string, unknown>
  metadataPhoneNumberId: string | null
  options: ParseWebhookOptions
  items: ParsedWebhookItem[]
  discarded: ParseWebhookResult['discarded']
}): void {
  const { field, value, entryObj, options, items, discarded } = input
  const entryId = asString(entryObj.id)
  const classified = classifyAccountEvent(field, value, options)
  const event = classified.event ?? 'sem_evento'
  const alertInfo = asRecord(value.alert_info)
  const phoneNumberId =
    input.metadataPhoneNumberId ??
    asString(value.phone_number_id) ??
    asString(asRecord(value.phone_number)?.id) ??
    (asString(value.entity_type) === 'PHONE_NUMBER' ? asString(value.entity_id) : null)
  // `waba_info.waba_id` identifica a conta nos eventos de parceiro (entry.id pode diferir).
  const wabaId = asString(asRecord(value.waba_info)?.waba_id) ?? entryId
  const target = phoneNumberId ?? wabaId ?? 'unknown'
  // entry.time distingue o mesmo evento em dias diferentes; a reentrega repete-o.
  const when = asString(String(entryObj.time ?? value.timestamp ?? alertInfo?.timestamp ?? '')) ?? 'evt'
  const outcome = classified.outcome

  if (!outcome) {
    discarded.push({
      reason: `account_event_unknown:${field}:${event}`,
      providerEventKey: `wa:discard:account:${target}:${event}:${when}`,
    })
    return
  }
  if (outcome.effect !== 'interrupt') {
    discarded.push({
      reason: `account_event_${outcome.effect === 'info' ? 'info' : 'ignored'}:${event}`,
      providerEventKey: `wa:discard:account:${target}:${event}:${when}`,
    })
    return
  }
  if (!phoneNumberId && !wabaId) {
    discarded.push({
      reason: `account_without_target:${event}`,
      providerEventKey: `wa:discard:account:unknown:${event}:${when}`,
    })
    return
  }
  items.push({
    kind: 'account_interrupt',
    providerEventKey: `wa:account:${target}:${event}:${when}`,
    phoneNumberId,
    wabaId: phoneNumberId ? null : wabaId,
    interruptReason: outcome.code,
    metaEvent: event,
    providerTimestamp: parseUnixSeconds(entryObj.time ?? value.timestamp),
  })
}

/**
 * Extrai itens processáveis de um body JSON já verificado por assinatura.
 */
export function parseWhatsappWebhookPayload(
  rawJson: unknown,
  options: ParseWebhookOptions = {},
): ParseWebhookResult {
  const items: ParsedWebhookItem[] = []
  const discarded: ParseWebhookResult['discarded'] = []
  const templateStatus: ParsedTemplateStatus[] = []
  const root = asRecord(rawJson)
  if (!root) {
    discarded.push({ reason: 'invalid_json_root', providerEventKey: 'wa:discard:invalid_root' })
    return { items, discarded }
  }

  const entries = Array.isArray(root.entry) ? root.entry : []
  if (entries.length === 0) {
    discarded.push({ reason: 'empty_entry', providerEventKey: 'wa:discard:empty_entry' })
    return { items, discarded }
  }

  for (const entry of entries) {
    const entryObj = asRecord(entry)
    if (!entryObj) continue
    const changes = Array.isArray(entryObj.changes) ? entryObj.changes : []
    for (const change of changes) {
      const changeObj = asRecord(change)
      if (!changeObj) continue
      const value = asRecord(changeObj.value)
      if (!value) continue

      const metadata = asRecord(value.metadata)
      const phoneNumberId = metadata ? asString(metadata.phone_number_id) : null
      const field = asString(changeObj.field) ?? 'messages'

      if (field === 'message_template_status_update') {
        const wabaId = asString(entryObj.id)
        const name = asString(value.message_template_name)
        const language = asString(value.message_template_language)
        const status = asString(value.event)
        const rejectedReason = asString(value.reason)
        if (wabaId && name && language && status) {
          templateStatus.push({ wabaId, name, language, status, rejectedReason })
        } else {
          discarded.push({
            reason: 'template_status_incomplete',
            providerEventKey: `wa:discard:template:${wabaId ?? 'unknown'}:${name ?? 'unknown'}`,
          })
        }
        continue
      }

      if (field === 'account_update' || field === 'account_alerts') {
        parseAccountChange({
          field,
          value,
          entryObj,
          metadataPhoneNumberId: phoneNumberId,
          options,
          items,
          discarded,
        })
        continue
      }

      if (!phoneNumberId) {
        discarded.push({
          reason: 'missing_phone_number_id',
          providerEventKey: `wa:discard:nophone:${asString(entryObj.id) ?? 'unknown'}`,
        })
        continue
      }

      const contacts = Array.isArray(value.contacts) ? value.contacts : []
      const contactNameByWa = new Map<string, string>()
      for (const c of contacts) {
        const cObj = asRecord(c)
        if (!cObj) continue
        const wa = asString(cObj.wa_id)
        const profile = asRecord(cObj.profile)
        const name = profile ? asString(profile.name) : null
        if (wa && name) contactNameByWa.set(wa, name)
      }

      const messages = Array.isArray(value.messages) ? value.messages : []
      for (const msg of messages) {
        const m = asRecord(msg)
        if (!m) continue
        const id = asString(m.id)
        const from = asString(m.from)
        if (!id || !from) {
          discarded.push({
            reason: 'message_missing_id_or_from',
            providerEventKey: `wa:discard:msg:${phoneNumberId}`,
          })
          continue
        }
        const messageType = asString(m.type) ?? 'unknown'
        const providerTimestamp = parseUnixSeconds(m.timestamp)
        const displayName = contactNameByWa.get(from)
        if (messageType === 'text' && textBody(m)) {
          items.push({
            kind: 'message',
            providerEventKey: `wa:msg:${id}`,
            phoneNumberId,
            waId: from,
            displayName,
            body: textBody(m)!,
            messageType: 'text',
            providerTimestamp,
          })
        } else if (messageType === 'button') {
          // Botão de resposta rápida de um modelo aprovado (DEC-234): a Cloud API envia
          // `type: "button"` com o texto e o payload do botão, não `interactive.button_reply`.
          const button = asRecord(m.button)
          const buttonText = button ? asString(button.text) : null
          const buttonPayload = button ? asString(button.payload) : null
          const context = asRecord(m.context)
          if (buttonText) {
            items.push({
              kind: 'button_reply',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              buttonId: buttonPayload ?? buttonText,
              buttonTitle: buttonText,
              contextMessageId: context ? asString(context.id) : null,
              providerTimestamp,
            })
          }
        } else if (messageType === 'interactive') {
          const interactive = asRecord(m.interactive)
          const interactiveType = interactive ? asString(interactive.type) : null
          const buttonReply = interactive ? asRecord(interactive.button_reply) : null
          const listReply = interactive ? asRecord(interactive.list_reply) : null
          const nfmReply = interactive ? asRecord(interactive.nfm_reply) : null
          const buttonId = buttonReply ? asString(buttonReply.id) : null
          const buttonTitle = buttonReply ? asString(buttonReply.title) : null
          const listId = listReply ? asString(listReply.id) : null
          const listTitle = listReply ? asString(listReply.title) : null
          const responseJson = nfmReply ? asString(nfmReply.response_json) : null
          const context = asRecord(m.context)
          const contextMessageId = context ? asString(context.id) : null
          if (interactiveType === 'button_reply' && buttonId && buttonTitle) {
            items.push({
              kind: 'button_reply',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              buttonId,
              buttonTitle,
              contextMessageId,
              providerTimestamp,
            })
          } else if (interactiveType === 'list_reply' && listId && listTitle) {
            items.push({
              kind: 'list_reply',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              buttonId: listId,
              buttonTitle: listTitle,
              contextMessageId,
              providerTimestamp,
            })
          } else if (interactiveType === 'nfm_reply' && responseJson) {
            items.push({
              kind: 'nfm_reply',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              responseJson,
              contextMessageId,
              providerTimestamp,
            })
          } else {
            items.push({
              kind: 'unsupported',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              body: unsupportedBody(messageType),
              messageType,
              providerTimestamp,
            })
          }
        } else if (isWhatsappMessageMedia(messageType)) {
          const media = extractMedia(m, messageType)
          if (!media) {
            items.push({
              kind: 'unsupported',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              body: unsupportedBody(messageType),
              messageType,
              providerTimestamp,
            })
          } else {
            items.push({
              kind: 'media',
              providerEventKey: `wa:msg:${id}`,
              phoneNumberId,
              waId: from,
              displayName,
              body: mediaBody(media),
              messageType,
              media: {
                ...media,
                mimeType: media.mimeType ?? defaultMimeForWhatsappType(messageType),
              },
              providerTimestamp,
            })
          }
        } else {
          items.push({
            kind: 'unsupported',
            providerEventKey: `wa:msg:${id}`,
            phoneNumberId,
            waId: from,
            displayName,
            body: unsupportedBody(messageType),
            messageType,
            providerTimestamp,
          })
        }
      }

      const statuses = Array.isArray(value.statuses) ? value.statuses : []
      for (const st of statuses) {
        const s = asRecord(st)
        if (!s) continue
        const id = asString(s.id)
        const status = asString(s.status)
        if (!id || !status) {
          discarded.push({
            reason: 'status_missing_fields',
            providerEventKey: `wa:discard:status:${phoneNumberId}`,
          })
          continue
        }
        items.push({
          kind: 'status',
          providerEventKey: `wa:status:${id}:${status}`,
          phoneNumberId,
          statusMessageId: id,
          status,
          providerTimestamp: parseUnixSeconds(s.timestamp),
          metaErrorCode: statusErrorCode(s.errors),
          pricingCategory: pricingWord(asRecord(s.pricing)?.category),
          pricingType: pricingWord(asRecord(s.pricing)?.type),
        })
      }
    }
  }

  return templateStatus.length > 0 ? { items, discarded, templateStatus } : { items, discarded }
}

function isWhatsappMessageMedia(type: string): type is WhatsappMediaType {
  return isWhatsappPilotMediaType(type)
}
