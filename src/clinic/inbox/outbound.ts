/**
 * Intenções de envio outbound (#33 / REQ-012/013/033).
 * Separadas de appointments: falha de envio nunca altera compromisso.
 */
import type { Clock } from '../../db/clock'
import {
  OUTBOUND_DELIVERY_RANK,
  type OutboundDeliveryState,
} from '../constants'
import { newId } from '../ids'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import type { MessageRow } from './types'

export type OutboundInteractiveButton = { id: string; title: string }

export type OutboundInteractiveListRow = {
  id: string
  title: string
  description?: string
}

export type OutboundInteractiveListSection = {
  title?: string
  rows: OutboundInteractiveListRow[]
}

export type OutboundInteractiveList = {
  button: string
  sections: OutboundInteractiveListSection[]
}

export type OutboundInteractiveFlow = {
  flowId: string
  flowCta: string
  flowToken: string
  flowAction: 'data_exchange'
  flowMessageVersion: string
  mode: 'published' | 'draft'
}

export type OutboundInteractiveCtaUrl = {
  displayText: string
  url: string
}

export type OutboundMessageRow = {
  id: string
  tenantId: string
  conversationId: string
  messageId: string
  clientRequestId: string
  providerMessageId: string | null
  kind: 'text' | 'template' | 'interactive'
  templateName: string | null
  templateLanguage: string | null
  templateParams: Record<string, string> | null
  /** Botões Cloud API quando kind=interactive type=button (S4). */
  interactiveButtons: OutboundInteractiveButton[] | null
  /** Lista Cloud API quando kind=interactive type=list (M5 / #415). */
  interactiveList: OutboundInteractiveList | null
  /** Flow Cloud API quando kind=interactive type=flow (#514). */
  interactiveFlow: OutboundInteractiveFlow | null
  /** Botão de URL quando kind=interactive type=cta_url (ADR-0018). */
  interactiveCtaUrl: OutboundInteractiveCtaUrl | null
  deliveryState: OutboundDeliveryState
  failureReason: string | null
  outboxEventId: string | null
  createdAt: number
  updatedAt: number
}

type ObSql = {
  id: string
  tenant_id: string
  conversation_id: string
  message_id: string
  client_request_id: string
  provider_message_id: string | null
  kind: string
  template_name: string | null
  template_language: string | null
  template_params_json: string | null
  interactive_json: string | null
  delivery_state: string
  failure_reason: string | null
  outbox_event_id: string | null
  created_at: number
  updated_at: number
}

function parseInteractiveButtons(raw: string | null): OutboundInteractiveButton[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { buttons?: unknown }
    if (!parsed || !Array.isArray(parsed.buttons)) return null
    const buttons: OutboundInteractiveButton[] = []
    for (const b of parsed.buttons) {
      if (!b || typeof b !== 'object') continue
      const id = typeof (b as { id?: unknown }).id === 'string' ? (b as { id: string }).id : ''
      const title =
        typeof (b as { title?: unknown }).title === 'string' ? (b as { title: string }).title : ''
      if (id && title) buttons.push({ id, title })
    }
    return buttons.length > 0 ? buttons : null
  } catch {
    return null
  }
}

function parseInteractiveList(raw: string | null): OutboundInteractiveList | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { list?: unknown }
    if (!parsed || !parsed.list || typeof parsed.list !== 'object') return null
    const list = parsed.list as { button?: unknown; sections?: unknown }
    const button = typeof list.button === 'string' ? list.button.trim() : ''
    if (!button || !Array.isArray(list.sections)) return null
    const sections: OutboundInteractiveListSection[] = []
    for (const sec of list.sections) {
      if (!sec || typeof sec !== 'object') continue
      const s = sec as { title?: unknown; rows?: unknown }
      if (!Array.isArray(s.rows)) continue
      const rows: OutboundInteractiveListRow[] = []
      for (const r of s.rows) {
        if (!r || typeof r !== 'object') continue
        const row = r as { id?: unknown; title?: unknown; description?: unknown }
        const id = typeof row.id === 'string' ? row.id : ''
        const title = typeof row.title === 'string' ? row.title : ''
        if (!id || !title) continue
        const description =
          typeof row.description === 'string' && row.description.trim()
            ? row.description.trim()
            : undefined
        rows.push(description ? { id, title, description } : { id, title })
      }
      if (rows.length === 0) continue
      const title =
        typeof s.title === 'string' && s.title.trim() ? s.title.trim() : undefined
      sections.push(title ? { title, rows } : { rows })
    }
    return sections.length > 0 ? { button, sections } : null
  } catch {
    return null
  }
}

function parseInteractiveFlow(raw: string | null): OutboundInteractiveFlow | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { flow?: unknown }
    if (!parsed || !parsed.flow || typeof parsed.flow !== 'object') return null
    const flow = parsed.flow as Record<string, unknown>
    const flowId = typeof flow.flowId === 'string' ? flow.flowId.trim() : ''
    const flowCta = typeof flow.flowCta === 'string' ? flow.flowCta.trim() : ''
    const flowToken = typeof flow.flowToken === 'string' ? flow.flowToken.trim() : ''
    if (!flowId || !flowCta || !flowToken) return null
    return {
      flowId,
      flowCta,
      flowToken,
      flowAction: 'data_exchange',
      flowMessageVersion:
        typeof flow.flowMessageVersion === 'string' ? flow.flowMessageVersion : '3',
      mode: flow.mode === 'draft' ? 'draft' : 'published',
    }
  } catch {
    return null
  }
}

function parseInteractiveCtaUrl(raw: string | null): OutboundInteractiveCtaUrl | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { ctaUrl?: unknown }
    if (!parsed || !parsed.ctaUrl || typeof parsed.ctaUrl !== 'object') return null
    const cta = parsed.ctaUrl as Record<string, unknown>
    const displayText = typeof cta.displayText === 'string' ? cta.displayText.trim() : ''
    const url = typeof cta.url === 'string' ? cta.url.trim() : ''
    if (!displayText || !url) return null
    return { displayText, url }
  } catch {
    return null
  }
}

/** Marca que fica no lugar do URL depois do envio (o token do link não deve ficar guardado). */
export const CTA_URL_REMOVED = '[removido]'

/**
 * Apaga o URL (com o token do link) de uma mensagem com botão de URL assim que o envio
 * deixa de poder ser repetido (ADR-0018 §7a). Mantém o texto do botão. Idempotente.
 */
export function scrubCtaUrlFromOutbound(db: ClinicDb, tenantId: string, outboundId: string): void {
  const row = db.get<{ interactive_json: string | null }>(
    `SELECT interactive_json FROM outbound_messages WHERE tenant_id = ? AND id = ?`,
    tenantId,
    outboundId,
  )
  const cta = parseInteractiveCtaUrl(row?.interactive_json ?? null)
  if (!cta || cta.url === CTA_URL_REMOVED) return
  db.run(
    `UPDATE outbound_messages SET interactive_json = ? WHERE tenant_id = ? AND id = ?`,
    JSON.stringify({ ctaUrl: { displayText: cta.displayText, url: CTA_URL_REMOVED } }),
    tenantId,
    outboundId,
  )
}

function mapOutbound(row: ObSql): OutboundMessageRow {
  let templateParams: Record<string, string> | null = null
  if (row.template_params_json) {
    try {
      const parsed = JSON.parse(row.template_params_json) as Record<string, unknown>
      templateParams = {}
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') templateParams[k] = v
      }
    } catch {
      templateParams = null
    }
  }
  return {
    id: row.id,
    tenantId: row.tenant_id,
    conversationId: row.conversation_id,
    messageId: row.message_id,
    clientRequestId: row.client_request_id,
    providerMessageId: row.provider_message_id,
    kind: row.kind as 'text' | 'template' | 'interactive',
    templateName: row.template_name,
    templateLanguage: row.template_language,
    templateParams,
    interactiveButtons: parseInteractiveButtons(row.interactive_json ?? null),
    interactiveList: parseInteractiveList(row.interactive_json ?? null),
    interactiveFlow: parseInteractiveFlow(row.interactive_json ?? null),
    interactiveCtaUrl: parseInteractiveCtaUrl(row.interactive_json ?? null),
    deliveryState: row.delivery_state as OutboundDeliveryState,
    failureReason: row.failure_reason,
    outboxEventId: row.outbox_event_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function findOutboundByClientRequestId(
  db: ClinicDb,
  tenantId: string,
  clientRequestId: string,
): OutboundMessageRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<ObSql>(
    `SELECT * FROM outbound_messages
     WHERE tenant_id = ? AND client_request_id = ?`,
    tenantId,
    clientRequestId,
  )
  return row ? mapOutbound(row) : undefined
}

export function findOutboundByProviderMessageId(
  db: ClinicDb,
  tenantId: string,
  providerMessageId: string,
): OutboundMessageRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<ObSql>(
    `SELECT * FROM outbound_messages
     WHERE tenant_id = ? AND provider_message_id = ?`,
    tenantId,
    providerMessageId,
  )
  return row ? mapOutbound(row) : undefined
}

export function findOutboundByMessageId(
  db: ClinicDb,
  tenantId: string,
  messageId: string,
): OutboundMessageRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<ObSql>(
    `SELECT * FROM outbound_messages
     WHERE tenant_id = ? AND message_id = ?`,
    tenantId,
    messageId,
  )
  return row ? mapOutbound(row) : undefined
}

export function insertOutboundMessage(
  db: ClinicDb,
  input: {
    tenantId: string
    conversationId: string
    messageId: string
    clientRequestId: string
    kind: 'text' | 'template' | 'interactive'
    templateName?: string | null
    templateLanguage?: string | null
    templateParams?: Record<string, string> | null
    interactiveButtons?: OutboundInteractiveButton[] | null
    interactiveList?: OutboundInteractiveList | null
    interactiveFlow?: OutboundInteractiveFlow | null
    interactiveCtaUrl?: OutboundInteractiveCtaUrl | null
    deliveryState?: OutboundDeliveryState
    failureReason?: string | null
    outboxEventId?: string | null
    id?: string
  },
  clock: Clock,
): OutboundMessageRow {
  assertClinicSchemaReady(db)
  const id = input.id ?? newId('obm')
  const now = clock.nowMs()
  const state = input.deliveryState ?? 'pending'
  const interactiveJson =
    input.kind === 'interactive' && input.interactiveCtaUrl
      ? JSON.stringify({ ctaUrl: input.interactiveCtaUrl })
      : input.kind === 'interactive' && input.interactiveFlow
      ? JSON.stringify({ flow: input.interactiveFlow })
      : input.kind === 'interactive' && input.interactiveList
        ? JSON.stringify({ list: input.interactiveList })
        : input.kind === 'interactive' &&
            input.interactiveButtons &&
            input.interactiveButtons.length > 0
          ? JSON.stringify({ buttons: input.interactiveButtons })
          : null
  db.run(
    `INSERT INTO outbound_messages (
      id, tenant_id, conversation_id, message_id, client_request_id,
      provider_message_id, kind, template_name, template_language,
      template_params_json, interactive_json, delivery_state, failure_reason, outbox_event_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.tenantId,
    input.conversationId,
    input.messageId,
    input.clientRequestId,
    input.kind,
    input.templateName ?? null,
    input.templateLanguage ?? null,
    input.templateParams ? JSON.stringify(input.templateParams) : null,
    interactiveJson,
    state,
    input.failureReason ?? null,
    input.outboxEventId ?? null,
    now,
    now,
  )
  return findOutboundByClientRequestId(db, input.tenantId, input.clientRequestId)!
}

export function setOutboundOutboxEventId(
  db: ClinicDb,
  tenantId: string,
  outboundId: string,
  outboxEventId: string,
): void {
  assertClinicSchemaReady(db)
  db.run(
    `UPDATE outbound_messages
     SET outbox_event_id = ?, updated_at = updated_at
     WHERE tenant_id = ? AND id = ?`,
    outboxEventId,
    tenantId,
    outboundId,
  )
}

/**
 * Avanço monotónico de delivery (não regride).
 * `failed` é terminal; `unknown` pode reconciliar para aceite/falha/entregue/lida.
 */
export function canAdvanceDelivery(
  current: OutboundDeliveryState,
  next: OutboundDeliveryState,
): boolean {
  if (current === next) return false
  if (current === 'failed') return false
  if (current === 'read') return false
  if (next === 'failed') {
    // A Meta pode aceitar e depois avisar pelo webhook que falhou («sent» e depois «failed»,
    // por exemplo 131042 sem pagamento): aceite → falhada vale (Paulo, 15/12/2026, DEC-332).
    // Entregue ou lida nunca voltam atrás.
    return current === 'pending' || current === 'unknown' || current === 'accepted'
  }
  if (current === 'unknown') {
    return next === 'accepted' || next === 'delivered' || next === 'read'
  }
  return OUTBOUND_DELIVERY_RANK[next] > OUTBOUND_DELIVERY_RANK[current]
}

export function mapMetaStatusToDelivery(status: string): OutboundDeliveryState | null {
  const s = status.trim().toLowerCase()
  if (s === 'sent' || s === 'accepted') return 'accepted'
  if (s === 'delivered') return 'delivered'
  if (s === 'read') return 'read'
  if (s === 'failed') return 'failed'
  return null
}

/**
 * DEC-332 (vii): guarda o código de erro que a Meta manda num estado `failed`, mesmo quando o
 * estado não passa a `failed` (a regra de #33 não deixa uma mensagem aceite pela Meta voltar a
 * falhar). Não apaga um código já gravado.
 */
export function recordOutboundMetaError(
  db: ClinicDb,
  input: { tenantId: string; outboundId: string; metaErrorCode: number | null },
  clock: Clock,
): void {
  if (!input.metaErrorCode) return
  db.run(
    `UPDATE outbound_messages
     SET meta_error_code = COALESCE(meta_error_code, ?), updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.metaErrorCode,
    clock.nowMs(),
    input.tenantId,
    input.outboundId,
  )
}

/**
 * DEC-332 (ix): guarda o `pricing` que a Meta manda num estado. Grava mesmo quando o estado não
 * avança (os estados chegam fora de ordem) e nunca apaga um valor com `null`.
 */
export function recordOutboundPricing(
  db: ClinicDb,
  input: {
    tenantId: string
    outboundId: string
    pricingCategory: string | null
    pricingType: string | null
  },
  clock: Clock,
): void {
  if (!input.pricingCategory && !input.pricingType) return
  db.run(
    `UPDATE outbound_messages
     SET pricing_category = COALESCE(?, pricing_category),
         pricing_type = COALESCE(?, pricing_type),
         updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.pricingCategory,
    input.pricingType,
    clock.nowMs(),
    input.tenantId,
    input.outboundId,
  )
}

export function applyOutboundDeliveryUpdate(
  db: ClinicDb,
  input: {
    tenantId: string
    outboundId: string
    nextState: OutboundDeliveryState
    providerMessageId?: string | null
    failureReason?: string | null
    /** DEC-332 (vii): código da Meta, gravado só quando o envio passa a `failed`. */
    metaErrorCode?: number | null
  },
  clock: Clock,
): { outbound: OutboundMessageRow; message: MessageRow; advanced: boolean } | null {
  assertClinicSchemaReady(db)
  const row = db.get<ObSql>(
    `SELECT * FROM outbound_messages WHERE tenant_id = ? AND id = ?`,
    input.tenantId,
    input.outboundId,
  )
  if (!row) return null
  const current = mapOutbound(row)
  const advanced = canAdvanceDelivery(current.deliveryState, input.nextState)
  const now = clock.nowMs()

  if (!advanced) {
    // Ainda assim pode preencher provider id em duplicate accepted.
    if (
      input.providerMessageId &&
      !current.providerMessageId &&
      (input.nextState === 'accepted' || current.deliveryState === 'accepted')
    ) {
      db.run(
        `UPDATE outbound_messages
         SET provider_message_id = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ? AND provider_message_id IS NULL`,
        input.providerMessageId,
        now,
        input.tenantId,
        input.outboundId,
      )
      db.run(
        `UPDATE messages
         SET external_message_id = COALESCE(external_message_id, ?)
         WHERE tenant_id = ? AND id = ?`,
        input.providerMessageId,
        input.tenantId,
        current.messageId,
      )
    }
    const outbound = findOutboundByMessageId(db, input.tenantId, current.messageId)!
    const msg = db.get<{
      id: string
      tenant_id: string
      conversation_id: string
      direction: string
      body: string
      external_message_id: string | null
      delivery_state: string
      author_clerk_user_id: string | null
      author_display_name: string | null
      created_at: number
    }>(`SELECT * FROM messages WHERE tenant_id = ? AND id = ?`, input.tenantId, current.messageId)
    return {
      outbound,
      message: {
        id: msg!.id,
        tenantId: msg!.tenant_id,
        conversationId: msg!.conversation_id,
        direction: msg!.direction as MessageRow['direction'],
        body: msg!.body,
        externalMessageId: msg!.external_message_id,
        deliveryState: msg!.delivery_state as MessageRow['deliveryState'],
        authorClerkUserId: msg!.author_clerk_user_id,
        authorDisplayName: msg!.author_display_name,
        createdAt: msg!.created_at,
      },
      advanced: false,
    }
  }

  db.run(
    `UPDATE outbound_messages
     SET delivery_state = ?,
         provider_message_id = COALESCE(?, provider_message_id),
         failure_reason = CASE WHEN ? = 'failed' THEN ? ELSE failure_reason END,
         meta_error_code = CASE WHEN ? = 'failed' THEN COALESCE(?, meta_error_code) ELSE meta_error_code END,
         updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.nextState,
    input.providerMessageId ?? null,
    input.nextState,
    input.failureReason ?? null,
    input.nextState,
    input.metaErrorCode ?? null,
    now,
    input.tenantId,
    input.outboundId,
  )
  db.run(
    `UPDATE messages
     SET delivery_state = ?,
         external_message_id = COALESCE(?, external_message_id)
     WHERE tenant_id = ? AND id = ?`,
    input.nextState,
    input.providerMessageId ?? null,
    input.tenantId,
    current.messageId,
  )

  if (input.nextState !== 'pending') scrubCtaUrlFromOutbound(db, input.tenantId, input.outboundId)

  const outbound = findOutboundByMessageId(db, input.tenantId, current.messageId)!
  const msg = db.get<{
    id: string
    tenant_id: string
    conversation_id: string
    direction: string
    body: string
    external_message_id: string | null
    delivery_state: string
    author_clerk_user_id: string | null
    author_display_name: string | null
    created_at: number
  }>(`SELECT * FROM messages WHERE tenant_id = ? AND id = ?`, input.tenantId, current.messageId)!
  return {
    outbound,
    message: {
      id: msg.id,
      tenantId: msg.tenant_id,
      conversationId: msg.conversation_id,
      direction: msg.direction as MessageRow['direction'],
      body: msg.body,
      externalMessageId: msg.external_message_id,
      deliveryState: msg.delivery_state as MessageRow['deliveryState'],
      authorClerkUserId: msg.author_clerk_user_id,
      authorDisplayName: msg.author_display_name,
      createdAt: msg.created_at,
    },
    advanced: true,
  }
}
