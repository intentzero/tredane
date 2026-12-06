/**
 * Respostas de catálogo sem modelo: preço com duração, expediente com o vão,
 * quem faz, zona antes do horário. Copy via catálogo M4 (#448). Sem sala/buffer (DEC-090).
 */
import { formatBRL } from '../../ai/prompt'
import type { Clock } from '../../db/clock'
import { currentClientTurnText, explicitAudienceLine } from '../catalog/audience'
import { allowsMultipleVariants } from '../catalog/variant-selection'
import { listResources } from '../config/resources'
import { listServices } from '../config/services'
import { ensureClinicSettings } from '../config/settings'
import type { ServiceRow } from '../config/types'
import { recordUnmatchedTerm } from '../config/unmatched-terms'
import { resolveZoneMention, textNamesMixAudiences, variantAudiencesConflict, zonesNamedInText } from '../config/zones'
import { listMessages } from '../inbox/messages'
import { clinicCivilDateFromUtc } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import {
  catalogMissHint,
  catalogServiceList,
  resolveBookingObject,
  serviceNameStemHit,
} from './booking-object'
import {
  mixedAudienceReply,
  serviceChangedReply,
  serviceNotFoundReply,
} from './client-copy'
import {
  CATALOG_DURATION_ASK,
  asksCatalogPrice,
  hasSchedulingAvailabilityIntent,
  isCatalogInfoAsk,
  isShortBookingAffirm,
} from './booking-intent-text'
import { sayAct, serviceNameInProse } from './dialogue-acts'
import {
  audienceLineFromClientTexts,
  claimsWholeCatalog,
  zonesChosenInClientTexts,
} from './schedule-choice'
import {
  clearActiveCatalogSubject,
  getActiveCatalogSubject,
  setActiveCatalogSubject,
  type ActiveCatalogSubjectSource,
} from './active-catalog-subject'
import {
  funnelMessageFilter,
  getBookingFrame,
  getScheduleSession,
  heldAudienceLine,
  saveScheduleSession,
  type ScheduleAudienceLine,
  scheduleFactsFromText,
  type ScheduleSessionPatch,
} from './schedule-session'
import {
  audienceLineQuestion,
  needsAudienceLine,
  variantKindForAsk,
  variantListQuestion,
  zonesForAudienceLine,
} from './variant-line'
import { extractDates, hasBookingDayOrPeriodCue, parseTemporal } from './nlu/temporal'
import { answerClinicKnowledge } from './clinic-knowledge-reply'
import { KNOWLEDGE_SIGNAL_SOURCE_KEY } from '../config/knowledge'
import { buildCancellationPolicyReply } from './policy-reply'
import { buildOpeningHoursReply } from './opening-hours-reply'
import { isLocationAsk } from './location-map-offer'
import { isOpeningDayAsk } from './opening-day-ask'
import { servicesNamedInText } from '../../clientweb/route-intent'
import {
  handleFaqCatalog,
  isCatalogClarificationAsk,
  isCatalogOfferAsk,
} from './faq-clarification'

const WHO = /\b(quem faz|quem atende|qual sala|em qual sala)\b/i
/** Subconjunto de `asksCatalogPrice` que nomeia o preço (sem «quanto»): basta para perguntar o serviço. */
const GENERIC_PRICE_NOUN = /\b(pre[cç]os?|custam?|valor(es)?|or[cç]amento|tabela)\b/i
/** `\b` antes de «às» falha no JS (à não é word-char); usar fronteira ASCII. */
const CLOCK =
  /(?:^|[^a-z0-9])(?:[aà]s\s+\d{1,2}(?:h(?:rs|s)?(?:\d{2})?)?|\d{1,2}[:h]\d{2}|\d{3,4})\b/i
/** Dia/período de marcação; cumprimentos «boa tarde» não contam (TRE-60). */
function hasPeriod(text: string): boolean {
  return hasBookingDayOrPeriodCue(text)
}
const SHORT_CONFIRM =
  /^(sim|pode ser|pode marcar|pode agendar|pode|confirmo|ok|okay|beleza|blz|👍|bora)([,\s]+(pode\s+marcar|confirmo|sim))?[\s!.?]*$/i

/**
 * Perguntas do backend que deixam um pedido de preço em aberto. `qual serviço` cobre todas as
 * redações do acto `perguntar_servico` (não só «você quer? Temos»); staging 05/12/2026.
 */
const LINE_OR_ZONE_CLARIFY =
  /feminina ou masculina|masculina ou feminina|quais zonas|qual zona|você quer\? temos|qual servi[cç]o/i

export function pendingPriceClarification(
  inboundNewestFirst: readonly string[],
  outboundNewestFirst: readonly string[],
): boolean {
  const priorPrice = inboundNewestFirst.slice(1).some((body) => asksCatalogPrice(body))
  if (!priorPrice) return false
  const lastOut = outboundNewestFirst[0]
  if (!lastOut) return true
  return LINE_OR_ZONE_CLARIFY.test(lastOut)
}

function variantPriceTableLine(zone: {
  name: string
  durationMinutes: number
  priceCents?: number | null
}): string {
  const preço = zone.priceCents == null ? 'a equipe confirma o valor' : formatBRL(zone.priceCents)
  return `${zone.name} — ${preço} (${zone.durationMinutes} min)`
}

function replyVariantPriceTable(
  service: ServiceRow,
  zones: readonly { name: string; durationMinutes: number; priceCents?: number | null }[],
  conversationId: string,
): string | null {
  const active = zones.filter((zone) => zone.name.trim().length > 0)
  if (active.length === 0) return null
  if (active.every((zone) => zone.priceCents == null)) {
    return sayAct('informar_preco_sem_cadastro', conversationId, {}, 'A equipe confirma o valor.')
  }
  const lista = active.map(variantPriceTableLine).join('\n')
  const fb = `Para ${serviceNameInProse(service.name)}:\n${lista}`
  return sayAct(
    'informar_preco_tabela',
    conversationId,
    { serviço: service.name, lista },
    fb,
  )
}

/**
 * FAQ de preço sem zona/tipo escolhido: faixa do catálogo (DEC-142 / TRE-94).
 * Evita «Não tenho os valores» + Equipe quando o cadastro já tem R$.
 */
function replyVariantPriceRange(
  service: ServiceRow,
  zones: readonly { name: string; durationMinutes: number; priceCents?: number | null }[],
  conversationId: string,
): string | null {
  const priced = zones.filter((zone) => zone.name.trim().length > 0 && zone.priceCents != null)
  if (priced.length === 0) {
    if (zones.every((zone) => zone.priceCents == null)) {
      return sayAct('informar_preco_sem_cadastro', conversationId, {}, 'A equipe confirma o valor.')
    }
    return null
  }
  const cents = priced.map((zone) => zone.priceCents as number)
  const min = Math.min(...cents)
  const max = Math.max(...cents)
  const mínimo = formatBRL(min)
  const máximo = formatBRL(max)
  if (min === max) {
    const fb = `Para ${serviceNameInProse(service.name)}, o valor é ${mínimo}.`
    return sayAct(
      'informar_preco_faixa',
      conversationId,
      { serviço: service.name, mínimo, máximo: mínimo },
      fb,
    )
  }
  const fb = `Para ${serviceNameInProse(service.name)}, os valores vão de ${mínimo} a ${máximo}, conforme a opção.`
  return sayAct(
    'informar_preco_faixa',
    conversationId,
    { serviço: service.name, mínimo, máximo },
    fb,
  )
}

/**
 * Duração de serviço com zonas/tipos, sem opção escolhida: faixa das durações do cadastro
 * («Quanto tempo dura a depilação?»). Uma só duração → `informar_duracao`.
 */
function replyVariantDurationRange(
  service: ServiceRow,
  zones: readonly { name: string; durationMinutes: number }[],
  conversationId: string,
): string | null {
  const minutes = zones.filter((zone) => zone.name.trim().length > 0).map((zone) => zone.durationMinutes)
  if (minutes.length === 0) return null
  const min = Math.min(...minutes)
  const max = Math.max(...minutes)
  if (min === max) {
    const duração = String(min)
    return sayAct('informar_duracao', conversationId, { duração }, `${duração} min.`)
  }
  const mínimo = String(min)
  const máximo = String(max)
  return sayAct(
    'informar_duracao_faixa',
    conversationId,
    { serviço: service.name, mínimo, máximo },
    `${service.name} leva de ${mínimo} a ${máximo} min, conforme a opção.`,
  )
}

/**
 * FAQ a frio: `range` quando ainda falta a linha F/M; senão tabela com R$
 * (`uma` = tipos; linha já conhecida = zonas dessa linha).
 */
function replyCatalogPriceOverview(
  service: ServiceRow,
  zones: readonly { name: string; durationMinutes: number; priceCents?: number | null }[],
  conversationId: string,
  mode: 'range' | 'table' = 'table',
): string | null {
  if (mode === 'range') return replyVariantPriceRange(service, zones, conversationId)
  return replyVariantPriceTable(service, zones, conversationId)
}

/** «Nome: R$ 150,00, 30 min.» — serviço com variantes dá a faixa das variantes activas. */
function servicePriceLine(service: ServiceRow): string {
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

function proNames(db: ClinicDb, tenantId: string, service: ServiceRow, clock: Clock): string[] {
  const resources = listResources(db, tenantId, clock)
  return service.professionalIds
    .map((id) => resources.find((r) => r.id === id)?.name)
    .filter((n): n is string => Boolean(n))
}

function poolFor(services: ServiceRow[], text: string): ServiceRow[] {
  const named = services.filter((s) => text.toLowerCase().includes(s.name.trim().toLowerCase()))
  if (named.length > 0) return named
  return services.length === 1 ? services : services
}

function serviceFromNamedZones(services: ServiceRow[], source: string): ServiceRow | undefined {
  const hits = services.filter((service) => {
    const named = zonesNamedInText(
      source,
      service.zones.filter((zone) => zone.active),
      { ignoreWords: [service.name, ...(service.synonyms ?? [])] },
    )
    return named.length > 0
  })
  if (hits.length !== 1) return undefined
  // «relaxar as costas»: «Costas» é zona de Depilação, mas «relaxar» aponta para «Massagem relaxante».
  // Com evidência de outro serviço a zona não decide sozinha: deixa o resolvedor perguntar.
  const other = services.some(
    (service) =>
      service.id !== hits[0]!.id &&
      service.active &&
      (serviceNameStemHit(source, service.name) ||
        service.zones.some((zone) => zone.active && serviceNameStemHit(source, zone.name))),
  )
  return other ? undefined : hits[0]
}

function namedServices(services: ServiceRow[], text: string): ServiceRow[] {
  // O mesmo reconhecedor do link «Abrir agenda» (acentos, sinónimos, typo de 1 letra, início do
  // nome): sem isto, «depilacao» não casava «Depilação» e «limpeza de pele» não casava «Limpeza de
  // pele profunda» (staging 05/12/2026), e a resposta perguntava «Qual serviço?».
  return servicesNamedInText(services, text)
}

/** «vocês tem massagem?» / «a drenagem ajuda?» — token do nome do serviço no cadastro. */
function servicesForAvailabilityAsk(services: ServiceRow[], text: string): ServiceRow[] {
  const named = namedServices(services, text)
  if (named.length > 0) return named
  const folded = text.toLowerCase()
  return services.filter((service) =>
    service.name
      .toLowerCase()
      .split(/[\s(]+/)
      .some((token) => token.length >= 5 && folded.includes(token)),
  )
}

function mixedAudienceRefusal(
  services: ServiceRow[],
  source: string,
  conversationId: string,
  session: ReturnType<typeof getScheduleSession> | null,
  heldLine: ScheduleAudienceLine | null = null,
): string | null {
  for (const service of services) {
    const active = service.zones.filter((zone) => zone.active)
    const mixed = needsAudienceLine(active)
    const carried = session?.serviceId === service.id ? session.audienceLine : heldLine
    const line = mixed ? (explicitAudienceLine(source) ?? carried) : null
    // Linha travada → só variantes dessa linha (e ambos), como Opções / DEC-079.
    const scoped = mixed && line ? zonesForAudienceLine(active, line) : active
    const named = zonesNamedInText(source, scoped, {
      ignoreWords: [service.name, ...(service.synonyms ?? [])],
    })
    if (textNamesMixAudiences(source, named)) {
      return mixedAudienceReply(conversationId)
    }
  }
  return null
}

/** «às 3» sem manhã/tarde/noite não é 03:00. 8–23 e HH:MM ficam como estão. */
function ambiguousAfternoonHour(text: string, conversationId: string): string | null {
  const hour = parseTemporal(text, { civilDate: '1970-01-01' }).ambiguousAfternoonHour
  if (hour == null) return null
  const hora24 = `${String(hour + 12).padStart(2, '0')}:00`
  const fallback = `Às ${hour} da tarde seria ${hora24}. É esse horário?`
  return sayAct('confirmar_hora_ambigua', conversationId, { hora24 }, fallback)
}

function clientSource(
  db: ClinicDb,
  tenantId: string,
  body: string,
  conversationId?: string,
  turn?: { messages: Array<{ direction: string; body: string }>; turnText: string },
): string {
  if (turn?.turnText.trim()) return turn.turnText.trim()
  if (!conversationId) return body
  const { messages } = listMessages(db, tenantId, { conversationId, limit: 40 })
  const text = currentClientTurnText(messages.map((message) => ({ direction: message.direction, body: message.body, createdAt: message.createdAt })))
  return text.trim() || body
}

/**
 * A cliente já nomeou zonas (e a linha, se o serviço a exige) e ainda não disse
 * dia nem horário. Grava a escolha na sessão e devolve null para o autodraft
 * seguir ao `tryAiAutoBook`, que oferece slots reais com a lista interativa
 * **Horários** (DEC-135) — igual ao caminho do toque em Opções/Todas.
 * Antes devolvia só `perguntar_horario` em prosa + «Falar com a equipe».
 */
function zoneNameRepeated(zones: readonly { name: string }[]): boolean {
  const seen = new Set<string>()
  for (const zone of zones) {
    const key = zone.name.trim().toLocaleLowerCase('pt-BR')
    if (seen.has(key)) return true
    seen.add(key)
  }
  return false
}

/** @returns true se gravou variantes e o catálogo deve ceder o turno ao autobook. */
function rememberZonesWhenKnown(
  db: ClinicDb,
  tenantId: string,
  services: ServiceRow[],
  source: string,
  session: ReturnType<typeof getScheduleSession>,
  heldLine: ScheduleAudienceLine | null,
  clock: Clock,
  conversationId: string | undefined,
  turn?: { messages: Array<{ direction: string; body: string }> },
  deferredFrame?: import('./deferred-booking-frame').DeferredBookingFrame,
): boolean {
  if (isCatalogInfoAsk(source) || hasPeriod(source) || CLOCK.test(source)) return false
  const held = session ? services.find((service) => service.id === session.serviceId) : undefined
  const svc = held ?? serviceFromNamedZones(services, source)
  if (!svc) return false
  const active = svc.zones.filter((zone) => zone.active)
  if (active.length === 0) return false
  const mixed = needsAudienceLine(active)
  const prior = turn
    ? turn.messages
        .filter((message) => message.direction === 'inbound')
        .map((message) => message.body)
        .reverse()
    : conversationId
      ? listMessages(db, tenantId, { conversationId, limit: 40 })
          .messages.filter((message) => message.direction === 'inbound')
          .map((message) => message.body)
          .reverse()
      : []
  const carried = session && session.serviceId === svc.id ? session.audienceLine : heldLine
  const line = mixed ? (explicitAudienceLine(source) ?? carried ?? audienceLineFromClientTexts(prior)) : null
  if (mixed && !line) return false
  // Horário já guardado: o autobook fecha a proposta. Não alterar a sessão aqui.
  if (session?.clockTime) return false
  const scoped = mixed ? zonesForAudienceLine(active, line) : active
  const mention = resolveZoneMention(source, scoped, {
    ignoreWords: [svc.name, ...(svc.synonyms ?? [])],
  })
  // DEC-137 / #509: sobra não resolvida — cede ao autobook sem gravar o conjunto parcial.
  if (mention.unrecognized) return true
  const named = mention.zones
  // D4 bridge: «Quanto custa a Liberação…?» não grava variante; «Quero» a seguir
  // trava a única variante citada na pergunta imediata e cede ao autobook (slots).
  if (
    named.length === 0 &&
    isShortBookingAffirm(source) &&
    conversationId &&
    !(session?.variantIds && session.variantIds.length > 0 && session.serviceId === svc.id)
  ) {
    const previous = prior.find((body) => body.trim() && body.trim() !== source.trim())
    if (previous && isCatalogInfoAsk(previous)) {
      const quoted = zonesNamedInText(previous, scoped, {
        ignoreWords: [svc.name, ...(svc.synonyms ?? [])],
      })
      if (
        quoted.length === 1 &&
        !variantAudiencesConflict(quoted) &&
        !zoneNameRepeated(quoted)
      ) {
        const patch: ScheduleSessionPatch = {
          serviceId: svc.id,
          variantIds: [quoted[0]!.id],
        }
        if (line) patch.audienceLine = line
        // Grava já: o catálogo cede com `null` e o deferred do autodraft
        // não é flushed — o tryAiAutoBook precisa do tipo no quadro.
        saveScheduleSession(db, tenantId, conversationId, patch, clock)
        return true
      }
    }
  }
  if (named.length === 0 || variantAudiencesConflict(named) || zoneNameRepeated(named)) return false
  if (conversationId) {
    const patch: ScheduleSessionPatch = {
      serviceId: svc.id,
      variantIds: named.map((zone) => zone.id),
    }
    if (line) patch.audienceLine = line
    if (deferredFrame) deferredFrame.save(patch)
    else saveScheduleSession(db, tenantId, conversationId, patch, clock)
  }
  // Cede ao tryAiAutoBook (DEC-135): evita mixedAudienceRefusal sem linha e o
  // perguntar_horario em prosa que só levava «Falar com a equipe».
  return true
}

/** Texto determinístico, ou null para seguir o modelo / a proposta. */
export function catalogReply(
  db: ClinicDb,
  tenantId: string,
  text: string,
  clock: Clock,
  opts: {
    conversationId?: string
    turn?: {
      catalog: {
        version?: string
        services: ServiceRow[]
        resources: import('../config/types').ResourceRow[]
      }
      messages: Array<{ direction: string; body: string; createdAt?: number }>
      turnText: string
      session: ReturnType<typeof getScheduleSession>
    }
    /** ADR-0015: acumula frame para a mesma TX do outbound. */
    deferredFrame?: import('./deferred-booking-frame').DeferredBookingFrame
    /**
     * DEC-190: cede o clarify «É {serviço}…?» ao extrator quando o léxico
     * deixou service vazio e o modelo pode preencher id validado.
     */
    preferExtractService?: boolean
    /**
     * TRE-113 / DEC-221: etiqueta fechada `faq_catalog` (classificador) —
     * corre o handler de catálogo **sem** exigir cues («inclui» / «fazem»).
     * Cues do léxico continuam aopcionais para etiquetar no caminho vivo.
     */
    forceFaqCatalog?: boolean
  } = {},
): string | null {
  const body = text.trim()
  if (!body) return null
  const deferred = opts.deferredFrame
  const catalogVersion = opts.turn?.catalog.version
  const saveSession = (conversationId: string, patch: ScheduleSessionPatch) => {
    const stamped =
      catalogVersion != null && catalogVersion !== ''
        ? { ...patch, catalogVersion: patch.catalogVersion ?? catalogVersion }
        : patch
    if (deferred) deferred.save(stamped)
    else saveScheduleSession(db, tenantId, conversationId, stamped, clock)
  }
  const cnv = opts.conversationId ?? ''
  const services = opts.turn?.catalog.services ?? listServices(db, tenantId).filter((s) => s.active)
  // Localização antes do expediente: «Onde atendem?» é mapa, não horário.
  // «Onde atendem no domingo?» (dia) continua no FAQ de expediente.
  if (
    isLocationAsk(body) &&
    !isOpeningDayAsk(body) &&
    !isCatalogInfoAsk(body) &&
    !CLOCK.test(body)
  ) {
    const settings = ensureClinicSettings(db, tenantId, clock)
    const link = settings.googleBusinessUrl.trim()
    // DEC-211: sem link cadastrado, a equipe confirma.
    if (!link) {
      return sayAct(
        'informar_local_sem_cadastro',
        cnv,
        {},
        'Não tenho a localização cadastrada; a equipe confirma.',
      )
    }
    // DEC-211: corpo sem URL; o envio anexa cta_url «Abrir mapa» (um toque).
    return sayAct(
      'informar_local_link',
      cnv,
      { link },
      'Estamos aqui — abra o mapa para ver o caminho.',
    )
  }
  if (!isCatalogInfoAsk(body)) {
    const hoursReply = buildOpeningHoursReply(db, tenantId, clock, body, cnv)
    if (hoursReply) return hoursReply
  }

  const bookingIntentCold = hasSchedulingAvailabilityIntent(body) && !isCatalogInfoAsk(body)
  const frameCold = opts.conversationId ? getBookingFrame(db, tenantId, opts.conversationId) : null
  const midFunnelCatalog = Boolean(frameCold?.serviceId)
  // Cumprimento «boa tarde»/«boa noite» não é período — senão saltava a FAQ DEC-185.
  if (
    !midFunnelCatalog &&
    !bookingIntentCold &&
    !CLOCK.test(body) &&
    !(hasPeriod(body) && !CLOCK.test(body))
  ) {
    const knowledge = answerClinicKnowledge(db, tenantId, body)
    if (knowledge) {
      // DEC-210: a entrada do sinal responde com o texto completo (sinal + regras gerais).
      if (knowledge.entry.sourceKey === KNOWLEDGE_SIGNAL_SOURCE_KEY) {
        const full = buildCancellationPolicyReply(db, tenantId, clock)
        if (full) return full
      }
      return knowledge.replyText
    }
  }

  const source = clientSource(db, tenantId, body, opts.conversationId, opts.turn)
  // Sessão: relê sempre (gravações no mesmo turno invalidam o snapshot do TurnContext).
  const session = opts.conversationId ? getScheduleSession(db, tenantId, opts.conversationId) : null
  const catalogIds = {
    version: opts.turn?.catalog.version ?? catalogVersion ?? '',
    serviceIds: new Set(services.map((s) => s.id)),
    variantIds: new Set(services.flatMap((s) => s.zones.map((z) => z.id))),
  }
  // DEC-223: sujeito informativo (FAQ/preço) — separado do BookingFrame.
  const activeSubject =
    opts.conversationId
      ? getActiveCatalogSubject(db, tenantId, opts.conversationId, {
          nowMs: clock.nowMs(),
          catalog: catalogIds,
        })
      : null
  const rememberSubject = (
    conversationId: string,
    patch: {
      serviceId: string
      alternativeServiceIds?: string[]
      variantIds?: string[]
      audienceLine?: ScheduleAudienceLine | null
      source: ActiveCatalogSubjectSource
    },
  ) => {
    setActiveCatalogSubject(
      db,
      tenantId,
      conversationId,
      {
        ...patch,
        catalogVersion: catalogIds.version,
      },
      clock,
    )
  }
  // CF-45 / DEC-142: audiência fixada pela consulta de catálogo, sem serviço em jogo.
  const heldLineNow = opts.conversationId
    ? heldAudienceLine(getBookingFrame(db, tenantId, opts.conversationId))
    : null
  const explicit = explicitAudienceLine(source)
  const targets = poolFor(services, body)
  const who = WHO.test(body)
  if (who) {
    // DEC-090: a sala é organização interna — nunca nomear sala ao cliente.
    const people = [
      ...new Set(
        targets.flatMap((s) => {
          const names = opts.turn
            ? opts.turn.catalog.resources
                .filter((r) => r.kind === 'professional' && s.professionalIds.includes(r.id))
                .map((r) => r.name)
            : proNames(db, tenantId, s, clock)
          return names
        }),
      ),
    ]
    const pessoas = people.length > 0 ? people.join(', ') : 'a equipe'
    const fallback =
      people.length > 0
        ? targets.map((s) => {
            const names = opts.turn
              ? opts.turn.catalog.resources
                  .filter((r) => r.kind === 'professional' && s.professionalIds.includes(r.id))
                  .map((r) => r.name)
              : proNames(db, tenantId, s, clock)
            return `${s.name}: ${names.length > 0 ? names.join(', ') : 'a equipe confirma quem atende'}.`
          }).join('\n')
        : 'A equipe confirma quem atende.'
    return sayAct('informar_quem_faz', cnv, { pessoas }, fallback)
  }

  const namedService = namedServices(services, source)
  const namedPick =
    namedService.find((service) => service.zones.some((zone) => zone.active)) ?? namedService[0]
  const held = session ? services.find((service) => service.id === session.serviceId) : undefined
  const activeHeld = activeSubject
    ? services.find((service) => service.id === activeSubject.serviceId)
    : undefined
  // Nome no turno vence; senão sujeito DEC-223; senão sessão de booking; senão zonas.
  const inPlay = namedPick ?? activeHeld ?? held ?? serviceFromNamedZones(services, source)
  const fallback = targets.find((service) => service.zones.some((zone) => zone.active)) ?? targets[0]
  const svc = inPlay ?? fallback

  // DEC-177 / TRE-100 / TRE-112 / TRE-113: intent fechado `faq_catalog`.
  // Cues («inclui» / «fazem») são ajudas do léxico; com `forceFaqCatalog` a
  // etiqueta do classificador entra sem cue. Handler resolve serviço/zona,
  // lê o cadastro e **nunca** cede ao redator (nem a rememberZonesWhenKnown).
  const clarificationAsk =
    isCatalogClarificationAsk(body) || isCatalogClarificationAsk(source)
  const offerAsk = isCatalogOfferAsk(body) || isCatalogOfferAsk(source)
  const forceFaq = opts.forceFaqCatalog === true
  if (clarificationAsk || offerAsk || forceFaq) {
    const faqMode: 'clarification' | 'offer' =
      offerAsk && !clarificationAsk ? 'offer' : 'clarification'
    const heldForFaq = activeHeld ?? held ?? null
    const faq = handleFaqCatalog({
      text: source || body,
      conversationId: cnv,
      namedServices: namedService,
      heldService: heldForFaq,
      zoneService: serviceFromNamedZones(services, source) ?? null,
      soleService: targets.length === 1 ? targets[0]! : null,
      // Oferta / force sem hit não engolem o único serviço (#512 / A-19).
      // Clarificação com um só serviço no catálogo ainda usa o fallback DEC-177.
      allowSoleServiceFallback: clarificationAsk,
      explicitAudienceLine: explicitAudienceLine(source),
      sessionAudienceLine:
        heldForFaq && activeSubject?.serviceId === heldForFaq.id
          ? (activeSubject.audienceLine ?? session?.audienceLine ?? heldLineNow)
          : held && session?.serviceId === held.id
            ? session.audienceLine
            : heldLineNow,
      mode: faqMode,
      force: forceFaq,
    })
    if (faq.handled) {
      if (opts.conversationId) {
        if (faq.clearSubject) {
          clearActiveCatalogSubject(db, tenantId, opts.conversationId)
        } else if (faq.subject) {
          rememberSubject(opts.conversationId, {
            serviceId: faq.subject.serviceId,
            alternativeServiceIds: faq.subject.alternativeServiceIds,
            variantIds: faq.subject.variantIds,
            audienceLine: faq.subject.audienceLine,
            source: faqMode === 'offer' ? 'faq_offer' : 'faq_clarification',
          })
        }
      }
      return faq.replyText
    }
  }

  const afternoon = ambiguousAfternoonHour(body, cnv)
  if (afternoon) return afternoon

  // Após «qual tipo?/quais zonas?» por pergunta de preço, o turno seguinte
  // («Relaxante», «Axila») já não traz «valor» no texto — mas ainda é preço.
  // Sem isto, rememberZonesWhenKnown cede ao autobook e o modelo inventa
  // «não tenho o valor» (staging Massagem, 20/11/2026).
  // Não misturar com `asksPrice`: «Masculina» após preço precisa de `lineOnly`
  // (INT-05) para devolver a tabela, não para reperguntar zonas.
  const historyMsgsForPrice =
    opts.turn?.messages ??
    (opts.conversationId
      ? listMessages(db, tenantId, { conversationId: opts.conversationId, limit: 40 }).messages
      : [])
  const inboundForPendingPrice = [
    source,
    ...historyMsgsForPrice
      .filter((message) => message.direction === 'inbound')
      .map((message) => message.body)
      .reverse()
      .filter((body) => body !== source),
  ]
  const outboundForPendingPrice = historyMsgsForPrice
    .filter((message) => message.direction === 'outbound')
    .map((message) => message.body)
    .reverse()
  const pendingPriceEarly = pendingPriceClarification(
    inboundForPendingPrice,
    outboundForPendingPrice,
  )
  const asksPrice = asksCatalogPrice(source)
  const asksDuration = CATALOG_DURATION_ASK.test(source)
  const openPeriod = hasPeriod(source) && !CLOCK.test(source)
  const lineOnly = explicit != null && !asksPrice && !hasPeriod(source) && !CLOCK.test(source)
  // Zonas já ditas, sem dia nem preço: grava a escolha e cede ao autodraft /
  // tryAiAutoBook (oferta de slots + lista Horários, DEC-135). Sai antes da
  // recusa de géneros sem linha (nomes homónimos F/M no catálogo completo).
  // Com clarificação de preço pendente, não roubar o turno para slots.
  if (
    !pendingPriceEarly &&
    rememberZonesWhenKnown(
      db,
      tenantId,
      services,
      source,
      session,
      heldLineNow,
      clock,
      opts.conversationId,
      opts.turn,
      deferred,
    )
  ) {
    return null
  }

  const mixedVisit = mixedAudienceRefusal(services, source, cnv, session, heldLineNow)
  if (mixedVisit) return mixedVisit

  // Handoffs e ambiguidade de serviço — sem roubar o funil de linha/zonas/dia.
  const bookingMatch = resolveBookingObject({
    text: source,
    services,
    session: session
      ? {
          serviceId: session.serviceId,
          audienceLine: session.audienceLine,
          variantIds: session.variantIds,
        }
      : null,
    heldAudienceLine: heldLineNow,
    conversationId: cnv,
  })
  if (bookingMatch.kind === 'handoff') {
    if (bookingMatch.handoffReason === 'terceiro') {
      // Allowlist (#448 / leva 3): decisão DEC-083 vs frase própria — fora do catálogo.
      return 'Para agendar para outra pessoa, a equipe precisa continuar este atendimento.'
    }
    if (bookingMatch.handoffReason === 'multiplos_servicos') {
      const fb = 'Neste momento marcamos um serviço de cada vez. Qual você quer primeiro?'
      return sayAct('varios_servicos', cnv, {}, fb)
    }
    // Hora / «sim» / período: deixa o autobook seguir; não declarar «inexistente».
    if (
      bookingMatch.handoffReason === 'inexistente' &&
      !CLOCK.test(body) &&
      !hasPeriod(source) &&
      !SHORT_CONFIRM.test(body.trim())
    ) {
      // Prática 10 / #512: dizer o que faltou + opções reais; sem link Google.
      const pedido = catalogMissHint(source, services)
      // DEC-141: o termo (só ele) vira sugestão de sinónimo para a owner.
      recordUnmatchedTerm(db, tenantId, pedido, clock)
      return serviceNotFoundReply(cnv, {
        pedido,
        lista: catalogServiceList(services),
      })
    }
    if (bookingMatch.handoffReason === 'historico_indisponivel') {
      const fb = 'Não tenho o detalhe da sua visita anterior aqui. Qual serviço você quer agora?'
      return sayAct('historico_indisponivel', cnv, {}, fb)
    }
    if (bookingMatch.handoffReason === 'catalogo_vazio') {
      return serviceChangedReply(cnv)
    }
  }
  // Clarify de serviço só com intenção de marcar/agendar — «oi» / «fazem pacote…» ficam no extrator.
  // Pergunta curta «Vocês fazem botox?» fecha antes via handoff `inexistente` (#512).
  const bookingIntent =
    /\b(quero|gostaria|marcar|agendar|horario|horário|disponi|vaga|fazer|preciso)\b/i.test(source)
  if (
    bookingMatch.kind === 'clarify' &&
    bookingMatch.question &&
    bookingMatch.missing.includes('servico') &&
    bookingIntent &&
    !inPlay &&
    !asksPrice &&
    !openPeriod &&
    !CLOCK.test(body) &&
    !CLOCK.test(source) &&
    !SHORT_CONFIRM.test(body.trim())
  ) {
    // DEC-190: extrator preenche service antes do eco de clarify.
    if (opts.preferExtractService) return null
    if (opts.conversationId && bookingMatch.serviceId) {
      saveSession(opts.conversationId, { serviceId: bookingMatch.serviceId })
    }
    return bookingMatch.question
  }

  const availabilityServices = servicesForAvailabilityAsk(services, source)
  const serviceAvailabilityAsk =
    /\b(?:voc[eê]s\s+t[eê]m|vcs\s+t[eê]m|(?:t[eê]m|fazem)\s+(?:massagem|drenagem|depila|botox))\b/i.test(source) &&
    availabilityServices.length > 0
  if (serviceAvailabilityAsk && !asksPrice && !asksDuration) {
    const lines = availabilityServices.map((service) => {
      const preço =
        service.priceCents != null ? formatBRL(service.priceCents) : 'valor a confirmar com a equipe'
      return `${service.name}: ${preço}, ${service.durationMinutes} min.`
    })
    const fb =
      lines.length === 1
        ? `Sim, temos ${lines[0]}. Quer que eu veja horários?`
        : `Temos estes serviços:\n${lines.join('\n')}\nQuer que eu veja horários?`
    return sayAct('informar_preco', cnv, { preço: lines.join('; '), duração: '' }, fb)
  }

  // Preço pedido no turno anterior e serviço nomeado agora («Qual serviço?» → «Bronzeamento»).
  const priceAsked = asksPrice || (pendingPriceEarly && namedService.length > 0)
  // Vários serviços em jogo: nomeados neste turno («quanto custa a depilação a laser?») ou, sem
  // nome no turno, o sujeito com alternativas («Vocês fazem depilação a laser?» → «e quanto
  // custa?», staging 05/12/2026). Responde o preço de cada um; antes saía o do primeiro ou o de
  // «Depilação».
  const priceGroup: ServiceRow[] =
    namedService.length > 1
      ? namedService
      : namedService.length === 0 && activeHeld && inPlay === activeHeld
        ? [
            activeHeld,
            ...(activeSubject?.alternativeServiceIds ?? [])
              .map((id) => services.find((service) => service.id === id))
              .filter((service): service is ServiceRow => service != null),
          ]
        : []
  if (priceAsked && priceGroup.length > 1) {
    if (opts.conversationId) {
      rememberSubject(opts.conversationId, {
        serviceId: priceGroup[0]!.id,
        alternativeServiceIds: priceGroup.slice(1).map((service) => service.id),
        variantIds: [],
        audienceLine: null,
        source: 'price',
      })
    }
    return `Os valores são:\n${priceGroup.map(servicePriceLine).join('\n')}`
  }
  // E-01 / E-07 / C-12: preço ou duração de serviço sem variantes — antes do early-return.
  if ((priceAsked || asksDuration) && svc) {
    const activeZones = svc.zones.filter((zone) => zone.active)
    if (activeZones.length === 0) {
      if (opts.conversationId) {
        rememberSubject(opts.conversationId, {
          serviceId: svc.id,
          variantIds: [],
          audienceLine: null,
          source: priceAsked || asksDuration ? 'price' : 'named_turn',
        })
      }
      if (priceAsked) {
        if (svc.priceCents == null) {
          return sayAct(
            'informar_preco_sem_cadastro',
            cnv,
            {},
            'A equipe confirma o valor.',
          )
        }
        const preço = formatBRL(svc.priceCents)
        const duração = String(svc.durationMinutes)
        const fb = `${preço}, ${duração} min. Quer que eu veja horários?`
        return sayAct('informar_preco', cnv, { preço, duração }, fb)
      }
      const duração = String(svc.durationMinutes)
      return sayAct('informar_duracao', cnv, { duração }, `${duração} min.`)
    }
  }

  const picksWholeCatalog = claimsWholeCatalog(source)
  if (picksWholeCatalog && opts.conversationId) {
    // Lista genérica não elege um serviço (DEC-223 invalidate).
    clearActiveCatalogSubject(db, tenantId, opts.conversationId)
  }
  if (!asksPrice && !asksDuration && !pendingPriceEarly && !openPeriod && !lineOnly && !picksWholeCatalog) {
    return null
  }
  // «Quero saber os preços» sem serviço nomeado, sem assunto nem sessão: pergunta qual, com a
  // lista real (acto aprovado `perguntar_servico`), sem modelo e sem eco DEC-151 (staging
  // 05/12/2026). O `svc` de recurso é só o 1.º serviço do catálogo e não responde a isto.
  // Só com substantivo de preço — «quanto» sozinho pode ser hora, tempo ou quantidade.
  if (
    !inPlay &&
    namedService.length === 0 &&
    asksPrice &&
    !pendingPriceEarly &&
    !picksWholeCatalog &&
    GENERIC_PRICE_NOUN.test(source)
  ) {
    const lista = catalogServiceList(services)
    if (lista) {
      return sayAct('perguntar_servico', cnv, { lista }, `Qual serviço você quer? Temos ${lista}.`, {
        requireInTemplate: ['{lista}'],
      })
    }
  }
  if (!svc) return null

  const active = svc.zones.filter((zone) => zone.active)
  const mixed = needsAudienceLine(active)
  // A linha só entra quando o serviço já está em jogo. Sem isso, não lista zonas duplicadas.
  if (mixed && !inPlay) return null

  const facts = scheduleFactsFromText(source)
  const sameFunnel = Boolean(session && session.serviceId === svc.id)
  // listMessages devolve ordem cronológica; filtramos ao início do funil e invertemos (mais novo primeiro).
  const historyMsgs =
    opts.turn?.messages ??
    (opts.conversationId
      ? listMessages(db, tenantId, { conversationId: opts.conversationId, limit: 40 }).messages
      : [])
  const inFunnel =
    sameFunnel && session
      ? funnelMessageFilter(
          historyMsgs,
          (message) => ({ direction: message.direction, at: message.createdAt ?? 0 }),
          session.updatedAt,
        )
      : null
  const funnelInboundNewestFirst = historyMsgs
    .filter((message) => message.direction === 'inbound' && (!inFunnel || inFunnel(message)))
    .map((message) => message.body)
    .reverse()
  const inboundNewestFirst = [source, ...funnelInboundNewestFirst.filter((body) => body !== source)]
  const funnelOutboundNewestFirst = historyMsgs
    .filter((message) => message.direction === 'outbound' && (!inFunnel || inFunnel(message)))
    .map((message) => message.body)
    .reverse()
  const pendingPrice = pendingPriceClarification(inboundNewestFirst, funnelOutboundNewestFirst)
  const carried = sameFunnel && session ? session.audienceLine : heldLineNow
  // Histórico só no funil activo (sessão do serviço). Após DEC-086 a sessão foi limpa.
  const historyLine = sameFunnel ? audienceLineFromClientTexts(inboundNewestFirst) : null
  // DEC-223: turno que não nomeia o serviço reusa linha/variante do sujeito.
  // Nome de serviço no texto vence — não herda a variante de outro assunto.
  const bareSubject =
    activeSubject && inPlay && activeSubject.serviceId === inPlay.id && !namedPick
      ? activeSubject
      : null
  const line = mixed
    ? (explicit ?? carried ?? historyLine ?? bareSubject?.audienceLine ?? null)
    : null
  // DEC-223: preço/duração bare (só sujeito activo) não escreve BookingFrame.
  // Com serviço/zona nomeados no texto (D4 bridge «Quero» após preço) ainda grava serviceId.
  const namedInTurn = Boolean(namedPick || serviceFromNamedZones(services, source))
  const bareInfoFromSubject =
    (asksPrice || pendingPriceEarly || asksDuration) && !namedInTurn
  if (opts.conversationId && inPlay && !bareInfoFromSubject) {
    const patch: ScheduleSessionPatch = { serviceId: inPlay.id }
    if (explicit || (mixed && line)) patch.audienceLine = line
    else if (mixed && !line) patch.audienceLine = null
    // #472: day_label deixa de ser gravado — resolver data absoluta (CF-21).
    if (facts.dayLabel) {
      const settings = ensureClinicSettings(db, tenantId, clock)
      const tz = settings.timezone || 'America/Sao_Paulo'
      const today = clinicCivilDateFromUtc(tz, clock.nowMs())
      const absolute =
        [...extractDates(source, today)][0] ??
        [...extractDates(facts.dayLabel, today)][0] ??
        null
      if (absolute) patch.date = absolute
    }
    if (facts.period) patch.period = facts.period
    // Dia novo sem período nomeado: não herdar manhã/tarde/noite do funil anterior.
    else if (facts.dayLabel) patch.period = null
    const sameService = session?.serviceId === inPlay.id
    const lineChanging =
      patch.audienceLine !== undefined &&
      patch.audienceLine !== (sameService ? session?.audienceLine : null)
    const existingDate = sameService
      ? (db.get<{ date: string | null }>(
          `SELECT date FROM schedule_sessions WHERE tenant_id = ? AND conversation_id = ?`,
          tenantId,
          opts.conversationId,
        )?.date ?? null)
      : null
    const dayChanging = patch.date !== undefined && patch.date !== existingDate
    const periodChanging = patch.period !== undefined && patch.period !== session?.period
    if (lineChanging || dayChanging || periodChanging || !sameService) {
      saveSession(opts.conversationId, patch)
    }
  }

  // FAQ de preço: faixa do catálogo — não pedir linha só para informar valor (TRE-94).
  // Com variante já resolvida (DEC-223), o preço bare usa essa opção, não a faixa do serviço.
  const subjectNamesVariant = (bareSubject?.variantIds.length ?? 0) > 0
  const priceFollowsSubject =
    subjectNamesVariant && (asksPrice || pendingPriceEarly || asksDuration)
  if (active.length > 0 && mixed && !line && !priceFollowsSubject) {
    if (asksPrice || pendingPriceEarly) {
      const overview = replyCatalogPriceOverview(svc, active, cnv, 'range')
      if (overview) return overview
    }
    if (asksDuration) {
      const durations = replyVariantDurationRange(svc, active, cnv)
      if (durations) return durations
    }
    return audienceLineQuestion(svc.name, cnv)
  }

  const scoped = mixed ? zonesForAudienceLine(active, line) : active
  const serviceIgnore = {
    ignoreWords: [svc.name, ...(svc.synonyms ?? [])],
    selectionMode: svc.variantSelection,
  }
  const namedRaw = scoped.length > 0 ? zonesNamedInText(source, scoped, serviceIgnore) : []
  // DEC-145: modo `uma` não fecha combinação de vários nomes.
  const namedFromText =
    allowsMultipleVariants(svc.variantSelection) || namedRaw.length <= 1 ? namedRaw : []
  // DEC-223: turno bare («Qual o valor?») reusa variantes do sujeito activo.
  const subjectZones =
    namedFromText.length === 0 &&
    bareSubject &&
    bareSubject.variantIds.length > 0 &&
    scoped.length > 0
      ? scoped.filter((zone) => bareSubject.variantIds.includes(zone.id))
      : []
  const named = namedFromText.length > 0 ? namedFromText : subjectZones
  const namedOk = named.length > 0 && !variantAudiencesConflict(named)
  // D4 / PR-D: pergunta de preço ou duração NÃO grava variante no quadro de marcação.
  // O adaptador responde o catálogo; ask_info fica implícito (sem write).
  // Inclui clarificação de preço pendente («Relaxante» após «qual tipo?»).
  if (
    opts.conversationId &&
    inPlay &&
    namedOk &&
    !asksPrice &&
    !pendingPriceEarly &&
    !asksDuration
  ) {
    saveSession(opts.conversationId, {
      serviceId: inPlay.id,
      variantIds: named.map((zone) => zone.id),
    })
  }
  const chosenEarlier =
    sameFunnel && scoped.length > 0
      ? zonesChosenInClientTexts(inboundNewestFirst, scoped, serviceIgnore)
      : { zones: [] as typeof scoped, ambiguous: false }
  // A gravação da sessão não avança updated_at no mesmo serviço, então a mensagem
  // que escolheu as zonas pode ficar de fora da janela. Os ids da sessão contam.
  const sessionZones =
    sameFunnel && session?.variantIds?.length && scoped.length > 0
      ? scoped.filter((zone) => session.variantIds!.includes(zone.id))
      : []
  const sessionKept =
    session?.variantIds != null &&
    session.variantIds.length > 0 &&
    sessionZones.length === session.variantIds.length

  if (pendingPrice && active.length > 0 && inPlay && named.length === 0) {
    const pool = scoped.length > 0 ? scoped : active
    if (lineOnly && line) {
      if (opts.conversationId && inPlay && line) {
        const patch: ScheduleSessionPatch = {
          serviceId: inPlay.id,
          audienceLine: line,
        }
        if (catalogVersion != null && catalogVersion !== '') {
          patch.catalogVersion = catalogVersion
        }
        saveScheduleSession(db, tenantId, opts.conversationId, patch, clock)
      }
      const table = replyVariantPriceTable(svc, pool, cnv)
      if (table) return table
    }
    if (picksWholeCatalog) {
      return replyVariantPriceTable(svc, pool, cnv)
    }
  }

  // Duração sem opção nomeada: faixa das opções da linha (ou todas). Sem preço pedido.
  if (active.length > 0 && named.length === 0 && asksDuration && !asksPrice && !pendingPriceEarly) {
    if (opts.conversationId && inPlay) {
      rememberSubject(opts.conversationId, {
        serviceId: inPlay.id,
        variantIds: [],
        audienceLine: line,
        source: 'price',
      })
    }
    const durations = replyVariantDurationRange(svc, scoped.length > 0 ? scoped : active, cnv)
    if (durations) return durations
  }

  // Zonas já ditas neste funil (sessão do serviço + mensagens desde o início do funil).
  if (
    active.length > 0 &&
    named.length === 0 &&
    !asksPrice &&
    sameFunnel &&
    (chosenEarlier.zones.length > 0 || sessionKept) &&
    !chosenEarlier.ambiguous &&
    !(pendingPrice && picksWholeCatalog)
  ) {
    return null
  }

  // FAQ de preço sem zona/tipo: lista com R$ (`uma`) ou faixa (zonas). Sem handoff.
  // Inclui o preço pedido no turno anterior («Qual serviço?» → «Massagem»): antes só o preço
  // dito neste turno contava e o serviço com tipos caía no modelo (matriz, 05/12/2026).
  if (active.length > 0 && named.length === 0 && (asksPrice || pendingPriceEarly) && opts.conversationId) {
    const pool = scoped.length > 0 ? scoped : active
    const overview = replyCatalogPriceOverview(svc, pool, cnv)
    if (overview) return overview
    return variantListQuestion(svc.name, variantKindForAsk(svc), pool, cnv, {
      selectionMode: svc.variantSelection,
    })
  }

  // Texto «Feminina»/«Masculina» (lineOnly): cede ao tryAiAutoBook para a
  // lista Opções (DEC-133). Se o catálogo devolver a frase aqui, o autodraft
  // manda só «Falar com a equipe» — e na race com o toque M5 sai em dobro
  // (staging Paulo 09/11/2026). Grava a linha já: o deferred do catálogo não
  // é flushed quando devolvemos null (mesmo padrão que rememberZonesWhenKnown).
  if (active.length > 0 && named.length === 0 && lineOnly) {
    if (opts.conversationId && inPlay && line) {
      const patch: ScheduleSessionPatch = {
        serviceId: inPlay.id,
        audienceLine: line,
      }
      if (catalogVersion != null && catalogVersion !== '') {
        patch.catalogVersion = catalogVersion
      }
      saveScheduleSession(db, tenantId, opts.conversationId, patch, clock)
    }
    return null
  }
  if (active.length > 0 && named.length === 0 && openPeriod) {
    const pool = scoped.length > 0 ? scoped : active
    return variantListQuestion(svc.name, variantKindForAsk(svc), pool, cnv, {
      selectionMode: svc.variantSelection,
    })
  }

  // `pendingPrice` / `pendingPriceEarly`: a cliente respondeu ao pedido de tipo
  // sem repetir «valor» — ainda assim devolve o preço cadastrado (Massagem).
  if ((asksPrice || asksDuration || pendingPrice || pendingPriceEarly) && named.length === 1) {
    const z = named[0]!
    if (opts.conversationId && inPlay) {
      rememberSubject(opts.conversationId, {
        serviceId: inPlay.id,
        variantIds: [z.id],
        audienceLine: line,
        source: 'price',
      })
    }
    const preço = z.priceCents == null ? 'a equipe confirma o valor' : formatBRL(z.priceCents)
    const duração = String(z.durationMinutes)
    const fb = `${z.name} custa ${preço} e dura ${duração} min.`
    return sayAct(
      'informar_preco_variante',
      cnv,
      { variante: z.name, preço, duração },
      fb,
    )
  }

  if ((asksPrice || asksDuration || pendingPrice || pendingPriceEarly) && named.length >= 2) {
    if (textNamesMixAudiences(source, named)) {
      return mixedAudienceReply(cnv)
    }
    if (opts.conversationId && inPlay) {
      rememberSubject(opts.conversationId, {
        serviceId: inPlay.id,
        variantIds: named.map((zone) => zone.id),
        audienceLine: line,
        source: 'price',
      })
    }
    const minutes = named.reduce((n, z) => n + z.durationMinutes, 0)
    const missing = named.some((z) => z.priceCents == null)
    const cents = named.reduce((n, z) => n + (z.priceCents ?? 0), 0)
    const preço = missing ? 'a equipe confirma o valor' : formatBRL(cents)
    const duração = String(minutes)
    // DEC-090: duração de atendimento ok; nunca citar intervalo/buffer da agenda ao cliente.
    const fb = `No total, ficam ${preço} e ${duração} min de atendimento.`
    return sayAct('informar_preco_soma', cnv, { preço, duração }, fb)
  }

  if (!asksPrice && active.length === 0 && openPeriod) return null
  return null
}
