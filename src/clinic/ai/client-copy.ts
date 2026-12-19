/**
 * Copy à cliente sem jargão interno (#405, CF-16, INV-05).
 * Frases do funil via catálogo M4 (#448): sayAct + fallback literal.
 * Termos proibidos no texto WhatsApp; frases fixas partilhadas.
 */
import { sayAct, serviceNameInProse } from './dialogue-acts'
import { spokenClock } from '../scheduling/spoken-time'

/** Termos internos que nunca saem à cliente (INV-05 / DEC-090). */
export const FORBIDDEN_CLIENT_TERM_PATTERNS: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: 'sala', re: /\bsala\b/i },
  { id: 'intervalo', re: /\bintervalo\b/i },
  { id: 'buffer', re: /\bbuffer\b/i },
  { id: 'Agendar', re: /\bAgendar\b/ },
  { id: 'catálogo', re: /\bcat[aá]logo\b/i },
  { id: 'linha', re: /\blinha\b/i },
  { id: 'variante', re: /\bvariant(?:e|es)\b/i },
  { id: 'ambos', re: /\bambos\b/i },
  // IDs opacos típicos do sistema (não nomes próprios).
  { id: 'ids', re: /\b(?:svc_|zone_|res_|apt_|prop_|msg_|pcomm_)[a-z0-9]+\b/i },
]

/**
 * O mesmo jargão, só no sentido interno (ADR-0020 §5.9). Vale para o texto do modelo, que
 * responde à cliente com as palavras dela: «intervalo entre as sessões», «linhas de expressão»,
 * «ambos os lados» e «sala de espera» são português comum. O modelo não recebe salas nem o
 * intervalo da agenda; o nome de sala real é recusado pelos dados (`roomNameIn`).
 * As frases do código continuam com a lista inteira acima: quem as escreve escolhe as palavras.
 */
export const FORBIDDEN_LLM_TERM_PATTERNS: ReadonlyArray<{ id: string; re: RegExp }> = [
  // Sala com número ou letra: «Sala 1», «sala B».
  { id: 'sala', re: /\bsalas?\s+(?:\d+|[A-Z]\b)/i },
  // O intervalo da agenda: em minutos, ou entre marcações; não o intervalo entre sessões.
  {
    id: 'intervalo',
    re: /\bintervalos?\s+(?:de\s+\d+\s*(?:min|minutos)\b|entre\s+(?:os\s+|as\s+)?(?:marca[cç](?:ão|ões|oes)|atendimentos?|hor[aá]rios?|clientes?|agendamentos?)\b|t[eé]cnicos?\b|da\s+agenda\b)|\b\d+\s*(?:min|minutos)\s+de\s+intervalo\b/i,
  },
  { id: 'buffer', re: /\bbuffer\b/i },
  { id: 'Agendar', re: /\bAgendar\b/ },
  { id: 'catálogo', re: /\bcat[aá]logo\b/i },
  // A linha do serviço (feminina/masculina), não «linhas de expressão» nem «linha de produtos».
  { id: 'linha', re: /\blinhas?\s+(?:feminin[ao]s?|masculin[ao]s?)\b|\bqual\s+(?:a\s+)?linha\b/i },
  { id: 'variante', re: /\bvariant(?:e|es)\b/i },
  // «Ambos» como valor de público; «ambos os lados» é português comum.
  { id: 'ambos', re: /\bambos\b(?!\s+(?:os|as)\b)/i },
  { id: 'ids', re: /\b(?:svc_|zone_|res_|apt_|prop_|msg_|pcomm_)[a-z0-9]+\b/i },
]

export function forbiddenClientTermsIn(text: string, source: 'phrase' | 'llm' = 'phrase'): string[] {
  const patterns = source === 'llm' ? FORBIDDEN_LLM_TERM_PATTERNS : FORBIDDEN_CLIENT_TERM_PATTERNS
  const hit = new Set<string>()
  for (const { id, re } of patterns) {
    if (re.test(text)) hit.add(id)
  }
  return [...hit]
}

/** Nome de sala do cadastro dentro do texto (dado interno, DEC-090), sem acentos nem caixa. */
export function roomNameIn(text: string, roomNames: readonly string[]): boolean {
  const fold = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
  const plain = fold(text)
  return roomNames.some((name) => {
    const n = fold(name)
    return n.length >= 3 && plain.includes(n)
  })
}


/** Fallback / 1.ª redação — `recusar_mistura` (DEC-123). */
export const MIXED_AUDIENCE_REPLY =
  'Não dá para juntar masculino e feminino na mesma visita. Quer escolher só um dos dois?'

export function mixedAudienceReply(conversationId = ''): string {
  return sayAct('recusar_mistura', conversationId, {}, MIXED_AUDIENCE_REPLY)
}

/** Fallback / 1.ª redação — `servico_inexistente` (DEC-151: tom de mal-entendido). */
export const SERVICE_NOT_FOUND_REPLY =
  'Não entendi bem esse pedido. Quer ver as opções que temos?'

/**
 * Sem match no catálogo (prática 10 / #512; tom DEC-151).
 * Usa actos aprovados `servico_inexistente` + `perguntar_servico`.
 * O `{pedido}` não é copy nova: só substitui o dêitico («esse pedido» /
 * «esse procedimento» / «Esse serviço») pelo termo que a cliente escreveu, entre aspas.
 * Copy provisória (Paulo 08/11/2026): alternativas no PR / nota interna.
 */
export function serviceNotFoundReply(
  conversationId = '',
  opts?: { pedido?: string | null; lista?: string | null },
): string {
  let text = sayAct('servico_inexistente', conversationId, {}, SERVICE_NOT_FOUND_REPLY)
  const pedido = opts?.pedido?.trim()
  if (pedido) {
    // Eco factual do pedido — clarifica o dêitico; sem frase de marketing nova (DEC-104).
    text = text
      .replace(/\besse pedido\b/gi, `«${pedido}»`)
      .replace(/\besse procedimento\b/gi, `«${pedido}»`)
      .replace(/\bEsse serviço\b/, `«${pedido}»`)
  }
  const lista = opts?.lista?.trim()
  if (lista) {
    // Exige redação com `{lista}` — a 3.ª variante não lista as opções reais.
    const ask = sayAct(
      'perguntar_servico',
      conversationId,
      { lista },
      `Qual serviço você quer? Temos ${lista}.`,
      { requireInTemplate: ['{lista}'] },
    )
    text = `${text}\n${ask}`
  }
  return text
}

/**
 * #509 / prática 1 — zona citada sem correspondência única no âmbito.
 * Confirmado (Paulo 07/11/2026): a lista já tem todas as variantes; sem «ou outra?».
 * Enquanto não houver acto no catálogo, a frase fixa sai literal (DEC-104).
 */
export function zoneNotFoundAskReply(word: string, zoneNames: readonly string[]): string {
  const palavra = word.trim() || 'isso'
  const lista = zoneNames.join(', ')
  return `Não encontrei ${palavra} nas opções. Quer ${lista}?`
}

/** Fallback / 1.ª redação — `catalogo_mudou`. */
export const SERVICE_CHANGED_REPLY =
  'Nossas opções mudaram. Pode dizer de novo qual serviço e opção você quer?'

export function serviceChangedReply(conversationId = ''): string {
  return sayAct('catalogo_mudou', conversationId, {}, SERVICE_CHANGED_REPLY)
}



/** Fallback — `nao_consegui_fechar`. */
export function teamConfirmsSoonReply(
  serviceName: string,
  time: string,
  conversationId = '',
): string {
  const hora = spokenClock(time)
  const fallback = `Não consegui fechar ${serviceNameInProse(serviceName)} às ${hora} agora. A equipe confirma em seguida.`
  return sayAct(
    'nao_consegui_fechar',
    conversationId,
    { serviço: serviceName, hora },
    fallback,
  )
}

/** Rótulo genérico quando o serviço não tem tipo de opção cadastrado. */
export const DEFAULT_OPTION_KIND_PLURAL = 'opções'
