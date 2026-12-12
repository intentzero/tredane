/**
 * ADR-0020 §5.17 — a mensagem oferece fazer no chat um passo da marcação: ver horários, marcar,
 * reservar, segurar uma vaga, passar «as informações de reserva». O chat não marca (DEC-202): esse
 * caminho é a página web, aberta pelo botão «Abrir agenda» que o código junta. Uma oferta destas
 * leva a cliente a responder «sim» a uma coisa que ninguém vai fazer.
 *
 * Antes era uma lista de frases (`CHAT_BOOKING_OFFER_RE`): «Quer que eu te passe as informações de
 * reserva?» passava, porque «passe» não estava na lista. Aqui lê-se a estrutura de cada oração:
 * uma forma de oferta (quem age seria a IA, depois do «sim» da cliente) e, na mesma oração, um
 * objeto da marcação. Leitura de prosa que só recusa (DEC-239). Corpus em
 * `chat-booking-offer.corpus.test.ts`, com todas as frases do catálogo do código a passar.
 */

/** Formas de oferta: a IA faria a coisa a seguir, se a cliente aceitar. */
const OFFER = [
  String.raw`\bquer(?:es|ia)?\s+que\s+eu\b`,
  String.raw`\b(?:gostaria|deseja|prefere)\s+que\s+eu\b`,
  // «posso te mostrar os horários»; não «posso te explicar como funciona a reserva» (é informação).
  String.raw`\bposso\s+(?:(?:te|lhe|ja)\s+)*(?!(?:te|lhe|ja|continuar|tirar|explicar|esclarecer|responder|contar|dizer|informar)\b|ajudar\s+(?:em|com)\b)`,
  // «posso ajudar com os horários da clínica» é informação; «posso ajudar com o agendamento» não.
  String.raw`\bajudar\s+(?:em|com)\s+(?:o\s+|a\s+|seu\s+|sua\s+)?(?:agendamento|marcacao|reserva)\b`,
  // «se quiser, te mostro os horários», «se quiser, sigo te ajudando com horários»; não «se quiser, a
  // equipe confirma» (quem age é a equipe) nem «…, se quiser.» no fim da oração (só a condição).
  String.raw`\bse\s+(?:quiser|preferir|desejar)\b(?!\s*,?\s*(?:a|o)\s+(?:equipe|recepcao|clinica)\b)(?!\s*[.!?]*$)`,
  String.raw`\b(?:e|eh)\s+so\s+(?:me\s+)?(?:pedir|dizer|falar|mandar|enviar|avisar|informar|passar|confirmar|escrever|chamar)\b`,
  String.raw`\bme\s+(?:diga|diz|fala|fale|manda|mande|avisa|avise|informa|informe|passa|passe|confirma|confirme)\s+(?:qual|que|o|a|os|as|um|uma|quando|se)\b`,
  String.raw`\bvou\s+(?:te\s+)?(?:reservar|marcar|agendar|segurar|separar|bloquear)\b`,
  // «Quer agendar?», «Vamos marcar?»: a pergunta convida a marcar aqui.
  String.raw`(?:^|[.!?]\s*)(?:quer|vamos|bora)\s+(?:agendar|marcar|reservar|ver|consultar|olhar|conferir|checar)\b`,
]

/** O objeto da oferta é um passo da marcação. */
const BOOKING = String.raw`\b(?:agend\w*|marc(?:ar|ado|ada|o|amos|acao|acoes)|marqu(?:e|ei|emos)|reserv\w*|horari\w*|vagas?|agenda|encaixe|disponibilidade|datas?|dias?)\b`

/**
 * A oração manda para o botão ou para a página: o caminho certo, não uma oferta do chat. Também
 * «se quiser saber mais» sobre o serviço, que só pede outra pergunta.
 */
const POINTS_TO_PAGE = /\b(?:abrir\s+agenda|toque|toca|tocar|botao|pagina|link)\b/

const OFFER_RES = OFFER.map((source) => new RegExp(source))
const BOOKING_RE = new RegExp(BOOKING)

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export function textOffersChatBooking(text: string): boolean {
  const folded = fold(text)
  for (const clause of folded.split(/(?<=[.!?;\n])\s*/)) {
    if (!clause.trim() || POINTS_TO_PAGE.test(clause)) continue
    for (const offer of OFFER_RES) {
      // O objeto pode vir antes («Para agendar, é só pedir aqui») ou depois da oferta.
      if (offer.test(clause) && BOOKING_RE.test(clause)) return true
    }
  }
  return false
}
