/**
 * Queda da ligação decidida por tabela fechada (DEC-244), não pelo nome do evento.
 * Matriz sobre o catálogo de `account_update` e `account_alerts` da Meta (lido a 12/12/2026).
 */
import { describe, expect, it } from 'vitest'
import { classifyAccountEvent, type AccountEventDecision } from './account-events'
import { parseWhatsappWebhookPayload } from './webhook-parse'

/** Os 19 eventos de account_update publicados pela Meta. */
const ACCOUNT_UPDATE_EVENTS = [
  'ACCOUNT_DELETED',
  'ACCOUNT_RESTRICTION',
  'ACCOUNT_VIOLATION',
  'DISABLED_UPDATE',
  'AD_ACCOUNT_LINKED',
  'AUTH_INTL_PRICE_ELIGIBILITY_UPDATE',
  'BUSINESS_PRIMARY_LOCATION_COUNTRY_UPDATE',
  'MM_LITE_TERMS_SIGNED',
  'PARTNER_ADDED',
  'PARTNER_REMOVED',
  'PARTNER_APP_INSTALLED',
  'PARTNER_APP_UNINSTALLED',
  'PARTNER_CLIENT_CERTIFICATION_STATUS_UPDATE',
  'VOLUME_BASED_PRICING_TIER_UPDATE',
  'ACCOUNT_OFFBOARDED',
  'ACCOUNT_RECONNECTED',
  'SERVICE_PRICING_POLICY_UPDATE',
  'CALLING_TIER_UPDATE',
  'CALLING_QUALITY_UPDATE',
] as const

/** Só estes derrubam a ligação sem olhar a mais nada do payload. */
const ALWAYS_INTERRUPT: Record<string, string> = {
  PARTNER_REMOVED: 'wa_partner_removed',
  ACCOUNT_OFFBOARDED: 'wa_account_offboarded',
  ACCOUNT_DELETED: 'wa_account_deleted',
  DISABLED_UPDATE: 'wa_account_disabled',
}

const ALERT_TYPES = [
  'INCREASED_CAPABILITIES_ELIGIBILITY_DEFERRED',
  'INCREASED_CAPABILITIES_ELIGIBILITY_FAILED',
  'INCREASED_CAPABILITIES_ELIGIBILITY_NEED_MORE_INFO',
  'OBA_APPROVED',
  'OBA_REJECTED',
  'PROFILE_PICTURE_LOST',
]

function update(event: string, extra: Record<string, unknown> = {}): AccountEventDecision {
  return classifyAccountEvent({ field: 'account_update', value: { event, ...extra } })
}

describe('classifyAccountEvent — catálogo da Meta', () => {
  it.each(ACCOUNT_UPDATE_EVENTS)('%s: só a tabela decide a queda', (event) => {
    const decision = update(event)
    const expected = ALWAYS_INTERRUPT[event]
    if (expected) {
      expect(decision).toEqual({ effect: 'interrupt', reason: expected })
    } else {
      expect(decision.effect).toBe('ignore')
    }
  })

  it('evento desconhecido ou parecido com uma queda não derruba a ligação', () => {
    for (const event of [
      'WABA_DISCONNECTED',
      'PHONE_BANNED',
      'ACCOUNT_DELETED_SOON',
      'partner_removed',
      'unknown',
    ]) {
      expect(update(event).effect).toBe('ignore')
    }
  })

  it.each(ALERT_TYPES)('account_alerts %s nunca é queda', (alertType) => {
    for (const severity of ['CRITICAL', 'WARNING', 'INFORMATIONAL']) {
      const d = classifyAccountEvent({
        field: 'account_alerts',
        value: { alert_type: alertType, alert_severity: severity },
      })
      expect(d.effect).toBe('ignore')
    }
  })

  it('PARTNER_REMOVED com disconnection_info dá o motivo da coexistência', () => {
    const cases: Array<[string, string]> = [
      ['ACCOUNT_DISCONNECTED', 'wa_coex_account_disconnected'],
      ['BUSINESS_DOWNGRADE', 'wa_coex_business_downgrade'],
      ['CHANGE_NUMBER', 'wa_coex_change_number'],
      ['COMPANION_INACTIVITY', 'wa_coex_companion_inactivity'],
      ['PRIMARY_INACTIVITY', 'wa_coex_primary_inactivity'],
      ['USER_RE_REGISTERED', 'wa_coex_user_re_registered'],
      ['MOTIVO_NOVO', 'wa_partner_removed'],
    ]
    for (const [reason, code] of cases) {
      for (const initiatedBy of ['USER', 'SYSTEM']) {
        expect(
          update('PARTNER_REMOVED', {
            disconnection_info: { reason, initiated_by: initiatedBy },
          }),
        ).toEqual({ effect: 'interrupt', reason: code })
      }
    }
  })

  it('DISABLED_UPDATE: agendado e reposto não derrubam; desativado derruba', () => {
    expect(update('DISABLED_UPDATE', { ban_info: { waba_ban_state: 'SCHEDULE_FOR_DISABLE' } }).effect).toBe('ignore')
    expect(update('DISABLED_UPDATE', { ban_info: { waba_ban_state: 'REINSTATE' } }).effect).toBe('ignore')
    expect(update('DISABLED_UPDATE', { ban_info: { waba_ban_state: 'DISABLE' } })).toEqual({
      effect: 'interrupt',
      reason: 'wa_account_disabled',
    })
  })

  it('ACCOUNT_RESTRICTION só derruba quando a clínica deixa de poder responder', () => {
    const types = [
      'RESTRICTED_ADD_PHONE_NUMBER_ACTION',
      'RESTRICTED_BIZ_INITIATED_AND_USER_INITIATED_CALLING',
      'RESTRICTED_BIZ_INITIATED_MESSAGING',
      'RESTRICTED_BUSINESS_INITIATED_CALLING',
      'RESTRICTED_DIRECT_SEND_UTILITY_TEMPLATES',
      'RESTRICTED_USER_INITIATED_CALLING',
      'RESTRICTED_USER_INITIATED_CALLING_CALL_BUTTON_HIDDEN',
      'RESTRICTED_UTILITY_TEMPLATES',
    ]
    for (const t of types) {
      expect(
        update('ACCOUNT_RESTRICTION', { restriction_info: [{ restriction_type: t }] }).effect,
      ).toBe('ignore')
    }
    expect(
      update('ACCOUNT_RESTRICTION', {
        restriction_info: [
          { restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING' },
          { restriction_type: 'RESTRICTED_CUSTOMER_INITIATED_MESSAGING' },
        ],
      }),
    ).toEqual({ effect: 'interrupt', reason: 'wa_account_restricted' })
  })
})

describe('parseWhatsappWebhookPayload — eventos de conta', () => {
  function payload(value: Record<string, unknown>, field = 'account_update', time = 1765500000) {
    return {
      object: 'whatsapp_business_account',
      entry: [{ id: 'waba_1', time, changes: [{ field, value }] }],
    }
  }

  it('PARTNER_REMOVED sem número vai para o WABA, não é descartado', () => {
    const r = parseWhatsappWebhookPayload(
      payload({
        event: 'PARTNER_REMOVED',
        disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' },
      }),
    )
    expect(r.items).toHaveLength(0)
    expect(r.discarded).toHaveLength(0)
    expect(r.wabaInterrupts).toEqual([
      {
        wabaId: 'waba_1',
        providerEventKeyBase: 'wa:account:PARTNER_REMOVED:PRIMARY_INACTIVITY:1765500000000',
        interruptReason: 'wa_coex_primary_inactivity',
        providerTimestamp: 1765500000000,
      },
    ])
  })

  it('a mesma queda noutro dia tem outra chave (não é tratada como reentrega)', () => {
    const a = parseWhatsappWebhookPayload(payload({ event: 'PARTNER_REMOVED' }, 'account_update', 1765500000))
    const b = parseWhatsappWebhookPayload(payload({ event: 'PARTNER_REMOVED' }, 'account_update', 1766800000))
    expect(a.wabaInterrupts[0]!.providerEventKeyBase).not.toBe(
      b.wabaInterrupts[0]!.providerEventKeyBase,
    )
  })

  it('evento com número vira item direto; evento ignorado fica descartado com o porquê', () => {
    const withPhone = parseWhatsappWebhookPayload(
      payload({ event: 'ACCOUNT_OFFBOARDED', phone_number_id: 'pn_1' }),
    )
    expect(withPhone.items).toMatchObject([
      { kind: 'account_interrupt', phoneNumberId: 'pn_1', interruptReason: 'wa_account_offboarded' },
    ])
    const ignored = parseWhatsappWebhookPayload(payload({ event: 'ACCOUNT_VIOLATION' }))
    expect(ignored.items).toHaveLength(0)
    expect(ignored.wabaInterrupts).toHaveLength(0)
    expect(ignored.discarded[0]!.reason).toBe('account_event_ignored:ACCOUNT_VIOLATION')
    const alert = parseWhatsappWebhookPayload(
      payload({ alert_type: 'OBA_REJECTED', alert_severity: 'CRITICAL' }, 'account_alerts'),
    )
    expect(alert.items).toHaveLength(0)
    expect(alert.discarded[0]!.reason).toBe('account_event_ignored:account_alert:OBA_REJECTED')
  })
})
