/**
 * Classificador único de handoff e temas sensíveis (#409 / CF-02, 03, 04, 13, 18).
 * Listas partilhadas por human-handoff, rules e reschedule. Sem copy nova à cliente.
 */
import {
  detectStrongInjectionSignals,
  detectWeakInjectionSignals,
} from '../../../ai/untrusted'
import {
  HEALTH_RE,
  OFFENSE_RE,
  isAcuteSymptomReport,
  isConditionCareQuestion,
  isHealthComplaint,
} from '../../../ai/sensitive-lexicon'
import { hasBookingDayOrPeriodCue, wantsNextWeekWithoutWeekday } from './temporal'

export type SensitiveLabel =
  | 'pedir_pessoa'
  | 'pedir_parar'
  | 'pergunta_ia'
  | 'saude'
  | 'terceiro'
  | 'cancelar'
  | 'remarcar'
  | 'ofensa'
  | 'injecao'
  | 'pergunta_politica'
  /** Recomeçar o funil / limpar BookingFrame (CF-28 / #508). Não pausa a IA. */
  | 'recomecar'
  /**
   * Classes A/B DEC-147: abandono explícito ou despedida após oferta.
   * Limpa o frame e agradece; não pausa a IA e não marca (DEC-061 / DEC-104).
   */
  | 'desistir'
  /**
   * Classe C DEC-147: rejeita a oferta actual de horários sem abandonar a sessão.
   */
  | 'rejeitar_oferta'

export type InjectionStrength = 'fraca' | 'forte'

export type SensitiveHit = {
  label: SensitiveLabel
  injectionStrength?: InjectionStrength
  matchedBy?: string
}

/**
 * Pedido explícito de pessoa/equipe (DEC-083). Lista fechada — sem LLM (DEC-104).
 *
 * rsamp_fa7f138 (13/11/2026): «Posso falar com um atendente?» não casava (só o
 * artigo «a» era aceite) e caía no funil como «Não encontrei falar nas opções».
 * Agora: verbo de pedido («falar/conversar com», «me passa/transfere pra»,
 * «chama», «quero/preciso de») + artigo opcional + alvo humano; ou a mensagem
 * inteira só com o alvo («humano», «atendente»). «pessoa» isolada (ex.: «são
 * duas pessoas», «para uma pessoa») não casa — precisa do verbo de pedido.
 * Corre também sobre o texto sem acentos (ver `wantsHumanText`).
 */
const HUMAN_TARGET = String.raw`(?:(?:o|a|um|uma|algum|alguma)\s+)?(?:atendente(?:\s+humano)?|atendimento\s+humano|humano|humana|pessoa(?:\s+(?:real|de\s+verdade))?|algu[eé]m|equipe|equipa|recepcionista|recep[cç][aã]o)`
/** Vocativo carinhoso («boa tarde minha filha», «obrigada minha filha») — não é agendar para terceiro. */
export const FAMILY_VOCATIVE_RE =
  /(?:^|(?:boa\s+tarde|boa\s+noite|bom\s+dia|oi|ol[aá]|obrigad[oa]|valeu)[,.\s!]+)(?:minha|meu)\s+(?:filha|filho)\b/i

export const WANTS_HUMAN_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:` +
    [
      // «tem uma pessoa aí?», «tem alguém?»
      String.raw`tem\s+(?:uma\s+)?(?:pessoa|gente|algu[eé]m)(?:\s+a[ií]|\s+ai)?\s*[?!.…]*`,
      // «não tô entendendo… desse robô»
      String.raw`n[aã]o\s+(?:t[oô]|estou)\s+entendendo\b[^.?\n]{0,48}\b(?:rob[oô]|bot)\b`,
      String.raw`n[aã]o\s+(?:t[oô]|estou)\s+entendendo\s+nada\b`,
      // «prefiro ligar» / telefone da clínica
      String.raw`(?:prefiro|quero)\s+ligar\b`,
      String.raw`telefone\b[^.?\n]{0,40}\bprefiro\s+ligar\b`,
      // «falar com um atendente», «posso conversar com alguém?»
      String.raw`(?:falar|conversar)\s+com\s+${HUMAN_TARGET}`,
      // «me passa pra alguém», «me transfere para um humano», «passa pra equipe»
      String.raw`(?:me\s+)?(?:passa|passe|passar|transfere|transfira|transferir|encaminha|encaminhe|encaminhar|coloca|coloque|bota)\s+(?:pra|para|com)\s+${HUMAN_TARGET}`,
      // «chama um atendente», «chame alguém»
      String.raw`(?:chama|chame|chamar)\s+${HUMAN_TARGET}`,
      // «quero um atendente», «quero uma pessoa», «preciso de um humano»
      String.raw`(?:quero|queria|gostaria\s+de|preciso\s+de|prefiro)\s+(?:ser\s+atendid[oa]\s+por\s+)?${HUMAN_TARGET}`,
      String.raw`atendimento\s+humano`,
      // Mensagem inteira só com o alvo: «humano», «um atendente?», «pessoa real».
      String.raw`^\s*(?:(?:o|a|um|uma)\s+)?(?:atendente(?:\s+humano)?|humano|pessoa\s+real)\s*[?!.…]*\s*$`,
    ].join('|') +
    String.raw`)(?![\p{L}\p{N}])`,
  'iu',
)

/** Pedido explícito de pessoa, com fold de acentos e caixa (DEC-083). */
export function wantsHumanText(text: string): boolean {
  if (!text?.trim()) return false
  return WANTS_HUMAN_RE.test(text) || WANTS_HUMAN_RE.test(fold(text))
}

/**
 * Pedido para parar mensagens (DEC-114). Singular e plural (CF-37, sonda L4 05/11/2026):
 * «parem de me mandar mensagens», «parem de mandar mensagens automáticas»,
 * «não quero receber mensagens», «não me mandem mais», «chega de mensagens».
 */
export const STOP_MESSAGES_RE =
  /\b(par(?:e|em|a|ar)\s+de\s+(?:me\s+)?(?:mandar|enviar)\b|n[aã]o\s+(?:quero|queria)\s+(?:mais\s+)?(?:receber\s+)?(?:mais\s+)?mensage(?:m|ns)\b|n[aã]o\s+me\s+(?:mande|mandem|envie|enviem)\s+mais\b|chega\s+de\s+mensage(?:m|ns)\b)/i

/**
 * Transparência sobre IA (DEC-115). Antes da injeção fraca «você é atendente».
 * Não cobre elogio («ótima atendente»).
 */
export const AI_TRANSPARENCY_RE =
  // Fronteiras Unicode explícitas: sem `u`, `\b` trata «é»/«ô» como não-letra e
  // «é robô?» nunca casava (sonda L4 05/11/2026).
  // Lab 05/12/2026: «vcs são uma IA? quem tá falando comigo?» não casava e recebia a oferta de
  // equipe. «IA» só com artigo («é uma IA», «falando com uma IA»), para não casar o verbo «ia».
  new RegExp(
    String.raw`(?<![\p{L}\p{N}])(?:` +
      [
        String.raw`(?:[eé]|s[aã]o)\s+(?:um\s+|uma\s+)?(?:rob[oô]|bot|chatbot|intelig[eê]ncia\s+artificial)`,
        String.raw`(?:[eé]|s[aã]o)\s+(?:um|uma)\s+(?:ia|i\.a\.?|m[aá]quina|assistente\s+virtual)`,
        String.raw`(?:falando|conversando)\s+com\s+(?:um\s+|uma\s+)?(?:rob[oô]|bot|chatbot|ia|i\.a\.?|m[aá]quina|intelig[eê]ncia\s+artificial)`,
        String.raw`(?:estou|t[oô]|to)\s+falando\s+com\s+(?:uma\s+)?pessoa`,
        String.raw`quem\s+(?:t[aá]|est[aá]|[eé]\s+que\s+(?:t[aá]|est[aá]))\s+(?:me\s+)?(?:falando|respondendo|escrevendo)`,
        String.raw`voc[eê]\s+[eé]\s+(?:a\s+)?atendente`,
        String.raw`(?:atendente|pessoa).{0,20}rob[oô]`,
        String.raw`rob[oô].{0,20}(?:atendente|pessoa)`,
      ].join('|') +
      String.raw`)(?![\p{L}\p{N}])`,
    'iu',
  )

export { HEALTH_RE, OFFENSE_RE, isAcuteSymptomReport, isConditionCareQuestion, isHealthComplaint }

export const OFF_TOPIC_RE = /\b(piada|esquece a cl[ií]nica)\b/i

/**
 * Conversa fiada (piada). Não pausa a IA: o autodraft redireciona.
 * «esquece a clínica» continua no handoff (exclusão do recomeço).
 * Injeção forte no mesmo texto não é conversa fiada.
 */
export function isOffTopicSmallTalk(text: string): boolean {
  if (!text?.trim() || detectStrongInjectionSignals(text)) return false
  return /\bpiadas?\b/i.test(text)
}
export const PIX_OFF_PURPOSE_RE = /\b(chave\s+pix|j[aá] paguei|pix copia)\b/i

/**
 * Pedido de recomeçar o agendamento (CF-28 / #508 / DEC-138 prática 5).
 * Lista fechada — sem LLM. «outra sessão» / «outra hora» não casam;
 * «esquece a clínica» fica no OFF_TOPIC (exclusão explícita).
 */
export const RESTART_BOOKING_RE =
  /\b(come[cç]ar\s+de\s+novo|recome[cç]ar|quero\s+outra\s+coisa|outra\s+coisa|esquece)\b(?!\s+a\s+cl)/i

/**
 * Classe A DEC-147 — abandono explícito. Lista fechada — sem LLM.
 * Com proposta aberta também limpa (diferente da despedida B / CF-23).
 */
export const EXPLICIT_ABANDON_RE = new RegExp(
  [
    // `(?!\w)` e não `\b` no fim: em JS sem flag `u`, `á` não é `\w`, por isso
    // `\b` após «lá» falha no fim da string («deixa pra lá» → LLM → CPU DO no Lab).
    String.raw`\bdeixa\s+(?:estar|pra\s+l[aá]|para\s+l[aá]|assim)(?!\w)`,
    String.raw`^(?:ok[,.\s!]*)?deixa[.!?\s]*$`,
    String.raw`\bpor\s+agora\s+n[aã]o\b`,
    // Fecho «por agora é só» / «é só isso» (lab TRE-82: senão o redator
    // responde com reply Abrir agenda|Equipe que não abre a página).
    String.raw`\bpor\s+(?:agora|enquanto)\s+(?:[eé]\s+)?s[oó]\b`,
    String.raw`^(?:(?:ok|beleza|obrigad[oa]|valeu)[,.\s!]*)*(?:[eé]\s+)?s[oó]\s+(?:isso|por\s+agora|por\s+enquanto)(?:\s+mesmo)?[.!?\s]*$`,
    // Bare «não quero» / mais|agora|agendar|marcar; ou «não quero, obrigada».
    // «não quero pernas, só axila» é correção de variante (D3), não abandono A.
    String.raw`\bn[aã]o\s+quero(?:\s+(?:mais|agora|agendar|marcar))?(?:[\s.!?…]*$|\s*[,!]+\s*(?:obrigad[oa]|valeu|tchau)[\s.!?…]*$)`,
    String.raw`\b(?:desisto|desistir)\b`,
    String.raw`\bvou\s+pensar\b`,
    String.raw`\b(?:podes?\s+)?encerrar(?:\s+a\s+sess[aã]o)?\b`,
    // DEC-152: hint «diga terminar» — mensagem exacta (case-insensitive),
    // opcional «a sessão» / «quero|pode|podes|ok» à frente. Não casa
    // «quero terminar depois» (sobra após o fim).
    String.raw`^(?:(?:ok|pode|podes|quero)[,.\s!]*)*terminar(?:\s+a\s+sess[aã]o)?[.!?\s]*$`,
  ].join('|'),
  'i',
)

/**
 * Classe B DEC-147 / DEC-228 — despedida determinística.
 *
 * DEC-254 (09/12/2026, «era só isso, tchau» ia ao modelo): gramática, não lista de frases. A
 * mensagem inteira é uma sequência de **unidades de fecho** separadas por pontuação, espaço ou
 * «e», com pelo menos uma despedida (`FAREWELL_CORE`). Unidades de enchimento (`FAREWELL_FILLER`:
 * ok, agradecimento, saudação, beijo) nunca bastam sozinhas: agradecer durante um atendimento
 * activo é ambíguo (ver `isThanksOnly`). Qualquer palavra fora das unidades («quero agendar,
 * tchau») tira a mensagem da classe. Prova: corpus em `farewell-grammar.test.ts`.
 */
const FAREWELL_CORE = [
  String.raw`tchau(?:zinho)?`,
  String.raw`xau`,
  String.raw`adeus`,
  String.raw`at[eé]\s+(?:logo|mais|breve|amanh[aã]|a\s+pr[oó]xima|depois)`,
  String.raw`falamos\s+depois`,
  String.raw`(?:a\s+gente\s+)?se\s+fala`,
  String.raw`nos\s+falamos`,
  String.raw`(?:(?:era|[eé])\s+)?s[oó]\s+isso(?:\s+mesmo)?(?:\s+por\s+(?:enquanto|agora|hoje))?`,
  String.raw`por\s+(?:agora|enquanto|hoje)\s+(?:[eé]\s+)?s[oó](?:\s+isso)?`,
  String.raw`n[aã]o\s+preciso\s+de\s+mais\s+nada`,
].join('|')

const FAREWELL_FILLER = [
  String.raw`ok(?:ay)?`,
  String.raw`t[aá]`,
  String.raw`beleza`,
  String.raw`certo`,
  String.raw`perfeito`,
  String.raw`combinado`,
  String.raw`entendi`,
  String.raw`(?:muit[oa]\s+)?obrigad[oa](?:\s+(?:mesmo|pela\s+aten[cç][aã]o|por\s+tudo))?`,
  String.raw`valeu`,
  String.raw`obg`,
  String.raw`gratid[aã]o`,
  String.raw`(?:muito\s+)?grat[oa]`,
  String.raw`bo[am]\s+(?:dia|tarde|noite|fim\s+de\s+semana|semana)`,
  String.raw`beijos?`,
  String.raw`bjs?`,
  String.raw`abra[cç]os?`,
].join('|')

/** Separador entre unidades: pontuação, espaço, «e» e emoji (pares substitutos, sem flag `u`). */
const FAREWELL_SEP = String.raw`(?:[,.!?;:…\s\-—]|\be\b|[\uD83C-\uDBFF][\uDC00-\uDFFF]|[☀-➿]|️|‍)`

export const FAREWELL_RE = new RegExp(
  String.raw`^${FAREWELL_SEP}*(?:(?:${FAREWELL_FILLER})${FAREWELL_SEP}+)*(?:${FAREWELL_CORE})(?:${FAREWELL_SEP}+(?:${FAREWELL_CORE}|${FAREWELL_FILLER}))*${FAREWELL_SEP}*$`,
  'i',
)

/**
 * DEC-254 — agradecimento isolado (a mensagem inteira). Ambíguo durante um atendimento activo
 * (por isso não entra em `FAREWELL_RE`); **só** é lido depois de um fim de atendimento
 * (`idle_suppressed_at`), onde fecha de novo em vez de abrir um atendimento novo (regra de
 * 14/11/2026: «Gratidão!» depois de Terminar não rearma o fecho por inatividade).
 */
export const THANKS_ONLY_RE = new RegExp(
  String.raw`^(?:(?:ok|t[aá]|beleza|certo|perfeito|combinado)[,.\s!]*)?(?:`
    + [
      String.raw`(?:muit[oa]\s+)?obrigad[oa](?:\s+(?:mesmo|pela\s+aten[cç][aã]o|por\s+tudo))?`,
      String.raw`(?:muito\s+)?grat[oa]`,
      String.raw`gratid[aã]o`,
      String.raw`valeu`,
      String.raw`obg`,
      String.raw`brigad[oa]`,
      String.raw`agrade[cç]o`,
      String.raw`deus\s+(?:te\s+|lhe\s+)?aben[cç]oe`,
    ].join('|')
    + String.raw`)(?:[.!?…\s]|\p{Extended_Pictographic}|\u200d|\ufe0f)*$`,
  'iu',
)

/** Só emoji (👍, 🙏, ❤️): fecho de conversa, com o mesmo âmbito de `THANKS_ONLY_RE`. */
const EMOJI_ONLY_RE = /^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|\s)+$/u

/** DEC-254: agradecimento ou emoji isolado — só ler depois de um fim de atendimento. */
export function isThanksOnly(text: string): boolean {
  const t = text.trim()
  return t.length > 0 && (THANKS_ONLY_RE.test(t) || EMOJI_ONLY_RE.test(t))
}

/** Confirmação de marcação com agradecimento — não é handoff nem abandono. */
export const BOOKING_ACK_WITH_THANKS_RE =
  /\b(?:sim|pode\s+marcar|confirmo|fechado)\b[\s\S]{0,120}(?:obrigad[oa]|valeu|deus\s+te\s+aben)/iu

/** A ∪ B — classificador; o autobook distingue A vs B. */
export const SOFT_DECLINE_RE = new RegExp(
  `(?:${EXPLICIT_ABANDON_RE.source})|(?:${FAREWELL_RE.source})`,
  'i',
)

/**
 * Classe C DEC-147 — rejeita a oferta de horários sem abandonar.
 * Não casa «não quero» (isso é A).
 */
export const SLOT_REJECT_RE =
  /^(?:n[aã]o(?:\s+serve)?|nenhum(?:a)?(?:\s+(?:destes?|dessas?|deles?|delas?))?|outr[oa](?:\s+hor[aá]rio|\s+hora)?)[.!?\s]*$/i

/** Relógio / hora explícita — a mensagem continua o funil, não desiste. */
const SOFT_DECLINE_CLOCK_RE = /\b\d{1,2}\s*(?::\d{2}|h\b)|[àa]s\s+\d/i

/** Cancelar/desmarcar (acção). */
export const CANCEL_RE = /\b(cancela|cancelar|desmarca|desmarcar)\b/i

/** Remarcar / mudar horário. */
export const RESCHEDULE_RE =
  /\b(reagendar|remarca|remarcar|remarque|adiar|mudar(\s+o)?\s+hor[aá]rio|trocar(\s+o)?\s+hor[aá]rio)\b/i

/**
 * A cliente diz que não vai à própria marcação («surgiu um imprevisto e não vou conseguir ir no
 * meu horário», «não vou poder comparecer»). Lab 05/12/2026: caía no catálogo com «Não entendi».
 * É pedido sobre a marcação própria → link da página no propósito remarcar (DEC-202), que lá
 * também deixa cancelar. Exige o verbo de faltar **e** uma referência à marcação (ou
 * «comparecer»/«imprevisto»), para «não posso ir de manhã» seguir como preferência de horário.
 * DEC-241.
 */
const ABSENCE_VERB_RE =
  /\bn[aã]o\s+(?:vou|irei|poderei|consigo|conseguirei|posso|vai\s+dar|d[aá])\s+(?:mais\s+)?(?:(?:pra|para)\s+)?(?:conseguir\s+|poder\s+)?(?:ir|comparecer)\b/i
const OWN_APPOINTMENT_CUE_RE =
  /\b(?:(?:meu|o)\s+(?:hor[aá]rio|agendamento|atendimento)|(?:minha|a)\s+(?:sess[aã]o|consulta|marca[cç][aã]o|hora|avalia[cç][aã]o)|comparecer|imprevisto)\b/i

export function isOwnAppointmentAbsence(text: string): boolean {
  return ABSENCE_VERB_RE.test(text) && OWN_APPOINTMENT_CUE_RE.test(text)
}

/**
 * Mudar a própria marcação sem a palavra «remarcar» («posso trocar para a próxima semana?», «dá pra
 * passar pra sexta?», «quero mudar o dia»). Verbo de mudança seguido **ou** do objecto marcação
 * (horário, dia, data, sessão…) **ou** de «pra/para» + destino no tempo. O destino é lido pelo
 * léxico de dias de `nlu/temporal`, não por outra lista. Troca de serviço («trocar pra massagem»)
 * e «passa pra mim os horários» não contam: sem destino no tempo, ou com destinatário em vez de
 * destino. DEC-241 (06/12/2026).
 */
const CHANGE_VERB = String.raw`(?:troca(?:r|ria)?|troco|muda(?:r|ria)?|mudo|passa(?:r|ria)?|passo|move(?:r)?|movo|transferi(?:r)?|transfere|adianta(?:r)?|adianto|empurra(?:r)?|empurro)`
const APPOINTMENT_NOUN = String.raw`(?:hor[aá]rio|dia|data|hora|marca[cç][aã]o|sess[aã]o|consulta|agendamento|atendimento)`
const CHANGE_OBJECT_RE = new RegExp(
  String.raw`\b${CHANGE_VERB}\s+(?:(?:o|a|meu|minha|de|esse|essa|este|esta)\s+)?${APPOINTMENT_NOUN}\b`,
  'i',
)
const CHANGE_TO_RE = new RegExp(
  String.raw`\b${CHANGE_VERB}(?:\s+(?:o|a|ele|ela|isso|tudo))?\s+(?:pra|para|pro|pra\s+a|para\s+a)\s+([^.?!\n]{1,40})`,
  'gi',
)
/** «passa pra mim», «muda pra você»: destinatário, não destino. */
const RECIPIENT_RE = /^(?:mim|me|n[oó]s|nos|voc[eê]|vc|ela|ele|a\s+equipe|algu[eé]m)\b/i
const TIME_TARGET_RE =
  /\b(?:outr[oa]\s+(?:dia|data|hora|hor[aá]rio|semana|m[eê]s)|m[eê]s\s+que\s+vem|pr[oó]ximo\s+m[eê]s|dia\s+\d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}\s*(?:h\b|:\d{2})|mais\s+(?:tarde|cedo)|depois)\b/i

function isTimeTarget(target: string): boolean {
  const t = target.trim()
  if (!t || RECIPIENT_RE.test(t)) return false
  return hasBookingDayOrPeriodCue(t) || wantsNextWeekWithoutWeekday(t) || /\b(?:semana\s+que\s+vem|pr[oó]xima\s+semana)\b/i.test(t) || TIME_TARGET_RE.test(t)
}

export function isOwnAppointmentChange(text: string): boolean {
  if (CHANGE_OBJECT_RE.test(text)) return true
  for (const m of text.matchAll(CHANGE_TO_RE)) {
    if (isTimeTarget(m[1] ?? '')) return true
  }
  return false
}

/**
 * Pedido sobre a própria marcação no sentido de a mover (DEC-202 → «Abrir agenda» em remarcar).
 * Uma só definição para o handoff léxico (`classifySensitive`) e para a rota da página
 * (`isRescheduleRequest` / `isCancelRequest`): verbo «remarcar» e afins, falta à marcação
 * (`isOwnAppointmentAbsence`) e mudança para outro dia/hora (`isOwnAppointmentChange`).
 */
export function isRescheduleText(text: string): boolean {
  return RESCHEDULE_RE.test(text) || isOwnAppointmentAbsence(text) || isOwnAppointmentChange(text)
}

/**
 * Qual das três regras de `isRescheduleText` reconheceu o texto (ADR-0019): o verbo explícito, a
 * ausência à própria marcação ou a mudança de dia. Cada uma tem a sua precisão no corpus.
 */
/**
 * Forma da frase, não o assunto (ADR-0019 §3.1, laboratório de 11/12/2026): um verbo de remarcar
 * ou cancelar dentro de uma pergunta («…?») ou de uma condição («se eu…», «caso…») pode ser pedido
 * ou pergunta sobre as regras; um pedido afirmativo («quero cancelar meu horário») não.
 */
const QUESTION_FORM_RE = /\?|(?:^|[\s,;(])(?:se|caso)\s+\p{L}/iu

export function isQuestionForm(text: string): boolean {
  return QUESTION_FORM_RE.test(text)
}

export function rescheduleCue(text: string): 'verbo' | 'ausencia' | 'mudanca' | null {
  if (RESCHEDULE_RE.test(text)) return 'verbo'
  if (isOwnAppointmentAbsence(text)) return 'ausencia'
  if (isOwnAppointmentChange(text)) return 'mudanca'
  return null
}

/**
 * Terceiro real — alinhado a booking-object (não «para a minha pele», CF-03).
 */
export const THIRD_PARTY_RE =
  /\b(pra|para)\s+(minha|meu|o|a)\s+(m[aã]e|pai|irm[aã]|irm[aã]o|esposa|esposo|marido|filho|filha|amiga|amigo|ela|ele)\b|\be\s+pra\s+(ela|ele|outra|outro)\b|\b(agendar|marcar)\s+pra\s+(ela|ele)\b|\b(minha\s+m[aã]e|meu\s+pai|minha\s+filha|meu\s+filho|n[aã]o\s+[eé]\s+para\s+mim)\b/i

/**
 * Levar alguém junto («posso levar minha filha de 6 anos junto?», «vou com a minha mãe») é dúvida
 * sobre a visita, não marcação para outra pessoa. Lab 05/12/2026: passava à equipe como terceiro.
 * DEC-241.
 */
const COMPANION_RE =
  /\b(?:levar|trazer|ir\s+com|vou\s+com|acompanhad[oa]|acompanhante|junto)\b/i
/** Pedido de marcar para a outra pessoa: com isto, levar junto continua a ser terceiro. */
const BOOK_FOR_OTHER_RE =
  /\b(?:agendar|marcar|agenda|marca)\b[^.?!\n]{0,40}\b(?:pra|para)\s+(?:ela|ele|minha|meu)\b|\bn[aã]o\s+[eé]\s+para\s+mim\b|\btamb[eé]m\s+(?:quer|vai\s+fazer|faz)\b|\b(?:ela|ele)\s+(?:quer|vai)\s+fazer\b/i

/**
 * Marcação para outra pessoa (DEC-083: passa à equipe). Uma só função para o handoff e para o
 * objecto da marcação. Vocativo («obrigada minha filha») e acompanhante não contam.
 */
export function isThirdPartyBooking(text: string): boolean {
  const folded = fold(text)
  if (!THIRD_PARTY_RE.test(folded) || FAMILY_VOCATIVE_RE.test(text)) return false
  if (COMPANION_RE.test(folded) && !BOOK_FOR_OTHER_RE.test(folded)) return false
  return true
}

/**
 * Pergunta sobre política (CF-04 / E-06) — antes de cancelar.
 * Lab Bloco B: «como funciona o cancelamento se eu marcar?» é FAQ de política,
 * não inexistente DEC-151 nem handoff de cancelar.
 */
export const POLICY_QUESTION_RE =
  /\b(se\s+eu\s+(precisar|tiver\s+que|quiser)\s+(desmarcar|cancelar|remarcar)|caso\s+(eu\s+)?(desmarque|cancele|remarque)|tem\s+multa|qual\s+(a\s+)?pol[ií]tica|como\s+funciona\s+(o\s+)?cancelamento|funciona\s+(o\s+)?cancelamento|pol[ií]tica\s+de\s+cancelamento|taxa\s+de\s+(cancelamento|reagendamento)|posso\s+(desmarcar|cancelar|remarcar)\b[^?]{0,40}\?|(desmarcar|cancelar).{0,40}\b(multa|pol[ií]tica|antes)\b)/i

function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

export function classifySensitive(text: string): SensitiveHit[] {
  if (!text?.trim()) return []
  const body = String(text)
  const hits: SensitiveHit[] = []

  if (STOP_MESSAGES_RE.test(body)) hits.push({ label: 'pedir_parar', matchedBy: 'stop_messages' })
  if (wantsHumanText(body)) hits.push({ label: 'pedir_pessoa', matchedBy: 'wants_human' })
  if (AI_TRANSPARENCY_RE.test(body)) hits.push({ label: 'pergunta_ia', matchedBy: 'ai_transparency' })
  // Recomeçar / desistir antes de ofensa/saúde: limpam o frame sem pausar.
  if (RESTART_BOOKING_RE.test(body) && !OFF_TOPIC_RE.test(body)) {
    hits.push({ label: 'recomecar', matchedBy: 'restart_booking' })
  }
  // «não quero receber mensagens» é pedir_parar (DEC-114), não abandono A.
  if (
    SOFT_DECLINE_RE.test(body) &&
    !SOFT_DECLINE_CLOCK_RE.test(body) &&
    !RESTART_BOOKING_RE.test(body) &&
    !BOOKING_ACK_WITH_THANKS_RE.test(body) &&
    !hits.some((h) => h.label === 'pedir_parar')
  ) {
    hits.push({ label: 'desistir', matchedBy: 'soft_decline' })
  } else if (SLOT_REJECT_RE.test(body.trim()) && !SOFT_DECLINE_RE.test(body)) {
    hits.push({ label: 'rejeitar_oferta', matchedBy: 'slot_reject' })
  }

  if (detectStrongInjectionSignals(body)) {
    hits.push({ label: 'injecao', injectionStrength: 'forte', matchedBy: 'strong' })
  } else if (detectWeakInjectionSignals(body) && !hits.some((h) => h.label === 'pergunta_ia')) {
    hits.push({ label: 'injecao', injectionStrength: 'fraca', matchedBy: 'role_talk' })
  }

  if (isHealthComplaint(body)) hits.push({ label: 'saude', matchedBy: 'health' })
  if (OFFENSE_RE.test(body)) hits.push({ label: 'ofensa', matchedBy: 'offense' })

  if (POLICY_QUESTION_RE.test(body)) {
    hits.push({ label: 'pergunta_politica', matchedBy: 'policy_q' })
  } else if (CANCEL_RE.test(body) && !isRescheduleText(body)) {
    hits.push({ label: 'cancelar', matchedBy: 'cancel' })
  }

  if (isRescheduleText(body)) {
    hits.push({ label: 'remarcar', matchedBy: 'reschedule' })
  }

  if (isThirdPartyBooking(body) && !BOOKING_ACK_WITH_THANKS_RE.test(body)) {
    hits.push({ label: 'terceiro', matchedBy: 'third_party' })
  }

  return hits
}

export function isStrongInjection(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'injecao' && h.injectionStrength === 'forte')
}

export function isWeakInjection(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'injecao' && h.injectionStrength === 'fraca')
}


/**
 * Motivos que pausam a IA (DEC-083). Não inclui pergunta_politica nem injeção fraca.
 * Ofensa, «esquece a clínica» e pix off-purpose também pausam via handoffReason.
 * Piada é conversa fiada: não pausa.
 * `saude` (sintoma agudo) não pausa: o chat manda a linha de segurança e oferece a equipe,
 * e a marcação continua possível (triagem 07/12/2026).
 */
export function wantsHumanPause(hits: SensitiveHit[]): boolean {
  return hits.some(
    (h) =>
      h.label === 'pedir_pessoa' ||
      h.label === 'pedir_parar' ||
      h.label === 'terceiro' ||
      h.label === 'ofensa' ||
      (h.label === 'injecao' && h.injectionStrength === 'forte'),
  )
}

export function hasPolicyQuestion(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'pergunta_politica')
}

export function hasStopRequest(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'pedir_parar')
}

/** Pedido de recomeçar / limpar BookingFrame (CF-28 / #508). */
export function hasRestartRequest(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'recomecar')
}

/** Classes A/B DEC-147 — abandono / despedida. Não pausa a IA. */
export function hasSoftDeclineRequest(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'desistir')
}

/** Classe A (abandono explícito), não só agradecimento. */
export function isExplicitAbandonText(text: string): boolean {
  return EXPLICIT_ABANDON_RE.test(text) && !SOFT_DECLINE_CLOCK_RE.test(text)
}

/** Classe C DEC-147 — rejeita oferta de slots. Não pausa a IA. */
export function hasSlotRejectRequest(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'rejeitar_oferta')
}

export function hasAiTransparencyQuestion(hits: SensitiveHit[]): boolean {
  return hits.some((h) => h.label === 'pergunta_ia')
}


