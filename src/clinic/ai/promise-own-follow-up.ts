/**
 * ADR-0020 §5.10 — a IA promete uma mensagem sua depois («já te respondo», «vou verificar e te
 * aviso»). O redator escreve uma só mensagem por turno: nada envia a segunda, e a cliente fica à
 * espera. Vale para qualquer `tipo`: com `nao_sei` ou `parcial` quem volta é a equipe, nunca a IA.
 * Leitura de prosa que só recusa (DEC-239). Corpus em `promise-own-follow-up.corpus.test.ts`.
 */

/** Verbos com que a IA diria que volta a falar com a cliente. */
const SEND = String.raw`(?:respondo|retorno|aviso|mando|envio|passo|digo|falo|conto|confirmo|trago|escrevo|informo)`

/** Marcadores de depois: «já», «logo», «em instantes», «assim que souber». */
const LATER = String.raw`(?:ja(?:\s+ja)?|logo|em\s+instantes|em\s+seguida|em\s+breve|daqui\s+a\s+pouco|assim\s+que\s+\S+|quando\s+\S+|depois|mais\s+tarde)`

const OWN_FOLLOW_UP_RES: readonly RegExp[] = [
  // «já te respondo», «logo te mando», «em instantes te passo»; não «já te passo agora: …».
  new RegExp(String.raw`\b${LATER}\s*,?\s+(?:te|lhe)\s+${SEND}\b(?!\s*(?:agora|aqui|ja)?\s*:)`),
  // «te respondo já», «te mando em seguida», «te aviso assim que souber».
  new RegExp(String.raw`\b(?:te|lhe)\s+${SEND}\s+${LATER}\b`),
  // «vou verificar e te aviso», «vou ver aqui e já te digo».
  new RegExp(String.raw`\bvou\s+(?:verificar|ver|checar|confirmar|conferir|consultar|olhar|perguntar|procurar)\b[^.!?\n]*?\be\s+(?:ja\s+)?(?:te|lhe)\s+${SEND}\b`),
  // «deixa eu ver e te digo», «deixe-me confirmar e já te falo».
  new RegExp(String.raw`\bdeix(?:a|e)(?:\s+eu|-me)\s+(?:ver|verificar|checar|confirmar|conferir|olhar)\b[^.!?\n]*?\b(?:e|que)\s+(?:ja\s+)?(?:te|lhe)\s+${SEND}\b`),
  // «um momento», «aguarde um instante», «só um minuto».
  /\b(?:um\s+(?:momento|instante|minutinho)|aguarde|so\s+um\s+(?:minuto|segundo|instante))\b/,
  // «já volto», «volto com essa informação».
  /\b(?:ja\s+volto|volto\s+(?:com|a\s+falar|ja|logo|em\s+seguida))\b/,
]

/** Oferta que espera a cliente («se quiser, te mando a lista»): quem age é o próximo turno. */
const CLIENT_DECIDES_RE = /\b(?:se\s+(?:preferir|quiser)|quer\s+que|posso\b)/

export function textPromisesOwnFollowUp(text: string): boolean {
  const folded = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  for (const clause of folded.split(/(?<=[.!?;\n])\s*/)) {
    if (!clause.trim() || CLIENT_DECIDES_RE.test(clause)) continue
    if (OWN_FOLLOW_UP_RES.some((re) => re.test(clause))) return true
  }
  return false
}
