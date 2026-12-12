/**
 * Encaminhamento do chat para a página web da cliente (DEC-202).
 *
 * O chat não marca, não remarca e não cancela. Qualquer pedido de marcar, remarcar, cancelar
 * ou perguntar por vaga recebe uma frase fixa do backend e o botão «Abrir agenda» com o
 * propósito certo. Este módulo só decide o propósito, e é puramente léxico: sem LLM, sem estado
 * da conversa além de «a cliente tem marcação futura».
 *
 * Perguntas de informação («quanto custa a massagem?», «quanto tempo dura?», «o que é peeling?»)
 * não são pedido de marcar, mesmo com o nome do serviço: seguem para o catálogo e a FAQ.
 */
import { SCHEDULING_AVAILABILITY_CUE } from '../clinic/ai/booking-intent-text'
import { CANCEL_RE, isRescheduleText } from '../clinic/ai/nlu/sensitive'
import { serviceNameHit } from '../clinic/ai/booking-object'
import { foldText, termWords, textCitesTerm as lexCitesTerm } from '../clinic/catalog/lexicon'
import { withoutGreetingPeriodFalsePositives } from '../clinic/ai/nlu/temporal'

export type ClientWebRoutePurpose = 'agendar' | 'remarcar' | 'cancelar'

export type ClientWebRoute = {
  purpose: ClientWebRoutePurpose
  /** Serviço único reconhecido por léxico no texto (DEC-202(4)); só para `agendar`. */
  serviceId: string | null
  /** Pediu remarcar ou cancelar mas não tem marcação futura: o link abre em agendar. */
  noUpcoming: boolean
  /**
   * Turno misto (DEC-202, 18/11/2026): pede marcar **e** pergunta informação (preço, duração…).
   * O chat responde à informação e junta o link na mesma mensagem.
   */
  mixed?: boolean
  /**
   * Que regra de `agendar` disparou (ADR-0019): `verbo` = verbo inequívoco de marcar ou pedido de
   * vaga com dia; `servico` = só um serviço nomeado com «quero/preciso/posso fazer» ou um dia/hora,
   * o que também apanha perguntas sobre o serviço («Preciso raspar antes da depilação?»).
   */
  rule?: 'verbo' | 'servico'
}

/** Campos do catálogo que o reconhecimento lê. */
export type RouteServiceHint = {
  id: string
  name: string
  active: boolean
  synonyms?: readonly string[] | null
  zones?: readonly { name: string; active: boolean; synonyms?: readonly string[] | null }[] | null
}

/** Verbo ou expressão inequívoca de marcar ou de procurar vaga. */
const BOOK_STRONG =
  /\b(marcar|marca[cç][aã]o|marque|agendar|agendamentos?|agende|reservar|reserva|encaixe|encaixar|vagas?|disponibilidade|dispon[ií]ve(?:l|is)|hor[aá]rios?\s+(?:livres?|dispon)|tem\s+(?:hor[aá]rio|horario|vaga|agenda)|teria\s+(?:hor[aá]rio|vaga)|consigo\s+(?:hor[aá]rio|vaga)|(?:mostra(?:r)?|ver|veja|abre|abrir|consulta(?:r)?)\s+(?:a\s+|os\s+)?agenda)\b/i

/** Querer fazer algo («quero massagem», «gostaria de fazer depilação»). Só conta com um serviço nomeado. */
const WANT = /\b(quero|queria|gostaria|preciso|desejo|pretendo|vou\s+querer|posso\s+fazer|d[aá]\s+pra\s+fazer|da\s+para\s+fazer)\b/i

/** Dia, período ou hora: com um serviço nomeado já é pedido de marcar. */
const WHEN =
  /\b(hoje|amanh[aã]|depois\s+de\s+amanh[aã]|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|semana\s+que\s+vem|pr[oó]xima\s+semana|manh[aã]|tarde|noite|\d{1,2}\/\d{1,2}|\d{1,2}\s*(?:h|horas?)(?:\s*\d{2})?|\d{1,2}:\d{2})\b/i

/** Pergunta de informação: preço, duração, explicação, local, quem faz, política. */
const INFO =
  /\b(quanto\s+(?:custa|é|e|fica|sai|tempo|dura)|qual\s+(?:o|é\s+o)?\s*(?:valor|pre[cç]o|endere[cç]o)|valor(?:es)?|pre[cç]os?|custa|dura[cç][aã]o|demora|quanto\s+tempo|o\s+que\s+[eé]|como\s+funciona|para\s+que\s+serve|onde\s+fica|endere[cç]o|quem\s+faz|d[oó]i|contraindica|cuidados?)\b/i

/** Um cumprimento («oi», «boa tarde», «tudo bem?»…). */
const GREET_WORD = String.raw`(?:oi+|oie|ol[aá]|opa|e\s+a[ií]|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|td\s+bem|como\s+vai(?:\s+voc[eê])?)`
/** Palavra de nome: letras, sem verbos de pedido nem ligações («e quero…» não é nome). */
const NAME_WORD = String.raw`(?!(?:e|quero|queria|gostaria|preciso|pra|para|marcar|agendar|saber)\b)\p{L}{2,}`
/** Apresentação curta no fim: «sou a Carla», «aqui é a Ana», «meu nome é Joana». */
const INTRO = String.raw`(?:sou\s+(?:a|o)|aqui\s+[eé]\s+(?:a|o)|meu\s+nome\s+[eé]|me\s+chamo)\s+${NAME_WORD}(?:\s+${NAME_WORD}){0,2}`

/**
 * Cumprimento puro: a abertura do chat leva o link para a página inicial. Um ou mais
 * cumprimentos seguidos («Oi, boa tarde», «Olá, bom dia, tudo bem?») e, opcionalmente, uma
 * apresentação no fim («Oi, boa tarde! Sou a Carla»). Qualquer pedido na mesma frase sai daqui
 * (staging 05/12/2026: «Oi, boa tarde» caía no modelo e recebia «Não consegui entender bem»).
 */
const GREET_ONLY = new RegExp(
  String.raw`^${GREET_WORD}(?:[\s,!.?]+${GREET_WORD})*(?:[\s,!.?]+${INTRO})?[\s!.?]*$`,
  'iu',
)

export function isGreetingOnly(text: string): boolean {
  return GREET_ONLY.test(text.trim())
}

/**
 * Aceite de horário por texto («Pode ser as 10:15», «às 10:45», «10:15»).
 * DEC-202: o chat nunca marca nem remarca por texto — reencaminha para «Abrir agenda».
 */
const SLOT_TIME_PICK =
  /^(?:(?:pode ser|fica(?:\s+melhor)?|quero|sim|ok|okay|beleza|blz|fechado|combinado|pode)[\s,!.?]*)?(?:(?:às?|as)\s*)?\d{1,2}(?::|h)\d{2}(?:\s*h(?:oras?)?)?[\s!.?]*$/iu

export function isSlotTimePickByText(text: string): boolean {
  const body = text.trim()
  if (!body) return false
  // Exige HH:MM / NhMM e, se não for só a hora, um aceite curto («pode ser», «às», …).
  if (!/\d{1,2}(?::|h)\d{2}/.test(body)) return false
  if (/^\d{1,2}(?::|h)\d{2}(?:\s*h(?:oras?)?)?[\s!.?]*$/iu.test(body)) return true
  return SLOT_TIME_PICK.test(body)
}

/**
 * Pergunta condicional sobre remarcar/cancelar («se eu remarcar, cobram?», «se eu precisar cancelar…»)
 * é política FAQ, não pedido (CF-04). Termos de custo (cobram/multa/taxa) sozinhos **não** bastam:
 * com verbo explícito de cancelar/remarcar o DEC-202 ainda encaminha para a página com o propósito certo.
 */
const POLICY_COND =
  /\bse\s+eu\s+(?:(?:precisar|tiver\s+que|quiser)\s+)?(?:remarcar|cancelar|desmarcar|faltar|atrasar)\b|\bse\s+eu\s+n[aã]o\s+(?:puder|conseguir)\s+(?:ir|comparecer)\b/i

/** Erros de escrita frequentes do verbo: sem isto «cancelra meu agendamento» virava pedido de agendar. */
const CANCEL_TYPO = /\b(?:cancelra|cancelr|canclear|cancellar|cacelar|cancelarr|desmarcra)\b/i
const RESCHEDULE_TYPO = /\b(?:reagendra|reagedar|remarcra|remarcr|reagendr)\b/i

export function isCancelRequest(text: string): boolean {
  const body = text.trim()
  if (!body) return false
  if (POLICY_COND.test(body)) return false
  return (CANCEL_RE.test(body) || CANCEL_TYPO.test(body)) && !isRescheduleText(body) && !RESCHEDULE_TYPO.test(body)
}

export function isRescheduleRequest(text: string): boolean {
  const body = text.trim()
  if (!body) return false
  if (POLICY_COND.test(body)) return false
  return isRescheduleText(body) || RESCHEDULE_TYPO.test(body)
}

/** Palavras dobradas com plural leve (léxico único, `catalog/lexicon`). */
function tokens(text: string): string[] {
  return termWords(text)
}

/** O texto cita o termo: sequência de palavras inteiras, plural leve, erro de uma letra (léxico único). */
export function textCitesTerm(text: string, term: string): boolean {
  return lexCitesTerm(text, term)
}

/**
 * «limpeza de pele» cita «Limpeza de pele profunda»: o texto traz o início do nome (pelo menos
 * duas palavras com conteúdo e metade do nome). Devolve quantas palavras do nome foram citadas
 * (0 = nenhuma). «depilação a» não cita «Depilação a laser — axilas»: só uma palavra com conteúdo.
 */
function citedNamePrefixLength(text: string, name: string): number {
  const words = tokens(name)
  for (let n = words.length - 1; n >= 2 && n * 2 >= words.length; n--) {
    const prefix = words.slice(0, n)
    if (prefix.filter((w) => w.length >= 3).length < 2) continue
    if (textCitesTerm(text, prefix.join(' '))) return n
  }
  return 0
}

function startsWithWords(longer: string[], shorter: string[]): boolean {
  return shorter.length < longer.length && shorter.every((w, i) => longer[i] === w)
}

/**
 * Serviços ativos citados no texto, pelo nome, sinónimo, nome de variante ou sinónimo de variante.
 * O nome e o sinónimo do serviço ganham às variantes (uma zona com o mesmo nome em dois serviços
 * não deve impedir reconhecer o serviço nomeado).
 */
export function servicesCitedInText(services: readonly RouteServiceHint[], text: string): RouteServiceHint[] {
  const byName = servicesNamedInText(services, text)
  if (byName.length > 0) return byName
  return services.filter((s) => s.active).filter((s) =>
    (s.zones ?? []).some(
      (z) =>
        z.active &&
        (textCitesTerm(text, z.name) || (z.synonyms ?? []).some((syn) => textCitesTerm(text, syn))),
    ),
  )
}

/**
 * Serviços ativos citados pelo nome ou sinónimo (sem variantes). Reconhecedor único do serviço
 * nomeado: o link «Abrir agenda» e a resposta de preço/FAQ (`catalog-reply`) usam este, para não
 * divergirem (staging 05/12/2026: «quanto custa a limpeza de pele» abria o link de «Limpeza de pele
 * profunda» mas a resposta de preço perguntava «Qual serviço?»).
 *
 * Ordem: nome inteiro, sinónimo ou erro de uma letra; senão o início do nome («limpeza de pele»),
 * só quando um único serviço bate.
 *
 * O nome mais longo citado ganha: «depilação a laser» cita «Depilação» inteiro, mas também três
 * palavras de «Depilação a laser — axilas» e «— pernas inteiras»; ficam esses dois, não
 * «Depilação» (staging 05/12/2026: «e quanto custa?» depois do laser dava a faixa da depilação
 * comum). Um nome curto citado só pelas suas palavras («limpeza de pele» com «Limpeza de pele» e
 * «Limpeza de pele profunda» no catálogo) continua a ganhar.
 */
export function servicesNamedInText<T extends RouteServiceHint>(services: readonly T[], text: string): T[] {
  const active = services.filter((s) => s.active)
  const byService = active.filter((s) => {
    if (textCitesTerm(text, s.name) || (s.synonyms ?? []).some((syn) => textCitesTerm(text, syn))) return true
    const hit = serviceNameHit(text, s.name, s.synonyms)
    return hit === 'exact' || hit === 'fuzzy'
  })
  const prefixHits = active
    .map((s) => ({ service: s, cited: citedNamePrefixLength(text, s.name) }))
    .filter((hit) => hit.cited > 0)
  if (byService.length > 0) {
    // Serviço curto cujo nome é o início de outro de que o texto cita mais palavras.
    const longerThan = (short: T) =>
      prefixHits.filter(
        (hit) =>
          hit.service.id !== short.id &&
          !byService.includes(hit.service) &&
          hit.cited > tokens(short.name).length &&
          startsWithWords(tokens(hit.service.name), tokens(short.name)),
      )
    const kept: T[] = []
    for (const service of byService) {
      // Um nome mais longo já citado por inteiro («— axilas») decide; o curto sai em dropContainedNames.
      const fullLonger = byService.some(
        (other) => other.id !== service.id && startsWithWords(tokens(other.name), tokens(service.name)),
      )
      const longer = fullLonger ? [] : longerThan(service)
      if (longer.length === 0) kept.push(service)
      else for (const hit of longer) if (!kept.includes(hit.service)) kept.push(hit.service)
    }
    return dropContainedNames(kept)
  }
  return prefixHits.length === 1 ? [prefixHits[0]!.service] : []
}

const OFFERED_PICK_SKIP = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'pra', 'para', 'por', 'favor', 'pf', 'pfv',
])

export type OfferedServicePick<T> =
  | { kind: 'one'; service: T }
  | { kind: 'many'; services: T[] }
  | { kind: 'none' }

/** A lista de serviços do chat (`catalogListReply`): «Temos:» e um nome por linha. */
export function isCatalogServiceListBody(body: string | null | undefined): boolean {
  if (!body) return false
  return /^Temos:\n\S/m.test(body.trim())
}

/**
 * Resposta que é só um nome da lista acabada de oferecer.
 *
 * A lista não guarda estado (DEC-202). No turno seguinte, «limpeza de pele» e
 * «Microagulhamento» caíam no modelo («Não entendi») porque um nome sozinho não é
 * verbo de marcar nem pergunta de preço. Aqui o nome inteiro, o sinónimo ou o início
 * único do nome resolvem; um início partilhado por dois serviços pergunta qual,
 * sem escolher. Uma palavra solta («estética», «limpeza») não escolhe um serviço.
 */
export function pickServiceFromOfferedList<T extends RouteServiceHint>(
  services: readonly T[],
  text: string,
): OfferedServicePick<T> {
  const active = services.filter((service) => service.active)
  const trimmed = text.trim().replace(/[.!…]+$/u, '')
  if (!trimmed || /[?]/.test(trimmed)) return { kind: 'none' }
  if (INFO.test(trimmed) || INFO.test(foldText(trimmed)) || BOOK_STRONG.test(trimmed) || WANT.test(trimmed)) {
    return { kind: 'none' }
  }
  const words = termWords(trimmed).filter((word) => !OFFERED_PICK_SKIP.has(word))
  if (words.length === 0) return { kind: 'none' }
  const vocab = new Set(active.flatMap((service) => termWords(service.name)))
  if (!words.every((word) => vocab.has(word))) return { kind: 'none' }

  const named = servicesNamedInText(active, trimmed)
  if (named.length === 1) return { kind: 'one', service: named[0]! }
  if (named.length > 1) return { kind: 'many', services: named }

  const prefixes = active.filter((service) => citedNamePrefixLength(trimmed, service.name) > 0)
  if (prefixes.length > 1) return { kind: 'many', services: prefixes }
  if (prefixes.length === 1) return { kind: 'one', service: prefixes[0]! }

  if (words.length === 1) {
    const lead = active.filter((service) => termWords(service.name)[0] === words[0])
    if (lead.length > 1) return { kind: 'many', services: lead }
  }
  return { kind: 'none' }
}

/** Pergunta já usada quando o serviço não fechou (`perguntar_servico`). */
export function offeredServiceDisambiguation(names: readonly string[]): string {
  const lista = [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 0))].join(', ')
  return `Qual serviço você quer? Temos ${lista}.`
}

/** «Massagem» e «Massagem relaxante» citados juntos: ganha o nome mais longo (o nome curto está contido). */
function dropContainedNames<T extends RouteServiceHint>(found: T[]): T[] {
  const names = found.map((s) => tokens(s.name))
  const contained = (a: string[], b: string[]): boolean => {
    if (a.length >= b.length) return false
    for (let i = 0; i + a.length <= b.length; i++) {
      if (a.every((w, j) => b[i + j] === w)) return true
    }
    return false
  }
  return found.filter((_, i) => !names.some((other, j) => j !== i && contained(names[i]!, other)))
}


/**
 * Decide se o texto é pedido de marcar, remarcar ou cancelar. `null` = não é (o chat informa).
 *
 * - remarcar e cancelar ganham a marcar; sem marcação futura, abrem em agendar (`noUpcoming`);
 * - marcar: verbo inequívoco, ou um serviço nomeado com dia/hora ou com «quero»;
 * - uma pergunta de informação sem verbo inequívoco não é pedido de marcar.
 */
export function routeToClientWeb(input: {
  text: string
  services: readonly RouteServiceHint[]
  hasUpcoming: boolean
}): ClientWebRoute | null {
  const text = input.text.trim()
  if (!text) return null
  if (isCancelRequest(text)) {
    return input.hasUpcoming
      ? { purpose: 'cancelar', serviceId: null, noUpcoming: false }
      : { purpose: 'agendar', serviceId: null, noUpcoming: true }
  }
  if (isRescheduleRequest(text)) {
    return input.hasUpcoming
      ? { purpose: 'remarcar', serviceId: null, noUpcoming: false }
      : { purpose: 'agendar', serviceId: null, noUpcoming: true }
  }
  // «Pode ser as 10:15» / «10:15»: aceite de vaga por texto → página (nunca LLM / equipa confirma).
  if (isSlotTimePickByText(text)) {
    return input.hasUpcoming
      ? { purpose: 'remarcar', serviceId: null, noUpcoming: false }
      : { purpose: 'agendar', serviceId: null, noUpcoming: false }
  }
  const strong = BOOK_STRONG.test(text)
  // «Boa tarde, limpeza de pele» não é WHEN — cumprimento ≠ período (TRE-60).
  const whenProbe = withoutGreetingPeriodFalsePositives(text)
  // TRE-77 / DEC-202: «pode me atender amanhã?» é pedido de vaga — Abrir agenda, sem pedir serviço.
  const availabilityAsk = SCHEDULING_AVAILABILITY_CUE.test(text) && WHEN.test(whenProbe)
  const info = INFO.test(text) || INFO.test(foldText(text))
  if (info && !strong && !availabilityAsk) return null
  const cited = servicesCitedInText(input.services, text)
  const serviceId = cited.length === 1 ? cited[0]!.id : null
  if (strong || availabilityAsk) {
    return {
      purpose: 'agendar',
      serviceId,
      noUpcoming: false,
      rule: 'verbo',
      ...(info && strong ? { mixed: true } : {}),
    }
  }
  if (cited.length > 0 && (WHEN.test(whenProbe) || WANT.test(text))) {
    return { purpose: 'agendar', serviceId, noUpcoming: false, rule: 'servico' }
  }
  return null
}
