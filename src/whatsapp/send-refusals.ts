/**
 * Recusas temporárias da Meta no envio (DEC-302).
 *
 * Uma recusa com código da Graph é certa: a Meta não aceitou a mensagem, por
 * isso tentar de novo nunca duplica um envio. Só os códigos desta tabela voltam
 * a ser tentados; todos os outros continuam a acabar em «Não enviada». Um
 * resultado incerto (timeout, rede, sem wamid) nunca entra aqui.
 *
 * Hoje a tabela tem só o 131056 (decisão do Paulo, 13/12/2026). Os outros
 * códigos que a Meta descreve como temporários continuam Em aberto
 * (docs/implementation/f3-whatsapp-send.md) e só entram com nova decisão.
 */
import type { MetaSendResult } from './meta'

export type TemporarySendRefusal = {
  metaCode: number
  /** Motivo curto para logs. */
  reason: 'pair_rate_limit'
}

const TEMPORARY_SEND_REFUSALS: ReadonlyMap<number, TemporarySendRefusal> = new Map([
  // Muitas mensagens do mesmo número para a mesma pessoa em pouco tempo
  // (1 a cada 6 s, rajadas até 45). A Meta pede esperar 4^X segundos.
  [131056, { metaCode: 131056, reason: 'pair_rate_limit' }],
])

/** A recusa temporária deste resultado, ou `null` (sucesso, incerto ou falha definitiva). */
export function temporarySendRefusalOf(result: MetaSendResult): TemporarySendRefusal | null {
  if (result.outcome !== 'failed') return null
  const code = result.metaCode
  if (typeof code !== 'number') return null
  return TEMPORARY_SEND_REFUSALS.get(code) ?? null
}

/** Códigos na tabela (para testes e documentação). */
export function temporarySendRefusalCodes(): number[] {
  return [...TEMPORARY_SEND_REFUSALS.keys()]
}
