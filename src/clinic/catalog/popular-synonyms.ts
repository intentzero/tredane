/**
 * Sinónimos populares **sugeridos** à owner na ficha do serviço (DEC-246(1)).
 *
 * Isto não reconhece nada: a interpretação só usa o nome e os sinónimos gravados pela owner
 * (DEC-110). Aqui fica a sugestão que o painel mostra ao lado do campo «Também chamam de»; a owner
 * toca para acrescentar ou ignora. Antes, a mesma tabela decidia no código («botox» → toxina) sem
 * a owner saber (remédio, DEC-244(4), removido pela DEC-246).
 *
 * Quem mantém esta lista ainda está **Em aberto** (DEC-246(c)). Uma entrada nova só com o nome
 * comercial ou popular do **mesmo** procedimento, nunca uma região tratada («testa», «rugas»).
 */
import { foldText } from './lexicon'

type PopularSynonymEntry = {
  /** Radicais (sem acentos, minúsculas) de que basta um estar no nome do serviço. */
  inName: readonly string[]
  suggestions: readonly string[]
}

export const POPULAR_SYNONYM_SUGGESTIONS: readonly PopularSynonymEntry[] = [
  { inName: ['toxina', 'botul'], suggestions: ['botox', 'botulina'] },
]

/** Sugestões para um serviço com este nome, sem as que já estão em `current` (acentos não contam). */
export function suggestedPopularSynonyms(
  serviceName: string,
  current: readonly string[] = [],
): string[] {
  const nameF = foldText(serviceName)
  if (!nameF.trim()) return []
  const have = new Set(current.map((word) => foldText(word.trim())))
  const out: string[] = []
  for (const entry of POPULAR_SYNONYM_SUGGESTIONS) {
    if (!entry.inName.some((stem) => nameF.includes(stem))) continue
    for (const word of entry.suggestions) {
      const key = foldText(word)
      if (have.has(key) || out.some((w) => foldText(w) === key)) continue
      out.push(word)
    }
  }
  return out
}
