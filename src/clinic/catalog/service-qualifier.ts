/**
 * DEC-246 (Paulo, 09/12/2026, «Verificação no código»): o código confirma a escolha do
 * classificador antes de a usar.
 *
 * Classe do defeito: **mesma família, técnica diferente**. A cliente escreve a palavra da família
 * que está no nome do serviço («peeling», «depilação», «massagem», «laser») e acrescenta um
 * qualificador que o nome não tem («peeling **de cristal**» × «Peeling **químico**»). O modelo
 * escolhe o serviço da família; a medição real errou duas vezes assim («diamante», «cristal»).
 *
 * Regra (sobre as palavras, sem lista de técnicas): se uma palavra da cliente é da família do
 * serviço (partilha o radical com uma palavra do nome, sinónimo ou variante), a palavra de conteúdo
 * que lhe segue (saltando preposições e artigos) também tem de estar no serviço. Se não estiver,
 * a escolha é recusada. Sem palavra da família no texto («botox» × «Toxina botulínica»), o nome é
 * popular e a escolha passa.
 *
 * Custo assumido (ADR-0019: precisão antes de cobertura): «preenchimento de boca» ×
 * «Preenchimento labial» e «limpeza facial» × «Limpeza de pele» também são recusados; a owner grava
 * o sinónimo no cartão M-63 e o léxico passa a reconhecer.
 */
import { foldText, lightStem } from './lexicon'

/** Ligam a palavra da família ao qualificador: «peeling de cristal», «depilação com cera». */
const CONNECTORS = new Set([
  'a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'com', 'em', 'no', 'na', 'nos', 'nas',
  'pra', 'pro', 'para', 'por', 'pelo', 'pela', 'um', 'uma', 'e',
])

/** Mínimo do radical comum para duas palavras serem da mesma família («botulina»/«botulínica»). */
const STEM_MIN = 4

type ServiceWords = {
  name: string
  synonyms?: readonly string[] | null
  zones?: readonly { name: string; active: boolean; synonyms?: readonly string[] | null }[] | null
}

function words(text: string): string[] {
  return foldText(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(lightStem)
}

function sameFamily(a: string, b: string): boolean {
  if (a === b) return true
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  return i >= STEM_MIN
}

function serviceVocabulary(service: ServiceWords): string[] {
  const parts = [service.name, ...(service.synonyms ?? [])]
  for (const zone of service.zones ?? []) {
    if (!zone.active) continue
    parts.push(zone.name, ...(zone.synonyms ?? []))
  }
  return parts.flatMap(words).filter((w) => !CONNECTORS.has(w))
}

/** Alguma palavra da cliente é da família do serviço (só para medição no corpus). */
export function sharesFamilyWord(text: string, service: ServiceWords): boolean {
  const vocab = serviceVocabulary(service)
  return words(text).some((w) => !CONNECTORS.has(w) && vocab.some((v) => sameFamily(w, v)))
}

/**
 * Qualificador da cliente que o serviço não tem, ou null quando a escolha é compatível com o texto.
 * Devolvido para registo; quem chama só precisa de saber se é null.
 */
export function qualifierNotInService(text: string, service: ServiceWords): string | null {
  const vocab = serviceVocabulary(service)
  if (vocab.length === 0) return null
  const has = (w: string) => vocab.some((v) => sameFamily(w, v))
  const tokens = words(text)
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (CONNECTORS.has(token) || !has(token)) continue
    let j = i + 1
    while (j < tokens.length && CONNECTORS.has(tokens[j]!)) j += 1
    const next = tokens[j]
    if (next && !has(next)) return next
  }
  return null
}
