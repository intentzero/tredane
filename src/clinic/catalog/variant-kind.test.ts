import { describe, expect, it } from 'vitest'
import {
  countVariantOptions,
  suggestVariantKindPlural,
  suggestVariantKindSingular,
  variantKindInSentence,
  variantKindLabels,
  variantOptionsLabel,
} from './variant-kind'
import { variantTipoWord, whichKind } from '../ai/variant-line'

describe('suggestVariantKindPlural', () => {
  it.each([
    ['Zona', 'Zonas'],
    ['Técnica', 'Técnicas'],
    ['Sessão', 'Sessões'],
    ['Axial', 'Axiais'],
    ['Nuvem', 'Nuvens'],
    ['Tamanho', 'Tamanhos'],
    ['Cor', 'Cores'],
    ['Zonas', 'Zonas'],
    ['', ''],
  ])('%s → %s', (singular, plural) => {
    expect(suggestVariantKindPlural(singular)).toBe(plural)
  })
})

describe('variantKindLabels', () => {
  it('usa o plural gravado e concorda com a quantidade', () => {
    const l = variantKindLabels({ variantKind: 'Laser', variantKindPlural: 'Lasers' })
    expect(l.plural).toBe('Lasers')
    expect(l.count(1)).toBe('1 laser')
    expect(l.count(4)).toBe('4 lasers')
  })

  it('sugere o plural quando não há gravado', () => {
    const l = variantKindLabels({ variantKind: 'Zona', variantKindPlural: null })
    expect(l.count(1)).toBe('1 zona')
    expect(l.count(2)).toBe('2 zonas')
  })

  it('sem tipo cai em «variante»', () => {
    const l = variantKindLabels({})
    expect(l.singular).toBe('Variante')
    expect(l.count(3)).toBe('3 variantes')
  })
})

describe('suggestVariantKindSingular (DEC-176)', () => {
  it.each([
    ['Zonas', 'Zona'],
    ['Opções', 'Opção'],
    ['Tipos', 'Tipo'],
    ['Sabores', 'Sabor'],
    ['Nuvens', 'Nuvem'],
    ['Papéis', 'Papel'],
    ['Canais', 'Canal'],
  ])('%s → %s', (plural, singular) => {
    expect(suggestVariantKindSingular(plural)).toBe(singular)
  })
})

describe('countVariantOptions / variantOptionsLabel (DEC-176)', () => {
  const zone = (name: string, active = true) => ({ name, active })

  it('conta nomes, não variantes: feminino e masculino do mesmo nome são uma opção', () => {
    const zones = [zone('Axila'), zone('Axila'), zone('Buço'), zone('Virilha'), zone('virilha ')]
    expect(countVariantOptions(zones)).toBe(3)
  })

  it('ignora acento, caixa, inativas e nomes vazios', () => {
    expect(countVariantOptions([zone('Buço'), zone('BUCO'), zone('Perna', false), zone('  ')])).toBe(1)
  })

  it('sem lista: zero', () => {
    expect(countVariantOptions(null)).toBe(0)
    expect(countVariantOptions(undefined)).toBe(0)
  })

  it('escreve o número com a palavra do serviço, singular ou plural', () => {
    const kind = { variantKind: 'Zona', variantKindPlural: 'Zonas' }
    expect(variantOptionsLabel({ ...kind, zones: [zone('Axila'), zone('Axila')] })).toBe('1 zona')
    expect(variantOptionsLabel({ ...kind, zones: [zone('Axila'), zone('Axila'), zone('Buço')] })).toBe('2 zonas')
    expect(variantOptionsLabel({ ...kind, zones: [] })).toBe('')
  })
})

describe('tipo de variante na frase: uma só forma (DEC-378, regra 2)', () => {
  // Classe: cada sítio punha o tipo em minúsculas à sua maneira. Agora todos passam pela mesma
  // função, nas telas («N zonas») e nas frases do atendimento («quais zonas», `{tipo}`).
  const kinds = ['Zona', 'Áreas', 'Tipo de Sessão', 'OPÇÃO', 'sessão']
  it.each(kinds)('«%s» sai igual na contagem, na pergunta e no `{tipo}`', (kind) => {
    const word = variantKindInSentence(kind)
    expect(variantKindLabels({ variantKind: kind, variantKindPlural: kind }).count(1)).toBe(`1 ${word}`)
    expect(variantKindLabels({ variantKind: kind, variantKindPlural: kind }).count(2)).toBe(`2 ${word}`)
    expect(variantTipoWord(` ${kind} `)).toBe(word)
    expect(whichKind(` ${kind} `).endsWith(` ${word}`)).toBe(true)
  })

  it('sem tipo no cadastro, a pergunta diz «zona»', () => {
    expect(variantTipoWord(null)).toBe('zona')
    expect(variantTipoWord('  ')).toBe('zona')
    expect(whichKind('')).toBe('qual zona')
  })
})
