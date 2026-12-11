/**
 * Tabela de respostas de catálogo: pedido × sujeito → resposta (DEC-221/222).
 *
 * Antes, preço e duração eram respondidos por uma cadeia de `if` com indicadores
 * (`asksPrice`, `asksDuration`, `pendingPrice`, `pendingPriceEarly`…) espalhada em
 * `catalog-reply.ts`; cada combinação esquecida caía no modelo ou respondia outra coisa
 * («Quanto tempo dura a depilação?» → preços; «Qual serviço?» → «Massagem» → modelo, matriz de
 * catálogo 05/12/2026). Aqui o turno já chega reduzido a dois valores:
 *
 * - `CatalogAsk`: o que a cliente pediu (preço, duração ou os dois);
 * - `CatalogInfoSubject`: sobre o quê (nenhum serviço, vários, um simples, um com opções sem a
 *   linha F/M, um com opções, opções nomeadas).
 *
 * `CATALOG_INFO_TABLE` tem uma célula por par; o tipo obriga a que todas existam, e
 * `catalog-info-table.test.ts` percorre-as. Esta camada é pura: não lê nem grava estado. Quem a
 * chama (`catalog-reply.ts`) resolve o sujeito, grava o sujeito activo (DEC-223) e a pergunta
 * pendente que a resposta devolver.
 */
import { formatBRL } from '../../ai/prompt'
import { priceVisit } from '../catalog/combo'
import type { ServiceRow, ServiceZoneRow } from '../config/types'
import { comboLabel, comboPriceLine, combosTouching, combosWithin, usableCombos, type UsableCombo } from './catalog-combos'
import type { CatalogAsk, CatalogPendingExpects } from './catalog-pending-ask'
import { mixedAudienceReply } from './client-copy'
import { sayAct, serviceNameInProse } from './dialogue-acts'
import { audienceLineQuestion, variantKindForAsk, variantListQuestion } from './variant-line'

type Zone = Pick<ServiceZoneRow, 'id' | 'name' | 'durationMinutes' | 'priceCents' | 'audience'>

/*
 * Combos (DEC-080 (4)): toda resposta de PREÇO cujo sujeito é um serviço com opções diz também
 * os combos que valem hoje para essas opções, e a soma de opções escolhidas aplica o combo como
 * o servidor o aplicaria (`priceVisit`). Duração sozinha não fala de combos.
 * `catalog-info-table.test.ts` percorre todas as células de preço com um serviço com combo.
 */

export type CatalogInfoSubject =
  /** Nenhum serviço em jogo. `canAsk`: o texto nomeia o preço («preços», «valor»), não só «quanto». */
  | { kind: 'none'; canAsk: boolean; services: readonly ServiceRow[] }
  /** Vários serviços citados juntos («depilação a laser» → «— axilas» e «— pernas inteiras»). */
  | { kind: 'services'; services: readonly ServiceRow[] }
  /** Um serviço sem opções. */
  | { kind: 'simple'; service: ServiceRow }
  /** Serviço com opções F/M e a linha ainda por saber. */
  | { kind: 'variants_need_line'; service: ServiceRow; zones: readonly Zone[] }
  /** Serviço com opções, nenhuma escolhida (já filtradas pela linha, se a houver). */
  | { kind: 'variants'; service: ServiceRow; zones: readonly Zone[] }
  /** Opções nomeadas. `mixesAudiences`: o texto junta feminino e masculino na mesma visita. */
  | { kind: 'named_variants'; service: ServiceRow; zones: readonly Zone[]; mixesAudiences: boolean }

export type CatalogInfoSubjectKind = CatalogInfoSubject['kind']

export type CatalogInfoAnswer = {
  /** Texto à cliente; `null` = esta célula não responde (segue o fluxo normal). */
  text: string | null
  /** A resposta é uma pergunta: o turno seguinte responde-lhe (grava em `catalog_pending_asks`). */
  pending?: { expects: CatalogPendingExpects; serviceId: string | null }
  /** Soma de várias opções sem combo (ato `informar_preco_soma`): o handler oferece Marcar outro | Terminar. */
  total?: true
  /** Recusa (mistura de linhas): não é facto do serviço. */
  refusal?: true
  /** Só «a equipe confirma o valor»: nenhum preço nem duração na resposta. */
  unpriced?: true
  /** Mais de um preço na resposta (tabela, faixa, lista de serviços, combos). */
  several?: true
}

type Cell<K extends CatalogInfoSubjectKind> = (
  subject: Extract<CatalogInfoSubject, { kind: K }>,
  conversationId: string,
) => CatalogInfoAnswer

const ASKS: readonly CatalogAsk[] = ['price', 'duration', 'price_duration']
export const CATALOG_ASKS = ASKS

// ── Linhas e frases ────────────────────────────────────────────────────────────

function zonePriceText(zone: Pick<Zone, 'priceCents'>): string {
  return zone.priceCents == null ? 'a equipe confirma o valor' : formatBRL(zone.priceCents)
}

function variantPriceTableLine(zone: Zone): string {
  return `${zone.name} — ${zonePriceText(zone)} (${zone.durationMinutes} min)`
}

/** Nenhuma opção com preço: a resposta de preço é só «a equipe confirma o valor». */
function noPricedZone(zones: readonly Zone[]): boolean {
  return activeNamed(zones).every((zone) => zone.priceCents == null)
}

/** Preços distintos que a faixa mostra: 0, 1 (mínimo = máximo) ou 2. */
function rangePriceCount(zones: readonly Zone[], namedOnly = true): number {
  const cents = (namedOnly ? activeNamed(zones) : [...zones]).flatMap((zone) => (zone.priceCents == null ? [] : [zone.priceCents]))
  if (cents.length === 0) return 0
  return Math.min(...cents) === Math.max(...cents) ? 1 : 2
}

const severalIf = (count: number): { several?: true } => (count > 1 ? { several: true } : {})

function activeNamed(zones: readonly Zone[]): Zone[] {
  return zones.filter((zone) => zone.name.trim().length > 0)
}

/** «Para depilação:\nAxila — R$ 40,00 (15 min)…» — preço e duração de cada opção. */
export function replyVariantPriceTable(
  service: ServiceRow,
  zones: readonly Zone[],
  conversationId: string,
): string | null {
  const active = activeNamed(zones)
  if (active.length === 0) return null
  if (active.every((zone) => zone.priceCents == null)) {
    return sayAct('informar_preco_sem_cadastro', conversationId, {}, 'A equipe confirma o valor.')
  }
  const combos = combosWithin(usableCombos(service), active.map((zone) => zone.id))
  const lista = [...active.map(variantPriceTableLine), ...combos.map(comboPriceLine)].join('\n')
  return sayAct(
    'informar_preco_tabela',
    conversationId,
    { serviço: service.name, lista },
    `Para ${serviceNameInProse(service.name)}:\n${lista}`,
  )
}

/** Faixa de preço sem opção escolhida (DEC-142 / TRE-94). */
function replyVariantPriceRange(service: ServiceRow, zones: readonly Zone[], conversationId: string): string | null {
  const priced = activeNamed(zones).filter((zone) => zone.priceCents != null)
  if (priced.length === 0) {
    return zones.every((zone) => zone.priceCents == null)
      ? sayAct('informar_preco_sem_cadastro', conversationId, {}, 'A equipe confirma o valor.')
      : null
  }
  const cents = priced.map((zone) => zone.priceCents as number)
  const mínimo = formatBRL(Math.min(...cents))
  const máximo = formatBRL(Math.max(...cents))
  if (mínimo === máximo) {
    return sayAct(
      'informar_preco_faixa',
      conversationId,
      { serviço: service.name, mínimo, máximo: mínimo },
      `Para ${serviceNameInProse(service.name)}, o valor é ${mínimo}.`,
    )
  }
  return sayAct(
    'informar_preco_faixa',
    conversationId,
    { serviço: service.name, mínimo, máximo },
    `Para ${serviceNameInProse(service.name)}, os valores vão de ${mínimo} a ${máximo}, conforme a opção.`,
  )
}

/** Faixa de duração sem opção escolhida. Uma só duração → `informar_duracao`. */
function replyVariantDurationRange(service: ServiceRow, zones: readonly Zone[], conversationId: string): string | null {
  const minutes = activeNamed(zones).map((zone) => zone.durationMinutes)
  if (minutes.length === 0) return null
  const min = Math.min(...minutes)
  const max = Math.max(...minutes)
  if (min === max) return durationReply(min, conversationId)
  const mínimo = String(min)
  const máximo = String(max)
  return sayAct(
    'informar_duracao_faixa',
    conversationId,
    { serviço: service.name, mínimo, máximo },
    `${service.name} leva de ${mínimo} a ${máximo} min, conforme a opção.`,
  )
}

function durationReply(minutes: number, conversationId: string): string {
  const duração = String(minutes)
  return sayAct('informar_duracao', conversationId, { duração }, `${duração} min.`)
}

function simplePriceReply(service: ServiceRow, conversationId: string): string {
  if (service.priceCents == null) {
    return sayAct('informar_preco_sem_cadastro', conversationId, {}, 'A equipe confirma o valor.')
  }
  const preço = formatBRL(service.priceCents)
  const duração = String(service.durationMinutes)
  return sayAct('informar_preco', conversationId, { preço, duração }, `${preço}, ${duração} min.`)
}

/** «Nome: R$ 150,00, 30 min.» — serviço com opções dá a faixa das opções activas. */
export function servicePriceLine(service: ServiceRow): string {
  const zones = service.zones.filter((zone) => zone.active)
  if (zones.length > 0) {
    const prices = zones.map((zone) => zone.priceCents).filter((cents): cents is number => cents != null)
    if (prices.length === 0) return `${service.name}: valor a confirmar com a equipe.`
    const min = Math.min(...prices)
    const max = Math.max(...prices)
    return min === max
      ? `${service.name}: ${formatBRL(min)}.`
      : `${service.name}: de ${formatBRL(min)} a ${formatBRL(max)}, conforme a opção.`
  }
  if (service.priceCents == null) return `${service.name}: valor a confirmar com a equipe.`
  return `${service.name}: ${formatBRL(service.priceCents)}, ${service.durationMinutes} min.`
}

/** «Nome: 30 min.» — serviço com opções dá a faixa de minutos das opções activas. */
export function serviceDurationLine(service: ServiceRow): string {
  const minutes = service.zones.filter((zone) => zone.active).map((zone) => zone.durationMinutes)
  if (minutes.length === 0) return `${service.name}: ${service.durationMinutes} min.`
  const min = Math.min(...minutes)
  const max = Math.max(...minutes)
  return min === max ? `${service.name}: ${min} min.` : `${service.name}: de ${min} a ${max} min, conforme a opção.`
}

/** «Também temos combos:\nCombo … — R$ 70,00 (40 min)»; nulo sem combos. */
function combosReply(combos: readonly UsableCombo[], conversationId: string): string | null {
  if (combos.length === 0) return null
  const lista = combos.map(comboPriceLine).join('\n')
  return sayAct('informar_combos', conversationId, { lista }, `Também temos combos:\n${lista}`)
}

/** Preços distintos que `servicePriceLines` mostra para um serviço: a linha dele e os combos. */
function servicePriceCount(service: ServiceRow): number {
  const zones = service.zones.filter((zone) => zone.active)
  const own = zones.length > 0 ? rangePriceCount(zones, false) : service.priceCents == null ? 0 : 1
  return own + usableCombos(service).length
}

/** Linhas de preço de um serviço numa lista de vários: a linha do serviço e os seus combos. */
function servicePriceLines(service: ServiceRow): string[] {
  return [servicePriceLine(service), ...usableCombos(service).map((combo) => `${service.name} · ${comboPriceLine(combo)}`)]
}

function joinAnswers(...parts: Array<string | null>): string | null {
  const present = parts.filter((part): part is string => Boolean(part))
  return present.length > 0 ? present.join('\n') : null
}

function catalogServiceNames(services: readonly ServiceRow[]): string {
  return services
    .filter((service) => service.active)
    .map((service) => service.name)
    .join(', ')
}

// ── Células ────────────────────────────────────────────────────────────────────

/** Uma resposta por pedido para o mesmo sujeito. */
type Row<K extends CatalogInfoSubjectKind> = Record<CatalogAsk, Cell<K>>

const none: Row<'none'> = {
  // «Quero saber os preços» sem serviço: pergunta qual, com a lista real (ato `perguntar_servico`).
  // Só com substantivo de preço — «quanto» sozinho pode ser hora, tempo ou quantidade.
  price: (s, cnv) => {
    const lista = catalogServiceNames(s.services)
    if (!s.canAsk || !lista) return { text: null }
    const text = sayAct('perguntar_servico', cnv, { lista }, `Qual serviço você quer? Temos ${lista}.`, {
      requireInTemplate: ['{lista}'],
    })
    return { text, pending: { expects: 'service', serviceId: null } }
  },
  // Duração sem serviço («quanto tempo demora?») é ambígua demais (pode ser a espera, a chegada…).
  duration: () => ({ text: null }),
  price_duration: (s, cnv) => none.price(s, cnv),
}

const services: Row<'services'> = {
  price: (s) => ({
    text: `Os valores são:\n${s.services.flatMap(servicePriceLines).join('\n')}`,
    ...severalIf(s.services.reduce((sum, service) => sum + servicePriceCount(service), 0)),
  }),
  duration: (s) => ({ text: `As durações são:\n${s.services.map(serviceDurationLine).join('\n')}` }),
  // A linha de preço de um serviço simples já traz os minutos.
  price_duration: (s) => services.price(s, ''),
}

const simple: Row<'simple'> = {
  price: (s, cnv) => ({
    text: simplePriceReply(s.service, cnv),
    ...(s.service.priceCents == null ? { unpriced: true as const } : {}),
  }),
  duration: (s, cnv) => ({ text: durationReply(s.service.durationMinutes, cnv) }),
  price_duration: (s, cnv) => simple.price(s, cnv),
}

const variantsNeedLine: Row<'variants_need_line'> = {
  // FAQ de preço: faixa do catálogo; só pergunta a linha se nem a faixa existir.
  price: (s, cnv) => {
    const range = replyVariantPriceRange(s.service, s.zones, cnv)
    if (range) {
      const combos = combosReply(usableCombos(s.service), cnv)
      return {
        text: joinAnswers(range, combos),
        ...(!combos && noPricedZone(s.zones) ? { unpriced: true as const } : {}),
        ...severalIf(rangePriceCount(s.zones) + usableCombos(s.service).length),
      }
    }
    return { text: audienceLineQuestion(s.service.name, cnv), pending: { expects: 'line', serviceId: s.service.id } }
  },
  duration: (s, cnv) => {
    const range = replyVariantDurationRange(s.service, s.zones, cnv)
    if (range) return { text: range }
    return { text: audienceLineQuestion(s.service.name, cnv), pending: { expects: 'line', serviceId: s.service.id } }
  },
  price_duration: (s, cnv) => {
    const range = replyVariantPriceRange(s.service, s.zones, cnv)
    const text = joinAnswers(
      range,
      replyVariantDurationRange(s.service, s.zones, cnv),
      range ? combosReply(usableCombos(s.service), cnv) : null,
    )
    if (text) return { text, ...severalIf(rangePriceCount(s.zones) + (range ? usableCombos(s.service).length : 0)) }
    return variantsNeedLine.price(s, cnv)
  },
}

const variants: Row<'variants'> = {
  // Tabela com preço e minutos de cada opção; sem nenhuma, pergunta a opção.
  price: (s, cnv) => {
    const table = replyVariantPriceTable(s.service, s.zones, cnv)
    if (table) {
      if (noPricedZone(s.zones)) return { text: table, unpriced: true }
      const active = activeNamed(s.zones)
      const lines =
        active.filter((zone) => zone.priceCents != null).length +
        combosWithin(usableCombos(s.service), active.map((zone) => zone.id)).length
      return { text: table, ...severalIf(lines) }
    }
    const question = variantListQuestion(s.service.name, variantKindForAsk(s.service), s.zones, cnv, {
      selectionMode: s.service.variantSelection,
    })
    return { text: question, pending: { expects: 'variant', serviceId: s.service.id } }
  },
  duration: (s, cnv) => ({ text: replyVariantDurationRange(s.service, s.zones, cnv) }),
  price_duration: (s, cnv) => variants.price(s, cnv),
}

const namedVariants: Row<'named_variants'> = {
  price: (s, cnv) => namedVariantsAnswer(s, cnv),
  duration: (s, cnv) => {
    if (s.mixesAudiences) return { text: mixedAudienceReply(cnv), refusal: true }
    const minutes = s.zones.reduce((sum, zone) => sum + zone.durationMinutes, 0)
    return { text: durationReply(minutes, cnv) }
  },
  price_duration: (s, cnv) => namedVariantsAnswer(s, cnv),
}

function namedVariantsAnswer(s: Extract<CatalogInfoSubject, { kind: 'named_variants' }>, cnv: string): CatalogInfoAnswer {
  if (s.mixesAudiences) return { text: mixedAudienceReply(cnv), refusal: true }
  const combos = usableCombos(s.service)
  if (s.zones.length === 1) {
    const zone = s.zones[0]!
    const preço = zonePriceText(zone)
    const duração = String(zone.durationMinutes)
    const own = sayAct(
      'informar_preco_variante',
      cnv,
      { variante: zone.name, preço, duração },
      `${zone.name} custa ${preço} e dura ${duração} min.`,
    )
    // Os combos que incluem esta opção (DEC-080 (4)).
    const touching = combosTouching(combos, [zone.id])
    return {
      text: joinAnswers(own, combosReply(touching, cnv)),
      ...severalIf((zone.priceCents == null ? 0 : 1) + touching.length),
    }
  }
  const minutes = s.zones.reduce((sum, zone) => sum + zone.durationMinutes, 0)
  // O total é o que o servidor cobraria: com o combo de maior desconto, se as opções o formam.
  const visit = priceVisit(
    s.zones.map((zone) => ({ id: zone.id, priceCents: zone.priceCents, active: true })),
    s.service.combos ?? [],
  )
  const preço = visit.priceCents == null ? 'a equipe confirma o valor' : formatBRL(visit.priceCents)
  const duração = String(minutes)
  // DEC-090: duração de atendimento; nunca o intervalo/buffer da agenda.
  if (visit.applied) {
    const applied = combos.find((combo) => combo.id === visit.applied!.combo.id)
    const combo = applied ? comboLabel(applied) : visit.applied.combo.name
    return {
      text: sayAct(
        'informar_preco_soma_combo',
        cnv,
        { combo, preço, duração },
        `Com o combo ${combo}, ficam ${preço} e ${duração} min de atendimento.`,
      ),
    }
  }
  return {
    total: true,
    text: sayAct('informar_preco_soma', cnv, { preço, duração }, `No total, ficam ${preço} e ${duração} min de atendimento.`),
  }
}

/** Uma célula por par pedido × sujeito. O tipo obriga a que nenhuma falte. */
export const CATALOG_INFO_TABLE: { [K in CatalogInfoSubjectKind]: Row<K> } = {
  none,
  services,
  simple,
  variants_need_line: variantsNeedLine,
  variants,
  named_variants: namedVariants,
}

export const CATALOG_INFO_SUBJECT_KINDS = Object.keys(CATALOG_INFO_TABLE) as CatalogInfoSubjectKind[]

export function answerCatalogInfo(
  ask: CatalogAsk,
  subject: CatalogInfoSubject,
  conversationId: string,
): CatalogInfoAnswer {
  const row = CATALOG_INFO_TABLE[subject.kind] as Row<typeof subject.kind>
  return (row[ask] as Cell<typeof subject.kind>)(subject as never, conversationId)
}
