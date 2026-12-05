/**
 * Fixture HTTP sintética no formato da Payments API do Mercado Pago — CI sem conta real.
 * Injectável via `fetchImpl` no MercadoPagoPixAdapter. Não prova o comportamento do
 * provedor: só o formato que a documentação descreve.
 */

import {
  MERCADOPAGO_MAX_EXPIRES_SECONDS,
  MERCADOPAGO_MIN_EXPIRES_SECONDS,
} from './map'
import { signMercadoPagoWebhook } from './webhook'

type StoredRefund = {
  id: number
  payment_id: number
  amount: number
  status: 'approved' | 'in_process' | 'rejected'
  date_created: string
}

type StoredPayment = {
  id: number
  status: 'pending' | 'approved' | 'cancelled' | 'refunded'
  status_detail: string
  transaction_amount: number
  external_reference: string
  date_created: string
  date_approved: string | null
  date_of_expiration: string
  date_last_updated: string
  metadata: Record<string, unknown>
  payer: { email?: string }
  notification_url?: string
  point_of_interaction: { transaction_data: { qr_code: string } }
  refunds: StoredRefund[]
  accessToken: string
}

export type MercadoPagoSandboxOptions = {
  validAccessTokens?: Set<string>
  webhookSecret?: string
  now?: () => Date
  /** Estado devolvido pelos estornos novos. */
  refundStatus?: StoredRefund['status']
}

export type MercadoPagoWebhookEnvelope = {
  body: string
  headers: Record<string, string>
}

export type MercadoPagoSandboxFixture = {
  baseUrl: string
  webhookSecret: string
  fetchImpl: typeof fetch
  revokeAccessToken(token: string): void
  addValidAccessToken(token: string): void
  getPayment(id: string): StoredPayment | undefined
  /** Quantas cobranças existem (para provar idempotência). */
  paymentCount(): number
  simulatePayment(id: string): Promise<MercadoPagoWebhookEnvelope>
  simulateExpiration(id: string): Promise<MercadoPagoWebhookEnvelope>
  /** Aviso assinado para um pagamento, sem mudar o estado. */
  notify(id: string): Promise<MercadoPagoWebhookEnvelope>
}

export function createMercadoPagoSandboxFixture(
  options: MercadoPagoSandboxOptions = {},
): MercadoPagoSandboxFixture {
  const validTokens =
    options.validAccessTokens ?? new Set<string>(['synth_mp_token_valid'])
  const webhookSecret = options.webhookSecret ?? 'synth_mp_webhook_secret'
  const now = options.now ?? (() => new Date())
  const baseUrl = 'https://api.mercadopago-sandbox.test'
  const payments = new Map<string, StoredPayment>()
  const byIdempotency = new Map<string, StoredPayment>()
  let nextPaymentId = 9_000_000_001
  let nextRefundId = 7_000_000_001
  let nextRequest = 1

  function json(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  function tokenOf(req: Request): string | null {
    const auth = req.headers.get('Authorization') ?? ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
    return validTokens.has(token) ? token : null
  }

  function publicView(p: StoredPayment): Omit<StoredPayment, 'accessToken'> {
    const rest: Partial<StoredPayment> = { ...p }
    delete rest.accessToken
    return rest as Omit<StoredPayment, 'accessToken'>
  }

  async function notify(id: string): Promise<MercadoPagoWebhookEnvelope> {
    const requestId = `req-${nextRequest++}`
    const ts = String(now().getTime())
    const body = JSON.stringify({
      action: 'payment.updated',
      type: 'payment',
      data: { id },
      date_created: now().toISOString(),
    })
    return {
      body,
      headers: {
        'x-request-id': requestId,
        'x-signature': await signMercadoPagoWebhook({
          secret: webhookSecret,
          requestId,
          dataId: id,
          ts,
        }),
      },
    }
  }

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init)
    const url = new URL(req.url)
    const token = tokenOf(req)
    if (!token) return json({ message: 'invalid access token' }, 401)

    const path = url.pathname
    if (req.method === 'GET' && path === '/users/me') {
      return json({ id: 123456 })
    }

    if (req.method === 'POST' && path === '/v1/payments') {
      const idem = req.headers.get('X-Idempotency-Key')
      if (!idem) return json({ message: 'X-Idempotency-Key required' }, 400)
      const replay = byIdempotency.get(`${token}:${idem}`)
      if (replay) return json(publicView(replay), 201)

      const body = (await req.json()) as {
        transaction_amount?: number
        payment_method_id?: string
        external_reference?: string
        date_of_expiration?: string
        payer?: { email?: string }
        metadata?: Record<string, unknown>
        notification_url?: string
      }
      if (body.payment_method_id !== 'pix') return json({ message: 'pix only' }, 400)
      if (!body.payer?.email) return json({ message: 'payer.email required' }, 400)
      if (!body.transaction_amount || body.transaction_amount <= 0) {
        return json({ message: 'invalid transaction_amount' }, 400)
      }
      const expires = Date.parse(body.date_of_expiration ?? '')
      const seconds = (expires - now().getTime()) / 1000
      if (
        Number.isNaN(expires) ||
        seconds < MERCADOPAGO_MIN_EXPIRES_SECONDS ||
        seconds > MERCADOPAGO_MAX_EXPIRES_SECONDS
      ) {
        return json({ message: 'invalid date_of_expiration' }, 400)
      }
      const id = nextPaymentId++
      const created = now().toISOString()
      const payment: StoredPayment = {
        id,
        status: 'pending',
        status_detail: 'pending_waiting_transfer',
        transaction_amount: body.transaction_amount,
        external_reference: body.external_reference ?? '',
        date_created: created,
        date_approved: null,
        date_of_expiration: new Date(expires).toISOString(),
        date_last_updated: created,
        metadata: body.metadata ?? {},
        payer: body.payer,
        notification_url: body.notification_url,
        point_of_interaction: {
          transaction_data: { qr_code: `00020126SANDBOXMP${id}` },
        },
        refunds: [],
        accessToken: token,
      }
      payments.set(String(id), payment)
      byIdempotency.set(`${token}:${idem}`, payment)
      return json(publicView(payment), 201)
    }

    const refundMatch = path.match(/^\/v1\/payments\/([^/]+)\/refunds(?:\/([^/]+))?$/)
    const paymentMatch = path.match(/^\/v1\/payments\/([^/]+)$/)
    const payment = payments.get((refundMatch ?? paymentMatch)?.[1] ?? '')
    // Pagamento de outra conta responde como inexistente.
    if (!payment || payment.accessToken !== token) {
      return json({ message: 'not found' }, 404)
    }

    if (paymentMatch && req.method === 'GET') return json(publicView(payment))

    if (paymentMatch && req.method === 'PUT') {
      const body = (await req.json()) as { status?: string }
      if (body.status !== 'cancelled' || payment.status !== 'pending') {
        return json({ message: 'payment cannot be cancelled' }, 400)
      }
      payment.status = 'cancelled'
      payment.status_detail = 'by_collector'
      payment.date_last_updated = now().toISOString()
      return json(publicView(payment))
    }

    if (refundMatch && req.method === 'POST') {
      if (payment.status !== 'approved') {
        return json({ message: 'payment not refundable' }, 400)
      }
      const body = (await req.json()) as { amount?: number }
      const refund: StoredRefund = {
        id: nextRefundId++,
        payment_id: payment.id,
        amount: body.amount ?? payment.transaction_amount,
        status: options.refundStatus ?? 'approved',
        date_created: now().toISOString(),
      }
      payment.refunds.push(refund)
      if (refund.status === 'approved') {
        payment.status = 'refunded'
        payment.status_detail = 'refunded'
        payment.date_last_updated = refund.date_created
      }
      return json(refund, 201)
    }

    if (refundMatch && req.method === 'GET' && refundMatch[2]) {
      const refund = payment.refunds.find((r) => String(r.id) === refundMatch[2])
      return refund ? json(refund) : json({ message: 'not found' }, 404)
    }

    return json({ message: 'not found' }, 404)
  }) as typeof fetch

  return {
    baseUrl,
    webhookSecret,
    fetchImpl,
    revokeAccessToken: (token) => void validTokens.delete(token),
    addValidAccessToken: (token) => void validTokens.add(token),
    getPayment: (id) => payments.get(id),
    paymentCount: () => payments.size,
    notify,
    async simulatePayment(id) {
      const payment = payments.get(id)
      if (!payment) throw new Error(`pagamento ${id} não existe na fixture`)
      const at = now().toISOString()
      payment.status = 'approved'
      payment.status_detail = 'accredited'
      payment.date_approved = at
      payment.date_last_updated = at
      return notify(id)
    },
    async simulateExpiration(id) {
      const payment = payments.get(id)
      if (!payment) throw new Error(`pagamento ${id} não existe na fixture`)
      payment.status = 'cancelled'
      payment.status_detail = 'expired'
      payment.date_last_updated = now().toISOString()
      return notify(id)
    },
  }
}
