/**
 * FAQ da clínica redigida segundo a conversa (DEC-295, opção A, Paulo 12/12/2026).
 *
 * O código decide o ato (`informar_conhecimento_clinica`) e a entrada; o modelo só escolhe quais
 * unidades da entrada respondem e escreve uma abertura curta. Quem escreve a resposta é o código:
 * as unidades saem palavra por palavra, na ordem da entrada, e a abertura só sai se passar o
 * validador. Qualquer falha devolve a entrada inteira (o modo A da DEC-185), sem alerta.
 *
 * Classe que isto fecha (DEC-244): a resposta da FAQ não respondia ao que a cliente disse (ponto 7
 * do §1 do ADR-0020). Classe que isto **não** deixa abrir: o modelo afirmar um facto que a entrada
 * não diz. Por isso o modelo não reescreve as unidades e a abertura não pode afirmar nada.
 */
import { FAQ_PARTIAL_DETAIL_SUFFIX, foldFaqText } from './faq-clarification'

/** O que o job leva da entrada que casou. Montado no DO; o Worker não lê o SQLite. */
export type FaqFramingJob = {
  entryId: string
  /** A entrada inteira, como no modo A: sai sempre que a redação falha. */
  reserve: string
  /** A entrada dividida em unidades (`faqUnits`); juntas reproduzem `reserve`. */
  units: string[]
  /** O mesmo `agendaCta` que o handler usaria com o texto inteiro. */
  agendaCta: boolean
}

/** Saída da ferramenta, já com as unidades em índice 0. */
export type FaqFramingOutput = {
  abertura: string
  unidades: number[]
  /**
   * DEC-298 (opção A): uma entrada por coisa que a cliente perguntou, com o `trecho` copiado da
   * mensagem dela e se a entrada o responde. Só o `trecho` que existe na pergunta conta; a
   * parte não coberta nunca sai como respondida (frase fixa e alerta) e, havendo uma, a abertura não sai.
   */
  partes: { trecho: string; coberta: boolean }[]
}

export type FaqFramingRejection =
  | 'sem_saida'
  | 'unidades_invalidas'
  | 'abertura_longa'
  | 'abertura_linhas'
  | 'abertura_frases'
  | 'abertura_numero'
  | 'abertura_moeda'
  | 'abertura_link'
  | 'abertura_pergunta'
  | 'abertura_polaridade'
  | 'abertura_palavra_nova'

export type FaqFramingResult =
  | { ok: true; text: string; units: number[]; opening: boolean; missing: boolean }
  | { ok: false; rejection: FaqFramingRejection }

export const FAQ_OPENING_MAX_CHARS = 140

/**
 * Começo de frase que depende da anterior: ressalva («Exceto…», «Mas…»), condição («Desde que…»)
 * ou retoma («Ele…», «Isso…»). Separada da anterior, mudava o sentido; por isso cola-se a ela.
 */
const DEPENDENT_START =
  /^(?:exceto|mas|porem|contudo|entretanto|todavia|no entanto|so|somente|apenas|salvo|menos|desde que|a nao ser|caso|se|nesse|neste|nesses|nestes|nessa|nesta|ele|ela|eles|elas|isso|isto|esse|essa|este|esta|esses|essas|estes|estas|la|ali|ai|tambem|alem disso|e|ou|nem|entao|assim|por isso|depois|antes)\b/

function startsDependent(unit: string): boolean {
  const lead = foldFaqText(unit).replace(/^[\s\-–—•*·"'«(]+/, '')
  return DEPENDENT_START.test(lead)
}

/**
 * Divide a entrada em unidades. Só corta depois de um fim de frase («.», «!», «?», «…») seguido de
 * espaço ou quebra de linha; uma lista sem pontos («Aceitamos:\n- Pix\n- Cartão») fica uma unidade.
 * Juntar todas as unidades com `joinUnits` devolve a entrada (salvo espaços nas pontas).
 */
export function faqUnits(answer: string): string[] {
  const text = answer.trim()
  if (!text) return []
  const raw: string[] = []
  let start = 0
  const re = /[.!?…]+(?=\s)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length
    raw.push(text.slice(start, end))
    start = end
  }
  raw.push(text.slice(start))
  const units: string[] = []
  for (const piece of raw) {
    if (!piece.trim()) continue
    const prev = units.length - 1
    if (prev >= 0 && startsDependent(piece)) units[prev] = `${units[prev]}${piece}`
    else units.push(piece)
  }
  return units.map((unit) => unit.trim()).filter(Boolean)
}

/** As unidades escolhidas, na ordem da entrada, com o separador que tinham (quebra ou espaço). */
export function joinUnits(answer: string, units: readonly string[], chosen: readonly number[]): string {
  const text = answer.trim()
  // Onde cada unidade começa e acaba na entrada (procura em sequência: unidades iguais não se trocam).
  const spans: Array<{ start: number; end: number }> = []
  let cursor = 0
  for (const unit of units) {
    const start = text.indexOf(unit, cursor)
    const at = start >= 0 ? start : cursor
    spans.push({ start: at, end: at + unit.length })
    cursor = at + unit.length
  }
  const ordered = [...new Set(chosen)].sort((a, b) => a - b)
  return ordered
    .map((index, n) => {
      if (n === 0) return units[index]!
      const prev = ordered[n - 1]!
      const gap = index === prev + 1 ? text.slice(spans[prev]!.end, spans[index]!.start) : ' '
      const sep = /\n/.test(gap) ? gap.replace(/[^\S\n]+/g, '') : ' '
      return `${sep}${units[index]!}`
    })
    .join('')
}

/**
 * Palavras que afirmam, negam ou dizem que algo existe ou se faz. Na abertura nunca: «Sim!» antes de
 * uma entrada que diz «Não temos estacionamento próprio» contradiz a clínica, e nenhuma lista de
 * frases o apanhava.
 */
const POLARITY = new Set(
  [
    'sim', 'nao', 'nunca', 'nem', 'sem', 'jamais', 'claro', 'certeza', 'certamente', 'obvio',
    'pode', 'podem', 'posso', 'podemos', 'consegue', 'conseguem', 'conseguimos',
    'tem', 'temos', 'ha', 'existe', 'existem', 'possui', 'possuimos',
    'aceita', 'aceitam', 'aceitamos', 'inclui', 'incluem', 'incluimos', 'faz', 'fazem', 'fazemos',
    'oferece', 'oferecem', 'oferecemos', 'atende', 'atendem', 'atendemos', 'cobra', 'cobram', 'cobramos',
    'gratis', 'gratuito', 'gratuita', 'garantido', 'garantida', 'garantimos', 'sempre', 'so', 'somente',
    'apenas', 'todo', 'todos', 'toda', 'todas', 'nenhum', 'nenhuma', 'infelizmente', 'felizmente',
    'disponivel', 'disponiveis', 'permitido', 'proibido', 'precisa', 'precisam', 'obrigatorio',
  ].map((word) => foldFaqText(word)),
)

/**
 * Palavras de ligação e de cortesia que a abertura pode usar sem que estejam na pergunta nem na
 * entrada. Nenhuma diz um facto da clínica.
 */
const OPENING_WORDS = new Set(
  [
    'sobre', 'para', 'pela', 'pelo', 'pelas', 'pelos', 'como', 'quanto', 'quanta', 'quando', 'onde',
    'aqui', 'segue', 'seguem', 'vamos', 'vou', 'olha', 'entao', 'bom', 'boa', 'otimo', 'otima',
    'perfeito', 'certo', 'entendi', 'entendo', 'obrigada', 'obrigado', 'duvida', 'duvidas', 'pergunta',
    'perguntas', 'resposta', 'informacao', 'informacoes', 'detalhe', 'detalhes', 'assunto', 'questao',
    'respeito', 'relacao', 'caso', 'isso', 'essa', 'esse', 'esta', 'este', 'voce', 'voces', 'sua',
    'seu', 'suas', 'seus', 'nossa', 'nosso', 'nossas', 'nossos', 'clinica', 'gente', 'explico',
    'conto', 'contar', 'explicar', 'respondo', 'responder', 'ajudar', 'ajudo', 'falando', 'quer',
    'saber', 'perguntou', 'mencionou', 'disse', 'comentou', 'quanto', 'mais', 'muito', 'muita',
    'tudo', 'coisa', 'coisas', 'parte', 'primeiro', 'rapidinho', 'certinho', 'combinado', 'claramente',
    'ainda', 'tambem', 'logo', 'abaixo', 'seguir', 'sobre', 'quem', 'qual', 'quais', 'estou', 'estamos',
    'deixo', 'mando', 'envio', 'passo', 'forma', 'formas', 'opcao', 'opcoes', 'jeito',
  ].map((word) => foldFaqText(word)),
)

function words(text: string): string[] {
  return foldFaqText(text).match(/[a-z]+/g) ?? []
}

/**
 * Mesma palavra com outra terminação («pagar» e «pagamento», «estacionar» e «estacionamento»): um
 * começo comum de pelo menos 4 letras e de pelo menos 60% da mais curta.
 */
function sameRoot(a: string, b: string): boolean {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n >= Math.max(4, Math.ceil(0.6 * Math.min(a.length, b.length)))
}

/**
 * Números da abertura que a cliente não escreveu. Um número só pode repetir o que está na mensagem
 * dela («Sobre levar seu filho de 6 anos:»), nunca trazer um facto (preço, hora, prazo, distância):
 * cada sequência de algarismos da abertura tem de estar, igual, entre as da pergunta.
 */
function numbersNotFrom(opening: string, question: string): boolean {
  const asked = new Set(question.match(/\d+/g) ?? [])
  return (opening.match(/\d+/g) ?? []).some((run) => !asked.has(run))
}

/**
 * DEC-298: os trechos das partes que o modelo diz não cobertas, só os que a cliente escreveu (o
 * trecho tem de estar na pergunta, sem acentos nem maiúsculas). Um trecho inventado não liga nada.
 */
export function uncoveredParts(partes: FaqFramingOutput['partes'] | undefined, question: string): string[] {
  const asked = foldFaqText(question)
  const out: string[] = []
  for (const part of partes ?? []) {
    const trecho = foldFaqText(part.trecho).trim()
    if (part.coberta === false && trecho && asked.includes(trecho)) out.push(part.trecho)
  }
  return out
}

/** Recusa da abertura, ou null. Exportada para a matriz de testes. */
export function openingRejection(opening: string, question: string, answer: string): FaqFramingRejection | null {
  const text = opening.trim()
  if (!text) return null
  if (text.length > FAQ_OPENING_MAX_CHARS) return 'abertura_longa'
  if (/[\r\n\u2028\u2029]/.test(text)) return 'abertura_linhas'
  if (/[.!…]\s+\S/.test(text)) return 'abertura_frases'
  if (numbersNotFrom(text, question)) return 'abertura_numero'
  if (/R\$|\breais\b|%|\$/i.test(text)) return 'abertura_moeda'
  if (/https?:|www\.|\.[a-z]{2,3}\b\/?|@/i.test(text)) return 'abertura_link'
  if (/[?¿]/.test(text)) return 'abertura_pergunta'
  const own = words(text)
  if (own.some((word) => POLARITY.has(word))) return 'abertura_polaridade'
  const known = [...new Set([...words(question), ...words(answer)].filter((word) => word.length >= 4))]
  const fresh = own.filter(
    (word) => word.length >= 4 && !OPENING_WORDS.has(word) && !known.some((other) => sameRoot(word, other)),
  )
  return fresh.length > 0 ? 'abertura_palavra_nova' : null
}

/**
 * Escreve a resposta a partir da decisão do modelo. Nunca usa outro texto do modelo além da
 * abertura validada; as unidades vêm da entrada.
 */
export function composeFaqFraming(
  job: Pick<FaqFramingJob, 'reserve' | 'units'>,
  question: string,
  output: FaqFramingOutput | null,
): FaqFramingResult {
  if (!output) return { ok: false, rejection: 'sem_saida' }
  const chosen = output.unidades
  if (
    !Array.isArray(chosen) ||
    chosen.length === 0 ||
    chosen.some((index) => !Number.isInteger(index) || index < 0 || index >= job.units.length) ||
    new Set(chosen).size !== chosen.length
  ) {
    return { ok: false, rejection: 'unidades_invalidas' }
  }
  const missing = uncoveredParts(output.partes, question).length > 0
  // DEC-298: com uma parte não coberta a abertura não sai. Uma abertura escrita pelo modelo pode
  // nomear essa parte de formas que nenhuma lista de palavras apanha («wi-fi» tem palavras curtas),
  // e uma abertura que a nomeia promete o que o corpo não dá. Sem abertura não há o que conferir.
  const opening = missing ? '' : typeof output.abertura === 'string' ? output.abertura.trim() : ''
  const rejection = openingRejection(opening, question, job.reserve)
  if (rejection) return { ok: false, rejection }
  const units = [...chosen].sort((a, b) => a - b)
  const all = units.length === job.units.length
  const body = all ? job.reserve.trim() : joinUnits(job.reserve, job.units, units)
  const text = opening ? `${opening} ${body}` : body
  return { ok: true, text: missing ? `${text}\n\n${FAQ_PARTIAL_DETAIL_SUFFIX}` : text, units, opening: Boolean(opening), missing }
}

/** O texto que sai: a redação se passou, senão a entrada inteira. */
export function faqFramingText(job: FaqFramingJob, question: string, output: FaqFramingOutput | null): {
  text: string
  framed: boolean
  rejection: FaqFramingRejection | null
  /** DEC-298: há parte da pergunta que a entrada não cobre; a frase fixa já vai no texto. */
  missing: boolean
} {
  const result = composeFaqFraming(job, question, output)
  if (result.ok) return { text: result.text, framed: true, rejection: null, missing: result.missing }
  // A abertura recusada devolve a entrada inteira, mas a parte em falta continua a dizer-se: o que
  // o modelo declarou como não coberto não depende de a abertura passar.
  const missing = uncoveredParts(output?.partes, question).length > 0
  const reserve = job.reserve.trim()
  return {
    text: missing ? `${reserve}\n\n${FAQ_PARTIAL_DETAIL_SUFFIX}` : reserve,
    framed: false,
    rejection: result.rejection,
    missing,
  }
}

/** `FAQ_FRAMING_ENABLED` (DEC-295): ligada só onde a variável o diz. */
export function isFaqFramingEnabled(env: { FAQ_FRAMING_ENABLED?: string }): boolean {
  const v = (env.FAQ_FRAMING_ENABLED ?? '').trim().toLowerCase()
  return v === '1' || v === 'true' || v === 'on'
}
