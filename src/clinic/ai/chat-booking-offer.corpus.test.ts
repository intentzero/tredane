/**
 * ADR-0020 §5.17 — corpus da oferta de marcar no chat. Frases fictícias. Uma oferta tem de ser
 * recusada; o resto (informação, o caminho certo pelo botão, ofertas que não são da marcação) tem
 * de passar. Todas as redações do catálogo do código passam (a verificação vale para as duas
 * fontes, `phrase` e `llm`).
 */
import { describe, expect, it } from 'vitest'
import { textOffersChatBooking } from './chat-booking-offer'
import { DIALOGUE_ACTS } from './dialogue-acts'

const OFFERS = [
  // Laboratório de 12/12/2026 e paráfrases.
  'Quer que eu te passe as informações de reserva?',
  'Quer que eu te mande os detalhes para agendar?',
  'Posso te enviar as informações do agendamento?',
  'Gostaria que eu reservasse um horário para você?',
  'Se quiser, já deixo reservado o sábado de manhã.',
  'Me diga qual dia fica melhor que eu vejo a disponibilidade.',
  'É só me dizer o dia e o horário que eu anoto.',
  'Me fala qual horário prefere.',
  'Vou reservar a sua vaga.',
  'Posso separar uma vaga para sexta?',
  'Prefere que eu marque para a semana que vem?',
  'Vamos marcar?',
  'Posso te ajudar com o agendamento?',
  'Posso verificar a agenda da Conceição para você.',
  // Os que a lista antiga já recusava (não regredir).
  'R$ 180,00, 60 min. Quer que eu veja horários?',
  'Fica R$ 180,00. Quer ver horários?',
  'O valor é R$ 180,00. Posso te mostrar horários?',
  'Temos:\nMassagem\nPara agendar, é só pedir aqui.',
  'Deixei seu pedido para a equipe e, se quiser, sigo te ajudando com horários.',
  'A equipe explica no atendimento. Posso ajudar a marcar um horário?',
  'Nesse horário já não tenho vaga. Quer que eu veja outro dia?',
  'Ótimo! Quer agendar?',
]

const NOT_OFFERS = [
  'É Limpeza de pele que você quer agendar?',
  'Para agendar Massagem, toque em «Abrir agenda» e escolha o dia e a hora.',
  'Os horários livres aparecem na agenda: toque em «Abrir agenda».',
  'Posso ajudar com informações dos nossos serviços. O que você precisa?',
  'A reserva é feita com um sinal de R$ 50,00 por Pix.',
  'Posso te explicar como funciona a reserva, se quiser.',
  'Se quiser saber mais sobre a sessão, é só me perguntar.',
  'Se quiser, a equipe confirma os horários da Conceição.',
  'Remarcar com pelo menos 24 h de antecedência mantém o sinal.',
  'A limpeza de pele dura 60 min.',
  'Atendemos de segunda a sexta, das 9h às 19h.',
  'Posso continuar a ajudar por aqui.',
  'Quer saber o preço de outra opção?',
  'O agendamento é feito na página da agenda.',
  'Não tenho essa informação aqui; a equipe confirma com você.',
  'Posso tirar mais alguma dúvida?',
  // Frase do código fora do catálogo de atos (redirecionamento P24).
  'Posso ajudar com os serviços e os horários da clínica. O que você gostaria de saber?',
]

describe('oferta de marcar no chat (ADR-0020 §5.17)', () => {
  it.each(OFFERS)('recusa «%s»', (text) => {
    expect(textOffersChatBooking(text)).toBe(true)
  })
  it.each(NOT_OFFERS)('deixa passar «%s»', (text) => {
    expect(textOffersChatBooking(text)).toBe(false)
  })
  it('nenhuma redação do catálogo do código é recusada', () => {
    const refused = Object.entries(DIALOGUE_ACTS).flatMap(([act, phrases]) =>
      phrases.filter((p) => textOffersChatBooking(p)).map((p) => `${act}: ${p}`),
    )
    expect(refused).toEqual([])
  })
})
