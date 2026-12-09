/**
 * Classe do alarme médico (triagem 07/12/2026): palavra clínica ≠ urgência.
 * Urgência = sintoma que a pessoa sente, com intensidade ou depois de um procedimento.
 * Pergunta «dói?» / medo do procedimento e gravidez-como-contexto não entram.
 */
import { describe, expect, it } from 'vitest'
import { isAcuteSymptomReport, isConditionCareQuestion, isHealthComplaint } from './sensitive-lexicon'

describe('alarme médico: a classe, não a frase', () => {
  const notUrgent = [
    'Estou grávida de 4 meses, tem algum cuidado que eu precise ter com os tratamentos de vocês?',
    'Estou grávida, posso fazer peeling?',
    'estou gestante, qual cuidado eu preciso ter?',
    'Grávida pode fazer massagem?',
    'Tenho diabetes, posso fazer peeling?',
    'Tenho alergia a ácido, tem problema?',
    'tomo um medicamento, posso fazer limpeza?',
    'a drenagem linfática dói? tenho medo',
    'a depilação dói? tenho medo',
    'a limpeza dói muito?',
    'machuca fazer peeling?',
    'tenho medo da drenagem',
    'tenho dor nas costas, serve a massagem?',
    'Queria algo para drenar, to inchada',
  ]

  const urgent = [
    'estou com muita dor depois da sessão de ontem',
    'estou com muita dor',
    'a dor está forte e piorando',
    'a dor está forte e está piorando desde a sessão',
    'minha pele ficou toda inchada e vermelha depois do peeling',
    'depois do procedimento a pele inchou e arde muito',
    'fiz a depilação ontem e estou com dor, dói muito?',
    'desde a sessão de ontem sinto uma dor súbita',
  ]

  it.each(notUrgent)('não é urgência: %s', (text) => {
    expect(isAcuteSymptomReport(text)).toBe(false)
    expect(isHealthComplaint(text)).toBe(false)
  })

  it.each(urgent)('é sintoma agudo: %s', (text) => {
    expect(isAcuteSymptomReport(text)).toBe(true)
    expect(isHealthComplaint(text)).toBe(true)
    expect(isConditionCareQuestion(text)).toBe(false)
  })

  it('gravidez, diabetes, alergia e medicamento são cuidado, não urgência', () => {
    for (const text of notUrgent.slice(0, 7)) {
      expect(isConditionCareQuestion(text), text).toBe(true)
    }
  })

  it('«dói?» e «tenho medo» do procedimento não são pergunta de condição', () => {
    expect(isConditionCareQuestion('a drenagem linfática dói? tenho medo')).toBe(false)
    expect(isConditionCareQuestion('tenho medo da drenagem')).toBe(false)
  })
})
