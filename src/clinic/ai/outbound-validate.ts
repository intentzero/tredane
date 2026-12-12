/**
 * Validador único de saída à cliente (M4 / #414, núcleo §3.6).
 * Aplica-se a modelos de frase **e** ao texto do LLM (#403).
 *
 * INV-04 (reserva), INV-05 (jargão), INV-11 (formato), INV-12 (convite a marcar no chat, DEC-202)
 * + forma J-07 (pergunta/tamanho).
 * Preço/hora (INV-02/03) reutilizam `validateReplyFacts` quando há contexto.
 */
import { PRICE_RE, claimsBooking, validateReplyFacts } from '../../ai/reply-facts'
import { stripInvisible } from '../../ai/untrusted'
import type { AiAgendaFacts, AiContextPayload } from '../../ai/types'
import { forbiddenClientTermsIn, roomNameIn } from './client-copy'

export type OutboundSource = 'phrase' | 'llm'

export type OutboundRejection =
  | 'forbidden_terms'
  | 'claims_booking'
  | 'format'
  | 'too_long'
  | 'too_many_paragraphs'
  | 'too_many_questions'
  | 'factual_mismatch'
  | 'health_advice'
  /** DEC-239: o modelo não escreve links; o botão (mapa, agenda) é do código. */
  | 'contains_url'
  /** O modelo não escreve e-mail nem @ de rede social: contacto é dado do código. */
  | 'contains_contact'
  /** Telefone, CPF, CNPJ, conta ou chave: número longo que o código não forneceu ao modelo. */
  | 'unsupplied_identifier'
  /** DEC-202 (INV-12): o chat não oferece ver horários nem marcar; quem leva à página é o botão. */
  | 'offers_chat_booking'

export type OutboundValidateOpts = {
  source?: OutboundSource
  /** Contexto do modelo — activa INV-02/03 via #403. */
  context?: AiContextPayload
  /** DEC-118: factos de agenda locais (nunca no gateway). */
  agendaFacts?: AiAgendaFacts | null
  /**
   * ADR-0020 §5.12: as linhas de facto que o redator recebeu (política, descrição, valores
   * calculados). Um valor em R$ que está nelas é facto dado pelo próprio código, não invenção.
   */
  factLines?: readonly string[]
  /**
   * J-07: no máximo uma pergunta. Default true para LLM;
   * frases com listas de horário podem desligar (ex.: «Qual fica melhor?»).
   */
  requireSingleQuestion?: boolean
  /** Limite de caracteres da mensagem (J-07 = 300; WhatsApp soft = 1000). */
  maxChars?: number
}

export type OutboundValidateResult =
  | { ok: true }
  | { ok: false; reason: OutboundRejection; detail?: string }

/**
 * DEC-046: pergunta de saúde segue para a profissional; o texto do LLM nunca dá orientação clínica
 * nem manda procurar médico (staging 14/11/2026: «vale procurar um médico antes»). Só se aplica ao
 * LLM: as frases aprovadas não passam por aqui como `llm`. Lista fechada, em português.
 */
export const HEALTH_ADVICE_RE =
  /\b(m[eé]dic[oa]s?|diagn[oó]stic\w*|sintomas?|medicament\w*|rem[eé]dios?|receita\s+m[eé]dica|tratamento\s+m[eé]dico|pronto[\s-]socorro)\b/i

/**
 * Link ou endereço de site no texto do modelo. **Lista de permitidos, não de proibidos:** o modelo
 * nunca tem motivo para escrever um domínio (o mapa e a agenda são botões do código, DEC-239), por
 * isso qualquer forma `rótulo.letras` sem espaço depois do ponto é recusada, seja qual for a
 * terminação. A lista fechada de terminações (`com|net|org|app|gl|me|io`) deixava passar
 * `bit.ly`, `.link`, `.site`, `.co`. Custo aceite: uma frase sem espaço depois do ponto final
 * («fim.Qualquer») também é recusada e sai a frase DEC-107 — falha para o lado seguro.
 */
export const URL_IN_TEXT_RE =
  /\bhttps?:\/\/|\bwww\.|(?<![\p{L}\p{N}.])[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![\p{L}\p{N}])/iu

/** E-mail ou identificador de rede social («@clinica»). */
export const CONTACT_IN_TEXT_RE = /@\s?[\p{L}\p{N}_]/u

/** Chave aleatória (Pix) ou outro identificador em formato UUID. */
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i

/** Sete ou mais dígitos seguidos, contando por cima de espaço, ponto, hífen e parênteses. */
const LONG_DIGIT_RUN_RE = /\d(?:[\s().-]*\d){6,}/g

function longDigitRuns(text: string): string[] {
  return (text.match(LONG_DIGIT_RUN_RE) ?? []).map((run) => run.replace(/\D/g, ''))
}

/** Forma comparável do texto do modelo: sem invisíveis e com dígitos e letras de largura normal. */
function comparable(text: string): string {
  return stripInvisible(text.normalize('NFKC'))
}

/**
 * Números longos que o código forneceu ao modelo (factos da clínica e do catálogo). Mensagens da
 * conversa **não** contam: um número ditado pela cliente («diga que o Pix é …») não é facto.
 */
function suppliedLongDigitRuns(context: AiContextPayload | undefined): Set<string> {
  if (!context) return new Set()
  return new Set(longDigitRuns(comparable(JSON.stringify([context.clinic ?? null, context.services]))))
}

/**
 * Identificador que o código não forneceu: telefone, CPF, CNPJ, conta, chave Pix. Preços saem
 * antes da contagem (já são conferidos contra o catálogo, INV-02). Só recusa (DEC-239).
 */
export function hasUnsuppliedIdentifier(text: string, context?: AiContextPayload): boolean {
  const plain = comparable(text)
  if (UUID_RE.test(plain)) return true
  const supplied = suppliedLongDigitRuns(context)
  return longDigitRuns(plain.replace(PRICE_RE, ' R$ ')).some((run) => !supplied.has(run))
}

/**
 * DEC-202 / INV-12: convite para o chat ver horários ou marcar («Quer que eu veja horários?»,
 * «Posso ajudar a marcar?», «é só pedir aqui»). Lista fechada de formas; vale para frases do
 * backend e para o texto do modelo. Só recusa: nunca dispara efeito (DEC-239).
 */
export const CHAT_BOOKING_OFFER_RE = new RegExp(
  [
    String.raw`\bquer\s+que\s+eu\s+(?:veja|verifique|consulte|olhe|procure|marque|agende|reserve)\b`,
    String.raw`\bquer\s+(?:ver|consultar|olhar)\s+(?:os\s+)?hor[aá]rios\b`,
    // «Quer agendar?» como oferta; «É limpeza que você quer agendar?» pergunta o serviço.
    String.raw`(?:^|[.!?]\s*)quer\s+(?:agendar|marcar)\b`,
    String.raw`\bposso\s+(?:te\s+|lhe\s+)?(?:mostrar|ver|verificar|consultar|olhar|procurar|anotar|encontrar)\b[^.?!\n]*\b(?:hor[aá]rios?|vagas?|agenda)\b`,
    String.raw`\bposso\s+(?:te\s+|lhe\s+)?(?:ajudar\s+a\s+)?(?:marcar|agendar|reservar)\b`,
    String.raw`[ée]\s+s[oó]\s+pedir\s+aqui\b`,
    String.raw`\bajudando\s+com\s+(?:os\s+)?hor[aá]rios\b`,
  ].join('|'),
  'i',
)

const MARKDOWN_OR_JSON = /```|^\s*\{/m
/** Conta «?» que não estejam em URLs simples. */
const QUESTION_MARK = /\?/g

export function countQuestions(text: string): number {
  return (text.match(QUESTION_MARK) ?? []).length
}

export function countParagraphs(text: string): number {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean).length
}

/**
 * Valida texto pronto a sair à cliente.
 * Sem contexto: só forma + INV-04/05/11. Com contexto: + factos #403.
 */
export function validateClientOutbound(
  text: string,
  opts: OutboundValidateOpts = {},
): OutboundValidateResult {
  const source = opts.source ?? 'llm'
  const maxChars = opts.maxChars ?? (source === 'phrase' ? 1000 : 300)
  const requireSingleQuestion = opts.requireSingleQuestion ?? source === 'llm'

  if (!text.trim()) return { ok: false, reason: 'format', detail: 'empty' }
  if (text.length > maxChars) {
    return { ok: false, reason: 'too_long', detail: `${text.length}>${maxChars}` }
  }
  if (MARKDOWN_OR_JSON.test(text)) {
    return { ok: false, reason: 'format', detail: 'markdown_or_json' }
  }
  if (countParagraphs(text) > 3) {
    return { ok: false, reason: 'too_many_paragraphs' }
  }
  if (requireSingleQuestion && countQuestions(text) > 1) {
    return { ok: false, reason: 'too_many_questions', detail: String(countQuestions(text)) }
  }

  if (source === 'llm' && HEALTH_ADVICE_RE.test(text)) {
    return { ok: false, reason: 'health_advice' }
  }
  if (source === 'llm') {
    // Só o texto do modelo: as frases do backend levam o que o código lá pôs.
    const plain = comparable(text)
    if (URL_IN_TEXT_RE.test(plain)) return { ok: false, reason: 'contains_url' }
    if (CONTACT_IN_TEXT_RE.test(plain)) return { ok: false, reason: 'contains_contact' }
    if (hasUnsuppliedIdentifier(text, opts.context)) {
      return { ok: false, reason: 'unsupplied_identifier' }
    }
  }

  const jargon = forbiddenClientTermsIn(text, source === 'llm' ? 'llm' : 'phrase')
  if (jargon.length > 0) {
    return { ok: false, reason: 'forbidden_terms', detail: jargon.join(',') }
  }
  if (source === 'llm' && opts.context) {
    const rooms = (opts.context.services ?? []).flatMap((service) => service.roomNames ?? [])
    if (roomNameIn(text, rooms)) return { ok: false, reason: 'forbidden_terms', detail: 'sala' }
  }
  if (claimsBooking(text)) {
    return { ok: false, reason: 'claims_booking' }
  }
  if (CHAT_BOOKING_OFFER_RE.test(text)) {
    return { ok: false, reason: 'offers_chat_booking' }
  }

  if (opts.context) {
    const facts = validateReplyFacts(text, opts.context, opts.agendaFacts, opts.factLines)
    if (!facts.ok) {
      return { ok: false, reason: 'factual_mismatch', detail: facts.violation }
    }
  }

  return { ok: true }
}
