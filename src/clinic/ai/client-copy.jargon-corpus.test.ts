/**
 * ADR-0020 §5.9 — jargão no texto do modelo. Classe: a lista de termos internos recusava a
 * palavra, não o sentido, e o modelo responde com as palavras da cliente. «qual o intervalo entre
 * as sessões?» deu a frase da DEC-107 (laboratório 11/12/2026). O corpus mede os dois lados:
 * o sentido interno é recusado; o português comum passa. 100% nos dois.
 */
import { describe, expect, it } from 'vitest'
import { FORBIDDEN_CLIENT_TERM_PATTERNS, forbiddenClientTermsIn, roomNameIn } from './client-copy'
import type { AiContextPayload } from '../../ai/types'
import { validateClientOutbound } from './outbound-validate'

/** Sentido interno: nunca sai do modelo. */
const INTERNAL = [
  'A agenda tem um intervalo de 15 min depois da sessão.',
  'Há 15 minutos de intervalo entre os atendimentos.',
  'O intervalo entre marcações é de 10 min.',
  'Esse horário fica no intervalo técnico.',
  'O atendimento é na Sala 2.',
  'Fica na sala B, no térreo.',
  'Prefere a linha feminina ou masculina?',
  'Qual linha você quer?',
  'Essa zona é para ambos.',
  'O público do serviço é ambos.',
  'Temos três variantes de massagem.',
  'Pelo nosso catálogo, a massagem custa R$ 200,00.',
  'Toque em Agendar para marcar.',
  'O buffer da agenda é de 15 min.',
  'Código do serviço: svc_a7a0b484.',
]

/** Português comum, a responder à cliente com as palavras dela. */
const ORDINARY = [
  'O intervalo entre as sessões é de 30 dias.',
  'O intervalo entre sessões a equipe confirma.',
  'Recomendamos um intervalo de 4 semanas.',
  'A toxina suaviza as linhas de expressão.',
  'Trabalhamos com uma linha de produtos para pele sensível.',
  'Pode fazer nos dois lados, ambos os lados na mesma sessão.',
  'A aplicação é feita em ambas as axilas.',
  'Você espera na sala de espera, e a sessão é numa sala reservada.',
  'A sessão é feita numa sala climatizada.',
  'Inclui anestesia tópica.',
  'São de 8 a 10 sessões, feitas com laser de diodo.',
]

describe('jargão no texto do modelo: corpus da classe (ADR-0020 §5.9)', () => {
  it.each(INTERNAL)('recusa: %s', (text) => {
    expect(forbiddenClientTermsIn(text, 'llm').length, text).toBeGreaterThan(0)
  })
  it.each(ORDINARY)('deixa passar: %s', (text) => {
    expect(forbiddenClientTermsIn(text, 'llm')).toEqual([])
    expect(validateClientOutbound(text, { source: 'llm' }).ok, text).toBe(true)
  })

  it('as frases do código continuam com a lista inteira (quem as escreve escolhe as palavras)', () => {
    for (const text of [...INTERNAL, ...ORDINARY.filter((t) => FORBIDDEN_CLIENT_TERM_PATTERNS.some(({ re }) => re.test(t)))]) {
      expect(forbiddenClientTermsIn(text, 'phrase').length, text).toBeGreaterThan(0)
    }
  })

  it('o nome de sala do cadastro é recusado pelos dados, sem depender da palavra «sala»', () => {
    expect(roomNameIn('Fica no Espaço Laser, no fundo.', ['Espaço Laser'])).toBe(true)
    expect(roomNameIn('A depilação é a laser.', ['Espaço Laser'])).toBe(false)
    const context = {
      services: [{ id: 's', name: 'Depilação', roomNames: ['Espaço Laser'] }],
      messages: [],
    } as unknown as AiContextPayload
    const r = validateClientOutbound('A sessão é no Espaço Laser.', { source: 'llm', context })
    expect(r.ok).toBe(false)
  })
})
