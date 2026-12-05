import type { ChargeStatus, RefundStatus, WebhookEventType } from '../types'

/** Prazo mínimo e máximo de um Pix no Mercado Pago (documentação lida em 05/12/2026). */
export const MERCADOPAGO_MIN_EXPIRES_SECONDS = 30 * 60
export const MERCADOPAGO_MAX_EXPIRES_SECONDS = 30 * 24 * 60 * 60
/**
 * Folga somada ao vencimento enviado quando o prazo pedido é o mínimo: sem ela,
 * «agora + 30 min» chega ao provedor já abaixo dos 30 min e é recusado. O prazo
 * que vale para a cliente continua a ser o do Tredane (cobrança expirada no domínio).
 */
export const MERCADOPAGO_EXPIRY_MARGIN_SECONDS = 60

/** Chaves de `metadata` (o Mercado Pago devolve-as em snake_case). */
export const MERCADOPAGO_METADATA_TENANT = 'tredane_tenant_id'
export const MERCADOPAGO_METADATA_ACCOUNT = 'tredane_account_id'

/** Status do pagamento Mercado Pago → domínio Tredane. */
export function mapMercadoPagoChargeStatus(
  status: string,
  statusDetail?: string,
): ChargeStatus {
  switch (status.toLowerCase()) {
    case 'approved':
    case 'refunded':
    case 'charged_back':
      // Devolvido continua «pago» na cobrança; o estorno tem estado próprio.
      return 'paid'
    case 'cancelled':
    case 'rejected':
      return statusDetail?.toLowerCase() === 'expired' ? 'expired' : 'cancelled'
    default:
      return 'awaiting_payment'
  }
}

export function mapMercadoPagoRefundStatus(status: string): RefundStatus {
  switch (status.toLowerCase()) {
    case 'approved':
      return 'succeeded'
    case 'rejected':
    case 'cancelled':
      return 'failed'
    default:
      return 'requested'
  }
}

/** O aviso só traz o id; o tipo do evento sai do estado consultado do pagamento. */
export function mapMercadoPagoPaymentEvent(
  status: string,
  statusDetail?: string,
): WebhookEventType | null {
  switch (status.toLowerCase()) {
    case 'approved':
      return 'charge.paid'
    case 'refunded':
      return 'refund.updated'
    case 'cancelled':
    case 'rejected':
      return statusDetail?.toLowerCase() === 'expired'
        ? 'charge.expired'
        : 'charge.cancelled'
    default:
      return null
  }
}

export function reaisToCents(amount: number): number {
  return Math.round(amount * 100)
}

export function centsToReais(cents: number): number {
  return cents / 100
}

/** `yyyy-MM-ddTHH:mm:ss.SSS+00:00` — formato pedido em `date_of_expiration`. */
export function formatMercadoPagoDate(date: Date): string {
  return date.toISOString().replace('Z', '+00:00')
}
