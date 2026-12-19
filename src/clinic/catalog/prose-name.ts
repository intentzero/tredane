/**
 * Nome do cadastro dentro de prosa corrida: minúsculas (pt-BR); no início da frase, só a primeira
 * letra volta a maiúscula. Rótulos de lista («Toxina botulínica: R$ …») e o cadastro não passam
 * por aqui. É a mesma regra dos atos de diálogo (`{serviço}`), aplicada também às frases fixas do
 * código, para o mesmo nome não sair de duas formas na mesma mensagem (staging 09/12/2026).
 *
 * DEC-378 (Em aberto): pela regra 3 o nome iria como a clínica o escreveu; esta forma estraga
 * siglas e nomes próprios («led», «laser lavieen»). Muda mensagem ao contato e há testes que
 * afirmam as minúsculas: decide o Paulo. Até lá é a única função que o faz, e a cerca
 * `src/lowercase-in-text.fence.test.ts` não deixa nascer outra.
 */
export function serviceNameInProse(name: string, sentenceStart = false): string {
  const lower = name.trim().toLocaleLowerCase('pt-BR')
  if (!sentenceStart || lower.length === 0) return lower
  return lower.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (_m, lead: string, c: string) => lead + c.toLocaleUpperCase('pt-BR'))
}
