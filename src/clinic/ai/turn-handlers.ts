/**
 * Handlers do turno (DEC-221 / DEC-239): o que o chat faz depois de saber a classe do turno.
 *
 * Uma só implementação por classe. Quem reconhece a classe — o léxico (`classifyTurn`, no
 * autodraft) ou o classificador por modelo (`llm-apply`) — entrega a etiqueta; a frase, o botão,
 * o teto de links e a passagem à equipe são decididos aqui, com as mesmas regras nos dois caminhos.
 * O modelo nunca chega a este ficheiro: só a etiqueta fechada dele.
 */
import { AI_ACTOR_ID, AI_ACTOR_NAME } from '../ai-actor'
import type { ClosedIntentLabel } from '../../ai/intent-classifier'
import type { Clock } from '../../db/clock'
import {
  CLIENT_WEB_LINKS_PER_CONVERSATION,
  CLIENT_WEB_TIME_PICK_BODY,
  clientWebAbrirAgendaLinkPurpose,
  clientWebRouteBody,
  countRecentWebLinks,
  isWebScheduleIntentExemptFromLinkLimit,
  openAgendaReplyButton,
} from '../../clientweb/offer'
import {
  isSlotTimePickByText,
  routeToClientWeb,
  servicesCitedInText,
  type ClientWebRoute,
  type RouteServiceHint,
} from '../../clientweb/route-intent'
import {
  clientWebLinkFieldsFromText,
  clientWebSchedulePrefsFromText,
} from '../../clientweb/route-context'
import { ensureClinicSettings } from '../config/settings'
import type { ClinicCaller } from '../envelopes'
import { ClinicError } from '../errors'
import { priceFollowupInteractiveButtons } from '../followup/post-booking'
import { sendOutboundMessageOp } from '../inbox/operations'
import type { SendOutboundInteractiveInput } from '../inbox/types'
import type { OutboxRow } from '../outbox'
import { formatBookedWhenAt } from '../scheduling/format-booked-when'
import { clinicCivilDateFromUtc } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import { isCatalogInfoAsk } from './booking-intent-text'
import { catalogListReply } from './catalog-list'
import { catalogMissHint } from './booking-object'
import { recordUnmatchedTerm } from '../config/unmatched-terms'
import { CATALOG_FACT_EXITS, catalogReply, catalogReplyPlan } from './catalog-reply'
import { catalogPlan, type CatalogReplyPlan } from './reply-plan'
import { ownAppointmentRoute } from './classify-turn'
import { FAQ_MISSING_DETAIL_BODY, FAQ_PARTIAL_DETAIL_SUFFIX } from './faq-clarification'
import {
  AI_TRANSPARENCY_TEXT,
  OFF_TOPIC_SMALL_TALK_TEXT,
  humanTeamOfferButtons,
  notifyHumanHandoff,
  replyHumanTeamOffer,
} from './human-handoff'
import { HOW_TO_END_REPLY, markEndHelpHintSent } from './end-help-hint'
import { locationMapOfferInteractive } from './location-map-offer'
import { buildNamedDayTimeHoursReply, buildOpeningHoursReply } from './opening-hours-reply'
import { rulesPolicyReply, signalAnswer } from './policy-reply'
import { promiseTeamFollowUp } from './promise-team-follow-up'
import type { TurnContext } from './turn-context'
import type { AiAssistDeps } from './types'
import { conversationHasUpcomingVisit, loadUpcomingAppointments, pickRescheduleAppointment } from './upcoming'
import { closeAttendance } from '../inbox/close-attendance'
import { pickTerminarFarewell } from '../followup/terminar-farewell'
import { suppressFollowupsAfterClientEnd } from '../followup/suppress-after-end'
import { closeOpenOpportunityIfNoFuture } from '../followup/terminar-close-opportunity'
import { clearBookingFrame } from './schedule-session'
import { retireActiveProposal } from '../proposals/proposals'
import { faqUnits, type FaqFramingJob } from './faq-framing'

export type TurnHandlerCtx = {
  db: ClinicDb
  caller: ClinicCaller
  clock: Clock
  deps: AiAssistDeps
  tenantId: string
  conversationId: string
  messageId: string
  contactId: string
  /** Texto do turno da cliente. */
  turnText: string
  turn: TurnContext
  /** Marca lida + «a escrever»; opcional (o apply fora do DO não o tem). */
  signalTyping?: () => Promise<void>
  /**
   * DEC-246(3): serviço que o classificador escolheu na lista fechada, já traduzido para id e
   * validado (ativo) no DO. Só preenche o que o léxico deixou vazio; nunca marca (DEC-202).
   */
  classifierServiceId?: string | null
}

/** O que saiu à cliente, para a telemetria do turno. */
export type TurnHandlerOutcome =
  | 'cta'
  | 'cta_reply'
  | 'catalog'
  | 'catalog_missing'
  | 'team'
  | 'transparency'
  | 'farewell'
  | 'redirect'
  | 'handoff'
  | 'send_refused'
  /** Etiqueta de informação sem facto pelo texto: o redator responde com os factos cadastrados. */
  | 'open_reply'
  /** DEC-295: entrada da FAQ da clínica; o modelo escolhe unidades e abertura, o DO escreve. */
  | 'faq_framing'

export type TurnHandlerResult = {
  /** Motivo gravado no turno (`ai.turn_decided`). */
  reason: string
  replyOutbox: OutboxRow[]
  outcome: TurnHandlerOutcome
  /** Com `open_reply`: facto do cadastro que o redator recebe além dos da clínica (ADR-0020 §5.4). */
  redactorFact?: string
  /** Com `faq_framing`: a entrada que casou, em unidades (DEC-295). */
  faqFraming?: FaqFramingJob
  /** DEC-294: o facto responde inteiro a uma das perguntas (FAQ publicada); `parcial` vale. */
  redactorFactWhole?: boolean
  /**
   * Com `open_reply` de uma etiqueta de informação: porque o turno foi ao redator (só códigos, para
   * o registo `ai.intent_llm`). `sem_plano` = o texto não casou com nenhum facto do cadastro;
   * `plano_em_falta` = casou, mas o plano diz que falta o detalhe; `facto_ao_redator` = o facto vai
   * ao redator (descrição do serviço, §5.4, ou FAQ da DEC-294).
   */
  openReplyWhy?: 'sem_plano' | 'plano_em_falta' | 'facto_ao_redator'
  /** A saída do catálogo que o texto escolheu, ou null (registo). */
  planExit?: string | null
}

export type WebRouteInput = {
  purpose: 'home' | 'agendar' | 'remarcar' | 'cancelar'
  serviceId: string | null
  noUpcoming: boolean
  audienceLine?: 'feminino' | 'masculino' | null
  variantIds?: string[]
  preferredDate?: string | null
  dayPart?: 'manha' | 'tarde' | 'noite' | null
}

function timezoneOf(ctx: TurnHandlerCtx): string {
  return ctx.turn.settings.timezone || 'America/Sao_Paulo'
}

function serviceNameOf(ctx: TurnHandlerCtx, serviceId: string | null): string | null {
  if (!serviceId) return null
  return ctx.turn.catalog.services.find((s) => s.id === serviceId)?.name ?? null
}

/**
 * DEC-220: «Abrir agenda» é `cta_url` e abre a home da página. Sem URL (lab/http) ou com a pausa
 * da owner devolve null, e quem chama decide o que sai no lugar.
 */
export async function agendaHomeCta(
  ctx: Pick<TurnHandlerCtx, 'deps' | 'tenantId' | 'conversationId'>,
): Promise<SendOutboundInteractiveInput | null> {
  if (ctx.deps.autoBookPaused === true || !ctx.deps.prepareClientWebOffer) return null
  try {
    const offered = await ctx.deps.prepareClientWebOffer({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      purpose: 'home',
      appointmentId: null,
      serviceId: null,
      audienceLine: null,
      variantIds: [],
    })
    return offered?.ctaUrl ? offered : null
  } catch {
    return null
  }
}

/**
 * DEC-202 / DEC-220: o chat não marca, não remarca e não cancela. Envia o link «Abrir agenda»
 * com o propósito certo. Preferir sempre `cta_url` quando há URL (um toque abre a página).
 * Sem cta_url possível (sem número ativo, base sem https, envio recusado) → frase + reply
 * «Abrir agenda» (lab) e **não** pausa. Remarcar/cancelar não escalam pelo teto de links
 * e ainda recebem `cta_url` (não reply). Só a pausa da owner (e o teto em «quero marcar») escalam.
 */
export async function sendWebRoute(
  ctx: TurnHandlerCtx,
  route: WebRouteInput,
  reasonLabel: string,
  bodyOverride?: string,
): Promise<TurnHandlerResult> {
  const { db, caller, clock, deps, tenantId, conversationId, messageId, turnText } = ctx
  // Trava de abuso: muitos links na mesma conversa numa hora → passa à equipe em «quero marcar».
  const overLimit =
    countRecentWebLinks(db, tenantId, conversationId, clock.nowMs()) >=
    CLIENT_WEB_LINKS_PER_CONVERSATION
  const exemptFromLinkLimit = isWebScheduleIntentExemptFromLinkLimit(route)
  await ctx.signalTyping?.()
  let replyOutbox: OutboxRow[] = []
  let sentOk = false
  let outcome: TurnHandlerOutcome = 'cta_reply'
  let reasonOut = reasonLabel
  const ownerPaused = deps.autoBookPaused === true
  // Teto bloqueia cta só em «quero marcar»; remarca/cancela (exempt) ainda recebem cta_url.
  const allowCta = !ownerPaused && (!overLimit || exemptFromLinkLimit)
  const serviceName = serviceNameOf(ctx, route.serviceId)
  const linkTz = timezoneOf(ctx)
  const linkToday = clinicCivilDateFromUtc(linkTz, clock.nowMs())
  const deepLinkPurpose = route.purpose === 'remarcar' || route.purpose === 'cancelar'
  const upcomingForLink = deepLinkPurpose
    ? loadUpcomingAppointments(db, tenantId, ctx.contactId, clock.nowMs(), 8)
    : []
  const namedLinkDate = deepLinkPurpose
    ? clientWebSchedulePrefsFromText(turnText, linkToday).preferredDate
    : null
  const pickedAppointment = deepLinkPurpose
    ? pickRescheduleAppointment(upcomingForLink, namedLinkDate, (startsAt) =>
        clinicCivilDateFromUtc(linkTz, startsAt),
      )
    : null
  const rescheduleWhen =
    route.purpose === 'remarcar' && namedLinkDate && pickedAppointment
      ? formatBookedWhenAt(linkTz, pickedAppointment.startsAt)
      : null
  const routeBody =
    bodyOverride ??
    (route.purpose === 'home'
      ? undefined
      : clientWebRouteBody({
          purpose: route.purpose,
          serviceName,
          noUpcoming: route.noUpcoming,
          rescheduleWhen,
        }))
  const clientRequestId = `ai-web-${route.purpose}:${messageId}`
  const send = (body: string, interactive?: SendOutboundInteractiveInput): boolean => {
    try {
      const sent = sendOutboundMessageOp(
        db,
        caller,
        {
          conversationId,
          body,
          ...(interactive ? { interactive } : {}),
          clientRequestId,
          authorClerkUserId: AI_ACTOR_ID,
          authorDisplayName: AI_ACTOR_NAME,
        },
        clock,
      )
      replyOutbox = sent.outbox
      return true
    } catch (err) {
      if (!(err instanceof ClinicError)) throw err
      return false
    }
  }

  if (route.purpose === 'home' && bodyOverride) {
    if (allowCta) {
      const offered = await agendaHomeLink(ctx)
      if (offered && send(bodyOverride, offered)) {
        sentOk = true
        outcome = 'cta'
      }
    }
    if (!sentOk) {
      // Cumprimento / home: sem cta_url (ou pausa da owner) → texto; reply só se a
      // página puder sair (lab). Nunca handoff no cumprimento (GU-14).
      const homeInteractive = allowCta
        ? { buttons: [openAgendaReplyButton(route.serviceId)] }
        : undefined
      sentOk = send(bodyOverride, homeInteractive) || (homeInteractive ? send(bodyOverride) : false)
    }
  } else if (allowCta && deps.prepareClientWebOffer) {
    let offered: SendOutboundInteractiveInput | null = null
    try {
      // DEC-220: Abrir agenda (agendar/home) → purpose=home; remarcar/cancelar deep-link.
      const linkPurpose = clientWebAbrirAgendaLinkPurpose(route.purpose)
      const deepLink = linkPurpose === 'remarcar' || linkPurpose === 'cancelar'
      offered = await deps.prepareClientWebOffer({
        tenantId,
        conversationId,
        purpose: linkPurpose,
        appointmentId: deepLink ? (pickedAppointment?.id ?? null) : null,
        serviceId: null,
        audienceLine: null,
        variantIds: [],
        preferredDate: null,
        dayPart: null,
      })
    } catch {
      offered = null
    }
    if (offered && routeBody && send(routeBody, offered)) {
      sentOk = true
      outcome = 'cta'
    }
  }
  // DEC-202 / TRE-83: sem cta_url (lab/http) → frase + reply, sem pausa.
  // Remarca/cancela com URL usam cta acima mesmo sob teto; reply só se prepare falhar.
  // (home já caiu acima; pausa da owner / teto em «quero marcar» escalam abaixo.)
  if (!sentOk && route.purpose !== 'home' && allowCta && routeBody) {
    sentOk =
      send(routeBody, { buttons: [openAgendaReplyButton(route.serviceId)] }) || send(routeBody)
  }
  if (!sentOk) {
    // Pausa da owner, ou teto em «quero marcar»: passa à equipe (GU-12/13, web-link-limit).
    const handoff = notifyHumanHandoff(
      db,
      tenantId,
      {
        conversationId,
        reason: 'human_only',
        clientRequestId: `ai-web-handoff:${messageId}`,
        inboundText: turnText,
      },
      clock,
    )
    replyOutbox = handoff.outbox
    outcome = 'handoff'
    reasonOut = overLimit && !exemptFromLinkLimit ? 'web_link_limit' : 'human_handoff'
  }
  return { reason: reasonOut, replyOutbox, outcome }
}

/** Link da home sem engolir o erro de quem não tem `prepare` (igual a `agendaHomeCta`, mas aceita reply). */
async function agendaHomeLink(ctx: TurnHandlerCtx): Promise<SendOutboundInteractiveInput | null> {
  if (!ctx.deps.prepareClientWebOffer) return null
  try {
    return await ctx.deps.prepareClientWebOffer({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      purpose: 'home',
      appointmentId: null,
      serviceId: null,
      audienceLine: null,
      variantIds: [],
    })
  } catch {
    return null
  }
}

/**
 * Pedido de marcar, de vaga, de remarcar ou de cancelar → link, com o que o texto já disse
 * (serviço, linha, dia) e, no turno misto, a resposta de catálogo na mesma mensagem.
 */
export async function handleLinkRoute(
  ctx: TurnHandlerCtx,
  route: ClientWebRoute,
): Promise<TurnHandlerResult> {
  const { db, clock, deps, tenantId, conversationId, turnText, turn } = ctx
  const today = clinicCivilDateFromUtc(timezoneOf(ctx), clock.nowMs())
  const scheduleOnly = clientWebSchedulePrefsFromText(turnText, today)
  const linkFields =
    route.purpose === 'agendar' && route.serviceId
      ? clientWebLinkFieldsFromText(turnText, route.serviceId, turn.catalog.services, today)
      : route.purpose === 'agendar'
        ? { audienceLine: null, variantIds: [] as string[], ...scheduleOnly }
        : {
            audienceLine: null,
            variantIds: [] as string[],
            preferredDate: null,
            dayPart: null,
          }
  let bodyOverride: string | undefined
  // DEC-202: «Pode ser as 10:15» — corpo próprio (não repetir a frase de remarcar; INV-08).
  if (isSlotTimePickByText(turnText)) {
    bodyOverride = CLIENT_WEB_TIME_PICK_BODY
  } else if (route.mixed && deps.autoBookPaused !== true) {
    const serviceName = serviceNameOf(ctx, route.serviceId)
    let answer = catalogReply(db, tenantId, turnText, clock, { conversationId, turn })
    if (!answer && serviceName && /quanto|valor|pre[cç]o|custa/i.test(turnText)) {
      answer = catalogReply(db, tenantId, `Quanto custa ${serviceName}?`, clock, {
        conversationId,
        turn,
      })
    }
    if (answer) {
      const combined = `${answer}\n\n${clientWebRouteBody({ purpose: 'agendar', serviceName })}`
      if (combined.length <= 1000) bodyOverride = combined
    }
  } else if (route.purpose === 'agendar' && deps.autoBookPaused !== true) {
    // TRE-77 / DEC-202: «pode me atender amanhã?» — expediente do dia + Abrir agenda;
    // sem pedir serviço/procedimento e sem «Falar com a equipe» (CTA URL só).
    // ADR-0020 §5.19: dia ou hora nomeados → o expediente desse dia (e onde cai a hora) sai sempre,
    // venha a rota do léxico ou da etiqueta `agendar`; sem dia nem hora, a pergunta de expediente.
    const hours =
      buildNamedDayTimeHoursReply(db, tenantId, clock, turnText, conversationId) ??
      buildOpeningHoursReply(db, tenantId, clock, turnText, conversationId)
    if (hours) {
      const serviceName = serviceNameOf(ctx, route.serviceId)
      const combined = `${hours}\n\n${clientWebRouteBody({ purpose: 'agendar', serviceName })}`
      if (combined.length <= 1000) bodyOverride = combined
    }
  }
  return sendWebRoute(ctx, { ...route, ...linkFields }, `web_${route.purpose}_link`, bodyOverride)
}

/** Pedido de pessoa por texto: sugere o botão, sem pausar (DEC-219). */
/**
 * DEC-152: «como termino?» ensina o comando; não encerra, não pausa. Um só handler para as palavras
 * e para o turno que a pista `sensivel.como_terminar` cedeu ao classificador (DEC-300): sem etiqueta
 * própria, a resposta das palavras mantém-se, exceto quando a etiqueta é `impropria`.
 */
export function handleHowToEnd(
  ctx: Pick<TurnHandlerCtx, 'db' | 'caller' | 'clock' | 'tenantId' | 'conversationId' | 'messageId'>,
): TurnHandlerResult {
  let replyOutbox: OutboxRow[] = []
  try {
    const sent = sendOutboundMessageOp(
      ctx.db,
      ctx.caller,
      {
        conversationId: ctx.conversationId,
        body: HOW_TO_END_REPLY,
        clientRequestId: `ai-how-to-end:${ctx.messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
      },
      ctx.clock,
    )
    replyOutbox = sent.outbox
    markEndHelpHintSent(ctx.db, ctx.tenantId, ctx.conversationId)
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
  }
  return { reason: 'how_to_end', replyOutbox, outcome: 'redirect' }
}

/**
 * DEC-300 (Paulo, 13/12/2026, opção A2): pedido de teor sexual ou conduta imprópria (etiqueta
 * `impropria`). Um só handler: a frase fixa de recusa (`IMPROPER_REQUEST_TEXT`), a pausa da IA e o
 * alerta à equipe com o motivo visível. Nunca catálogo, preço, «Abrir agenda» nem «a equipe
 * confirma»; o modelo não escreve nada.
 */
export function handleImproperRequest(ctx: TurnHandlerCtx): TurnHandlerResult {
  const handoff = notifyHumanHandoff(
    ctx.db,
    ctx.tenantId,
    {
      conversationId: ctx.conversationId,
      reason: 'improper_request',
      clientRequestId: `ai-improper:${ctx.messageId}`,
      inboundText: ctx.turnText,
    },
    ctx.clock,
  )
  return { reason: 'improper_request', replyOutbox: handoff.outbox, outcome: 'handoff' }
}

export function handleTeamOffer(ctx: TurnHandlerCtx, clientRequestId?: string): TurnHandlerResult {
  const offer = replyHumanTeamOffer(
    ctx.db,
    ctx.tenantId,
    {
      conversationId: ctx.conversationId,
      clientRequestId: clientRequestId ?? `ai-team-offer:${ctx.messageId}`,
    },
    ctx.clock,
  )
  return { reason: 'human_team_offer', replyOutbox: offer.outbox, outcome: 'team' }
}

/**
 * DEC-142 / DEC-202 / DEC-220: «quais serviços?» → lista em texto e «Abrir agenda» (home), sem
 * estado nem botões de escolha. O mesmo handler para o léxico (`catalog_list`) e para a etiqueta
 * `faq_catalog` do classificador.
 */
export async function handleCatalogList(ctx: TurnHandlerCtx, listText: string): Promise<TurnHandlerResult> {
  await ctx.signalTyping?.()
  const agendaCta = await agendaHomeCta(ctx)
  let replyOutbox: OutboxRow[] = []
  try {
    const sent = sendOutboundMessageOp(
      ctx.db,
      ctx.caller,
      {
        conversationId: ctx.conversationId,
        body: listText,
        interactive: agendaCta ?? undefined,
        omitHumanTeamAugment: Boolean(agendaCta),
        clientRequestId: agendaCta ? `ai-web-home:${ctx.messageId}` : `ai-catalog-list:${ctx.messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
      },
      ctx.clock,
    )
    replyOutbox = sent.outbox
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
  }
  return { reason: 'catalog_consult', replyOutbox, outcome: agendaCta ? 'cta' : 'catalog' }
}

/**
 * DEC-295: o job de enquadramento de uma resposta da FAQ da clínica, ou null se o plano não é uma
 * entrada publicada. Uma entrada de uma só unidade também vai: o modelo pode juntar a abertura.
 */
export function faqFramingJobFor(plan: CatalogReplyPlan | null, agendaCta: boolean): FaqFramingJob | null {
  const entry = plan?.faqEntry
  if (!plan || !entry || plan.missing) return null
  const units = faqUnits(entry.answer)
  if (units.length === 0) return null
  return { entryId: entry.id, reserve: plan.text, units, agendaCta }
}

/**
 * Resposta de informação já calculada pelo catálogo (horário, endereço, preço, duração, FAQ).
 * P6 (Paulo, 18/11/2026): preço ou duração de um serviço único → resposta e «Abrir agenda» com
 * esse serviço. Senão, a resposta sai com o botão que a classe do corpo pede.
 *
 * `agendaCta: false` tira «Abrir agenda» da bolha. **Em aberto:** hoje só a etiqueta `faq_clinic`
 * do classificador o pede (texto DEC-185 publicado sai sozinho), enquanto a mesma FAQ reconhecida
 * pelo léxico sai com «Abrir agenda» (DEC-220). Falta decidir qual das duas vale para as duas vias.
 */
export async function handleCatalogInfo(
  ctx: TurnHandlerCtx,
  plan: CatalogReplyPlan,
  opts: { agendaCta?: boolean } = {},
): Promise<TurnHandlerResult> {
  const catalogText = plan.text
  const { db, caller, clock, deps, tenantId, conversationId, messageId, turnText, turn } = ctx
  const wantsAgendaCta = opts.agendaCta !== false
  // Lab 05/12/2026: uma frase do cadastro que diz «a equipe confirma» (falta o detalhe, a
  // localização, o horário…) saía sem alerta, e ninguém confirmava. A mesma regra do redator
  // `nao_sei` (TR-487): a promessa abre o alerta à equipe, sem pausar a IA.
  const promisesTeam = plan.missing
  const cited = servicesCitedInText(turn.catalog.services as readonly RouteServiceHint[], turnText)
  // DEC-246(3): sem nome reconhecido pelo léxico, o serviço do classificador (já validado no DO)
  // é o mesmo serviço da resposta: a frase de encaminhamento nomeia-o como faria o léxico (DEC-239,
  // um só caminho). O link continua a abrir a home sem serviço (DEC-220).
  const inferred =
    cited.length === 0 && ctx.classifierServiceId
      ? ((turn.catalog.services as readonly RouteServiceHint[]).find(
          (service) => service.id === ctx.classifierServiceId && service.active,
        ) ?? null)
      : null
  const single = cited.length === 1 ? cited[0]! : inferred
  if (
    wantsAgendaCta &&
    !promisesTeam &&
    deps.autoBookPaused !== true &&
    deps.prepareClientWebOffer &&
    countRecentWebLinks(db, tenantId, conversationId, clock.nowMs()) <
      CLIENT_WEB_LINKS_PER_CONVERSATION
  ) {
    const answer = catalogText.trim()
    // TRE-94: tabela/faixa de preço também junta Abrir agenda (vários R$).
    const isServiceFact =
      (plan.kind === 'facto_servico' || plan.kind === 'preco_total') &&
      (!plan.severalPrices || isCatalogInfoAsk(turnText))
    if (single && isServiceFact) {
      const today = clinicCivilDateFromUtc(timezoneOf(ctx), clock.nowMs())
      const linkFields = clientWebLinkFieldsFromText(
        turnText,
        single.id,
        turn.catalog.services,
        today,
      )
      const combined = `${answer}\n\n${clientWebRouteBody({ purpose: 'agendar', serviceName: single.name })}`
      if (combined.length <= 1000) {
        return sendWebRoute(
          ctx,
          { purpose: 'agendar', serviceId: single.id, noUpcoming: false, ...linkFields },
          'web_agendar_link',
          combined,
        )
      }
    }
  }

  await ctx.signalTyping?.()
  // T3 (Paulo 09/11/2026): após preço total → Marcar outro | Terminar.
  const isPriceTotal = plan.kind === 'preco_total'
  // Preferência 21/11 (DEC-220): informação → cta_url Abrir agenda (home); sem reply Equipe nesta bolha.
  // Localização (DEC-211): com URL Maps → só cta_url «Abrir mapa» (um toque; Meta não mistura reply).
  // TRE-77 / TRE-94 / TRE-100: FAQ de expediente / preço / clarificação DEC-177 — mesmo cta_url home.
  const locationOffer = plan.kind === 'mapa'
  const whichService = plan.kind === 'qual_servico'
  const mapsUrl = locationOffer ? ensureClinicSettings(db, tenantId, clock).googleBusinessUrl : ''
  const locationInteractive = locationOffer
    ? locationMapOfferInteractive(mapsUrl, db, tenantId, clock, { serviceId: single?.id ?? null })
    : null
  // TRE-113: «De qual serviço?» sem Abrir agenda (só esclarecimento).
  const offersAgenda = wantsAgendaCta && !isPriceTotal && !locationOffer && !whichService
  const agendaCta = offersAgenda ? await agendaHomeCta(ctx) : null
  const buttons = isPriceTotal
    ? priceFollowupInteractiveButtons()
    : offersAgenda && !agendaCta
      ? // Lab / sem https: reply Abrir agenda sozinho (nunca + Equipe).
        [openAgendaReplyButton()]
      : null
  let replyOutbox: OutboxRow[] = []
  let outcome: TurnHandlerOutcome = plan.missing ? 'catalog_missing' : agendaCta ? 'cta' : 'catalog'
  try {
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId,
        body: catalogText,
        interactive: agendaCta
          ? agendaCta
          : locationInteractive
            ? locationInteractive
            : buttons && buttons.length > 0
              ? { buttons }
              : undefined,
        omitHumanTeamAugment: Boolean(
          agendaCta || locationInteractive?.ctaUrl || (!isPriceTotal && !locationOffer),
        ),
        clientRequestId: agendaCta ? `ai-web-home:${messageId}` : `ai-catalog:${messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
      },
      clock,
    )
    replyOutbox = sent.outbox
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
    outcome = 'send_refused'
  }
  if (promisesTeam && outcome !== 'send_refused') {
    promiseTeamFollowUp(
      db,
      tenantId,
      {
        conversationId,
        detailText:
          'A IA não tinha esse detalhe no cadastro e disse que a equipe confirma. A conversa continua aberta à IA.',
        messageId,
      },
      clock,
    )
    if (outcome !== 'cta') outcome = 'catalog_missing'
  }
  return { reason: 'catalog_reply', replyOutbox, outcome }
}

/** Última mensagem enviada à cliente (DEC-254: a despedida não a repete, INV-08). */
export function lastOutboundBody(db: ClinicDb, tenantId: string, conversationId: string): string | null {
  return (
    db.get<{ body: string }>(
      `SELECT body FROM messages
       WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
       ORDER BY created_at DESC LIMIT 1`,
      tenantId,
      conversationId,
    )?.body ?? null
  )
}

/** DEC-228: todo fecho por despedida limpa estado e fecha o ciclo sem CTA. */
export function finalizeFarewellState(
  db: ClinicDb,
  caller: ClinicCaller,
  tenantId: string,
  conversationId: string,
  clock: Clock,
  note: string,
): OutboxRow[] {
  const outbox = suppressFollowupsAfterClientEnd(
    db,
    tenantId,
    conversationId,
    clock,
  )
  const closed = closeOpenOpportunityIfNoFuture(
    db,
    caller,
    tenantId,
    conversationId,
    clock,
    note,
  )
  outbox.push(...closed.outbox)
  retireActiveProposal(db, tenantId, conversationId, clock)
  const frameOutbox = clearBookingFrame(db, tenantId, conversationId, clock)
  if (frameOutbox) outbox.push(frameOutbox)
  return outbox
}

/**
 * Despedida: «Terminar», desistência educada, adeus depois de um fim de atendimento (DEC-147,
 * DEC-152, DEC-228, DEC-254). Um só handler para o léxico (`ordem.despedida`) e para a etiqueta
 * `despedida` do classificador (ADR-0020 §3.6): limpa o estado, despede-se sem CTA e encerra.
 */
export async function handleFarewell(ctx: TurnHandlerCtx): Promise<TurnHandlerResult> {
  await ctx.signalTyping?.()
  const replyOutbox = closeWithFarewell(ctx.db, ctx.caller, ctx.clock, {
    conversationId: ctx.conversationId,
    messageId: ctx.messageId,
    timezone: timezoneOf(ctx),
  })
  return { reason: 'post_booking_farewell', replyOutbox, outcome: 'farewell' }
}

/**
 * DEC-277 (veto, ADR-0019 §3.1): um turno com pergunta não é só despedida («obrigada! e quanto
 * custa?»). A etiqueta ou o `tipo` `despedida` sobre um turno destes não encerra. Leitura do texto
 * da cliente que só **impede** a classe, nunca a escolhe; igual a `vetoFarewellLabel` no Worker.
 */
export function farewellVetoedByQuestion(turnText: string): boolean {
  return turnText.includes('?')
}

/**
 * O efeito da classe despedida, partilhado pelo handler (léxico e etiqueta) e pelo `tipo`
 * `despedida` do redator (DEC-277): limpa o estado, envia o adeus fixo sem CTA e encerra.
 */
export function closeWithFarewell(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  input: { conversationId: string; messageId: string; timezone: string; aiSuggestionId?: string },
): OutboxRow[] {
  const tenantId = caller.tenantId
  const { conversationId, messageId } = input
  const farewell = pickTerminarFarewell({
    timezone: input.timezone,
    nowMs: clock.nowMs(),
    avoid: lastOutboundBody(db, tenantId, conversationId),
    hasUpcomingVisit: conversationHasUpcomingVisit(db, tenantId, conversationId, clock.nowMs()),
  })
  let replyOutbox = finalizeFarewellState(
    db,
    caller,
    tenantId,
    conversationId,
    clock,
    'Cliente: despedida determinística',
  )
  try {
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId,
        body: farewell,
        omitHumanTeamAugment: true,
        clientRequestId: `ai-post-booking-farewell:${messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
        ...(input.aiSuggestionId ? { aiSuggestionId: input.aiSuggestionId } : {}),
      },
      clock,
    )
    replyOutbox = [...replyOutbox, ...sent.outbox]
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
  }
  // DEC-254: depois do adeus — encerrada pela cliente.
  return [...replyOutbox, ...closeAttendance(db, { tenantId, conversationId, reason: 'client' }, clock)]
}

/**
 * P24: piada e conversa fiada redirecionam para o que a clínica faz; não pausam nem abrem alerta.
 * Um só handler para o léxico (`sensivel.conversa_fiada`) e para a etiqueta `conversa`.
 */
export async function handleSmallTalk(ctx: TurnHandlerCtx): Promise<TurnHandlerResult> {
  const { db, caller, clock, conversationId, messageId } = ctx
  await ctx.signalTyping?.()
  let replyOutbox: OutboxRow[] = []
  try {
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId,
        body: OFF_TOPIC_SMALL_TALK_TEXT,
        clientRequestId: `ai-off-topic:${messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
      },
      clock,
    )
    replyOutbox = sent.outbox
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
  }
  return { reason: 'off_topic_redirect', replyOutbox, outcome: 'redirect' }
}

/**
 * DEC-115: «é um robô?», «vcs são uma IA?», «quem tá falando?» → frase fixa e o botão da equipe,
 * sem pausar. Uma só implementação para o léxico (autodraft) e para a etiqueta `ia` do
 * classificador (lab 05/12/2026: o classificador dava `team` e saía só a oferta de equipe).
 */
export async function handleAiTransparency(ctx: TurnHandlerCtx): Promise<TurnHandlerResult> {
  const { db, caller, clock, tenantId, conversationId, messageId } = ctx
  await ctx.signalTyping?.()
  let replyOutbox: OutboxRow[] = []
  let outcome: TurnHandlerOutcome = 'transparency'
  try {
    const buttons = humanTeamOfferButtons(db, tenantId, clock)
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId,
        body: AI_TRANSPARENCY_TEXT,
        interactive: buttons.length > 0 ? { buttons } : undefined,
        clientRequestId: `ai-transparency:${messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
      },
      clock,
    )
    replyOutbox = sent.outbox
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
    outcome = 'send_refused'
  }
  return { reason: 'catalog_reply', replyOutbox, outcome }
}

/**
 * Pergunta sobre as regras de remarcar, cancelar, faltar ou do sinal (CF-04, DEC-210): o texto
 * cadastrado (sinal + regras gerais) e a oferta de equipe. Um só handler para o léxico
 * (`sensivel.politica`) e para a etiqueta `politica` do classificador (DEC-239). Sem regras
 * cadastradas, a frase de falta de detalhe com alerta à equipe, sem pausar (DEC-241).
 *
 * Classe (laboratório de 11/12/2026): «Se eu precisar mudar o dia depois de marcar, como
 * funciona?» recebia «Não encontrei marcações futuras»: o verbo decidia o turno como pedido sobre
 * a própria marcação e esta classe só existia para quem acertasse a expressão regular.
 */
export async function handlePolicyQuestion(ctx: TurnHandlerCtx): Promise<TurnHandlerResult> {
  const { db, clock, tenantId } = ctx
  // DEC-293: `politica` = regras de remarcar, cancelar e faltar. Sem texto cadastrado (e, com o
  // sinal desligado, sem regras gerais) a frase de falta de detalhe com alerta à equipe, sem pausar.
  const policy = rulesPolicyReply(db, tenantId, clock)
  if (!policy) return handleCatalogInfo(ctx, catalogPlan(FAQ_MISSING_DETAIL_BODY, { missing: true }), { agendaCta: false })
  return sendPolicyText(ctx, policy)
}

/**
 * DEC-293 (Paulo, 12/12/2026, «Split the label»): a etiqueta `sinal` é a pergunta sobre o sinal ou a
 * reserva em si. Responde só pelo sinal; desligado, «Não pedimos sinal para marcar.» sem alerta
 * (DEC-291). A classe que fechou: a etiqueta `politica` juntava sinal, remarcar e cancelar e o
 * handler não sabia de qual delas a cliente perguntou.
 */
export async function handleSignalQuestion(ctx: TurnHandlerCtx): Promise<TurnHandlerResult> {
  const answer = signalAnswer(ctx.db, ctx.tenantId, ctx.clock)
  if (!answer) return handleCatalogInfo(ctx, catalogPlan(FAQ_MISSING_DETAIL_BODY, { missing: true }), { agendaCta: false })
  if (answer.off) return sendPolicyText(ctx, answer.text, { teamOffer: false })
  return sendPolicyText(ctx, answer.text)
}

async function sendPolicyText(
  ctx: TurnHandlerCtx,
  policy: string,
  opts: { teamOffer?: boolean } = {},
): Promise<TurnHandlerResult> {
  const { db, caller, clock, tenantId, conversationId, messageId } = ctx
  await ctx.signalTyping?.()
  let replyOutbox: OutboxRow[] = []
  let outcome: TurnHandlerOutcome = 'catalog'
  try {
    const buttons = opts.teamOffer === false ? [] : humanTeamOfferButtons(db, tenantId, clock)
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId,
        body: policy,
        interactive: buttons.length > 0 ? { buttons } : undefined,
        clientRequestId: `ai-policy:${messageId}`,
        authorClerkUserId: AI_ACTOR_ID,
        authorDisplayName: AI_ACTOR_NAME,
      },
      clock,
    )
    replyOutbox = sent.outbox
  } catch (err) {
    if (!(err instanceof ClinicError)) throw err
    outcome = 'send_refused'
  }
  return { reason: 'catalog_reply', replyOutbox, outcome }
}

/**
 * DEC-221: etiqueta fechada do classificador → o mesmo handler que o léxico usa para essa classe.
 * A etiqueta diz só a classe; serviço, dia, marcação futura e teto de links são lidos pelo código
 * no texto e na base, como no caminho do léxico.
 */
/**
 * DEC-246(4): o termo que a cliente usou e que o classificador ligou a um serviço sobe ao cartão
 * «Palavras que a assistente não reconheceu» com esse serviço pré-escolhido. Só a owner grava; até
 * lá o léxico não o conhece e o turno seguinte volta ao classificador.
 */
function suggestTermForService(ctx: TurnHandlerCtx, serviceId: string): void {
  const services = ctx.turn.catalog.services
  const term = catalogMissHint(ctx.turnText, services)
  recordUnmatchedTerm(ctx.db, ctx.tenantId, term, ctx.clock, { suggestedServiceId: serviceId })
}

export async function handleClosedIntentLabel(
  ctx: TurnHandlerCtx,
  label: ClosedIntentLabel,
  /**
   * ADR-0020 §5.2: etiqueta de informação cujo texto não escolhe nenhum facto. `true` devolve
   * `open_reply` sem efeito nenhum, para o redator responder com todos os factos cadastrados
   * (validador e envelope); a falta só se conclui se ele devolver `nao_sei`. §5.4: o mesmo quando
   * o catálogo só tem a descrição do serviço (`redactorFact`), que vai ao redator como facto.
   */
  opts: {
    openReplyOnMissingFact?: boolean
    /**
     * ADR-0020 §5.5: o classificador disse que a pergunta só pede o que o serviço é (`aspecto:
     * o_que_e`). A descrição responde, e sai sem redator. Com dois serviços nomeados continua a ir
     * ao redator, que responde aos dois.
     */
    descriptionAnswers?: boolean
    /**
     * O redator já leu a descrição como facto e decidiu (`tipo`): `responde` envia a descrição do
     * cadastro, `falta` a frase da DEC-241 com alerta. Quem escreve é este handler; a prosa do
     * modelo não sai (ADR-0020 §5.14).
     */
    redactorVerdict?: 'responde' | 'parcial' | 'falta'
    /** §5.15: com `responde`, o texto dos factos da clínica que o código escreveu. */
    redactorPlan?: CatalogReplyPlan
    /**
     * DEC-295: com uma entrada da FAQ da clínica, devolve `faq_framing` sem efeito nenhum, para o
     * modelo escolher as unidades e a abertura. Desligado = a entrada inteira, como no modo A.
     */
    faqFraming?: boolean
  } = {},
): Promise<TurnHandlerResult> {
  const { db, clock, tenantId, conversationId, turnText, turn } = ctx
  const hasUpcoming = Boolean(turn.upcoming)
  const services = turn.catalog.services as readonly RouteServiceHint[]

  // DEC-300: ganha a qualquer outra leitura da mesma mensagem (preço, catálogo, FAQ).
  if (label === 'impropria') return handleImproperRequest(ctx)
  // Pedido de pessoa: só oferece o botão, sem pausar (DEC-219).
  if (label === 'team') return handleTeamOffer(ctx)
  // ADR-0020 §5.13 (Paulo, 12/12/2026, revê a DEC-239 só neste caminho): `humano` sem candidato a
  // pausa diz que o assunto é de uma pessoa, não que a cliente pediu uma. Só o botão deixava a
  // pergunta sem resposta e sem ninguém avisado («consegue ver se a Conceição tem experiência com
  // pele negra?»). Sai a frase de falta de detalhe e abre o alerta à equipe, sem pausar (DEC-241);
  // nenhum modelo redige. Com candidato a pausa, `llm-apply.ts` pausa antes de chegar aqui.
  if (label === 'humano') {
    return handleCatalogInfo(ctx, catalogPlan(FAQ_MISSING_DETAIL_BODY, { missing: true }), { agendaCta: false })
  }
  if (label === 'ia') return handleAiTransparency(ctx)
  // ADR-0020 §3.6: classes que só o léxico tinha passam a ter etiqueta, com o mesmo handler.
  if (label === 'despedida') return handleFarewell(ctx)
  if (label === 'conversa') return handleSmallTalk(ctx)
  if (label === 'politica') return handlePolicyQuestion(ctx)
  if (label === 'sinal') return handleSignalQuestion(ctx)

  if (label === 'remarcar' || label === 'cancelar') {
    const route = ownAppointmentRoute(label, hasUpcoming)
    return sendWebRoute(ctx, route, `web_${route.purpose}_link`)
  }

  const classifierServiceId = ctx.classifierServiceId ?? null
  if (label === 'agendar' || label === 'misto') {
    const cited = servicesCitedInText(services, turnText)
    const lexical = routeToClientWeb({ text: turnText, services, hasUpcoming })
    // DEC-246(3): o serviço do classificador só pré-escolhe no link o que o léxico deixou vazio.
    const fallbackServiceId = cited.length === 0 ? classifierServiceId : null
    const route: ClientWebRoute =
      lexical && lexical.purpose === 'agendar'
        ? {
            ...lexical,
            serviceId: lexical.serviceId ?? fallbackServiceId,
            ...(label === 'misto' ? { mixed: true } : {}),
          }
        : {
            purpose: 'agendar',
            serviceId: cited.length === 1 ? cited[0]!.id : fallbackServiceId,
            noUpcoming: false,
            ...(label === 'misto' ? { mixed: true } : {}),
          }
    if (fallbackServiceId && route.serviceId === fallbackServiceId) {
      suggestTermForService(ctx, fallbackServiceId)
    }
    return handleLinkRoute(ctx, route)
  }

  // price | faq_catalog | faq_clinic — factos do cadastro (nunca o modelo).
  // «Quais serviços?» é a mesma classe pelo léxico e pela etiqueta: um só handler (DEC-239).
  if (label === 'faq_catalog') {
    const list = catalogListReply(turnText, turn.catalog.services)
    if (list) return handleCatalogList(ctx, list)
  }
  const body = catalogReplyPlan(db, tenantId, turnText, clock, {
    forceFaqCatalog: label === 'faq_catalog',
    conversationId,
    turn,
    // ADR-0019 §3.4: a etiqueta já decidiu «informação»; do catálogo só serve um facto. O eco e
    // «Qual serviço?» devolvem null antes de gravar, e sai a frase de falta de detalhe com alerta.
    deferExit: (exit) => !CATALOG_FACT_EXITS.has(exit),
    ...(label !== 'faq_clinic' && classifierServiceId ? { subjectServiceId: classifierServiceId } : {}),
  })
  if (body && label !== 'faq_clinic' && classifierServiceId && servicesCitedInText(services, turnText).length === 0) {
    suggestTermForService(ctx, classifierServiceId)
  }
  const agendaCta = label !== 'faq_clinic'
  // ADR-0020 §5.14–5.15: o redator decidiu se os factos respondem; o texto é do cadastro. Com
  // `parcial` (DEC-273), a parte do cadastro e a frase fixa de que a equipe confirma o resto.
  if (opts.redactorVerdict) {
    const missing = catalogPlan(FAQ_MISSING_DETAIL_BODY, { missing: true })
    let answer: CatalogReplyPlan | null = null
    if (opts.redactorVerdict !== 'falta') {
      if (opts.redactorPlan) answer = opts.redactorPlan
      else if (body?.redactorFact) {
        answer =
          body.kind === 'qual_servico' || body.descriptionText
            ? body.descriptionText
              ? catalogPlan(body.descriptionText, { exit: body.exit })
              : null
            : { ...body, redactorFact: null }
      }
    }
    if (!answer) return handleCatalogInfo(ctx, missing, { agendaCta })
    if (opts.redactorVerdict === 'parcial') {
      answer = { ...answer, text: `${answer.text}\n\n${FAQ_PARTIAL_DETAIL_SUFFIX}`, missing: true }
    }
    return handleCatalogInfo(ctx, answer, { agendaCta })
  }
  // ADR-0020 §5.2: sem facto escolhido pelo texto (nenhum plano, ou um plano que só diz que falta),
  // a falta não se conclui aqui: o redator vê todos os factos cadastrados e decide `nao_sei`.
  if (opts.openReplyOnMissingFact && (!body || body.missing)) {
    return {
      reason: 'open_reply',
      replyOutbox: [],
      outcome: 'open_reply',
      openReplyWhy: body ? 'plano_em_falta' : 'sem_plano',
      planExit: body?.exit ?? null,
    }
  }
  // DEC-295: a entrada da FAQ vai ao modelo para escolher unidades e abertura; o texto é a reserva.
  // Vem antes do redator da DEC-294: a entrada traz as duas vias e, onde a redação está ligada, ela
  // ganha (o seu rasto de falha é a entrada inteira, nunca a frase de falta nem o alerta).
  const framing = opts.faqFraming ? faqFramingJobFor(body, agendaCta) : null
  if (framing) return { reason: 'faq_framing', replyOutbox: [], outcome: 'faq_framing', faqFraming: framing }
  // ADR-0020 §5.4: a descrição de um serviço diz o que ele é, não a marca, a dor ou as sessões. O
  // código não sabe se ela responde ao que foi perguntado; o redator recebe-a como facto, responde
  // só com o que ela diz e, se ela não responde, devolve `nao_sei` (alerta à equipe, sem pausar).
  const descriptionAnswers = opts.descriptionAnswers === true && body?.kind !== 'qual_servico'
  if (opts.openReplyOnMissingFact && body?.redactorFact && !descriptionAnswers) {
    return {
      reason: 'open_reply',
      replyOutbox: [],
      outcome: 'open_reply',
      redactorFact: body.redactorFact,
      ...(body.redactorFactWhole ? { redactorFactWhole: true } : {}),
      openReplyWhy: 'facto_ao_redator',
      planExit: body.exit ?? null,
    }
  }
  if (body) return handleCatalogInfo(ctx, body, { agendaCta })
  // Sem facto no cadastro: dizer que falta o detalhe e abrir o alerta à equipe, sem pausar.
  // Antes, `price`/`faq_clinic` sem facto só mandavam a oferta de equipe e a cliente não ficava a
  // saber que não havia resposta («aceitam convênio?», lab 05/12/2026). DEC-241.
  return handleCatalogInfo(ctx, catalogPlan(FAQ_MISSING_DETAIL_BODY, { missing: true }), { agendaCta })
}
