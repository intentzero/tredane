/**
 * Nome do cadastro dentro de uma frase: como a clínica o escreveu (DEC-378, regra 3; Paulo,
 * 18/12/2026, «Como a clínica escreveu»). Antes saía em minúsculas, o que estragava siglas e
 * nomes próprios («led», «laser lavieen»).
 *
 * É a única porta do nome para a prosa: os atos de diálogo (`{serviço}`) e as frases fixas do
 * código passam por aqui, para o mesmo nome não sair de duas formas na mesma mensagem (staging
 * 09/12/2026). A posição na frase já não muda nada.
 */
export function serviceNameInProse(name: string): string {
  return name.trim()
}
