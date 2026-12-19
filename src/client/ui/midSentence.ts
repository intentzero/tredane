/**
 * Um rótulo no meio de uma frase («A seguir: profissionais», «Copiar segunda para»). DEC-378.
 *
 * Classe que isto fecha: a frase punha o rótulo todo em minúsculas (`label.toLowerCase()`) e
 * estragava nomes próprios e siglas: «A seguir: whatsapp», «cloudflare · cpu dos workers».
 * O código não sabe que palavras são nomes, por isso só mexe na primeira letra, e só quando a
 * primeira palavra é uma palavra comum com maiúscula de início de frase («Serviços»). Palavra
 * com maiúscula a meio («WhatsApp»), sigla («IA», «CPU») ou nome próprio do produto fica como
 * está, e o resto do rótulo nunca muda.
 *
 * Três regras, uma por tipo de texto (a cerca `src/lowercase-in-text.fence.test.ts` recusa o uso solto de
 * `toLowerCase` em texto de tela):
 * - rótulo fixo do painel (passo, dia, papel, mês): `midSentence`;
 * - tipo de variante escrito pela clínica («Zona»): `variantKindInSentence`
 *   (`clinic/catalog/variant-kind.ts`), a mesma forma que o servidor usa;
 * - nome escrito pela clínica (serviço, profissional, cliente): vai como foi escrito.
 */

/** Nomes próprios que têm a forma de palavra comum (só a primeira letra maiúscula). */
const PROPER_NOUNS: ReadonlySet<string> = new Set([
  'Pix',
  'Meta',
  'Tredane',
  'Cloudflare',
  'Woovi',
  'Claude',
  'Anthropic',
  'Clerk',
])

const FIRST_WORD = /^\p{L}+/u
const UPPER = /\p{Lu}/u

export function midSentence(label: string): string {
  const word = FIRST_WORD.exec(label)?.[0]
  if (!word) return label
  const first = word[0]!
  if (!UPPER.test(first)) return label
  if (UPPER.test(word.slice(1))) return label
  if (PROPER_NOUNS.has(word)) return label
  return first.toLocaleLowerCase('pt-BR') + label.slice(first.length)
}
