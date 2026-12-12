/**
 * Léxico de intenção no texto da cliente: pergunta de preço ou duração,
 * afirmação curta e pedido de vaga. Só classifica; não grava estado.
 * A polaridade de variantes (PR-D / #579) saiu com a DEC-202.
 */

/**
 * Pedido de preço / tabela (pesquisa legítima no funil — Paulo, 08/11/2026).
 * Inclui singular «valor» (não só «valores»), «tabela» e «quanto custa».
 * `valores?` em regex casa «valore(s)» e falhava em «Qual o valor?».
 */
export const CATALOG_PRICE_ASK =
  /\b(pre[cç]os?|custam?|valor(es)?|quanto|qnto|qto|or[cç]amento|tabela)\b/i

/** Pergunta de duração: «quanto tempo dura», «demora», «quantos minutos». */
export const CATALOG_DURATION_ASK = /\b(duram?|dura[cç][aã]o|demoram?|tempo|minutos)\b/i

/** Substantivos de preço (sem «quanto»). */
const CATALOG_PRICE_NOUN = /\b(pre[cç]os?|custam?|valor(es)?|or[cç]amento|tabela)\b/i

export type CatalogInfoAsk = { price: boolean; duration: boolean }

/**
 * Uma só leitura de «preço» e «duração» para todo o catálogo (DEC-221/222). «Quanto» sozinho é
 * preço; com pista de duração («quanto tempo dura») é só duração — antes «Quanto tempo dura a
 * depilação?» respondia a faixa de preços (matriz de catálogo, 05/12/2026).
 */
export function catalogInfoAsk(text: string): CatalogInfoAsk {
  const duration = CATALOG_DURATION_ASK.test(text)
  const price = CATALOG_PRICE_NOUN.test(text) || (!duration && CATALOG_PRICE_ASK.test(text))
  return { price, duration }
}

/** Pedido de preço/duração — não deve seleccionar variante (D4). */
export function isCatalogInfoAsk(text: string): boolean {
  const ask = catalogInfoAsk(text)
  return ask.price || ask.duration
}

/**
 * Afirmação curta de marcação após consulta de catálogo (ex. «Quero» / «Pode ser»).
 * Não inclui «não quero» (soft-decline / D3) nem pedido com zona/dia/hora.
 */
export function isShortBookingAffirm(text: string): boolean {
  return /^(sim|quero(?:\s+(?:marcar|agendar|sim))?|pode ser|pode marcar|pode agendar|pode|confirmo|ok|okay|beleza|blz|bora|fechado|combinado|isso|👍)[\s!.?]*$/iu.test(
    text.trim(),
  )
}

/**
 * Disponibilidade coloquial sem «pode ser» (afirmação curta / pending).
 * rsamp_62934e637e4ce0d8: «pode me atender esta tarde?».
 */
export const SCHEDULING_AVAILABILITY_CUE =
  /\b(?:pod(?:e|eria)(?:\s*[-–—])?(?:\s*me\s+)?atender|consegue(?:\s*me\s+)?encaixar|tem\s+hor[aá]rio)\b/i

/**
 * Intenção de marcação / vaga (inclui disponibilidade coloquial).
 * Não casa FAQ de expediente («atende no domingo?») — exige corte de agendamento.
 */
export const SCHEDULING_BOOKING_CUE =
  /\b(?:quero|queria(?:\s+(?:ver|marcar|agendar|fazer))\b|gostaria|marcar|agendar|hor[aá]rio|disponi|vaga|fazer|preciso|pode\s+ser)\b/i

export function hasSchedulingAvailabilityIntent(text: string): boolean {
  const body = text.trim()
  if (!body) return false
  return SCHEDULING_BOOKING_CUE.test(body) || SCHEDULING_AVAILABILITY_CUE.test(body)
}
