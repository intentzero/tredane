/**
 * Onboarding Tech Provider depois do Embedded Signup (go-live Meta, runbook
 * `go-live-meta.md` §3 opção A e passo 6).
 *
 * A Meta exige, por esta ordem, com o business token da troca do código:
 * 1. `POST /{WABA_ID}/subscribed_apps` com `override_callback_uri` e `verify_token`
 *    — sem isto a WABA não gera webhooks para o Tredane. O override aponta para
 *    `APP_BASE_URL + /api/webhooks/whatsapp` deste Worker: staging e produção
 *    partilham o App ID e cada um recebe só as suas WABAs.
 * 2. `POST /{PHONE_NUMBER_ID}/register` com `messaging_product=whatsapp` e o PIN
 *    de duas etapas, gerado e guardado cifrado pelo backend (um por número).
 *
 * Regra da classe (DEC-244): o vínculo só fica `active` se **todos** os passos
 * devolveram `{ success: true }`. Qualquer outra saída — HTTP de erro, corpo sem
 * `success`, rede, timeout, configuração em falta, PIN ilegível — lança
 * `WhatsappServiceError` antes de `activateBinding`, e o responsável vê a frase.
 * Os dois caminhos (`service.ts` síncrono e `d1-ops.ts`) usam esta função; não
 * criar um segundo.
 */
import { createChannelLogger } from '../ops/log'
import { openSecret, sealSecret, type SealKeys, type SealMode } from '../security/sealed-secret'
import { isDeployedEnv } from '../security/env-gate'
import { SYNTHETIC_VERIFY_TOKEN } from './webhook-verify'
import {
  OVERRIDE_CALLBACK_URI_MAX,
  type MetaAdapter,
  type MetaOnboardingStepResult,
} from './meta'
import type { MetaMode } from './types'
import type { AdminDb } from '../db/admin/store'
import { WhatsappServiceError } from './service-error'

const onboardingLog = createChannelLogger('meta_onboarding')

export const WHATSAPP_WEBHOOK_PATH = '/api/webhooks/whatsapp'

/** Base local para o modo sintético fora de staging/produção. */
const SYNTHETIC_APP_BASE_URL = 'http://localhost:8787'

export type WebhookOverride = {
  callbackUri: string
  verifyToken: string
}

export type OnboardingEnv = {
  APP_BASE_URL?: string
  META_VERIFY_TOKEN?: string
  ENVIRONMENT?: string
}

/**
 * Callback e verify token deste Worker. Em `live` (ou em staging/produção)
 * ambos são obrigatórios e o URL tem de ser https: sem eles não se faz o
 * onboarding (falha fechado, 503). Em sintético local usa valores de fixture.
 */
export function resolveWebhookOverride(env: OnboardingEnv, mode: MetaMode): WebhookOverride {
  const strict = mode === 'live' || isDeployedEnv(env)
  const base = env.APP_BASE_URL?.trim() || (strict ? '' : SYNTHETIC_APP_BASE_URL)
  const verifyToken = env.META_VERIFY_TOKEN?.trim() || (strict ? '' : SYNTHETIC_VERIFY_TOKEN)
  let callbackUri = ''
  try {
    const url = new URL(base)
    if (strict && url.protocol !== 'https:') throw new Error('not_https')
    callbackUri = `${url.origin}${WHATSAPP_WEBHOOK_PATH}`
  } catch {
    callbackUri = ''
  }
  if (!callbackUri || !verifyToken || callbackUri.length > OVERRIDE_CALLBACK_URI_MAX) {
    throw new WhatsappServiceError(
      'whatsapp_onboarding_config_missing',
      'A conexão com o WhatsApp ainda não está configurada neste ambiente. Fale com o suporte do Tredane.',
      503,
    )
  }
  return { callbackUri, verifyToken }
}

/** Guarda do PIN por número (D1 assíncrono ou AdminDb síncrono). */
export type PhonePinStore = {
  /** Cifra guardada para o número, ou null. */
  read(phoneNumberId: string): Promise<string | null>
  /** Upsert: grava a cifra e o tenant actual do número. */
  write(input: { phoneNumberId: string; tenantId: string; pinCipher: string; nowMs: number }): Promise<void>
}

/** PIN de 6 dígitos uniforme (amostragem por rejeição sobre 32 bits). */
export function generateTwoStepPin(): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000
  const buf = new Uint32Array(1)
  for (;;) {
    crypto.getRandomValues(buf)
    const v = buf[0]!
    if (v < limit) return String(v % 1_000_000).padStart(6, '0')
  }
}

/** Códigos Graph do register que pedem uma frase própria ao responsável. */
const REGISTER_PIN_MISMATCH = new Set([133005])
const REGISTER_RATE_LIMITED = new Set([133008, 133009, 133016])

export type OnboardingFailureStep = 'subscribe' | 'pin' | 'register'

/** Erro de serviço para um passo que não devolveu sucesso. Exportado para a matriz de testes. */
export function onboardingStepError(
  step: 'subscribe' | 'register',
  result: Exclude<MetaOnboardingStepResult, { ok: true }>,
): WhatsappServiceError {
  if (step === 'subscribe') {
    return new WhatsappServiceError(
      'whatsapp_webhook_subscribe_failed',
      'A Meta não confirmou a ligação das mensagens deste número ao Tredane. Nada foi conectado. Tente conectar de novo.',
      502,
    )
  }
  if (result.metaCode != null && REGISTER_PIN_MISMATCH.has(result.metaCode)) {
    return new WhatsappServiceError(
      'whatsapp_register_pin_mismatch',
      'Este número já tem verificação em duas etapas com outro PIN. Desative a verificação em duas etapas do número no WhatsApp Manager e conecte de novo.',
      409,
    )
  }
  if (result.metaCode != null && REGISTER_RATE_LIMITED.has(result.metaCode)) {
    return new WhatsappServiceError(
      'whatsapp_register_rate_limited',
      'A Meta limitou as tentativas de registar este número. Nada foi conectado. Espere algumas horas e conecte de novo.',
      429,
    )
  }
  return new WhatsappServiceError(
    'whatsapp_register_failed',
    'A Meta não confirmou o registo deste número no WhatsApp. Nada foi conectado. Tente conectar de novo.',
    502,
  )
}

export type OnboardPhoneNumberDeps = {
  meta: MetaAdapter
  pinStore: PhonePinStore
  sealKeys: SealKeys
  metaMode: MetaMode
  nowMs: () => number
  generatePin?: () => string
}

/**
 * Corre os passos 2 e 3 do onboarding. Resolve só se ambos tiverem sucesso;
 * caso contrário lança `WhatsappServiceError` (o chamador não activa o vínculo).
 */
export async function onboardPhoneNumber(
  deps: OnboardPhoneNumberDeps,
  input: {
    tenantId: string
    accessToken: string
    wabaId: string
    phoneNumberId: string
    webhook: WebhookOverride
  },
): Promise<{ pinCreated: boolean }> {
  const fail = (step: OnboardingFailureStep, errorCode: string, metaCode: number | null) => {
    // Só passo + códigos: nunca token, PIN, URL ou ids da clínica.
    onboardingLog({
      level: 'warn',
      event: 'meta.onboarding_failed',
      detail: { step, errorCode, metaErrorCode: metaCode },
    })
  }

  const subscribed = await deps.meta.subscribeWabaWebhooks({
    wabaId: input.wabaId,
    accessToken: input.accessToken,
    overrideCallbackUri: input.webhook.callbackUri,
    verifyToken: input.webhook.verifyToken,
  })
  if (!subscribed.ok) {
    fail('subscribe', subscribed.errorCode, subscribed.metaCode)
    throw onboardingStepError('subscribe', subscribed)
  }

  // PIN: reutiliza o do número (re-registo idempotente); senão gera e grava
  // ANTES do register, para nunca perder um PIN que a Meta possa ter aceitado.
  const sealMode: SealMode = deps.metaMode
  let pin: string
  let pinCreated = false
  try {
    const existing = await deps.pinStore.read(input.phoneNumberId)
    if (existing) {
      pin = await openSecret('wa_pin', existing, deps.sealKeys)
      if (!/^\d{6}$/.test(pin)) throw new Error('pin_invalid')
    } else {
      pin = (deps.generatePin ?? generateTwoStepPin)()
      pinCreated = true
    }
    await deps.pinStore.write({
      phoneNumberId: input.phoneNumberId,
      tenantId: input.tenantId,
      pinCipher: await sealSecret('wa_pin', pin, deps.sealKeys, sealMode),
      nowMs: deps.nowMs(),
    })
  } catch {
    fail('pin', 'pin_store_error', null)
    throw new WhatsappServiceError(
      'whatsapp_pin_unavailable',
      'Não foi possível preparar o registo do número. Nada foi conectado. Fale com o suporte do Tredane.',
      503,
    )
  }

  const registered = await deps.meta.registerPhoneNumber({
    phoneNumberId: input.phoneNumberId,
    accessToken: input.accessToken,
    pin,
  })
  if (!registered.ok) {
    fail('register', registered.errorCode, registered.metaCode)
    throw onboardingStepError('register', registered)
  }
  return { pinCreated }
}

/** Guarda síncrona (AdminDb / testes) — mesma tabela que o D1. */
export function createSyncPhonePinStore(db: AdminDb): PhonePinStore {
  return {
    async read(phoneNumberId) {
      const row = db.get<{ pin_cipher: string }>(
        `SELECT pin_cipher FROM whatsapp_phone_pins WHERE phone_number_id = ?`,
        phoneNumberId,
      )
      return row?.pin_cipher ?? null
    },
    async write(input) {
      db.run(PIN_UPSERT_SQL, input.phoneNumberId, input.tenantId, input.pinCipher, input.nowMs, input.nowMs)
    },
  }
}

export function createD1PhonePinStore(db: D1Database): PhonePinStore {
  return {
    async read(phoneNumberId) {
      const row = await db
        .prepare(`SELECT pin_cipher FROM whatsapp_phone_pins WHERE phone_number_id = ?`)
        .bind(phoneNumberId)
        .first<{ pin_cipher: string }>()
      return row?.pin_cipher ?? null
    },
    async write(input) {
      await db
        .prepare(PIN_UPSERT_SQL)
        .bind(input.phoneNumberId, input.tenantId, input.pinCipher, input.nowMs, input.nowMs)
        .run()
    },
  }
}

const PIN_UPSERT_SQL = `INSERT INTO whatsapp_phone_pins (
    phone_number_id, tenant_id, pin_cipher, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(phone_number_id) DO UPDATE SET
    tenant_id = excluded.tenant_id,
    pin_cipher = excluded.pin_cipher,
    updated_at = excluded.updated_at`
