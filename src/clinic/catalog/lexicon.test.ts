import { describe, expect, it } from 'vitest'
import {
  editDistanceAtMostOne,
  findTermHits,
  foldText,
  popularNameCitesService,
  sameWord,
  textCitesTerm,
  textHasEveryWord,
} from './lexicon'

describe('léxico único (DEC-221/222)', () => {
  it('dobra acentos e caixa', () => {
    expect(foldText('Depilação ÍNTIMA')).toBe('depilacao intima')
  })

  it('distância de uma edição conta a troca de vizinhas', () => {
    expect(editDistanceAtMostOne('bronzeamneto', 'bronzeamento')).toBe(true)
    expect(editDistanceAtMostOne('feora', 'feira')).toBe(true)
    expect(editDistanceAtMostOne('depilacao', 'depilaca')).toBe(true)
    expect(editDistanceAtMostOne('massagem', 'mensagem')).toBe(false)
  })

  it('erro de uma letra só em palavras longas e com a mesma primeira letra', () => {
    expect(sameWord('microagulhamneto', 'microagulhamento')).toBe(true)
    expect(sameWord('toxian', 'toxina')).toBe(true)
    expect(sameWord('pelo', 'pele')).toBe(false)
    expect(sameWord('massa', 'massagem')).toBe(false)
    expect(sameWord('rugas', 'tugas')).toBe(false)
    expect(sameWord('bronzeamneto', 'bronzeamento', { typos: false })).toBe(false)
  })

  it('termo como sequência de palavras, com plural leve e erro de uma letra', () => {
    expect(textCitesTerm('quanto custa a limpeza de pele?', 'Limpeza de pele')).toBe(true)
    expect(textCitesTerm('quero marcar axilas', 'Axila')).toBe(true)
    expect(textCitesTerm('quanto custa o bronzeamneto?', 'Bronzeamento')).toBe(true)
    expect(textCitesTerm('quanto custa a limpesa de pele?', 'Limpeza de pele')).toBe(true)
    expect(textCitesTerm('pele limpeza', 'Limpeza de pele')).toBe(false)
    expect(textCitesTerm('quero a', 'a')).toBe(false)
  })

  it('devolve a posição no texto dobrado e se houve erro de escrita', () => {
    const hits = findTermHits('Quero a depilação íntima', 'Íntima')
    expect(hits).toEqual([{ start: 18, end: 24, typo: false }])
    expect(findTermHits('quero bronzeamneto', 'Bronzeamento')[0]?.typo).toBe(true)
  })

  it('todas as palavras em qualquer ordem', () => {
    expect(textHasEveryWord('pele limpeza', ['limpeza', 'pele'])).toBe(true)
    expect(textHasEveryWord('limpeza', ['limpeza', 'pele'])).toBe(false)
  })
})

describe('nomes populares de procedimento (DEC-244)', () => {
  it('«botox» e «botulina» citam o serviço de toxina; região e outros procedimentos, não', () => {
    const toxina = 'Toxina botulínica (3 regiões)'
    for (const q of ['quero botox', 'Vocês fazem botox?', 'quanto custa o BOTOX', 'tem botulina?', 'fazem botoxs?']) {
      expect(popularNameCitesService(q, toxina), q).toBe(true)
    }
    for (const q of ['preenchimento na testa', 'quero tirar rugas', 'massagem']) {
      expect(popularNameCitesService(q, toxina), q).toBe(false)
    }
    // Só vale para o serviço que o nome popular representa.
    expect(popularNameCitesService('quero botox', 'Limpeza de pele')).toBe(false)
  })
})
