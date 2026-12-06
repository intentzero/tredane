/**
 * Adaptador texto → polaridade de variantes (PR-D / #579).
 * Não grava o quadro: só classifica menções para o actualizador.
 *
 * D3: «não quero pernas, só axila» — a zona na negação não reentra.
 * Exclusão contígua: «sem orelha», «sem a orelha», «tirar orelha» (staging 08/11/2026).
 * compare / mention_only ficam diferidos.
 */
import { findTermHits, foldText } from '../catalog/lexicon'
import type { ServiceZoneRow } from '../config/types'

/** Polaridade de pedido («não quero X»). */
const NEGATION_CUE =
  /\bn[aã]o\s+(?:quero|preciso|gostaria|aceito)(?:\s+mais)?\b/iu

/**
 * «sem a orelha» / «tirar orelha» — só imediatamente antes da zona.
 * Evita FP: «sem pressa», «quero tirar uma dúvida».
 */
const EXCLUDE_BEFORE_ZONE =
  /\b(?:sem|tirar?|tira|remover?|remove)\s+(?:[ao]s?\s+)?$/iu

const SOLO_CUE = /\b(?:s[oó]|apenas)\b/iu

export type VariantPolarity = {
  /** Zona citada sob polaridade negativa («não quero pernas», «sem orelha»). */
  negatedIds: string[]
  /** Zona citada positivamente («só axila», ou sem cue de negação). */
  positiveIds: string[]
  /** Frase tem «só» / «apenas» — o positivo substitui o conjunto. */
  solo: boolean
  /** Há cue de negação / exclusão com efeito no conjunto. */
  hasNegation: boolean
}

const fold = foldText

/** Índices no texto dobrado onde o nome da zona casa (palavra). */
function findZoneSpans(
  folded: string,
  zone: ServiceZoneRow,
): Array<{ start: number; end: number }> {
  // Léxico único, com a regra das zonas: palavras exactas, sem plural nem erro de escrita.
  return findTermHits(folded, zone.name, { typos: false, stem: false }).map(({ start, end }) => ({ start, end }))
}

/**
 * Classifica por segmento (vírgula / ponto-e-vírgula).
 * «não quero só X» (só sob a negação) → negated, não solo.
 */
function segmentPolarity(segment: string): 'negated' | 'solo' | 'plain' {
  const soloIdx = segment.search(SOLO_CUE)
  const negIdx = segment.search(NEGATION_CUE)
  if (negIdx >= 0 && (soloIdx < 0 || soloIdx > negIdx)) return 'negated'
  if (soloIdx >= 0) return 'solo'
  return 'plain'
}

/** Prefixo imediato à zona: «sem a », «tirar », «não quero ». */
function isNegatedByPrefix(before: string): boolean {
  return EXCLUDE_BEFORE_ZONE.test(before) || NEGATION_CUE.test(before)
}

/**
 * Classifica menções de variante no turno: negadas vs positivas.
 * Zonas homónimas no âmbito já filtrado (linha) — o caller passa o pool correcto.
 */
export function classifyVariantPolarity(
  text: string,
  zones: readonly ServiceZoneRow[],
): VariantPolarity {
  const active = zones.filter((z) => z.active && z.name.trim().length >= 2)
  const folded = fold(text)
  const cueNegation = NEGATION_CUE.test(folded)
  const solo = SOLO_CUE.test(folded)
  const negated = new Set<string>()
  const positive = new Set<string>()

  // Partir em cláusulas: «não quero pernas» | «só axila».
  const segments = folded.split(/\s*[,;]+\s*/).filter(Boolean)
  const ordered = [...active].sort(
    (a, b) => fold(b.name).length - fold(a.name).length,
  )

  for (const segment of segments) {
    const pol = segmentPolarity(segment)
    const claimed = new Array<boolean>(segment.length).fill(false)
    for (const zone of ordered) {
      for (const span of findZoneSpans(segment, zone)) {
        let overlap = false
        for (let i = span.start; i < span.end; i++) {
          if (claimed[i]) {
            overlap = true
            break
          }
        }
        if (overlap) continue
        for (let i = span.start; i < span.end; i++) claimed[i] = true
        const before = segment.slice(0, span.start)
        if (pol === 'negated' || isNegatedByPrefix(before)) negated.add(zone.id)
        else if (pol === 'solo' || pol === 'plain') positive.add(zone.id)
      }
    }
  }

  // Sem vírgula: «não quero pernas só axila» — «só» após negação e após a
  // zona negada marca o positivo; «não quero só X» mantém X negado.
  // «sem orelha» / «tirar orelha» já saem do 1.º passe (prefixo contíguo).
  if (segments.length <= 1 && (cueNegation || solo)) {
    negated.clear()
    positive.clear()
    const claimed = new Array<boolean>(folded.length).fill(false)
    const negAt = folded.search(NEGATION_CUE)
    for (const zone of ordered) {
      for (const span of findZoneSpans(folded, zone)) {
        let overlap = false
        for (let i = span.start; i < span.end; i++) {
          if (claimed[i]) {
            overlap = true
            break
          }
        }
        if (overlap) continue
        for (let i = span.start; i < span.end; i++) claimed[i] = true
        const before = folded.slice(Math.max(0, span.start - 48), span.start)
        const soloAt = before.search(SOLO_CUE)
        const negInBefore = before.search(NEGATION_CUE)
        if (EXCLUDE_BEFORE_ZONE.test(before)) {
          negated.add(zone.id)
          continue
        }
        // «só Y» depois da negação e sem a própria negação colada a Y → positivo.
        if (soloAt >= 0 && (negInBefore < 0 || soloAt > negInBefore) && negAt >= 0 && span.start > negAt) {
          // Se o «só» está imediatamente sob «não quero só» (sem zona entre neg e só),
          // a zona continua negada.
          const between = folded.slice(negAt, span.start)
          if (/n[aã]o\s+(?:quero|preciso|gostaria|aceito)(?:\s+mais)?\s+(?:so|apenas)\s*$/i.test(between.trimEnd())) {
            negated.add(zone.id)
          } else {
            positive.add(zone.id)
          }
        } else if (NEGATION_CUE.test(before)) {
          negated.add(zone.id)
        } else {
          positive.add(zone.id)
        }
      }
    }
  }

  return {
    negatedIds: [...negated],
    positiveIds: [...positive],
    solo,
    hasNegation: cueNegation || negated.size > 0,
  }
}

/**
 * Conjunto efectivo após polaridade (D3).
 * - Com «só»/«apenas» e positivos → só os positivos.
 * - Com negação → prior − negados, depois une positivos (se houver).
 * - Sem polaridade **ou sem zona casada** → null (parser habitual / leftover).
 */
export function resolvePolarityVariantIds(
  polarity: VariantPolarity,
  priorIds: readonly string[] | null,
): string[] | null {
  if (!polarity.hasNegation && !polarity.solo) return null
  // Cue sem zona («só amanhã», «quero tirar uma dúvida») → não engolir o turno.
  if (polarity.negatedIds.length === 0 && polarity.positiveIds.length === 0) {
    return null
  }
  if (polarity.solo && polarity.positiveIds.length > 0 && !polarity.hasNegation) {
    return [...polarity.positiveIds]
  }
  if (polarity.solo && polarity.positiveIds.length > 0 && polarity.hasNegation) {
    // «não quero X, só Y» — o solo dos positivos vence o conjunto.
    return [...polarity.positiveIds]
  }
  const prior = priorIds?.length ? [...priorIds] : []
  const next = prior.filter((id) => !polarity.negatedIds.includes(id))
  if (polarity.positiveIds.length > 0) {
    const seen = new Set(next)
    for (const id of polarity.positiveIds) {
      if (!seen.has(id)) {
        next.push(id)
        seen.add(id)
      }
    }
  }
  if (
    next.length === 0 &&
    polarity.negatedIds.length > 0 &&
    polarity.positiveIds.length === 0
  ) {
    return []
  }
  return next
}

/**
 * Pedido de preço / tabela (pesquisa legítima no funil — Paulo, 08/11/2026).
 * Inclui singular «valor» (não só «valores»), «tabela» e «quanto custa».
 * `valores?` em regex casa «valore(s)» e falhava em «Qual o valor?».
 */
export const CATALOG_PRICE_ASK =
  /\b(pre[cç]os?|custam?|valor(es)?|quanto|qnto|qto|or[cç]amento|tabela)\b/i

/** Cartão, parcelamento e formas de pagamento fora do catálogo de preços. */
export const PAYMENT_METHOD_ASK =
  /\b(cart[aã]o|credito|cr[eé]dito|debito|d[eé]bito|parcel\w*|boleto|forma(s)?\s+de\s+pagamento|aceita(m)?\s+cart)\b/i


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

/** A cliente pergunta o preço (não só a duração). */
export function asksCatalogPrice(text: string): boolean {
  return catalogInfoAsk(text).price
}

/** Pedido de preço/duração — não deve seleccionar variante (D4). */
export function isCatalogInfoAsk(text: string): boolean {
  const ask = catalogInfoAsk(text)
  return ask.price || ask.duration
}

/** Cliente ainda não quer escolher horário (baseline P21, 16/11/2026). */
export function clientDefersBookingChoice(text: string): boolean {
  const folded = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
  return /\bantes\s+de\s+(marcar|agendar|fechar|confirmar)\b/.test(folded)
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
