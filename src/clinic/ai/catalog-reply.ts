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
import { spokenHour } from '../scheduling/spoken-time'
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
  catalogInfoAsk,
  isCatalogInfoAsk,
  isShortBookingAffirm,
} from './booking-intent-text'
import { sayAct } from './dialogue-acts'
import {
  askIncludesPrice,
  catalogAskOf,
  getCatalogPendingAsk,
  setCatalogPendingAsk,
  type CatalogAsk,
} from './catalog-pending-ask'
import { answerCatalogInfo, type CatalogInfoSubject } from './catalog-info-table'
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
import { catalogPlan, type CatalogReplyPlan } from './reply-plan'
import {
  handleFaqCatalog,
  inferredServiceLine as inferredServiceText,
  isCatalogClarificationAsk,
  isCatalogOfferAsk,
} from './faq-clarification'

const WHO = /\b(quem faz|quem atende|qual sala|em qual sala)\b/i
/** Palavras que nomeiam o preço (preço, custa, valor, orçamento, tabela), sem «quanto»: basta para perguntar o serviço. */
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

/** «às 3» sem manhã/tarde/noite não é 3h. 8–23 e HH:MM ficam como estão; a resposta diz «15h». */
function ambiguousAfternoonHour(text: string, conversationId: string): string | null {
  const hour = parseTemporal(text, { civilDate: '1970-01-01' }).ambiguousAfternoonHour
  if (hour == null) return null
  const hora24 = spokenHour((hour + 12) * 60)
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
 * dia nem horário. Grava a escolha na sessão e devolve null para o turno
 * voltar ao autodraft. Até à DEC-202 o autodraft seguia para a oferta de
 * horários no chat (DEC-135, função `tryAiAutoBook`, já removida); hoje o
 * chat não marca e o pedido de vaga recebe o «Abrir agenda».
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
        // não é flushed — quem recebe o turno a seguir lê o tipo no quadro.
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
  // Cede o turno ao autodraft: evita mixedAudienceRefusal sem linha e o
  // perguntar_horario em prosa que só levava «Falar com a equipe».
  return true
}

/**
 * Saídas de `catalogReply` (ADR-0019, DEC-243): cada resposta do catálogo tem um ponto de decisão
 * estável, para medir a sua precisão no corpus e para o registo `decision-points.ts` dizer se a
 * regra decide sozinha ou é só pista para o classificador.
 */
/**
 * Termo solto que parece o nome de um serviço (ADR-0019 §3.4(2)): até 3 palavras, sem pergunta e
 * sem abrir com forma interrogativa ou de consulta («vocês fazem…», «tem…», «quanto…»). É a única
 * classe em que o eco «Não entendi «x»» continua a decidir; o corpus mede-a como `decide`.
 */
const QUESTION_OPENER_RE =
  /^(?:voc[eê]s?|vcs|tem|t[eê]m|fazem|faz|quanto|quando|qual|quais|onde|como|que|o\s+que|pode|podem|d[aá]|aceita|aceitam|existe|h[aá])\b/i
export function isBareServiceTerm(text: string): boolean {
  const body = text.trim()
  if (!body || body.includes('?')) return false
  const words = body.split(/\s+/).filter(Boolean)
  if (words.length > 3) return false
  return !QUESTION_OPENER_RE.test(body)
}

export type CatalogExit =
  | 'local'
  | 'expediente'
  | 'faq_clinica'
  | 'quem_faz'
  | 'faq_oferta'
  | 'faq_clarificacao'
  | 'hora_ambigua'
  | 'recusa_mistura'
  | 'terceiro'
  | 'varios_servicos'
  | 'servico_inexistente'
  | 'historico_indisponivel'
  | 'catalogo_mudou'
  | 'perguntar_servico'
  | 'servicos_disponiveis'
  | 'preco_duracao'
  /** ADR-0020 §5.6: só duração, pedida neste turno («quanto tempo dura…»): sessão ou efeito? */
  | 'duracao'
  | 'preco_sem_servico'
  | 'perguntar_linha'
  | 'perguntar_variantes'

/**
 * Saídas que respondem com um facto do cadastro, ou esclarecem um serviço já reconhecido (linha,
 * variante, serviço que mudou). Uma etiqueta de informação do classificador só aceita estas
 * (ADR-0019 §3.4, DEC-239): o eco «Não entendi», «Qual serviço?» e as saídas da escolha de horário
 * não são resposta a uma pergunta de informação.
 */
export const CATALOG_FACT_EXITS: ReadonlySet<CatalogExit> = new Set<CatalogExit>([
  'local',
  'expediente',
  'faq_clinica',
  'quem_faz',
  'faq_oferta',
  'faq_clarificacao',
  'servicos_disponiveis',
  'preco_duracao',
  'duracao',
  // DEC-246: «Qual serviço?» a um pedido de preço é esclarecer a pergunta de informação; com a
  // etiqueta `price` e sem serviço escolhido pelo classificador, continua a ser a resposta.
  'preco_sem_servico',
  'perguntar_linha',
  'perguntar_variantes',
  'historico_indisponivel',
  'catalogo_mudou',
])

type CatalogReplyOpts = Parameters<typeof catalogReplyCore>[4]
type PlanTraits = Partial<
  Pick<CatalogReplyPlan, 'kind' | 'missing' | 'severalPrices' | 'redactorFact' | 'redactorFactWhole' | 'descriptionText' | 'faqEntry'>
>

/** Texto determinístico, ou null para seguir o modelo / a proposta. */
export function catalogReply(
  db: ClinicDb,
  tenantId: string,
  text: string,
  clock: Clock,
  opts: CatalogReplyOpts = {},
): string | null {
  return catalogReplyCore(db, tenantId, text, clock, opts)
}

/**
 * A mesma resposta com o que ela é (ADR-0020 §3.1): o handler escolhe botões e alertas por este
 * plano, nunca pelo corpo.
 */
export function catalogReplyPlan(
  db: ClinicDb,
  tenantId: string,
  text: string,
  clock: Clock,
  opts: CatalogReplyOpts = {},
): CatalogReplyPlan | null {
  let traits: (PlanTraits & { exit: CatalogExit }) | null = null
  const reply = catalogReplyCore(db, tenantId, text, clock, opts, (exit, t) => {
    traits = { exit, ...t }
  })
  return reply ? catalogPlan(reply, traits ?? {}) : null
}

function catalogReplyCore(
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
    /** ADR-0019: chamado com a saída que respondeu, ou que cedeu ao modelo por ser pista. */
    onExit?: (exit: CatalogExit, deferred: boolean) => void
    /**
     * ADR-0019: `true` → esta saída é pista, não decisão: devolve null **antes** de qualquer
     * gravação, para o turno seguir ao classificador. Só o caminho do léxico passa isto; o
     * handler de uma etiqueta do classificador nunca (a etiqueta já decidiu).
     */
    deferExit?: (exit: CatalogExit) => boolean
    /**
     * DEC-246(3): serviço que o classificador escolheu na lista fechada, já validado no DO. Só
     * vale quando o léxico não reconheceu nenhum serviço; é tratado como o serviço nomeado.
     */
    subjectServiceId?: string | null
  } = {},
  planSink?: (exit: CatalogExit, traits: PlanTraits) => void,
): string | null {
  const body = text.trim()
  if (!body) return null
  /** A saída cede ao modelo? Chamar antes de gravar estado. */
  const defers = (id: CatalogExit): boolean => {
    if (opts.deferExit?.(id) !== true) return false
    opts.onExit?.(id, true)
    return true
  }
  /** Regista a saída que respondeu. */
  const exit = (id: CatalogExit, reply: string | null, traits: PlanTraits = {}): string | null => {
    if (reply) {
      opts.onExit?.(id, false)
      planSink?.(id, traits)
    }
    return reply
  }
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
    if (defers('local')) return null
    const settings = ensureClinicSettings(db, tenantId, clock)
    const link = settings.googleBusinessUrl.trim()
    // DEC-211: sem link cadastrado, a equipe confirma.
    if (!link) {
      return exit(
        'local',
        sayAct('informar_local_sem_cadastro', cnv, {}, 'Não tenho a localização cadastrada; a equipe confirma.'),
        { missing: true },
      )
    }
    // DEC-211: corpo sem URL; o envio anexa cta_url «Abrir mapa» (um toque).
    return exit(
      'local',
      sayAct('informar_local_link', cnv, { link }, 'Estamos aqui — abra o mapa para ver o caminho.'),
      { kind: 'mapa' },
    )
  }
  if (!isCatalogInfoAsk(body)) {
    let hoursMissing = false
    const hoursReply = buildOpeningHoursReply(db, tenantId, clock, body, cnv, () => {
      hoursMissing = true
    })
    if (hoursReply) return defers('expediente') ? null : exit('expediente', hoursReply, { missing: hoursMissing })
  }

  const frameCold = opts.conversationId ? getBookingFrame(db, tenantId, opts.conversationId) : null
  const midFunnelCatalog = Boolean(frameCold?.serviceId)
  // DEC-185 / DEC-244: a FAQ publicada responde pelo que casa. Pedido de agenda contra pergunta
  // decide-o a ordem do turno, antes do catálogo (`ordem.link.*` no léxico; etiqueta `agendar` ou
  // `misto` com o classificador). Uma guarda por palavras de agenda sobre a frase inteira (período,
  // dia, relógio, «quero», «preciso») repetia essa decisão aqui e tirava a FAQ a «tem
  // estacionamento? vou à noite» e a «o que preciso levar?», também com a etiqueta `faq_clinic` já
  // decidida. Prova: `faq-agenda-words.test.ts` (paráfrases e controlo de pedidos de horário).
  if (!midFunnelCatalog) {
    const knowledge = answerClinicKnowledge(db, tenantId, body)
    if (knowledge) {
      if (defers('faq_clinica')) return null
      // DEC-210: a entrada do sinal responde com o texto completo (sinal + regras gerais).
      // DEC-294: a entrada casada por palavras não sabe se responde a tudo o que foi perguntado
      // («Aceitam cartão no dia? E precisa pagar sinal?»). Com uma etiqueta de informação ela vai ao
      // redator como facto, como a descrição de um serviço (§5.4); `parcial` junta a frase da parte
      // em falta e o alerta. Sem classificador, responde como antes.
      if (knowledge.entry.sourceKey === KNOWLEDGE_SIGNAL_SOURCE_KEY) {
        const full = buildCancellationPolicyReply(db, tenantId, clock)
        if (full) return exit('faq_clinica', full, { redactorFact: full, redactorFactWhole: true })
      }
      // DEC-295: a entrada viaja com o texto, para a redação segundo a conversa (texto = reserva).
      // DEC-294: com o classificador e sem a redação ligada, o mesmo texto vai ao redator como facto
      // inteiro. Quem decide qual dos dois corre é o handler de informação (a redação ganha se ligada).
      return exit('faq_clinica', knowledge.replyText, {
        redactorFact: knowledge.replyText,
        redactorFactWhole: true,
        faqEntry: { id: knowledge.entry.id, answer: knowledge.replyText },
      })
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
  const lexicalNamed = namedServices(services, source)
  // DEC-246(3): o léxico ganha; sem nome reconhecido, o serviço do classificador é o sujeito.
  const classifierSubject =
    lexicalNamed.length === 0 && opts.subjectServiceId
      ? services.find((service) => service.id === opts.subjectServiceId && service.active)
      : undefined
  const targets = classifierSubject ? [classifierSubject] : poolFor(services, body)
  const who = WHO.test(body)
  if (who) {
    if (defers('quem_faz')) return null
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
    return exit('quem_faz', sayAct('informar_quem_faz', cnv, { pessoas }, fallback))
  }

  const namedService = classifierSubject ? [classifierSubject] : lexicalNamed
  const namedPick =
    namedService.find((service) => service.zones.some((zone) => zone.active)) ?? namedService[0]
  const held = session ? services.find((service) => service.id === session.serviceId) : undefined
  const activeHeld = activeSubject
    ? services.find((service) => service.id === activeSubject.serviceId)
    : undefined

  // Pergunta pendente (DEC-222, `catalog-pending-ask.ts`): o que o backend perguntou para responder
  // a um preço/duração. Vale se o turno lhe responde (nomeia um serviço, a linha ou uma opção).
  const historyMsgs =
    opts.turn?.messages ??
    (opts.conversationId
      ? listMessages(db, tenantId, { conversationId: opts.conversationId, limit: 40 }).messages
      : [])
  const lastOutboundBody =
    [...historyMsgs].reverse().find((message) => message.direction === 'outbound')?.body ?? null
  const pendingAsk = opts.conversationId
    ? getCatalogPendingAsk(db, tenantId, opts.conversationId, { nowMs: clock.nowMs(), lastOutboundBody })
    : null
  const pendingService = pendingAsk?.serviceId
    ? services.find((service) => service.id === pendingAsk.serviceId)
    : undefined
  const namesOptionOf = (service: ServiceRow | undefined): boolean =>
    Boolean(
      service &&
        zonesNamedInText(
          source,
          service.zones.filter((zone) => zone.active),
          { ignoreWords: [service.name, ...(service.synonyms ?? [])] },
        ).length > 0,
    )
  const pendingAnswered =
    pendingAsk != null &&
    (namedService.length > 0 ||
      serviceFromNamedZones(services, source) != null ||
      (pendingAsk.expects !== 'service' &&
        (explicit != null || namesOptionOf(pendingService) || claimsWholeCatalog(source))))
  const textAsk = catalogAskOf(catalogInfoAsk(source))
  /** Preço/duração deste turno, ou o da pergunta pendente a que o turno responde. */
  const ask: CatalogAsk | null = textAsk ?? (pendingAnswered ? pendingAsk!.ask : null)
  const askFromPending = textAsk == null && ask != null

  // Nome no turno vence; senão o serviço da pergunta pendente; senão sujeito DEC-223; senão
  // sessão de booking; senão zonas.
  const inPlay =
    namedPick ??
    (askFromPending ? pendingService : undefined) ??
    activeHeld ??
    held ??
    serviceFromNamedZones(services, source)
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
      inferred: classifierSubject != null,
    })
    const faqExit: CatalogExit = faqMode === 'offer' ? 'faq_oferta' : 'faq_clarificacao'
    if (faq.handled && !(!forceFaq && defers(faqExit))) {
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
      const faqTraits: PlanTraits =
        faq.replyKind === 'missing'
          ? { missing: true }
          : faq.replyKind === 'which_service'
            ? { kind: 'qual_servico' }
            : {}
      return exit(faqExit, faq.replyText, {
        ...faqTraits,
        ...(faq.redactorFact ? { redactorFact: faq.redactorFact } : {}),
        ...(faq.descriptionText ? { descriptionText: faq.descriptionText } : {}),
      })
    }
    if (faq.handled) return null
  }

  const afternoon = ambiguousAfternoonHour(body, cnv)
  if (afternoon) return defers('hora_ambigua') ? null : exit('hora_ambigua', afternoon)

  const asksPrice = askIncludesPrice(textAsk)
  const openPeriod = hasPeriod(source) && !CLOCK.test(source)
  const lineOnly = explicit != null && !asksPrice && !hasPeriod(source) && !CLOCK.test(source)
  // Zonas já ditas, sem dia nem preço: grava a escolha e cede ao autodraft
  // (sem oferta de horários no chat desde a DEC-202). Sai antes da
  // recusa de géneros sem linha (nomes homónimos F/M no catálogo completo).
  // Com preço/duração em jogo (deste turno ou pendente), não roubar o turno para slots.
  if (
    ask == null &&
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
  if (mixedVisit) return defers('recusa_mistura') ? null : exit('recusa_mistura', mixedVisit)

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
      if (defers('terceiro')) return null
      return exit('terceiro', 'Para agendar para outra pessoa, a equipe precisa continuar este atendimento.')
    }
    if (bookingMatch.handoffReason === 'multiplos_servicos') {
      const fb = 'Neste momento marcamos um serviço de cada vez. Qual você quer primeiro?'
      if (defers('varios_servicos')) return null
      return exit('varios_servicos', sayAct('varios_servicos', cnv, {}, fb))
    }
    // Hora / «sim» / período: deixa o autobook seguir; não declarar «inexistente».
    if (
      bookingMatch.handoffReason === 'inexistente' &&
      !CLOCK.test(body) &&
      !hasPeriod(source) &&
      !SHORT_CONFIRM.test(body.trim())
    ) {
      // Prática 10 / #512: dizer o que faltou + opções reais; sem link Google.
      // ADR-0019 §3.4 (passo 5): o eco só fica para um termo solto que parece nome de serviço que
      // não existe. Pergunta, frase longa ou pedido de outra coisa não são «serviço inexistente»:
      // vão ao classificador e, sem etiqueta fechada, ao redator.
      if (!isBareServiceTerm(source)) return null
      if (defers('servico_inexistente')) return null
      const pedido = catalogMissHint(source, services)
      // DEC-141: o termo (só ele) vira sugestão de sinónimo para a owner.
      recordUnmatchedTerm(db, tenantId, pedido, clock)
      return exit(
        'servico_inexistente',
        serviceNotFoundReply(cnv, {
          pedido,
          lista: catalogServiceList(services),
        }),
      )
    }
    if (bookingMatch.handoffReason === 'historico_indisponivel') {
      const fb = 'Não tenho o detalhe da sua visita anterior aqui. Qual serviço você quer agora?'
      if (defers('historico_indisponivel')) return null
      return exit('historico_indisponivel', sayAct('historico_indisponivel', cnv, {}, fb))
    }
    if (bookingMatch.handoffReason === 'catalogo_vazio') {
      return defers('catalogo_mudou') ? null : exit('catalogo_mudou', serviceChangedReply(cnv))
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
    !ask &&
    !openPeriod &&
    !CLOCK.test(body) &&
    !CLOCK.test(source) &&
    !SHORT_CONFIRM.test(body.trim())
  ) {
    // DEC-190: extrator preenche service antes do eco de clarify.
    if (opts.preferExtractService) return null
    // ADR-0019 §3.4 (passo 5): «Qual serviço?» sem nenhum serviço reconhecido não é facto do
    // cadastro. Só esclarece quando a frase já aponta para um serviço (variante, «Seria X?»).
    if (!bookingMatch.serviceId) return null
    if (defers('perguntar_servico')) return null
    if (opts.conversationId && bookingMatch.serviceId) {
      saveSession(opts.conversationId, { serviceId: bookingMatch.serviceId })
    }
    return exit('perguntar_servico', bookingMatch.question)
  }

  const availabilityServices = servicesForAvailabilityAsk(services, source)
  const serviceAvailabilityAsk =
    /\b(?:voc[eê]s\s+t[eê]m|vcs\s+t[eê]m|(?:t[eê]m|fazem)\s+(?:massagem|drenagem|depila|botox))\b/i.test(source) &&
    availabilityServices.length > 0
  if (serviceAvailabilityAsk && !ask) {
    if (defers('servicos_disponiveis')) return null
    const lines = availabilityServices.map((service) => {
      const preço =
        service.priceCents != null ? formatBRL(service.priceCents) : 'valor a confirmar com a equipe'
      return `${service.name}: ${preço}, ${service.durationMinutes} min.`
    })
    // DEC-202: só informa; o caminho para marcar é o botão «Abrir agenda».
    const fb =
      lines.length === 1 ? `Sim, temos ${lines[0]}` : `Temos estes serviços:\n${lines.join('\n')}`
    // ADR-0020 §5.11: a frase só responde a «fazem X?». Com uma etiqueta do classificador que não
    // seja essa (aspecto `o_que_e`), a linha do serviço vai ao redator como facto (como na §5.4).
    return exit(
      'servicos_disponiveis',
      sayAct('informar_servicos_disponiveis', cnv, { lista: lines.join('\n') }, fb, {
        requireInTemplate: [lines.length === 1 ? 'Sim, temos' : 'Temos estes'],
      }),
      { kind: 'facto_servico', severalPrices: lines.length > 1, redactorFact: lines.join(' ') },
    )
  }

  // Preço e duração (DEC-222): o turno reduz-se a pedido × sujeito e a tabela
  // (`catalog-info-table.ts`) responde. Aqui só se grava o estado que a resposta implica.
  const respond = (subject: CatalogInfoSubject): string | null => {
    // DEC-246: sem serviço reconhecido, «Qual serviço?» é pista — o nome pode ser popular ou
    // comercial («botox») e o classificador, com a lista dos serviços, pode reconhecê-lo.
    // ADR-0020 §5.6: «quanto tempo dura X?» tanto pede a sessão como o efeito («o resultado dura
    // quanto tempo?»); as palavras não os distinguem. Só duração, pedida neste turno, é a sua saída
    // (pista). Preço, e duração em resposta a uma pergunta do próprio código, continuam a decidir.
    const exitId: CatalogExit =
      subject.kind === 'none'
        ? 'preco_sem_servico'
        : ask === 'duration' && !askFromPending
          ? 'duracao'
          : 'preco_duracao'
    if (defers(exitId)) return null
    const raw = answerCatalogInfo(ask!, subject, cnv)
    // DEC-246(3): com o serviço escolhido pelo classificador, a resposta diz o nome do cadastro
    // antes do valor — a cliente não o escreveu, e só o nome lhe mostra se é o que pediu.
    const answer =
      classifierSubject && raw.text
        ? { ...raw, text: inferredServiceText(cnv, classifierSubject.name, raw.text) }
        : raw
    const traits: PlanTraits =
      answer.pending || answer.refusal || answer.unpriced
        ? {}
        : { kind: answer.total ? 'preco_total' : 'facto_servico', severalPrices: answer.several === true }
    if (!opts.conversationId || !answer.text) return exit(exitId, answer.text, traits)
    if (answer.pending) {
      setCatalogPendingAsk(
        db,
        tenantId,
        opts.conversationId,
        { ask: ask!, expects: answer.pending.expects, serviceId: answer.pending.serviceId, question: answer.text },
        clock,
      )
    }
    if (subject.kind === 'services') {
      rememberSubject(opts.conversationId, {
        serviceId: subject.services[0]!.id,
        alternativeServiceIds: subject.services.slice(1).map((service) => service.id),
        variantIds: [],
        audienceLine: null,
        source: 'price',
      })
    } else if (subject.kind === 'simple') {
      rememberSubject(opts.conversationId, {
        serviceId: subject.service.id,
        variantIds: [],
        audienceLine: null,
        source: 'price',
      })
    }
    return exit(exitId, answer.text, traits)
  }
  if (ask) {
    // Vários serviços em jogo: nomeados neste turno («quanto custa a depilação a laser?») ou, sem
    // nome no turno, o sujeito com alternativas («Vocês fazem depilação a laser?» → «e quanto
    // custa?», staging 05/12/2026).
    const group: ServiceRow[] =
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
    if (group.length > 1) return respond({ kind: 'services', services: group })
    if (!inPlay) {
      // O serviço de recurso (`svc`) é só o 1.º do catálogo: nunca responde a um preço.
      const canAsk = GENERIC_PRICE_NOUN.test(source) && !claimsWholeCatalog(source)
      return respond({ kind: 'none', canAsk, services })
    }
    if (!inPlay.zones.some((zone) => zone.active)) return respond({ kind: 'simple', service: inPlay })
    // Serviço com opções: depois de gravar a sessão (linha, dia), mais abaixo.
  }

  const picksWholeCatalog = claimsWholeCatalog(source)
  if (picksWholeCatalog && opts.conversationId) {
    // Lista genérica não elege um serviço (DEC-223 invalidate).
    clearActiveCatalogSubject(db, tenantId, opts.conversationId)
  }
  if (!ask && !openPeriod && !lineOnly && !picksWholeCatalog) {
    return null
  }
  if (!svc) return null

  const active = svc.zones.filter((zone) => zone.active)
  const mixed = needsAudienceLine(active)
  // A linha só entra quando o serviço já está em jogo. Sem isso, não lista zonas duplicadas.
  if (mixed && !inPlay) return null

  const facts = scheduleFactsFromText(source)
  const sameFunnel = Boolean(session && session.serviceId === svc.id)
  // listMessages devolve ordem cronológica; filtramos ao início do funil e invertemos (mais novo primeiro).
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
  const bareInfoFromSubject = ask != null && !namedInTurn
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
  const priceFollowsSubject = subjectNamesVariant && ask != null
  if (active.length > 0 && mixed && !line && !priceFollowsSubject) {
    if (ask) return respond({ kind: 'variants_need_line', service: svc, zones: active })
    return defers('perguntar_linha') ? null : exit('perguntar_linha', audienceLineQuestion(svc.name, cnv))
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
    ask == null
  ) {
    saveSession(opts.conversationId, {
      serviceId: inPlay.id,
      variantIds: named.map((zone) => zone.id),
    })
  }
  if (ask && active.length > 0) {
    // Linha dada em resposta à pergunta pendente («Masculina»): fica na sessão (INT-05).
    if (askFromPending && lineOnly && line && opts.conversationId && inPlay) {
      const patch: ScheduleSessionPatch = { serviceId: inPlay.id, audienceLine: line }
      if (catalogVersion != null && catalogVersion !== '') patch.catalogVersion = catalogVersion
      saveScheduleSession(db, tenantId, opts.conversationId, patch, clock)
    }
    const pool = scoped.length > 0 ? scoped : active
    if (named.length > 0 && !picksWholeCatalog) {
      if (opts.conversationId && inPlay) {
        rememberSubject(opts.conversationId, {
          serviceId: inPlay.id,
          variantIds: named.map((zone) => zone.id),
          audienceLine: line,
          source: 'price',
        })
      }
      return respond({
        kind: 'named_variants',
        service: svc,
        zones: named,
        mixesAudiences: named.length >= 2 && textNamesMixAudiences(source, named),
      })
    }
    return respond({ kind: 'variants', service: svc, zones: pool })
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

  // Zonas já ditas neste funil (sessão do serviço + mensagens desde o início do funil).
  if (
    active.length > 0 &&
    named.length === 0 &&
    sameFunnel &&
    (chosenEarlier.zones.length > 0 || sessionKept) &&
    !chosenEarlier.ambiguous
  ) {
    return null
  }

  // Texto «Feminina»/«Masculina» (lineOnly): cede o turno ao autodraft
  // (a lista Opções da DEC-133 saiu com a DEC-202). Se o catálogo devolver a frase aqui, o autodraft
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
    if (defers('perguntar_variantes')) return null
    return exit(
      'perguntar_variantes',
      variantListQuestion(svc.name, variantKindForAsk(svc), pool, cnv, {
        selectionMode: svc.variantSelection,
      }),
    )
  }

  return null
}
