/**
 * ADR-0020 §5.10 — corpus da promessa de mensagem própria. 100% nos dois lados.
 */
import { describe, expect, it } from 'vitest'
import { textPromisesOwnFollowUp } from './promise-own-follow-up'

/** A IA diz que volta a escrever: nada o fará. */
const PROMISES = [
  // Laboratório 11/12/2026.
  'Sobre a sala de espera, a equipe confirma. Já te respondo com o que for possível sobre a limpeza de pele também 😊',
  'Um momento, já te respondo.',
  'Vou verificar e te aviso.',
  'Assim que souber, te falo.',
  'Já volto com essa informação.',
  'Vou checar aqui e já te mando.',
  'Te retorno em instantes.',
  'Aguarde um instante que já te passo os valores.',
  'Daqui a pouco te envio os detalhes.',
  'Vou ver aqui e te digo.',
  'Deixa eu confirmar e te digo.',
  'Já já te conto.',
  'Logo te mando mais informações.',
  'Te confirmo depois o horário de funcionamento.',
  'Vou consultar a profissional e já te falo.',
  'Só um minuto, por favor.',
]

/** Respostas agora, ofertas que esperam a cliente, e promessas da equipe (outra regra). */
const NOT_PROMISES = [
  'A equipe confirma e te retorna.',
  'A equipe vai te avisar.',
  'Se quiser, te explico como funciona.',
  'Quer que eu te explique?',
  'Posso te mandar a lista de serviços, quer?',
  'A sessão dura 60 min.',
  'Te aviso que a sessão dura 60 min.',
  'Te digo: são de 8 a 10 sessões.',
  'Vou te explicar: são três etapas.',
  'Vou te passar os valores: R$ 40,00 a axila.',
  'Retorno em 15 dias incluso.',
  'O retorno é em 15 dias.',
  'Já te passo agora: a limpeza custa R$ 180,00.',
  'Para marcar, toque em «Abrir agenda».',
  'Logo depois da sessão, evite sol por 48 h.',
  'Já incluímos a anestesia tópica.',
]

describe('promessa de mensagem própria: corpus da classe (ADR-0020 §5.10)', () => {
  it.each(PROMISES)('promete: %s', (text) => {
    expect(textPromisesOwnFollowUp(text)).toBe(true)
  })
  it.each(NOT_PROMISES)('não promete: %s', (text) => {
    expect(textPromisesOwnFollowUp(text)).toBe(false)
  })
})
