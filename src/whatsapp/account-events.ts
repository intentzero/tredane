/**
 * Eventos de conta da Meta (`account_update`, `account_alerts`) → queda da ligação ou nada.
 *
 * Tabela fechada (DEC-244): a queda decide-se pelo `event` e pelos campos estruturados
 * do payload, nunca por expressão regular sobre o nome. Evento fora da tabela não derruba
 * a ligação; fica registado como descartado com o nome, para se acrescentar à tabela.
 *
 * Referência (lida a 12/12/2026):
 * developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update
 * developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_alerts
 */

/** Código gravado em `interrupt_reason`; o painel traduz em `copy/errors.ts`. */
export type WhatsappInterruptReason =
  | 'wa_partner_removed'
  | 'wa_coex_account_disconnected'
  | 'wa_coex_business_downgrade'
  | 'wa_coex_change_number'
  | 'wa_coex_companion_inactivity'
  | 'wa_coex_primary_inactivity'
  | 'wa_coex_user_re_registered'
  | 'wa_account_offboarded'
  | 'wa_account_deleted'
  | 'wa_account_disabled'
  | 'wa_account_restricted'

export const WHATSAPP_INTERRUPT_REASONS: readonly WhatsappInterruptReason[] = [
  'wa_partner_removed',
  'wa_coex_account_disconnected',
  'wa_coex_business_downgrade',
  'wa_coex_change_number',
  'wa_coex_companion_inactivity',
  'wa_coex_primary_inactivity',
  'wa_coex_user_re_registered',
  'wa_account_offboarded',
  'wa_account_deleted',
  'wa_account_disabled',
  'wa_account_restricted',
]

export type AccountEventDecision =
  | { effect: 'interrupt'; reason: WhatsappInterruptReason }
  | { effect: 'ignore'; why: string }

/**
 * `disconnection_info.reason` do PARTNER_REMOVED (só quando o número estava no app
 * WhatsApp Business e na Cloud API ao mesmo tempo).
 */
const PARTNER_REMOVED_REASONS: Record<string, WhatsappInterruptReason> = {
  ACCOUNT_DISCONNECTED: 'wa_coex_account_disconnected',
  BUSINESS_DOWNGRADE: 'wa_coex_business_downgrade',
  CHANGE_NUMBER: 'wa_coex_change_number',
  COMPANION_INACTIVITY: 'wa_coex_companion_inactivity',
  PRIMARY_INACTIVITY: 'wa_coex_primary_inactivity',
  USER_RE_REGISTERED: 'wa_coex_user_re_registered',
}

/** Só esta restrição impede responder à cliente; as outras limitam modelos e chamadas. */
const BLOCKING_RESTRICTIONS = new Set(['RESTRICTED_CUSTOMER_INITIATED_MESSAGING'])

type AccountEventInput = {
  field: string
  value: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Motivo do PARTNER_REMOVED, ou null sem `disconnection_info`. */
export function partnerRemovedDetail(value: Record<string, unknown>): string | null {
  return asString(asRecord(value.disconnection_info)?.reason)
}

export function classifyAccountEvent(input: AccountEventInput): AccountEventDecision {
  // account_alerts: limite de mensagens, perfil e conta oficial. Nenhum alerta é queda.
  if (input.field === 'account_alerts') {
    const alert = asString(input.value.alert_type) ?? 'unknown'
    return { effect: 'ignore', why: `account_alert:${alert}` }
  }
  if (input.field !== 'account_update') {
    return { effect: 'ignore', why: `account_field:${input.field}` }
  }

  const event = asString(input.value.event) ?? 'unknown'
  switch (event) {
    case 'PARTNER_REMOVED': {
      const reason = partnerRemovedDetail(input.value)
      return {
        effect: 'interrupt',
        reason: (reason && PARTNER_REMOVED_REASONS[reason]) || 'wa_partner_removed',
      }
    }
    case 'ACCOUNT_OFFBOARDED':
      return { effect: 'interrupt', reason: 'wa_account_offboarded' }
    case 'ACCOUNT_DELETED':
      return { effect: 'interrupt', reason: 'wa_account_deleted' }
    case 'DISABLED_UPDATE': {
      const state = asString(asRecord(input.value.ban_info)?.waba_ban_state)
      // SCHEDULE_FOR_DISABLE ainda envia; REINSTATE é o fim do bloqueio.
      if (state === 'SCHEDULE_FOR_DISABLE' || state === 'REINSTATE') {
        return { effect: 'ignore', why: `DISABLED_UPDATE:${state}` }
      }
      return { effect: 'interrupt', reason: 'wa_account_disabled' }
    }
    case 'ACCOUNT_RESTRICTION': {
      const list = Array.isArray(input.value.restriction_info)
        ? input.value.restriction_info
        : []
      const blocking = list.some((r) => {
        const type = asString(asRecord(r)?.restriction_type)
        return type !== null && BLOCKING_RESTRICTIONS.has(type)
      })
      return blocking
        ? { effect: 'interrupt', reason: 'wa_account_restricted' }
        : { effect: 'ignore', why: 'ACCOUNT_RESTRICTION:not_blocking' }
    }
    default:
      // ACCOUNT_VIOLATION, ACCOUNT_RECONNECTED, PARTNER_ADDED, PARTNER_APP_*, preços,
      // chamadas e qualquer evento novo: não derrubam a ligação.
      return { effect: 'ignore', why: event }
  }
}
