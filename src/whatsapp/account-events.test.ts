/**
 * Eventos da conta vindos da Meta → efeito (classe: «Conectado» com o número já desligado).
 * Matriz: um caso por evento documentado. Propriedade: nenhum evento fica sem efeito e um
 * evento desconhecido nunca passa em silêncio.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { bootClinicDb } from '../clinic/test-db'
import { createControllableClock } from '../db/clock'
import { createWhatsappService } from './service'
import { SYNTHETIC_CODES } from './meta'
import { createMemoryWhatsappChannelSync } from './routes'
import {
  ACCOUNT_ALERT_TYPES,
  ACCOUNT_UPDATE_EVENTS,
  BAN_STATES,
  INTERRUPT_CODES,
  classifyAccountEvent,
  type AccountEventEffect,
} from './account-events'
import { parseWhatsappWebhookPayload } from './webhook-parse'
import { ingestWhatsappWebhook, storeFromAdminDb } from './webhook-ingest'
import { computeHubSignature256, SYNTHETIC_APP_SECRET } from './webhook-verify'
import { handleInboundQueueBatch } from './queue-consumer'
import type { WhatsappWebhookQueueMessage } from './queue-types'

const APP_ID = 'app_tredane'

type Expected = 'interrupt' | 'info' | 'ignore'

/** Efeito esperado por evento `account_update`, escrito à mão a partir da referência da Meta. */
const EXPECTED_UPDATE: Record<string, { effect: Expected; value?: Record<string, unknown> }> = {
  ACCOUNT_DELETED: { effect: 'interrupt' },
  ACCOUNT_OFFBOARDED: { effect: 'interrupt' },
  PARTNER_REMOVED: {
    effect: 'interrupt',
    value: {
      waba_info: { waba_id: 'waba_1', owner_business_id: 'biz_1' },
      disconnection_info: { reason: 'ACCOUNT_DISCONNECTED', initiated_by: 'USER' },
    },
  },
  PARTNER_APP_UNINSTALLED: {
    effect: 'interrupt',
    value: { waba_info: { waba_id: 'waba_1', partner_app_id: APP_ID } },
  },
  DISABLED_UPDATE: {
    effect: 'interrupt',
    value: { ban_info: { waba_ban_state: 'DISABLE', waba_ban_date: 'April 17, 2025' } },
  },
  ACCOUNT_RESTRICTION: {
    effect: 'info',
    value: {
      restriction_info: [
        { restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING', expiration: 1_700_000_000 },
      ],
    },
  },
  ACCOUNT_VIOLATION: { effect: 'info', value: { violation_info: { violation_type: 'ADULT' } } },
  ACCOUNT_RECONNECTED: { effect: 'info' },
  PARTNER_CLIENT_CERTIFICATION_STATUS_UPDATE: { effect: 'info' },
  PARTNER_ADDED: { effect: 'ignore', value: { waba_info: { waba_id: 'waba_1' } } },
  PARTNER_APP_INSTALLED: {
    effect: 'ignore',
    value: { waba_info: { waba_id: 'waba_1', partner_app_id: APP_ID } },
  },
  VERIFIED_ACCOUNT: { effect: 'ignore', value: { phone_number: '15550001111' } },
  AD_ACCOUNT_LINKED: { effect: 'ignore' },
  MM_LITE_TERMS_SIGNED: { effect: 'ignore' },
  AUTH_INTL_PRICE_ELIGIBILITY_UPDATE: { effect: 'ignore' },
  BUSINESS_PRIMARY_LOCATION_COUNTRY_UPDATE: { effect: 'ignore', value: { country: 'BR' } },
  VOLUME_BASED_PRICING_TIER_UPDATE: { effect: 'ignore' },
  SERVICE_PRICING_POLICY_UPDATE: { effect: 'ignore' },
  CALLING_TIER_UPDATE: { effect: 'ignore' },
  CALLING_QUALITY_UPDATE: { effect: 'ignore' },
}

const EXPECTED_ALERTS: Record<string, Expected> = {
  INCREASED_CAPABILITIES_ELIGIBILITY_DEFERRED: 'info',
  INCREASED_CAPABILITIES_ELIGIBILITY_FAILED: 'info',
  INCREASED_CAPABILITIES_ELIGIBILITY_NEED_MORE_INFO: 'info',
  OBA_APPROVED: 'info',
  OBA_REJECTED: 'info',
  PROFILE_PICTURE_LOST: 'info',
}

function accountUpdatePayload(event: string, extra: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba_1',
        time: 1_700_000_500,
        changes: [{ field: 'account_update', value: { event, ...extra } }],
      },
    ],
  }
}

function alertPayload(alertType: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba_1',
        time: 1_700_000_600,
        changes: [
          {
            field: 'account_alerts',
            value: {
              entity_type: 'PHONE_NUMBER',
              entity_id: 'pnid_1',
              alert_info: {
                alert_severity: 'CRITICAL',
                alert_status: 'ACTIVE',
                alert_type: alertType,
                alert_description: 'Descrição fictícia.',
              },
            },
          },
        ],
      },
    ],
  }
}

describe('tabela fechada de eventos da conta (matriz)', () => {
  it('a matriz cobre exatamente os eventos da tabela', () => {
    expect(Object.keys(EXPECTED_UPDATE).sort()).toEqual(Object.keys(ACCOUNT_UPDATE_EVENTS).sort())
    expect(Object.keys(EXPECTED_ALERTS).sort()).toEqual(Object.keys(ACCOUNT_ALERT_TYPES).sort())
  })

  for (const [event, { effect, value }] of Object.entries(EXPECTED_UPDATE)) {
    it(`account_update ${event} → ${effect}`, () => {
      const c = classifyAccountEvent('account_update', { event, ...value }, { appId: APP_ID })
      expect(c.outcome?.effect).toBe(effect)

      const parsed = parseWhatsappWebhookPayload(accountUpdatePayload(event, value), {
        appId: APP_ID,
      })
      if (effect === 'interrupt') {
        expect(parsed.items).toHaveLength(1)
        const item = parsed.items[0]!
        expect(item.kind).toBe('account_interrupt')
        if (item.kind === 'account_interrupt') {
          expect(INTERRUPT_CODES).toContain(item.interruptReason)
          expect(item.metaEvent).toBe(event)
          // Evento da conta: chega sem número; vai pela WABA.
          expect(item.phoneNumberId ?? item.wabaId).toBeTruthy()
        }
      } else {
        expect(parsed.items).toHaveLength(0)
        expect(parsed.discarded.map((d) => d.reason)).toEqual([
          `account_event_${effect === 'info' ? 'info' : 'ignored'}:${event}`,
        ])
      }
    })
  }

  for (const [alertType, effect] of Object.entries(EXPECTED_ALERTS)) {
    it(`account_alerts ${alertType} → ${effect} (não interrompe)`, () => {
      const parsed = parseWhatsappWebhookPayload(alertPayload(alertType))
      expect(parsed.items).toHaveLength(0)
      expect(parsed.discarded.map((d) => d.reason)).toEqual([`account_event_info:${alertType}`])
    })
  }

  it('DISABLED_UPDATE segue o estado do bloqueio', () => {
    const states: Record<string, Expected> = {
      DISABLE: 'interrupt',
      SCHEDULE_FOR_DISABLE: 'info',
      REINSTATE: 'info',
    }
    expect(Object.keys(states).sort()).toEqual(Object.keys(BAN_STATES).sort())
    for (const [state, effect] of Object.entries(states)) {
      const c = classifyAccountEvent('account_update', {
        event: 'DISABLED_UPDATE',
        ban_info: { waba_ban_state: state },
      })
      expect(c.outcome?.effect, state).toBe(effect)
    }
    // Lista (exemplo do Embedded Signup): um DISABLE basta.
    expect(
      classifyAccountEvent('account_update', {
        event: 'DISABLED_UPDATE',
        ban_info: { waba_ban_state: ['SCHEDULE_FOR_DISABLE', 'DISABLE'] },
      }).outcome,
    ).toEqual({ effect: 'interrupt', code: 'meta_account_disabled' })
    // Estado fora do documentado ou ausente: desconhecido, nunca «tudo bem».
    for (const ban of [{ waba_ban_state: 'PERMANENT' }, {}, undefined]) {
      expect(
        classifyAccountEvent('account_update', { event: 'DISABLED_UPDATE', ban_info: ban }).outcome,
      ).toBeNull()
    }
  })

  it('PARTNER_APP_UNINSTALLED de outra app na mesma conta não desliga o Tredane', () => {
    const other = { event: 'PARTNER_APP_UNINSTALLED', waba_info: { partner_app_id: 'app_outro' } }
    expect(classifyAccountEvent('account_update', other, { appId: APP_ID }).outcome).toEqual({
      effect: 'ignore',
    })
    // Sem saber o nosso app id, na dúvida interrompe (o número pode estar morto).
    expect(classifyAccountEvent('account_update', other).outcome?.effect).toBe('interrupt')
  })
})

describe('propriedade: nenhum evento sem efeito definido', () => {
  const effects = new Set<AccountEventEffect['effect']>(['interrupt', 'info', 'ignore'])

  it('todo evento da tabela tem um efeito válido; toda interrupção tem código com frase', () => {
    for (const [field, table] of [
      ['account_update', ACCOUNT_UPDATE_EVENTS],
      ['account_alerts', ACCOUNT_ALERT_TYPES],
    ] as const) {
      for (const event of Object.keys(table)) {
        const value =
          field === 'account_update'
            ? { event, ...EXPECTED_UPDATE[event]?.value }
            : { alert_info: { alert_type: event } }
        const outcome = classifyAccountEvent(field, value, { appId: APP_ID }).outcome
        expect(outcome, `${field}:${event}`).not.toBeNull()
        expect(effects.has(outcome!.effect)).toBe(true)
        if (outcome!.effect === 'interrupt') expect(INTERRUPT_CODES).toContain(outcome!.code)
      }
    }
  })

  it('evento desconhecido (inclui nomes parecidos e chaves do protótipo) é descartado com motivo', () => {
    const unknown = [
      'PARTNER_REMOVED_V2',
      'partner_removed',
      'ACCOUNT_BANNED',
      'disconnected',
      'PHONE_NUMBER_REMOVED',
      'toString',
      '__proto__',
      'constructor',
    ]
    for (const event of unknown) {
      expect(classifyAccountEvent('account_update', { event }).outcome, event).toBeNull()
      const parsed = parseWhatsappWebhookPayload(accountUpdatePayload(event))
      expect(parsed.items).toHaveLength(0)
      expect(parsed.discarded[0]?.reason).toBe(`account_event_unknown:account_update:${event}`)
      const alerts = parseWhatsappWebhookPayload(alertPayload(event))
      expect(alerts.items).toHaveLength(0)
      expect(alerts.discarded[0]?.reason).toBe(`account_event_unknown:account_alerts:${event}`)
    }
    // Sem nome de evento.
    const empty = parseWhatsappWebhookPayload(accountUpdatePayload(''))
    expect(empty.discarded[0]?.reason).toBe('account_event_unknown:account_update:sem_evento')
  })
})

describe('ingestão: evento da conta interrompe cada número dessa WABA', () => {
  function harness() {
    const admin = bootAdminDb()
    const clinics = new Map<string, ReturnType<typeof bootClinicDb>>()
    const getClinic = (tenantId: string) => {
      let boot = clinics.get(tenantId)
      if (!boot) {
        boot = bootClinicDb()
        clinics.set(tenantId, boot)
      }
      return { db: boot.db, clock: boot.clock }
    }
    const clock = createControllableClock(1_700_000_000_000)
    const service = createWhatsappService({
      db: admin.db,
      clock,
      channelSync: createMemoryWhatsappChannelSync(getClinic),
      metaEnv: { META_MODE: 'synthetic' },
    })
    return {
      admin,
      clock,
      service,
      store: storeFromAdminDb(admin.db, clock),
      async connect(tenantId: string, owner: string, phoneNumberId: string, wabaId: string) {
        const session = service.startSignupSession({
          tenantId,
          actorClerkUserId: owner,
          purpose: 'connect',
        })
        await service.completeSignup({
          tenantId,
          actorClerkUserId: owner,
          payload: {
            state: session.state,
            code: SYNTHETIC_CODES.valid,
            phoneNumberId,
            wabaId,
            displayPhone: '+5511999000000',
          },
        })
      },
      close() {
        for (const c of clinics.values()) c.close()
        admin.close()
      },
    }
  }

  async function ingest(h: ReturnType<typeof harness>, payload: unknown) {
    const queue: WhatsappWebhookQueueMessage[] = []
    const logs: Array<{ level: string; event: string; detail: Record<string, unknown> }> = []
    const raw = JSON.stringify(payload)
    const result = await ingestWhatsappWebhook(
      {
        store: h.store,
        clock: h.clock,
        queue: { send: async (m) => void queue.push(m) },
        env: { META_MODE: 'synthetic', META_APP_ID: APP_ID },
        log: (e) => logs.push(e),
      },
      { rawBody: raw, signatureHeader: await computeHubSignature256(raw, SYNTHETIC_APP_SECRET) },
    )
    return { result, queue, logs }
  }

  it('PARTNER_REMOVED (só WABA, sem número) deixa a ligação «interrompida» com código', async () => {
    const h = harness()
    try {
      await h.connect('clinic-demo-a', 'user_synth_owner_a', 'pnid_a', 'waba_a')
      await h.connect('clinic-demo-b', 'user_synth_owner_b', 'pnid_b', 'waba_b')
      expect(h.service.getConnection('clinic-demo-a').status).toBe('connected')

      const payload = {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba_a',
            time: 1_700_000_900,
            changes: [
              {
                field: 'account_update',
                value: {
                  event: 'PARTNER_REMOVED',
                  waba_info: { waba_id: 'waba_a', owner_business_id: 'biz_a' },
                },
              },
            ],
          },
        ],
      }
      const { result, queue } = await ingest(h, payload)
      expect(result.ok && result.enqueued).toBe(1)
      expect(queue).toHaveLength(1)
      expect(queue[0]).toMatchObject({
        kind: 'account_interrupt',
        tenantId: 'clinic-demo-a',
        phoneNumberId: 'pnid_a',
        interruptReason: 'meta_partner_removed',
      })

      const applied: unknown[] = []
      await handleInboundQueueBatch(
        {
          queue: 'tredane-inbound-dev',
          messages: queue.map((body, i) => ({
            id: `q${i}`,
            timestamp: new Date(),
            body,
            attempts: 1,
            ack: () => undefined,
            retry: () => undefined,
          })),
        } as unknown as MessageBatch<WhatsappWebhookQueueMessage>,
        {
          env: {} as never,
          clock: h.clock,
          syncAdminDb: h.admin.db,
          clinicStub: () => ({
            ingestMessage: async () => {
              throw new Error('not_expected')
            },
            recordInboundStatus: async () => {
              throw new Error('not_expected')
            },
            applyWhatsappInterrupt: async (_caller: unknown, input: unknown) => {
              applied.push(input)
              return { status: 'interrupted' }
            },
          }),
        },
      )
      const a = h.service.getConnection('clinic-demo-a')
      expect(a.status).toBe('interrupted')
      expect(a.interruptReason).toBe('meta_partner_removed')
      expect(applied).toEqual([{ reason: 'meta_partner_removed', phoneNumberId: 'pnid_a' }])
      // Outra clínica, outra WABA: intocada.
      expect(h.service.getConnection('clinic-demo-b').status).toBe('connected')

      // Reentrega da Meta: mesmo evento, nenhuma mensagem nova.
      const again = await ingest(h, payload)
      expect(again.queue).toHaveLength(0)
    } finally {
      h.close()
    }
  })

  it('alerta de conta não interrompe; evento desconhecido fica em log de aviso', async () => {
    const h = harness()
    try {
      await h.connect('clinic-demo-a', 'user_synth_owner_a', 'pnid_1', 'waba_1')
      const alert = await ingest(h, alertPayload('INCREASED_CAPABILITIES_ELIGIBILITY_FAILED'))
      expect(alert.queue).toHaveLength(0)
      expect(h.service.getConnection('clinic-demo-a').status).toBe('connected')

      const unknown = await ingest(h, accountUpdatePayload('EVENTO_NOVO_DA_META'))
      expect(unknown.queue).toHaveLength(0)
      expect(unknown.logs).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          event: 'webhook.discarded',
          detail: expect.objectContaining({
            reason: 'account_event_unknown:account_update:EVENTO_NOVO_DA_META',
          }),
        }),
      )
    } finally {
      h.close()
    }
  })

  it('WABA sem número ligado é descartada com motivo', async () => {
    const h = harness()
    try {
      const { result, queue, logs } = await ingest(h, accountUpdatePayload('ACCOUNT_OFFBOARDED'))
      expect(queue).toHaveLength(0)
      expect(result.ok && result.discarded).toBe(1)
      expect(logs.map((l) => l.event)).toContain('webhook.unresolved_waba')
    } finally {
      h.close()
    }
  })
})
