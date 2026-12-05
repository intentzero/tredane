/**
 * Escolhas da cliente nesta conversa (linha e zonas) — DEC-090 / detalhe DEC-078.
 * O texto inbound escolhe a zona. A lista da clínica («temos», «qual zona») não.
 * A oferta já fechada («para axila e íntima») conta quando a cliente só aceita a hora.
 */
import { explicitAudienceLine } from '../catalog/audience'
import { findTermHits, foldText } from '../catalog/lexicon'
import {
  allowsMultipleVariants,
  type VariantSelection,
} from '../catalog/variant-selection'
import type { ServiceZoneRow } from '../config/types'
import { resolveZoneMention } from '../config/zones'
import type { AudienceLine } from './variant-line'

/**
 * «Tudo» / «todas» / «todos» / «completo» = todas as variantes activas do âmbito,
 * no turno que o diz. «As duas» / «as três» só quando o âmbito tem mesmo esse número.
 * Com mais variantes, não puxa o resto do catálogo (DEC-078 / DEC-090).
 */
const WHOLE_CATALOG_CHOICE = /\b(tudo|todas|todos|completo|completa)\b/i
const COUNTED_CATALOG_CHOICE = /\bas\s+(duas|tres|tr[eê]s)\b/i
/**
 * Cumprimento. O «tudo» destas colocações não é «todas as variantes».
 * O texto já vem dobrado (sem acento, minúsculas): «jóia» → joia, «ótimo» → otimo.
 */
const GREETING_TUDO = /\btudo\s+(?:bem|bom|certo|joia|otimo)\b/gi
const fold = foldText

/** Tira «tudo bem / tudo bom / tudo certo / tudo jóia / tudo ótimo». O resto do texto fica. */
function withoutGreetingTudo(folded: string): string {
  // Regex nova: a global partilhada guardaria lastIndex entre chamadas.
  return folded.replace(new RegExp(GREETING_TUDO.source, 'gi'), ' ')
}

/**
 * O texto cita o nome do serviço com erro de escrita (uma edição por palavra longa, léxico único):
 * «bronzeamneto» casa «Bronzeamento»; «limpesa de pele» casa «Limpeza de pele».
 */
export function citesServiceName(text: string, name: string): boolean {
  // Léxico único: só conta quando o nome casou com erro de escrita (o nome exacto é outro ramo).
  return findTermHits(text, name).some((hit) => hit.typo)
}

/** Linha explícita mais recente (textos do mais novo para o mais antigo). */
export function audienceLineFromClientTexts(texts: readonly string[]): AudienceLine | null {
  for (const text of texts) {
    const line = explicitAudienceLine(text)
    if (line) return line
  }
  return null
}

function nameCitedTwice(zones: readonly { name: string }[]): boolean {
  const seen = new Set<string>()
  for (const zone of zones) {
    const key = zone.name.trim().toLocaleLowerCase('pt-BR')
    if (seen.has(key)) return true
    seen.add(key)
  }
  return false
}

function distinctZoneNames(zones: readonly { name: string }[]): number {
  const names = new Set<string>()
  for (const zone of zones) names.add(fold(zone.name))
  return names.size
}

function countedCatalogSize(text: string): number | null {
  const match = fold(text).match(COUNTED_CATALOG_CHOICE)
  if (!match) return null
  return match[1] === 'duas' ? 2 : 3
}

/**
 * «Tudo» / «todas» / «completo» no texto da cliente. «As duas» não entra.
 * Cumprimento («tudo bem», «tudo bom», «tudo certo», «tudo jóia», «tudo ótimo»)
 * também não — com o serviço a aceitar uma variante ou várias.
 */
export function claimsWholeCatalog(text: string): boolean {
  return WHOLE_CATALOG_CHOICE.test(withoutGreetingTudo(fold(text)))
}



/**
 * Zonas escolhidas pela cliente nos textos (mais novos primeiro).
 * Nome explícito, sinónimo (DEC-110) e plural leve (#509) no âmbito passado.
 * Sobra sem match único → vazio (pergunta; sem descarte silencioso).
 * Em modo `varias` (DEC-145): «Tudo» / «todas» / «completo» devolve o âmbito
 * inteiro. Cumprimento («tudo bem» e equivalentes) não — nem nesta bolha, nem
 * numa anterior. «As duas» / «as três» só quando o âmbito tem esse tamanho.
 * Em modo `uma`: atalhos de conjunto e combinações de vários nomes não fecham
 * — devolve vazio para o funil pedir exactamente uma. Nome ambíguo → ambiguous.
 */
export function zonesChosenInClientTexts(
  texts: readonly string[],
  zones: readonly ServiceZoneRow[],
  opts?: { ignoreWords?: readonly string[]; selectionMode?: VariantSelection },
): { zones: ServiceZoneRow[]; ambiguous: boolean } {
  if (zones.length === 0) return { zones: [], ambiguous: false }
  const multi = allowsMultipleVariants(opts?.selectionMode)
  for (const text of texts) {
    // «Tudo» / «as duas» antes do matcher de nomes — «duas» não é sobra de zona.
    // Cumprimento em claimsWholeCatalog: exclusão vale também em modo varias.
    // Modo uma: ignora o atalho mesmo se o cumprimento escapar.
    if (multi && claimsWholeCatalog(text)) return { zones: [...zones], ambiguous: false }
    const counted = countedCatalogSize(text)
    if (multi && counted != null && distinctZoneNames(zones) === counted) {
      return { zones: [...zones], ambiguous: false }
    }
    const mention = resolveZoneMention(text, zones, opts)
    // Sobra nesta bolha: tentar a mensagem mais antiga (não abortar o histórico).
    if (mention.unrecognized) continue
    if (mention.zones.length > 0) {
      if (!multi && mention.zones.length > 1) {
        // Combinação pedida num serviço de escolha única — não fecha.
        return { zones: [], ambiguous: false }
      }
      return { zones: mention.zones, ambiguous: nameCitedTwice(mention.zones) }
    }
  }
  return { zones: [], ambiguous: false }
}
