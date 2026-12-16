/**
 * O laboratório como adaptador do canal (ADR-0024 F1; DEC-186).
 *
 * Executa o mesmo contrato que o adaptador WhatsApp, sem sair para a Meta: todo
 * envio é aceite com uma referência `lab.<evento>`. Só corre na clínica demo
 * em staging, pelas guardas do laboratório; o despacho da fila nunca envia pela
 * clínica demo.
 */
import type { ChannelAdapter, ChannelSendOutcome } from '../clinic/channel/port'

export const labChannelAdapter: ChannelAdapter = {
  name: 'lab',
  canAttempt(payload) {
    return typeof payload.outboundId === 'string' && payload.outboundId.length > 0
  },
  async send(request): Promise<ChannelSendOutcome> {
    return { outcome: 'succeeded', providerRef: `lab.${request.eventId}` }
  },
  async markRead() {
    /* o laboratório não tem recibo de leitura */
  },
}

/** Um envio do laboratório já executado pelo adaptador, pronto a gravar no DO. */
export type LabSettledSend = {
  outboxEventId: string
  idempotencyKey: string
  outboundId: string
  result: ChannelSendOutcome
}

/** O pedido de `applyOutboundSendResult` para um envio do laboratório. */
export function labApplyInput(row: LabSettledSend) {
  const r = row.result
  return {
    outboundId: row.outboundId,
    outboxEventId: row.outboxEventId,
    idempotencyKey: row.idempotencyKey,
    outcome: r.outcome,
    providerMessageId: r.outcome === 'succeeded' ? r.providerRef : null,
    errorCode: r.outcome === 'succeeded' ? null : r.errorCode,
    providerErrorCode: r.outcome === 'failed' ? r.providerErrorCode : null,
  }
}
