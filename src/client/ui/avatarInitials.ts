/**
 * Iniciais do avatar — uma só regra para o painel e para a página do cliente.
 *
 * Só contam palavras que começam por letra: um contato sem nome tem por rótulo o
 * telefone com máscara («+55 11 9••••-5208»), e daí não saem iniciais («+…» ou «+5»).
 * Títulos («Dra.», «Sr.») não contam; com várias palavras, a primeira e a última («Paulo dos Santos» → «PS»). Sem palavra com letra, devolve '' e quem desenha
 * o avatar mostra o ícone de pessoa (`AvatarMark`).
 */
const TITLES = new Set(['dr', 'dr.', 'dra', 'dra.', 'sr', 'sr.', 'sra', 'sra.'])
const STARTS_WITH_LETTER = /^\p{L}/u

export function avatarInitials(label: string | null | undefined): string {
  const words = (label ?? '')
    .trim()
    .split(/\s+/)
    .filter((w) => STARTS_WITH_LETTER.test(w) && !TITLES.has(w.toLowerCase()))
  if (words.length === 0) return ''
  if (words.length === 1) return [...words[0]!].filter((c) => /\p{L}/u.test(c)).slice(0, 2).join('').toUpperCase()
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase()
}

/** DEC-284: cada pessoa tem o seu tom, o mesmo em todas as listas. Só decora; nunca é a única pista. */
export type AvatarTone = 'lilas' | 'rose' | 'salvia' | 'ambar'
const TONES: AvatarTone[] = ['lilas', 'rose', 'salvia', 'ambar']

export function avatarTone(label: string | null | undefined): AvatarTone {
  const text = (label ?? '').trim().toLowerCase()
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  return TONES[hash % TONES.length]!
}
