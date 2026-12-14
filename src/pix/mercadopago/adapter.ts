/**
 * Adaptador Mercado Pago (DEC-233 / ADR-0014) — Payments API com `payment_method_id: pix`.
 * HTTP `fetch` apenas, sem SDK. A credencial é o access token OAuth da clínica
 * (nunca o do Tredane); obter e renovar esse token fica fora deste adaptador.
 *
 * Só exercitado contra a fixture (`sandbox.ts`): sem conta de teste real ainda.
 * Dinheiro real exige GATE-08.
 */

import type { PixProviderAdapter } from '../contract'
import type {
  CreateChargeInput,
  PixCharge,
  PixProviderError,
  PixProviderErrorCode,
  PixRefund,
  PixResult,
  RawWebhookEnvelope,
  RequestRefundInput,
  ValidatedWebhookEvent,
} from '../types'
import {
  centsToReais,
  formatMercadoPagoDate,
  mapMercadoPagoChargeStatus,
  mapMercadoPagoPaymentEvent,
  mapMercadoPagoRefundStatus,
  MERCADOPAGO_EXPIRY_MARGIN_SECONDS,
  MERCADOPAGO_MAX_EXPIRES_SECONDS,
  MERCADOPAGO_METADATA_ACCOUNT,
  MERCADOPAGO_METADATA_TENANT,
  MERCADOPAGO_MIN_EXPIRES_SECONDS,
  reaisToCents,
} from './map'
import { verifyMercadoPagoWebhookSignature } from './webhook'
import { defaultFetch } from '../../worker/default-fetch'

export const MERCADOPAGO_PROVIDER_ID = 'mercadopago'

export const MERCADOPAGO_BASE_URL = 'https://api.mercadopago.com'

export type MercadoPagoPixAdapterOptions = {
  /** Access token OAuth da conta Mercado Pago da clínica. */
  accessToken: string
  tenantId: string
  accountId: string
  /** Segredo de webhook da aplicação do Tredane no Mercado Pago. */
  webhookSecret: string
  /**
   * E-mail enviado em `payer.email`, que a API pede em pagamentos Pix.
   * É um e-mail fixo da clínica, guardado na conexão — nunca o da cliente (DEC-233).
   */
  payerEmail: string
  /** URL pública que recebe os avisos deste pagamento. */
  notificationUrl?: string
  baseUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
  now?: () => Date
}

type MercadoPagoPaymentJson = {
  id?: number | string
  status?: string
  status_detail?: string
  transaction_amount?: number
  external_reference?: string
  date_created?: string
  date_approved?: string | null
  date_of_expiration?: string
  date_last_updated?: string
  metadata?: Record<string, unknown>
  point_of_interaction?: { transaction_data?: { qr_code?: string } }
  refunds?: MercadoPagoRefundJson[]
}

type MercadoPagoRefundJson = {
  id?: number | string
  payment_id?: number | string
  amount?: number
  status?: string
  date_created?: string
}

function err(
  code: PixProviderErrorCode,
  message: string,
  extra?: Pick<PixProviderError, 'uncertain' | 'retryable'>,
): PixProviderError {
  return { ok: false, code, message, ...extra }
}

function ok<T>(value: T): PixResult<T> {
  return { ok: true, value }
}

function header(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value
  }
  return undefined
}

function metaString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = metadata?.[key]
  return typeof value === 'string' ? value : undefined
}

/** `providerRefundId` = `<paymentId>:<refundId>` — a consulta de estorno exige os dois. */
function refundRef(paymentId: string, refundId: string): string {
  return `${paymentId}:${refundId}`
}

export class MercadoPagoPixAdapter implements PixProviderAdapter {
  readonly providerId = MERCADOPAGO_PROVIDER_ID

  private readonly accessToken: string
  private readonly tenantId: string
  private readonly accountId: string
  private readonly webhookSecret: string
  private readonly payerEmail: string
  private readonly notificationUrl?: string
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs?: number
  private readonly now: () => Date
  private readonly processedEventIds = new Set<string>()

  constructor(options: MercadoPagoPixAdapterOptions) {
    this.accessToken = options.accessToken
    this.tenantId = options.tenantId
    this.accountId = options.accountId
    this.webhookSecret = options.webhookSecret
    this.payerEmail = options.payerEmail
    this.notificationUrl = options.notificationUrl
    this.baseUrl = (options.baseUrl ?? MERCADOPAGO_BASE_URL).replace(/\/$/, '')
    this.fetchImpl = options.fetchImpl ?? defaultFetch
    this.timeoutMs = options.timeoutMs
    this.now = options.now ?? (() => new Date())
  }

  /** Valida o access token com uma chamada leve (dados da própria conta). */
  async verifyCredentials(): Promise<PixResult<{ ok: true; providerUserId: string }>> {
    const res = await this.request('GET', '/users/me')
    if (!res.ok) return res
    if (res.value.status === 401 || res.value.status === 403) {
      return err('invalid_signature', 'Access token rejeitado pelo Mercado Pago', {
        retryable: false,
      })
    }
    if (!res.value.ok) {
      return err('provider_unavailable', `Mercado Pago HTTP ${res.value.status}`, {
        retryable: res.value.status >= 500,
      })
    }
    const json = (await res.value.json()) as { id?: number | string }
    return ok({ ok: true, providerUserId: String(json.id ?? '') })
  }

  async createCharge(input: CreateChargeInput): Promise<PixResult<PixCharge>> {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      return err('invalid_state', 'amountCents deve ser inteiro positivo (centavos)')
    }
    if (
      input.expiresInSeconds < MERCADOPAGO_MIN_EXPIRES_SECONDS ||
      input.expiresInSeconds > MERCADOPAGO_MAX_EXPIRES_SECONDS
    ) {
      return err(
        'invalid_state',
        'Mercado Pago só aceita prazo de Pix entre 30 minutos e 30 dias',
      )
    }
    if (input.tenantId !== this.tenantId) {
      return err('tenant_mismatch', 'tenantId não corresponde ao adaptador')
    }
    if (input.accountId !== this.accountId) {
      return err('account_mismatch', 'accountId não corresponde ao adaptador')
    }

    const providerSeconds =
      input.expiresInSeconds < MERCADOPAGO_MIN_EXPIRES_SECONDS + MERCADOPAGO_EXPIRY_MARGIN_SECONDS
        ? input.expiresInSeconds + MERCADOPAGO_EXPIRY_MARGIN_SECONDS
        : input.expiresInSeconds
    const expiresAt = new Date(this.now().getTime() + providerSeconds * 1000)
    const body = {
      transaction_amount: centsToReais(input.amountCents),
      payment_method_id: 'pix',
      external_reference: input.externalReference,
      date_of_expiration: formatMercadoPagoDate(expiresAt),
      payer: { email: this.payerEmail },
      metadata: {
        [MERCADOPAGO_METADATA_TENANT]: input.tenantId,
        [MERCADOPAGO_METADATA_ACCOUNT]: input.accountId,
      },
      ...(this.notificationUrl ? { notification_url: this.notificationUrl } : {}),
    }

    const res = await this.request('POST', '/v1/payments', body, input.idempotencyKey)
    if (!res.ok) {
      // Sem resposta, a cobrança pode ter sido criada: reconciliar antes de repetir.
      return err(res.code === 'timeout' ? 'timeout' : 'uncertain', res.message, {
        uncertain: true,
        retryable: true,
      })
    }
    const failure = await this.failure(res.value, 'create charge', 'invalid_state')
    if (failure) return failure
    const json = (await res.value.json()) as MercadoPagoPaymentJson
    return ok(this.toPixCharge(json, input))
  }

  async getCharge(providerChargeId: string): Promise<PixResult<PixCharge>> {
    const payment = await this.fetchPayment(providerChargeId)
    if (!payment.ok) return payment
    return ok(this.toPixCharge(payment.value))
  }

  async cancelCharge(providerChargeId: string): Promise<PixResult<PixCharge>> {
    const res = await this.request(
      'PUT',
      `/v1/payments/${encodeURIComponent(providerChargeId)}`,
      { status: 'cancelled' },
    )
    if (!res.ok) return res
    if (res.value.status === 404) {
      return err('not_found', `Cobrança ${providerChargeId} não encontrada`)
    }
    if (res.value.status === 401 || res.value.status === 403) {
      return err('invalid_signature', 'Credencial Mercado Pago inválida ou revogada')
    }
    if (!res.value.ok) {
      // Pagamento já aprovado não cancela: devolve o estado real em vez de falhar.
      const current = await this.getCharge(providerChargeId)
      if (current.ok && current.value.status !== 'awaiting_payment') return current
      return err('invalid_state', `Mercado Pago cancel HTTP ${res.value.status}`, {
        retryable: res.value.status >= 500,
      })
    }
    const json = (await res.value.json()) as MercadoPagoPaymentJson
    const charge = this.toPixCharge(json)
    return ok({
      ...charge,
      cancelledAt:
        charge.status === 'cancelled'
          ? (charge.cancelledAt ?? this.now().toISOString())
          : charge.cancelledAt,
    })
  }

  /**
   * O aviso do Mercado Pago só traz o id do pagamento. Depois de conferir a
   * assinatura, o adaptador consulta o pagamento com o token da clínica e deriva
   * o evento do estado consultado — nunca do corpo recebido.
   */
  async validateWebhookEvent(
    envelope: RawWebhookEnvelope,
  ): Promise<PixResult<ValidatedWebhookEvent>> {
    const signatureHeader = header(envelope.headers, 'x-signature')
    const requestId = header(envelope.headers, 'x-request-id')
    if (!signatureHeader || !requestId) {
      return err('invalid_signature', 'Assinatura de webhook ausente')
    }

    let payload: { type?: string; data?: { id?: number | string } }
    try {
      payload = JSON.parse(envelope.body) as typeof payload
    } catch {
      return err('invalid_state', 'Corpo de webhook inválido')
    }
    const dataId = payload.data?.id
    if (dataId === undefined || dataId === null || dataId === '') {
      return err('not_found', 'Webhook sem pagamento')
    }
    const paymentId = String(dataId)

    const valid = await verifyMercadoPagoWebhookSignature({
      secret: this.webhookSecret,
      signatureHeader,
      requestId,
      dataId: paymentId,
    })
    if (!valid) return err('invalid_signature', 'Assinatura de webhook inválida')

    if (payload.type !== 'payment') {
      return err('invalid_state', `Evento Mercado Pago não suportado: ${payload.type}`)
    }

    const fetched = await this.fetchPayment(paymentId)
    if (!fetched.ok) return fetched
    const payment = fetched.value

    const type = mapMercadoPagoPaymentEvent(
      payment.status ?? '',
      payment.status_detail,
    )
    if (!type) {
      return err(
        'invalid_state',
        `Estado Mercado Pago sem evento: ${payment.status ?? 'desconhecido'}`,
      )
    }

    const tenantId = metaString(payment.metadata, MERCADOPAGO_METADATA_TENANT)
    const accountId = metaString(payment.metadata, MERCADOPAGO_METADATA_ACCOUNT)
    // Sem metadata não há prova de que o pagamento é desta clínica: recusa.
    if (tenantId !== this.tenantId) {
      return err('tenant_mismatch', 'Tenant do webhook não corresponde')
    }
    if (accountId !== this.accountId) {
      return err('account_mismatch', 'Conta do webhook não corresponde')
    }

    const amountCents = reaisToCents(payment.transaction_amount ?? 0)
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      return err('amount_mismatch', 'Valor do webhook inválido')
    }

    const eventId = `mercadopago:${paymentId}:${payment.status}:${payment.status_detail ?? ''}`
    if (this.processedEventIds.has(eventId)) {
      return err('duplicate_event', `Evento ${eventId} já processado`, {
        retryable: false,
      })
    }
    this.processedEventIds.add(eventId)

    const occurredAt =
      (type === 'charge.paid' ? payment.date_approved : undefined) ??
      payment.date_last_updated ??
      this.now().toISOString()

    const event: ValidatedWebhookEvent = {
      eventId,
      type,
      providerChargeId: paymentId,
      tenantId,
      accountId,
      amountCents,
      occurredAt,
      chargeStatus: mapMercadoPagoChargeStatus(
        payment.status ?? '',
        payment.status_detail,
      ),
    }

    const lastRefund = payment.refunds?.at(-1)
    if (type === 'refund.updated' && lastRefund) {
      event.refund = this.toPixRefund(lastRefund, paymentId, amountCents)
    }

    return ok(event)
  }

  async requestRefund(input: RequestRefundInput): Promise<PixResult<PixRefund>> {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      return err('invalid_state', 'amountCents deve ser inteiro positivo (centavos)')
    }
    if (input.tenantId !== this.tenantId) {
      return err('tenant_mismatch', 'Tenant do estorno não corresponde')
    }
    if (input.accountId !== this.accountId) {
      return err('account_mismatch', 'Conta do estorno não corresponde')
    }

    const res = await this.request(
      'POST',
      `/v1/payments/${encodeURIComponent(input.providerChargeId)}/refunds`,
      { amount: centsToReais(input.amountCents) },
      input.idempotencyKey,
      // Sem este cabeçalho, um estorno em contingência volta como erro 400.
      { 'X-Render-In-Process-Refunds': 'true' },
    )
    if (!res.ok) {
      return err(res.code === 'timeout' ? 'timeout' : 'refund_failed', res.message, {
        uncertain: res.code === 'timeout',
        retryable: true,
      })
    }
    if (res.value.status === 401 || res.value.status === 403) {
      return err('invalid_signature', 'Credencial Mercado Pago inválida ou revogada')
    }
    if (!res.value.ok) {
      return err('refund_failed', `Mercado Pago refund HTTP ${res.value.status}`, {
        retryable: res.value.status >= 500,
      })
    }
    const json = (await res.value.json()) as MercadoPagoRefundJson
    return ok(this.toPixRefund(json, input.providerChargeId, input.amountCents))
  }

  async getRefund(providerRefundId: string): Promise<PixResult<PixRefund>> {
    const [paymentId, refundId] = providerRefundId.split(':')
    if (!paymentId || !refundId) {
      return err('not_found', `Estorno ${providerRefundId} com referência inválida`)
    }
    const res = await this.request(
      'GET',
      `/v1/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
    )
    if (!res.ok) return res
    const failure = await this.failure(res.value, 'get refund', 'provider_unavailable')
    if (failure) return failure
    const json = (await res.value.json()) as MercadoPagoRefundJson
    return ok(this.toPixRefund(json, paymentId, 0))
  }

  private async fetchPayment(
    paymentId: string,
  ): Promise<PixResult<MercadoPagoPaymentJson>> {
    const res = await this.request(
      'GET',
      `/v1/payments/${encodeURIComponent(paymentId)}`,
    )
    if (!res.ok) return res
    const failure = await this.failure(res.value, 'get charge', 'provider_unavailable')
    if (failure) return failure
    return ok((await res.value.json()) as MercadoPagoPaymentJson)
  }

  private async failure(
    res: Response,
    action: string,
    clientErrorCode: PixProviderErrorCode,
  ): Promise<PixProviderError | null> {
    if (res.ok) return null
    if (res.status === 404) return err('not_found', `Mercado Pago ${action}: não encontrado`)
    if (res.status === 401 || res.status === 403) {
      return err('invalid_signature', 'Credencial Mercado Pago inválida ou revogada')
    }
    const text = await res.text().catch(() => '')
    return err(
      res.status >= 500 ? 'provider_unavailable' : clientErrorCode,
      `Mercado Pago ${action} HTTP ${res.status}: ${text.slice(0, 200)}`,
      { retryable: res.status >= 500 },
    )
  }

  private async request(
    method: string,
    path: string,
    body?: unknown,
    idempotencyKey?: string,
    extraHeaders?: Record<string, string>,
  ): Promise<PixResult<Response>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.accessToken}`,
      Accept: 'application/json',
      ...extraHeaders,
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (idempotencyKey) headers['X-Idempotency-Key'] = idempotencyKey

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const call = this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const res =
        this.timeoutMs && this.timeoutMs > 0
          ? await Promise.race([
              call,
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('timeout')), this.timeoutMs)
              }),
            ])
          : await call
      return ok(res)
    } catch (e) {
      if (e instanceof Error && e.message === 'timeout') {
        return err('timeout', `Timeout em ${method} ${path} no Mercado Pago`, {
          uncertain: true,
          retryable: true,
        })
      }
      return err('provider_unavailable', `Falha de rede em ${method} ${path} no Mercado Pago`, {
        retryable: true,
      })
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private toPixCharge(
    payment: MercadoPagoPaymentJson,
    input?: CreateChargeInput,
  ): PixCharge {
    const status = mapMercadoPagoChargeStatus(
      payment.status ?? 'pending',
      payment.status_detail,
    )
    const nowIso = this.now().toISOString()
    return {
      providerChargeId: String(payment.id ?? ''),
      tenantId:
        metaString(payment.metadata, MERCADOPAGO_METADATA_TENANT) ??
        input?.tenantId ??
        this.tenantId,
      accountId:
        metaString(payment.metadata, MERCADOPAGO_METADATA_ACCOUNT) ??
        input?.accountId ??
        this.accountId,
      amountCents:
        payment.transaction_amount !== undefined
          ? reaisToCents(payment.transaction_amount)
          : (input?.amountCents ?? 0),
      status,
      externalReference: payment.external_reference ?? input?.externalReference ?? '',
      pixCopyPaste: payment.point_of_interaction?.transaction_data?.qr_code ?? '',
      expiresAt: payment.date_of_expiration ?? nowIso,
      createdAt: payment.date_created ?? nowIso,
      paidAt: payment.date_approved ?? undefined,
      cancelledAt:
        status === 'cancelled' ? (payment.date_last_updated ?? nowIso) : undefined,
    }
  }

  private toPixRefund(
    refund: MercadoPagoRefundJson,
    paymentId: string,
    fallbackAmountCents: number,
  ): PixRefund {
    const at = refund.date_created ?? this.now().toISOString()
    return {
      providerRefundId: refundRef(paymentId, String(refund.id ?? '')),
      providerChargeId: paymentId,
      tenantId: this.tenantId,
      accountId: this.accountId,
      amountCents:
        refund.amount !== undefined ? reaisToCents(refund.amount) : fallbackAmountCents,
      status: mapMercadoPagoRefundStatus(refund.status ?? 'in_process'),
      createdAt: at,
      updatedAt: at,
    }
  }
}
