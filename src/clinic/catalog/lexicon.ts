/**
 * Léxico único do atendimento: como uma palavra da cliente se compara a uma palavra do cadastro
 * (nome de serviço, variante/zona, sinónimo). DEC-221/222.
 *
 * Antes havia uma cópia de `fold` por módulo e quatro comparações diferentes (route-intent,
 * booking-object, schedule-choice, zones): cada correção tapava um caminho e deixava os outros
 * (staging 05/12/2026: «limpeza de pele» reconhecida no link e não no preço; erro de uma letra só
 * tolerado em nomes de uma palavra). Todo o reconhecimento de termos do catálogo passa por aqui.
 *
 * Regras:
 * - sem acentos e em minúsculas;
 * - plural leve («axilas» = «axila»);
 * - erro de uma edição (troca, falta, sobra ou duas letras vizinhas trocadas) só em palavras de
 *   pelo menos `TYPO_MIN_LENGTH` letras e com a mesma primeira letra: «bronzeamneto» = «bronzeamento»,
 *   mas «massa» ≠ «massagem» e «pele» ≠ «pelo».
 */

/** Palavras mais curtas que isto só casam por igualdade. */
export const TYPO_MIN_LENGTH = 6

/** Sem acentos, minúsculas. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * Plural leve para o singular, nas duas pontas (cliente e cadastro): «axilas» → «axila»,
 * «sessões» → «sessao», «jardins» → «jardim», «cicatrizes» → «cicatriz». Mesma morfologia das
 * zonas (Paulo, 10/11/2026); as formas em «-is» ficam de fora (apanhavam «depois», «mais»).
 */
export function lightStem(word: string): string {
  if (word.length < 4) return word
  if (word.endsWith('oes') && word.length >= 5) return `${word.slice(0, -3)}ao`
  if (word.endsWith('ns')) return `${word.slice(0, -2)}m`
  if ((word.endsWith('res') || word.endsWith('zes')) && word.length >= 5) return word.slice(0, -2)
  if (word.endsWith('s')) return word.slice(0, -1)
  return word
}

export type LexToken = { word: string; start: number; end: number }

/** Palavras do texto dobrado, com a posição no texto dobrado (para riscar o que casou). */
export function lexTokens(text: string, opts?: { stem?: boolean }): LexToken[] {
  const folded = foldText(text)
  const stem = opts?.stem !== false
  const out: LexToken[] = []
  for (const match of folded.matchAll(/[a-z0-9]+/g)) {
    out.push({
      word: stem ? lightStem(match[0]) : match[0],
      start: match.index!,
      end: match.index! + match[0].length,
    })
  }
  return out
}

/** Palavras do termo (dobradas, plural leve). */
export function termWords(term: string, opts?: { stem?: boolean }): string[] {
  return lexTokens(term, opts).map((token) => token.word)
}

/**
 * Distância de edição ≤ 1, com transposição de vizinhas a contar como uma edição
 * (Damerau restrito): «bronzeamneto» ~ «bronzeamento», «feora» ~ «feira».
 */
export function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) return false
    if (a.length === b.length) {
      if (a[i + 1] === b[j] && a[i] === b[j + 1]) {
        i += 2
        j += 2
        continue
      }
      i += 1
      j += 1
    } else if (a.length > b.length) i += 1
    else j += 1
  }
  if (i < a.length || j < b.length) edits += 1
  return edits <= 1
}

export type MatchOptions = {
  /** Aceitar erro de uma edição nas palavras longas (padrão: sim). */
  typos?: boolean
  /**
   * Plural leve (padrão: sim). As zonas desligam: lá o plural vai pelo caminho aproximado, que
   * confirma com a cliente («Entendi: … Certo?», DEC-137).
   */
  stem?: boolean
}

/** A palavra da cliente é a palavra do cadastro (igual, ou erro de uma edição se longa). */
export function sameWord(said: string, catalogWord: string, opts?: MatchOptions): boolean {
  if (said === catalogWord) return true
  if (opts?.typos === false) return false
  return (
    catalogWord.length >= TYPO_MIN_LENGTH &&
    said.length >= TYPO_MIN_LENGTH - 1 &&
    said[0] === catalogWord[0] &&
    editDistanceAtMostOne(said, catalogWord)
  )
}

export type TermHit = {
  /** Posição no texto dobrado (`foldText(text)`). */
  start: number
  end: number
  /** Alguma palavra casou só por erro de uma edição. */
  typo: boolean
}

/**
 * Todas as ocorrências do termo no texto como sequência de palavras inteiras.
 * Termos com menos de 3 letras no total não casam (evita «a», «de»).
 */
export function findTermHits(text: string, term: string, opts?: MatchOptions): TermHit[] {
  const needle = termWords(term, opts)
  if (needle.length === 0 || needle.join('').length < 3) return []
  const hay = lexTokens(text, opts)
  const hits: TermHit[] = []
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    let typo = false
    for (let j = 0; j < needle.length; j++) {
      const said = hay[i + j]!.word
      if (said === needle[j]) continue
      if (!sameWord(said, needle[j]!, opts)) continue outer
      typo = true
    }
    hits.push({ start: hay[i]!.start, end: hay[i + needle.length - 1]!.end, typo })
  }
  return hits
}

/** O texto cita o termo (sequência de palavras inteiras; plural leve; erro de uma letra se longa). */
export function textCitesTerm(text: string, term: string, opts?: MatchOptions): boolean {
  return findTermHits(text, term, opts).length > 0
}

/** Cada palavra do termo aparece no texto, em qualquer ordem. */
export function textHasEveryWord(text: string, words: readonly string[], opts?: MatchOptions): boolean {
  const hay = lexTokens(text).map((token) => token.word)
  return words.every((word) => {
    const w = lightStem(foldText(word))
    return hay.some((said) => sameWord(said, w, opts))
  })
}

/**
 * Nomes populares de procedimento → radical do nome no cadastro (DEC-243, DEC-244). Antes a tabela
 * vivia só em `booking-object`: «quero botox» reconhecia «Toxina botulínica» ao marcar e «Vocês
 * fazem botox?» não (staging 07/12/2026). Agora é uma só, no léxico único, e o reconhecedor do
 * serviço nomeado (`servicesNamedInText`) usa-a para marcar, preço, FAQ e «temos X».
 *
 * **Remédio temporário** (DEC-244(4); Paulo, 09/12/2026): sai no PR que implementar a DEC-246(1)
 * (sinónimos sugeridos à owner como dados); até lá não se acrescentam entradas.
 *
 * Só entram nomes do próprio produto. A região tratada («rugas», «testa») saiu: não identifica o
 * procedimento («preenchimento na testa» virava «Sim, fazemos Toxina botulínica») e um pedido
 * aberto como «quero tirar rugas» é para o classificador e o redator (DEC-242), não para o léxico.
 */
export type PopularServiceName = {
  names: readonly string[]
  /** Radicais (dobrados) de qualquer um dos quais basta estar no nome do serviço. */
  inName: readonly string[]
}

export const POPULAR_SERVICE_NAMES: readonly PopularServiceName[] = [
  { names: ['botox', 'botulina', 'botulinica'], inName: ['toxina', 'botul'] },
]

/** O texto traz um nome popular do procedimento que este serviço do cadastro representa. */
export function popularNameCitesService(text: string, serviceName: string): boolean {
  const words = new Set(lexTokens(text).map((t) => t.word))
  const nameF = foldText(serviceName)
  return POPULAR_SERVICE_NAMES.some(
    (entry) =>
      entry.inName.some((stem) => nameF.includes(stem)) &&
      entry.names.some((n) => words.has(lightStem(n))),
  )
}
