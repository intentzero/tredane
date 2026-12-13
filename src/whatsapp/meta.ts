/**
 * Adaptador Meta Embedded Signup (#31) + envio de mensagens (#33).
 * Default: synthetic (fixtures). Live: Graph API.
 * App Review / WABA real = gates humanos (#18) — não exigidos aqui.
 */
import type { MetaMode, MetaTokenExchangeResult } from './types'
import { createChannelLogger } from '../ops/log'

const metaSendLog = createChannelLogger('meta_send')

export type MetaSendTextInput = {
  phoneNumberId: string
  accessToken: string
  toWaId: string
  body: string
  /** Idempotency / client reference — synthetic usa para fixtures. */
  clientRequestId?: string
}

export type MetaSendTemplateInput = {
  phoneNumberId: string
  accessToken: string
  toWaId: string
  templateName: string
  language: string
  /** Ordem dos parâmetros do corpo (body components). */
  bodyParams: string[]
  /**
   * DEC-304: payload de cada botão de resposta rápida, pela ordem do modelo aprovado.
   * Sem payload, a Meta devolve o texto do botão no toque.
   */
  quickReplyPayloads?: string[]
  clientRequestId?: string
}

/** Componentes `body` + um `button` quick_reply por payload (Cloud API, modelos). */
export function templateComponents(
  bodyParams: string[],
  quickReplyPayloads?: string[],
): Array<Record<string, unknown>> {
  const components: Array<Record<string, unknown>> = [
    { type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text })) },
  ]
  ;(quickReplyPayloads ?? []).forEach((payload, index) => {
    components.push({
      type: 'button',
      sub_type: 'quick_reply',
      index: String(index),
      parameters: [{ type: 'payload', payload }],
    })
  })
  return components
}

/** Cloud API interactive type=button (até 3 reply buttons). */
export type MetaSendInteractiveButtonsInput = {
  phoneNumberId: string
  accessToken: string
  toWaId: string
  body: string
  buttons: Array<{ id: string; title: string }>
  clientRequestId?: string
}

/** Cloud API interactive type=list (até 10 rows). M5 / #415. */
export type MetaSendInteractiveListInput = {
  phoneNumberId: string
  accessToken: string
  toWaId: string
  body: string
  button: string
  sections: Array<{
    title?: string
    rows: Array<{ id: string; title: string; description?: string }>
  }>
  clientRequestId?: string
}

/** Cloud API interactive type=flow (#514 / ADR-0016). */
export type MetaSendInteractiveFlowInput = {
  phoneNumberId: string
  accessToken: string
  toWaId: string
  body: string
  flowId: string
  flowCta: string
  flowToken: string
  flowAction?: 'data_exchange'
  flowMessageVersion?: string
  mode?: 'published' | 'draft'
  clientRequestId?: string
}

/** Cloud API interactive type=cta_url: botão que abre um URL (DEC-196, ADR-0018). */
export type MetaSendInteractiveCtaUrlInput = {
  phoneNumberId: string
  accessToken: string
  toWaId: string
  body: string
  /** Texto do botão (≤20). */
  displayText: string
  /** URL https. Contém o token do link: nunca em logs. */
  url: string
  clientRequestId?: string
}

export type MetaSendSuccess = {
  outcome: 'succeeded'
  providerMessageId: string
}

export type MetaSendFailed = {
  outcome: 'failed'
  errorCode: string
  /** `error.code` da Graph quando a Meta respondeu com erro (decide se a recusa é temporária). */
  metaCode?: number | null
}

export type MetaSendUncertain = {
  outcome: 'uncertain'
  errorCode: string
}

export type MetaSendResult = MetaSendSuccess | MetaSendFailed | MetaSendUncertain

/**
 * Resultado de um passo de onboarding Tech Provider (subscribed_apps, register).
 * Só `{ success: true }` da Graph conta como sucesso; tudo o resto (HTTP de erro,
 * corpo sem `success: true`, rede, timeout) é falha — fail closed.
 */
export type MetaOnboardingStepResult =
  | { ok: true }
  | {
      ok: false
      /** `meta_http_<status>[_<code>[_<subcode>]]`, `meta_timeout`, `meta_network_error`, … */
      errorCode: string
      metaCode: number | null
      metaSubcode: number | null
    }

export type MetaSubscribeWabaInput = {
  wabaId: string
  /** Business token do Embedded Signup. Nunca em logs. */
  accessToken: string
  /** `APP_BASE_URL + /api/webhooks/whatsapp` deste ambiente (≤200 caracteres). */
  overrideCallbackUri: string
  /** META_VERIFY_TOKEN deste Worker. */
  verifyToken: string
}

export type MetaRegisterPhoneInput = {
  phoneNumberId: string
  accessToken: string
  /** PIN de verificação em duas etapas (6 dígitos), gerido pelo backend. Nunca em logs. */
  pin: string
}

export const OVERRIDE_CALLBACK_URI_MAX = 200

export type MetaAdapter = {
  mode: MetaMode
  exchangeSignupCode(input: {
    code: string
    phoneNumberId: string
    wabaId: string
    displayPhone?: string | null
    displayName?: string | null
  }): Promise<MetaTokenExchangeResult>
  /**
   * Passo 2 do onboarding Tech Provider: `POST /{WABA_ID}/subscribed_apps` com
   * `override_callback_uri` + `verify_token`, para que cada ambiente (staging,
   * produção) receba os webhooks das suas WABAs com o mesmo App ID.
   */
  subscribeWabaWebhooks(input: MetaSubscribeWabaInput): Promise<MetaOnboardingStepResult>
  /**
   * Passo 3: `POST /{PHONE_NUMBER_ID}/register` com `messaging_product=whatsapp`
   * e o PIN de duas etapas. Número já registado com o mesmo PIN → sucesso.
   */
  registerPhoneNumber(input: MetaRegisterPhoneInput): Promise<MetaOnboardingStepResult>
  sendTextMessage(input: MetaSendTextInput): Promise<MetaSendResult>
  sendTemplateMessage(input: MetaSendTemplateInput): Promise<MetaSendResult>
  sendInteractiveButtonsMessage(
    input: MetaSendInteractiveButtonsInput,
  ): Promise<MetaSendResult>
  sendInteractiveListMessage(input: MetaSendInteractiveListInput): Promise<MetaSendResult>
  sendInteractiveFlowMessage(input: MetaSendInteractiveFlowInput): Promise<MetaSendResult>
  sendInteractiveCtaUrlMessage(input: MetaSendInteractiveCtaUrlInput): Promise<MetaSendResult>
  /**
   * Recibo de leitura (tiques azuis). Com `typingIndicator: true`, a Cloud API
   * também mostra o indicador nativo «a escrever…» até a resposta ou ~25 s (DEC-136).
   * Opcional em fakes.
   */
  markMessageRead?(input: {
    phoneNumberId: string
    accessToken: string
    messageId: string
    /** Inclui `typing_indicator: { type: "text" }` no mesmo pedido de leitura. */
    typingIndicator?: boolean
  }): Promise<{ ok: boolean; errorCode?: string }>
}

export type MetaEnv = {
  META_MODE?: string
  META_APP_ID?: string
  META_APP_SECRET?: string
  META_CONFIG_ID?: string
  META_GRAPH_API_VERSION?: string
  ENVIRONMENT?: string
}

export function resolveMetaMode(env: MetaEnv): MetaMode {
  const raw = (env.META_MODE ?? '').trim().toLowerCase()
  if (raw === 'live') {
    if (!env.META_APP_ID || !env.META_APP_SECRET || !env.META_CONFIG_ID) {
      throw new Error('meta_live_missing_credentials')
    }
    return 'live'
  }
  // Staging/production sem META_MODE=live ficam em synthetic (piloto / gates).
  return 'synthetic'
}

/**
 * Modo Meta para ENVIO e leitura de estado (sem Embedded Signup).
 *
 * Enviar exige só o token do vínculo + phone_number_id (por clínica, em D1);
 * META_CONFIG_ID só é necessário para o Embedded Signup. Por isso, com
 * META_MODE=live exige META_APP_ID + META_APP_SECRET mas NÃO META_CONFIG_ID.
 * Sem META_CONFIG_ID, `exchangeSignupCode` do adaptador live continua a falhar
 * fechado (ver createLiveMetaAdapter). Fluxos de Embedded Signup continuam a
 * usar `resolveMetaMode` (estrito).
 */
export function resolveMetaSendMode(env: MetaEnv): MetaMode {
  const raw = (env.META_MODE ?? '').trim().toLowerCase()
  if (raw === 'live') {
    if (!env.META_APP_ID || !env.META_APP_SECRET) {
      throw new Error('meta_live_missing_credentials')
    }
    return 'live'
  }
  return 'synthetic'
}

export function graphApiVersion(env: MetaEnv): string {
  return (env.META_GRAPH_API_VERSION ?? 'v25.0').trim() || 'v25.0'
}

/** Fixture: código válido troca para os IDs pedidos (unicidade testada no serviço). */
const SYNTH_OK = 'synth_code_valid'
const SYNTH_FORGED = 'synth_code_forged'
const SYNTH_EXPIRED = 'synth_code_expired'

function syntheticSendResult(marker: string | undefined, phoneNumberId: string): MetaSendResult {
  const m = (marker ?? '').toLowerCase()
  if (m.includes('timeout') || m.includes('uncertain')) {
    return { outcome: 'uncertain', errorCode: 'meta_timeout' }
  }
  if (m.includes('pair_rate')) {
    // 131056: limite por par número → mesma pessoa (recusa temporária).
    return { outcome: 'failed', errorCode: 'meta_http_400_131056', metaCode: 131056 }
  }
  if (m.includes('fail') || m.includes('reject')) {
    return { outcome: 'failed', errorCode: 'meta_send_rejected' }
  }
  const suffix = (marker ?? phoneNumberId).replace(/[^a-zA-Z0-9_-]/g, '').slice(-24) || 'ok'
  return { outcome: 'succeeded', providerMessageId: `wamid.synth_${suffix}` }
}

/**
 * Fixtures de onboarding: o id da WABA / do número controla o resultado.
 * `onb_fail` → HTTP 400 genérico; `onb_timeout` → timeout; `onb_nosuccess` →
 * 200 sem `success: true`; `onb_pin_mismatch` → 133005; `onb_rate_limited` → 133016.
 * O sufixo `_subscribe` / `_register` limita a falha a um passo (sem sufixo: ambos).
 */
function syntheticOnboardingResult(
  id: string,
  step: 'subscribe' | 'register',
): MetaOnboardingStepResult {
  const m = id.toLowerCase()
  const hit = (marker: string) =>
    m.includes(`${marker}_${step}`) || (m.includes(marker) && !m.includes(`${marker}_subscribe`) && !m.includes(`${marker}_register`))
  if (hit('onb_timeout')) return { ok: false, errorCode: 'meta_timeout', metaCode: null, metaSubcode: null }
  if (hit('onb_nosuccess')) {
    return { ok: false, errorCode: 'meta_success_missing', metaCode: null, metaSubcode: null }
  }
  if (hit('onb_pin_mismatch')) {
    return { ok: false, errorCode: 'meta_http_400_133005', metaCode: 133005, metaSubcode: null }
  }
  if (hit('onb_rate_limited')) {
    return { ok: false, errorCode: 'meta_http_400_133016', metaCode: 133016, metaSubcode: null }
  }
  if (hit('onb_fail')) return { ok: false, errorCode: 'meta_http_400_100', metaCode: 100, metaSubcode: null }
  return { ok: true }
}

function invalidStep(errorCode: string): MetaOnboardingStepResult {
  return { ok: false, errorCode, metaCode: null, metaSubcode: null }
}

function validateSubscribeInput(input: MetaSubscribeWabaInput): MetaOnboardingStepResult | null {
  if (!input.accessToken || !input.wabaId.trim() || !input.verifyToken) {
    return invalidStep('meta_subscribe_invalid')
  }
  const uri = input.overrideCallbackUri
  if (!uri || uri.length > OVERRIDE_CALLBACK_URI_MAX) return invalidStep('meta_subscribe_invalid')
  try {
    const u = new URL(uri)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return invalidStep('meta_subscribe_invalid')
  } catch {
    return invalidStep('meta_subscribe_invalid')
  }
  return null
}

function validateRegisterInput(input: MetaRegisterPhoneInput): MetaOnboardingStepResult | null {
  if (!input.accessToken || !input.phoneNumberId.trim() || !/^\d{6}$/.test(input.pin)) {
    return invalidStep('meta_register_invalid')
  }
  return null
}

export function createSyntheticMetaAdapter(): MetaAdapter {
  return {
    mode: 'synthetic',
    async exchangeSignupCode(input) {
      if (input.code === SYNTH_FORGED || input.code === SYNTH_EXPIRED) {
        throw new MetaExchangeError(
          input.code === SYNTH_EXPIRED ? 'code_expired' : 'code_invalid',
          'Código de autorização Meta inválido ou expirado',
        )
      }
      if (input.code !== SYNTH_OK && !input.code.startsWith('synth_ok_')) {
        throw new MetaExchangeError(
          'code_invalid',
          'Código de autorização Meta inválido',
        )
      }
      const phoneNumberId = input.phoneNumberId.trim()
      const wabaId = input.wabaId.trim()
      if (!phoneNumberId || !wabaId) {
        throw new MetaExchangeError('missing_ids', 'phone_number_id e waba_id obrigatórios')
      }
      return {
        accessToken: `synth_token_${phoneNumberId}`,
        tokenType: 'bearer',
        expiresIn: null,
        phoneNumberId,
        wabaId,
        displayPhone: (input.displayPhone ?? `+1555${phoneNumberId.slice(-7)}`).trim(),
        displayName: input.displayName?.trim() || null,
      }
    },
    async subscribeWabaWebhooks(input) {
      const invalid = validateSubscribeInput(input)
      if (invalid) return invalid
      return syntheticOnboardingResult(input.wabaId, 'subscribe')
    },
    async registerPhoneNumber(input) {
      const invalid = validateRegisterInput(input)
      if (invalid) return invalid
      return syntheticOnboardingResult(input.phoneNumberId, 'register')
    },
    async markMessageRead(input) {
      // Sintético: nunca chama a Meta (inclui DEC-136 typing).
      return input.messageId ? { ok: true } : { ok: false, errorCode: 'meta_read_invalid' }
    },
    async sendTextMessage(input) {
      if (!input.accessToken || !input.phoneNumberId || !input.toWaId) {
        return { outcome: 'failed', errorCode: 'meta_send_invalid' }
      }
      // Fixtures: token/corpo/clientRequestId com marcadores controlam o resultado.
      const marker = `${input.clientRequestId ?? ''}|${input.body}|${input.accessToken}`
      return syntheticSendResult(marker, input.phoneNumberId)
    },
    async sendTemplateMessage(input) {
      if (!input.accessToken || !input.phoneNumberId || !input.toWaId) {
        return { outcome: 'failed', errorCode: 'meta_send_invalid' }
      }
      if (!input.templateName.trim()) {
        return { outcome: 'failed', errorCode: 'meta_template_missing' }
      }
      const marker = `${input.clientRequestId ?? ''}|${input.templateName}|${input.accessToken}`
      return syntheticSendResult(marker, input.phoneNumberId)
    },
    async sendInteractiveButtonsMessage(input) {
      if (!input.accessToken || !input.phoneNumberId || !input.toWaId) {
        return { outcome: 'failed', errorCode: 'meta_send_invalid' }
      }
      if (!input.body.trim() || !input.buttons?.length || input.buttons.length > 3) {
        return { outcome: 'failed', errorCode: 'meta_interactive_invalid' }
      }
      const marker = `${input.clientRequestId ?? ''}|${input.body}|${input.accessToken}`
      return syntheticSendResult(marker, input.phoneNumberId)
    },
    async sendInteractiveListMessage(input) {
      if (!input.accessToken || !input.phoneNumberId || !input.toWaId) {
        return { outcome: 'failed', errorCode: 'meta_send_invalid' }
      }
      const rows = (input.sections ?? []).flatMap((s) => s.rows ?? [])
      if (
        !input.body.trim() ||
        !input.button?.trim() ||
        rows.length < 1 ||
        rows.length > 10
      ) {
        return { outcome: 'failed', errorCode: 'meta_interactive_list_invalid' }
      }
      const marker = `${input.clientRequestId ?? ''}|${input.body}|list|${input.accessToken}`
      return syntheticSendResult(marker, input.phoneNumberId)
    },
    async sendInteractiveFlowMessage(input) {
      if (!input.accessToken || !input.phoneNumberId || !input.toWaId) {
        return { outcome: 'failed', errorCode: 'meta_send_invalid' }
      }
      if (
        !input.body.trim() ||
        !input.flowId?.trim() ||
        !input.flowCta?.trim() ||
        !input.flowToken?.trim() ||
        input.flowCta.trim().length > 30
      ) {
        return { outcome: 'failed', errorCode: 'meta_interactive_flow_invalid' }
      }
      const marker = `${input.clientRequestId ?? ''}|${input.body}|flow|${input.accessToken}`
      return syntheticSendResult(marker, input.phoneNumberId)
    },
    async sendInteractiveCtaUrlMessage(input) {
      if (!input.accessToken || !input.phoneNumberId || !input.toWaId) {
        return { outcome: 'failed', errorCode: 'meta_send_invalid' }
      }
      if (
        !input.body.trim() ||
        !input.displayText?.trim() ||
        input.displayText.trim().length > 20 ||
        !/^https:\/\//i.test(input.url ?? '')
      ) {
        return { outcome: 'failed', errorCode: 'meta_interactive_cta_url_invalid' }
      }
      const marker = `${input.clientRequestId ?? ''}|${input.body}|cta_url|${input.accessToken}`
      return syntheticSendResult(marker, input.phoneNumberId)
    },
  }
}

export type GraphErrorCodes = { code: number | null; subcode: number | null }

function asErrorInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null
}

/** Extrai só `error.code` / `error.error_subcode` (inteiros) da resposta Graph. */
export async function readGraphErrorCodes(res: Response): Promise<GraphErrorCodes> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown; error_subcode?: unknown } }
    const err = body && typeof body === 'object' ? body.error : undefined
    return { code: asErrorInt(err?.code), subcode: asErrorInt(err?.error_subcode) }
  } catch {
    return { code: null, subcode: null }
  }
}

/** `meta_http_<status>[_<code>[_<subcode>]]`, ex.: `meta_http_400_131030`. */
export function metaHttpErrorCode(status: number, meta: GraphErrorCodes): string {
  let out = `meta_http_${status}`
  if (meta.code != null) {
    out += `_${meta.code}`
    if (meta.subcode != null) out += `_${meta.subcode}`
  }
  return out
}

async function liveGraphSend(
  version: string,
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<MetaSendResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const res = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    )
    if (!res.ok) {
      const meta = await readGraphErrorCodes(res)
      const errorCode = metaHttpErrorCode(res.status, meta)
      // Só status/code/subcode numéricos — nunca corpo, token ou waId.
      metaSendLog({
        level: 'warn',
        event: 'meta.send_http_error',
        detail: {
          httpStatus: res.status,
          metaErrorCode: meta.code,
          metaErrorSubcode: meta.subcode,
        },
      })
      return { outcome: 'failed', errorCode, metaCode: meta.code }
    }
    const body = (await res.json()) as {
      messages?: Array<{ id?: string }>
    }
    const id = body.messages?.[0]?.id
    if (!id) {
      return { outcome: 'uncertain', errorCode: 'meta_missing_message_id' }
    }
    return { outcome: 'succeeded', providerMessageId: id }
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    if (name === 'AbortError') {
      return { outcome: 'uncertain', errorCode: 'meta_timeout' }
    }
    return { outcome: 'uncertain', errorCode: 'meta_network_error' }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * POST Graph de onboarding: sucesso só com HTTP 2xx **e** `{ success: true }`.
 * Loga só números (status, code, subcode) e o passo — nunca token, PIN ou URL.
 */
async function liveGraphOnboardingPost(
  url: string,
  accessToken: string,
  payload: Record<string, unknown>,
  step: 'subscribe' | 'register',
): Promise<MetaOnboardingStepResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (!res.ok) {
      const meta = await readGraphErrorCodes(res)
      metaSendLog({
        level: 'warn',
        event: 'meta.onboarding_http_error',
        detail: {
          step,
          httpStatus: res.status,
          metaErrorCode: meta.code,
          metaErrorSubcode: meta.subcode,
        },
      })
      return {
        ok: false,
        errorCode: metaHttpErrorCode(res.status, meta),
        metaCode: meta.code,
        metaSubcode: meta.subcode,
      }
    }
    let body: unknown
    try {
      body = await res.json()
    } catch {
      body = null
    }
    if (!body || typeof body !== 'object' || (body as { success?: unknown }).success !== true) {
      return invalidStep('meta_success_missing')
    }
    return { ok: true }
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    return invalidStep(name === 'AbortError' ? 'meta_timeout' : 'meta_network_error')
  } finally {
    clearTimeout(timer)
  }
}

export function createLiveMetaAdapter(env: MetaEnv): MetaAdapter {
  const appId = env.META_APP_ID!
  const appSecret = env.META_APP_SECRET!
  const version = graphApiVersion(env)

  return {
    mode: 'live',
    async exchangeSignupCode(input) {
      // Embedded Signup falha fechado sem META_CONFIG_ID (adaptador construído
      // para envio/leitura via createMetaSendAdapter).
      if (!env.META_CONFIG_ID) {
        throw new Error('meta_live_missing_credentials')
      }
      const url = new URL(`https://graph.facebook.com/${version}/oauth/access_token`)
      url.searchParams.set('client_id', appId)
      url.searchParams.set('client_secret', appSecret)
      url.searchParams.set('code', input.code)

      const res = await fetch(url.toString(), { method: 'GET' })
      if (!res.ok) {
        throw new MetaExchangeError(
          'token_exchange_failed',
          'Falha ao trocar código Embedded Signup na Meta',
        )
      }
      const body = (await res.json()) as {
        access_token?: string
        token_type?: string
        expires_in?: number
      }
      if (!body.access_token) {
        throw new MetaExchangeError(
          'token_exchange_failed',
          'Resposta Meta sem access_token',
        )
      }

      // IDs vêm do evento WA_EMBEDDED_SIGNUP no cliente; validamos presença.
      const phoneNumberId = input.phoneNumberId.trim()
      const wabaId = input.wabaId.trim()
      if (!phoneNumberId || !wabaId) {
        throw new MetaExchangeError('missing_ids', 'phone_number_id e waba_id obrigatórios')
      }

      return {
        accessToken: body.access_token,
        tokenType: body.token_type ?? 'bearer',
        expiresIn: typeof body.expires_in === 'number' ? body.expires_in : null,
        phoneNumberId,
        wabaId,
        displayPhone: (input.displayPhone ?? phoneNumberId).trim(),
        displayName: input.displayName?.trim() || null,
      }
    },
    async subscribeWabaWebhooks(input) {
      const invalid = validateSubscribeInput(input)
      if (invalid) return invalid
      return liveGraphOnboardingPost(
        `https://graph.facebook.com/${version}/${encodeURIComponent(input.wabaId.trim())}/subscribed_apps`,
        input.accessToken,
        {
          override_callback_uri: input.overrideCallbackUri,
          verify_token: input.verifyToken,
        },
        'subscribe',
      )
    },
    async registerPhoneNumber(input) {
      const invalid = validateRegisterInput(input)
      if (invalid) return invalid
      return liveGraphOnboardingPost(
        `https://graph.facebook.com/${version}/${encodeURIComponent(input.phoneNumberId.trim())}/register`,
        input.accessToken,
        { messaging_product: 'whatsapp', pin: input.pin },
        'register',
      )
    },
    async markMessageRead(input) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10_000)
      try {
        const body: Record<string, unknown> = {
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: input.messageId,
        }
        // DEC-136: mesmo endpoint; indicador nativo até resposta ou ~25 s.
        if (input.typingIndicator) {
          body.typing_indicator = { type: 'text' }
        }
        const res = await fetch(
          `https://graph.facebook.com/${version}/${encodeURIComponent(input.phoneNumberId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${input.accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          },
        )
        if (!res.ok) {
          const meta = await readGraphErrorCodes(res)
          return { ok: false, errorCode: metaHttpErrorCode(res.status, meta) }
        }
        return { ok: true }
      } catch {
        return { ok: false, errorCode: 'meta_read_error' }
      } finally {
        clearTimeout(timer)
      }
    },
    async sendTextMessage(input) {
      return liveGraphSend(version, input.phoneNumberId, input.accessToken, {
        messaging_product: 'whatsapp',
        to: input.toWaId,
        type: 'text',
        text: { preview_url: false, body: input.body },
      })
    },
    async sendTemplateMessage(input) {
      return liveGraphSend(version, input.phoneNumberId, input.accessToken, {
        messaging_product: 'whatsapp',
        to: input.toWaId,
        type: 'template',
        template: {
          name: input.templateName,
          language: { code: input.language },
          components: templateComponents(input.bodyParams, input.quickReplyPayloads),
        },
      })
    },
    async sendInteractiveButtonsMessage(input) {
      return liveGraphSend(version, input.phoneNumberId, input.accessToken, {
        messaging_product: 'whatsapp',
        to: input.toWaId,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: input.body },
          action: {
            buttons: input.buttons.map((b) => ({
              type: 'reply',
              reply: { id: b.id, title: b.title },
            })),
          },
        },
      })
    },
    async sendInteractiveListMessage(input) {
      return liveGraphSend(version, input.phoneNumberId, input.accessToken, {
        messaging_product: 'whatsapp',
        to: input.toWaId,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: input.body },
          action: {
            button: input.button,
            sections: input.sections.map((sec) => ({
              ...(sec.title ? { title: sec.title } : {}),
              rows: sec.rows.map((r) => ({
                id: r.id,
                title: r.title,
                ...(r.description ? { description: r.description } : {}),
              })),
            })),
          },
        },
      })
    },
    async sendInteractiveCtaUrlMessage(input) {
      if (
        !input.displayText?.trim() ||
        input.displayText.trim().length > 20 ||
        !/^https:\/\//i.test(input.url ?? '')
      ) {
        return { outcome: 'failed', errorCode: 'meta_interactive_cta_url_invalid' }
      }
      return liveGraphSend(version, input.phoneNumberId, input.accessToken, {
        messaging_product: 'whatsapp',
        to: input.toWaId,
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          body: { text: input.body },
          action: {
            name: 'cta_url',
            parameters: { display_text: input.displayText.trim(), url: input.url },
          },
        },
      })
    },
    async sendInteractiveFlowMessage(input) {
      return liveGraphSend(version, input.phoneNumberId, input.accessToken, {
        messaging_product: 'whatsapp',
        to: input.toWaId,
        type: 'interactive',
        interactive: {
          type: 'flow',
          body: { text: input.body },
          action: {
            name: 'flow',
            parameters: {
              flow_message_version: input.flowMessageVersion ?? '3',
              flow_id: input.flowId,
              flow_cta: input.flowCta,
              flow_token: input.flowToken,
              flow_action: input.flowAction ?? 'data_exchange',
              mode: input.mode ?? 'published',
            },
          },
        },
      })
    },
  }
}

export function createMetaAdapter(env: MetaEnv): MetaAdapter {
  const mode = resolveMetaMode(env)
  return mode === 'live' ? createLiveMetaAdapter(env) : createSyntheticMetaAdapter()
}

/**
 * Adaptador para envio (fila clinic_outbox) e leitura de estado do painel.
 * Não exige META_CONFIG_ID; Embedded Signup continua fail-closed sem ele.
 */
export function createMetaSendAdapter(env: MetaEnv): MetaAdapter {
  const mode = resolveMetaSendMode(env)
  return mode === 'live' ? createLiveMetaAdapter(env) : createSyntheticMetaAdapter()
}

export class MetaExchangeError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'MetaExchangeError'
    this.code = code
  }
}

export const SYNTHETIC_CODES = {
  valid: SYNTH_OK,
  forged: SYNTH_FORGED,
  expired: SYNTH_EXPIRED,
} as const
