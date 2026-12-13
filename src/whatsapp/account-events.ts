/**
 * Eventos da conta WhatsApp vindos da Meta (`account_update` e `account_alerts`) → efeito.
 *
 * Tabela fechada: cada valor documentado pela Meta tem um efeito explícito. Um valor fora
 * da tabela não é tratado em silêncio como «tudo bem»: o parser descarta-o com o motivo
 * `account_event_unknown:<valor>` (recibo + log), para se rever a tabela.
 *
 * Fontes (lidas a 12/12/2026):
 * - https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update/
 * - https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_alerts/
 * - https://developers.facebook.com/docs/whatsapp/embedded-signup/webhooks/ (só `VERIFIED_ACCOUNT`)
 *
 * Efeitos:
 * - `interrupt`: o número deixou de funcionar para o Tredane. A ligação passa a «interrompida»
 *   com um código estável (`InterruptCode`), que o painel traduz em frase (M-24).
 * - `info`: a Meta avisa de algo que não desliga o número (restrição, aviso de violação,
 *   alerta de limites). Fica no recibo e no log; não muda o estado da ligação.
 * - `ignore`: sem relação com o atendimento (preços, chamadas, parceiros a entrar).
 */

export type InterruptCode =
  | 'meta_account_deleted'
  | 'meta_account_disabled'
  | 'meta_account_offboarded'
  | 'meta_partner_removed'
  | 'meta_app_uninstalled'

/** Todos os códigos que a interrupção pode gravar; o painel tem uma frase para cada. */
export const INTERRUPT_CODES: readonly InterruptCode[] = [
  'meta_account_deleted',
  'meta_account_disabled',
  'meta_account_offboarded',
  'meta_partner_removed',
  'meta_app_uninstalled',
]

export type AccountEventEffect =
  | { effect: 'interrupt'; code: InterruptCode }
  | { effect: 'info' }
  | { effect: 'ignore' }

/** Regra de um evento: efeito fixo ou dependente do conteúdo (`ban_info`, `waba_info`). */
type Rule =
  | AccountEventEffect
  | { effect: 'by_payload'; decide: (value: Record<string, unknown>, ctx: AccountEventContext) => AccountEventEffect | null }

export type AccountEventContext = {
  /** App da Meta do Tredane (META_APP_ID); sem ele não se distingue a nossa app de outra. */
  appId?: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** `ban_info.waba_ban_state` → efeito; valor fora da lista documentada → `null` (desconhecido). */
export const BAN_STATES: Record<string, AccountEventEffect> = {
  DISABLE: { effect: 'interrupt', code: 'meta_account_disabled' },
  // Ainda funciona; a Meta só agendou. Não se corta antes do tempo.
  SCHEDULE_FOR_DISABLE: { effect: 'info' },
  // Reposta pela Meta, mas as credenciais já foram apagadas na interrupção:
  // volta-se a ligar pelo painel, nunca sozinho.
  REINSTATE: { effect: 'info' },
}

function decideBan(value: Record<string, unknown>): AccountEventEffect | null {
  const ban = asRecord(value.ban_info)
  const raw = ban?.waba_ban_state
  // A referência diz string; um exemplo da página do Embedded Signup mostra lista.
  // Numa lista, basta um DISABLE para cortar.
  const states = Array.isArray(raw) ? raw.map(asString) : [asString(raw)]
  if (states.length === 0 || states.some((s) => !s || !BAN_STATES[s])) return null
  if (states.includes('DISABLE')) return BAN_STATES.DISABLE!
  return { effect: 'info' }
}

function decideAppUninstalled(
  value: Record<string, unknown>,
  ctx: AccountEventContext,
): AccountEventEffect {
  const partnerAppId = asString(asRecord(value.waba_info)?.partner_app_id)
  // Outra app de parceiro desinstalada na mesma conta não desliga o Tredane.
  if (ctx.appId && partnerAppId && partnerAppId !== ctx.appId) return { effect: 'ignore' }
  return { effect: 'interrupt', code: 'meta_app_uninstalled' }
}

/** `account_update.value.event` — lista completa da referência da Meta + `VERIFIED_ACCOUNT`. */
export const ACCOUNT_UPDATE_EVENTS: Record<string, Rule> = {
  ACCOUNT_DELETED: { effect: 'interrupt', code: 'meta_account_deleted' },
  ACCOUNT_OFFBOARDED: { effect: 'interrupt', code: 'meta_account_offboarded' },
  PARTNER_REMOVED: { effect: 'interrupt', code: 'meta_partner_removed' },
  PARTNER_APP_UNINSTALLED: { effect: 'by_payload', decide: decideAppUninstalled },
  DISABLED_UPDATE: { effect: 'by_payload', decide: decideBan },
  // Restrição temporária e parcial (ex.: só mensagens iniciadas pela empresa); o número
  // continua ligado e reconectar não a resolve.
  ACCOUNT_RESTRICTION: { effect: 'info' },
  // Aviso de violação; o bloqueio, se vier, chega como DISABLED_UPDATE.
  ACCOUNT_VIOLATION: { effect: 'info' },
  // Volta depois de troca de aparelho ou novo registo; a ligação no Tredane refaz-se no painel.
  ACCOUNT_RECONNECTED: { effect: 'info' },
  PARTNER_CLIENT_CERTIFICATION_STATUS_UPDATE: { effect: 'info' },
  PARTNER_ADDED: { effect: 'ignore' },
  PARTNER_APP_INSTALLED: { effect: 'ignore' },
  VERIFIED_ACCOUNT: { effect: 'ignore' },
  AD_ACCOUNT_LINKED: { effect: 'ignore' },
  MM_LITE_TERMS_SIGNED: { effect: 'ignore' },
  AUTH_INTL_PRICE_ELIGIBILITY_UPDATE: { effect: 'ignore' },
  BUSINESS_PRIMARY_LOCATION_COUNTRY_UPDATE: { effect: 'ignore' },
  VOLUME_BASED_PRICING_TIER_UPDATE: { effect: 'ignore' },
  SERVICE_PRICING_POLICY_UPDATE: { effect: 'ignore' },
  CALLING_TIER_UPDATE: { effect: 'ignore' },
  CALLING_QUALITY_UPDATE: { effect: 'ignore' },
}

/**
 * `account_alerts.value.alert_info.alert_type` — nenhum alerta documentado desliga o número
 * (limites de envio, selo de conta oficial, foto do perfil).
 */
export const ACCOUNT_ALERT_TYPES: Record<string, Rule> = {
  INCREASED_CAPABILITIES_ELIGIBILITY_DEFERRED: { effect: 'info' },
  INCREASED_CAPABILITIES_ELIGIBILITY_FAILED: { effect: 'info' },
  INCREASED_CAPABILITIES_ELIGIBILITY_NEED_MORE_INFO: { effect: 'info' },
  OBA_APPROVED: { effect: 'info' },
  OBA_REJECTED: { effect: 'info' },
  PROFILE_PICTURE_LOST: { effect: 'info' },
}

export type AccountEventField = 'account_update' | 'account_alerts'

export type ClassifiedAccountEvent = {
  field: AccountEventField
  /** Valor cru da Meta (`event` ou `alert_type`), ou `null` se o payload não o trouxe. */
  event: string | null
  /** `null`: evento fora da tabela ou conteúdo fora do documentado — rever a tabela. */
  outcome: AccountEventEffect | null
}

function tableFor(field: AccountEventField): Record<string, Rule> {
  return field === 'account_update' ? ACCOUNT_UPDATE_EVENTS : ACCOUNT_ALERT_TYPES
}

/** Nome do evento: `event` em `account_update`; `alert_info.alert_type` em `account_alerts`. */
export function accountEventName(
  field: AccountEventField,
  value: Record<string, unknown>,
): string | null {
  if (field === 'account_update') return asString(value.event)
  return asString(asRecord(value.alert_info)?.alert_type) ?? asString(value.alert_type)
}

export function classifyAccountEvent(
  field: AccountEventField,
  value: Record<string, unknown>,
  ctx: AccountEventContext = {},
): ClassifiedAccountEvent {
  const event = accountEventName(field, value)
  if (!event) return { field, event: null, outcome: null }
  const table = tableFor(field)
  const rule = Object.prototype.hasOwnProperty.call(table, event) ? table[event] : undefined
  if (!rule) return { field, event, outcome: null }
  if (rule.effect === 'by_payload') return { field, event, outcome: rule.decide(value, ctx) }
  return { field, event, outcome: rule }
}
