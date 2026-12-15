/**
 * Porta do canal (ADR-0024, fase F1; DEC-335, Paulo 15/12/2026).
 *
 * O domínio da clínica grava no outbox o que quer enviar; um adaptador por canal
 * executa-o e devolve um resultado sem vocabulário do provedor. Este ficheiro é
 * o contrato dos dois lados. Nada aqui conhece um provedor.
 *
 * O que a F1 cobre: o envio, o recibo de leitura, o indicador de digitação,
 * os estados de entrega e o código de erro do provedor. Intenção de saída e
 * capacidades entram na F2; `podeFalar` na F3; o endereço do contato na F4.
 * Até a F2, o payload de `channel.send` continua com a forma de hoje.
 */

/** Tipos do outbox que um adaptador executa. */
export const CHANNEL_SEND_TYPE = 'channel.send'
export const CHANNEL_MARK_READ_TYPE = 'channel.mark_read'
export const CHANNEL_TYPING_INDICATOR_TYPE = 'channel.typing_indicator'

/** Estado de entrega normalizado. `accepted` = o provedor aceitou a mensagem. */
export const CHANNEL_DELIVERY_STATES = ['accepted', 'delivered', 'read', 'failed'] as const
export type ChannelDeliveryState = (typeof CHANNEL_DELIVERY_STATES)[number]

/**
 * Lê um estado de entrega vindo de um adaptador ou guardado num evento antigo.
 * `sent` é a palavra que os eventos guardados antes da F1 têm para `accepted`;
 * outro valor (estado que o domínio não acompanha) devolve `null`.
 */
export function parseChannelDeliveryState(value: string): ChannelDeliveryState | null {
  const s = value.trim().toLowerCase()
  if (s === 'accepted' || s === 'sent') return 'accepted'
  if (s === 'delivered' || s === 'read' || s === 'failed') return s
  return null
}

/** Código numérico de erro do provedor, ou `null` se faltar ou não for inteiro positivo. */
export function readProviderErrorCode(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

/** Um pedido do outbox, tal como o adaptador o recebe. */
export type ChannelOutboxRequest = {
  tenantId: string
  eventId: string
  payload: Readonly<Record<string, unknown>>
}

/** Recusa certa que o provedor pede para tentar mais tarde (DEC-302): tentar de novo não duplica. */
export type ChannelRetryableRefusal = { reason: string }

/** Resultado de um envio, sem vocabulário do provedor. */
export type ChannelSendOutcome =
  | { outcome: 'succeeded'; providerRef: string }
  | {
      outcome: 'failed'
      errorCode: string
      /** Código numérico do provedor, guardado para o painel (DEC-332 (vii)). */
      providerErrorCode: number | null
      retryable: ChannelRetryableRefusal | null
    }
  | { outcome: 'uncertain'; errorCode: string }

export interface ChannelAdapter {
  /** Nome curto do canal, para logs. */
  readonly name: string
  /** O payload tem o mínimo para tentar o envio? Se não, o despacho regista e não envia. */
  canAttempt(payload: Readonly<Record<string, unknown>>): boolean
  /**
   * Envia uma vez. Só lança quando o provedor não chegou a ser chamado
   * (por exemplo, credenciais ilegíveis): o despacho liberta o envio para outra tentativa.
   * Depois de chamar o provedor nunca lança: um erro dele é `uncertain`.
   */
  send(request: ChannelOutboxRequest): Promise<ChannelSendOutcome>
  /** Recibo de leitura ou indicador de digitação. Best-effort: nunca lança. */
  markRead(request: ChannelOutboxRequest, opts: { typingIndicator: boolean }): Promise<void>
}
