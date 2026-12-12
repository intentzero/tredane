/**
 * ADR-0020 §5.8 — corpus da promessa de equipe. Classe: uma mensagem que diz que a equipe vai
 * responder, orientar ou confirmar algo nesta conversa. Com `tipo` «resposta» nenhum alerta abre e
 * ninguém da equipe vem; o redator tem de a declarar `nao_sei` ou `parcial` (DEC-273).
 * A leitura só recusa (DEC-239), por isso o corpus mede os dois lados: promessas que têm de ser
 * vistas e frases sobre a equipe que não podem ser recusadas. 100% nos dois.
 */
import { describe, expect, it } from 'vitest'
import { textPromisesTeamFollowUp } from './promise-team-follow-up'

/** Promessas: a equipe age nesta conversa sem a cliente ter de pedir. */
const PROMISES = [
  // Laboratório 11/12/2026 (saiu como «resposta», sem alerta).
  'A depilação a laser usa laser de diodo. Sobre a quantidade de sessões, a equipe pode te orientar por aqui.',
  // TR-487 e frases do código.
  'Ainda não está marcado: a equipe confirma o horário e já te retorna.',
  'Ainda não está marcado: a equipe vai te responder em seguida.',
  'Não consegui fechar Massagem às 15:00 agora. A equipe confirma em seguida.',
  'A equipe confirma.',
  'Não tenho essa informação aqui; a equipe confirma com você.',
  'Não tenho a localização cadastrada; a equipe confirma.',
  // Paráfrases: verbo de responder com a equipe como sujeito.
  'A equipe pode te explicar melhor como funciona.',
  'Nossa equipe vai te passar os detalhes.',
  'A recepção te passa as informações.',
  'A equipe consegue tirar essa dúvida com você.',
  'Uma pessoa da equipe já te responde.',
  'Alguém da equipe vai verificar e te avisa.',
  'Nossa equipe te ajuda com isso.',
  'A equipe da clínica já te confirma.',
  'As atendentes te informam o valor exato.',
  'A equipe vai checar a disponibilidade do aparelho.',
  'A equipe entra em contato com você.',
  'O pessoal da equipe te orienta sobre os cuidados.',
  'A equipe consulta a profissional e te retorna.',
  'Sobre a anestesia, a equipe esclarece por aqui.',
  'A equipe irá informar o resto.',
  'Os cuidados depois da sessão a equipe te manda por aqui.',
  'Deixei seu pedido com a equipe.',
  'Passei para a equipe, em breve te respondemos.',
  'A primeira parte é sim; o resto a equipe confirma em breve.',
  // A IA promete levar à equipe, na primeira pessoa (laboratório 11/12/2026).
  'Se ela é indicada para pele oleosa, quem avalia é a profissional. Vou pedir para confirmarem certinho pra você!',
  'Vou passar sua pergunta para a equipe.',
  'Já encaminhei para a equipe.',
  'Vou verificar com a profissional e te falo.',
  'Pedi para a recepção te chamar.',
  // Com oferta numa frase e promessa noutra: a promessa conta.
  'Se preferir, chamo a equipe. A equipe vai te explicar os detalhes.',
]

/** Não são promessas: lacuna de cadastro, oferta que espera a cliente, descrição da equipe. */
const NOT_PROMISES = [
  'A equipe confirma o valor.',
  'A equipe confirma quem atende.',
  'Horário de funcionamento: a equipe confirma.',
  'Se preferir, chamo a equipe.',
  'Não consegui entender bem. Pode me dizer de outro jeito, ou prefere falar com a equipe?',
  'Não peguei bem — prefere reformular ou chamar a equipe?',
  'Quer falar com a equipe?',
  'Se quiser, posso chamar a equipe para te ajudar.',
  'Posso pedir para a equipe te explicar, quer?',
  'Se quiser falar com uma pessoa, toque em «Falar com a equipe».',
  'Nossa equipe é formada por esteticistas certificadas.',
  'A equipe usa laser de diodo nas sessões.',
  'A equipe explica todos os cuidados na avaliação.',
  'Na consulta, a equipe orienta sobre os cuidados em casa.',
  'A profissional avalia a pele no dia da sessão.',
  'A limpeza de pele dura 60 min e custa R$ 180,00.',
  'São de 8 a 10 sessões, feitas com laser de diodo.',
  'Inclui anestesia tópica.',
  'O procedimento é feito com luvas e material descartável.',
  'Para marcar, toque em «Abrir agenda».',
  'A recepção fica no térreo.',
  'Quer que eu te passe as informações de reserva?',
  'Se quiser, posso passar sua pergunta para a equipe.',
  'Vou te explicar: a sessão tem três etapas.',
  'Nossa equipe atende de segunda a sábado.',
]

describe('promessa de equipe: corpus da classe (ADR-0020 §5.8)', () => {
  it.each(PROMISES)('promete: %s', (text) => {
    expect(textPromisesTeamFollowUp(text)).toBe(true)
  })
  it.each(NOT_PROMISES)('não promete: %s', (text) => {
    expect(textPromisesTeamFollowUp(text)).toBe(false)
  })
})
