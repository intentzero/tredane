/**
 * Nome do tipo das variantes no singular e no plural (DEC-079, texto livre).
 * O plural gravado vale; sem ele, sugere-se pelas regras comuns do português.
 */
import { variantKindWord } from '../../ai/types'

export const VARIANT_KIND_MAX = 40

export type VariantKindSource = {
  variantKind?: string | null
  variantKindPlural?: string | null
}

export type VariantKindLabels = {
  singular: string
  plural: string
  /** «1 zona», «4 zonas». */
  count: (n: number) => string
}

export function suggestVariantKindPlural(singular: string): string {
  const word = singular.trim()
  if (!word) return ''
  const lower = word.toLocaleLowerCase('pt-BR')
  if (/ão$/.test(lower)) return `${word.slice(0, -2)}ões`
  if (/[aeou]l$/.test(lower)) return `${word.slice(0, -1)}is`
  if (/m$/.test(lower)) return `${word.slice(0, -1)}ns`
  if (/[rz]$/.test(lower)) return `${word}es`
  if (/s$/.test(lower)) return word
  return `${word}s`
}

/**
 * Singular provável a partir do plural (DEC-176): «Zonas» → «Zona»,
 * «Opções» → «Opção». Só para sugerir quando os dois campos ficam iguais.
 */
export function suggestVariantKindSingular(plural: string): string {
  const word = plural.trim()
  if (!word) return ''
  const lower = word.toLocaleLowerCase('pt-BR')
  if (/ões$/.test(lower)) return `${word.slice(0, -3)}ão`
  if (/ns$/.test(lower)) return `${word.slice(0, -2)}m`
  if (/éis$/.test(lower)) return `${word.slice(0, -3)}el`
  if (/[aeo]is$/.test(lower)) return `${word.slice(0, -2)}l`
  if (/[rz]es$/.test(lower)) return word.slice(0, -2)
  if (/s$/.test(lower)) return word.slice(0, -1)
  return word
}

export function variantKindLabels(
  svc: VariantKindSource,
  fallback = 'Variante',
): VariantKindLabels {
  const singular = svc.variantKind?.trim() || fallback
  const plural =
    svc.variantKindPlural?.trim() ||
    (svc.variantKind?.trim() ? suggestVariantKindPlural(singular) : suggestVariantKindPlural(fallback))
  const lowerS = singular.toLocaleLowerCase('pt-BR')
  const lowerP = plural.toLocaleLowerCase('pt-BR')
  return {
    singular,
    plural,
    count: (n) => `${n} ${n === 1 ? lowerS : lowerP}`,
  }
}

/**
 * Quantas opções o serviço oferece, como a ficha as mostra (DEC-176): pelo nome.
 * «Axila» feminino e «Axila» masculino são duas variantes gravadas (DEC-079) e
 * uma só opção. Toda a tela que escreve «N zonas» conta por aqui.
 */
export function countVariantOptions(
  zones: readonly { name: string; active?: boolean }[] | null | undefined,
): number {
  const names = new Set<string>()
  for (const zone of zones ?? []) {
    if (zone.active === false) continue
    const key = zone.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    if (key) names.add(key)
  }
  return names.size
}

/** «1 zona», «8 zonas»; vazio quando o serviço não tem opções em uso. */
export function variantOptionsLabel(
  svc: VariantKindSource & { zones?: readonly { name: string; active?: boolean }[] | null },
): string {
  const n = countVariantOptions(svc.zones)
  if (n === 0) return ''
  const word = variantKindWord(svc.variantKind, svc.variantKindPlural, n)
  return `${n} ${variantKindInSentence(word)}`
}

/**
 * O tipo de variante no meio de uma frase: «2 zonas», «Quais áreas?». O tipo é um substantivo
 * comum que a clínica escreve (DEC-079), por isso vai todo em minúsculas; é a única forma, no
 * servidor e nas telas. Nomes (serviço, variante, pessoa) nunca passam por aqui.
 */
export function variantKindInSentence(word: string): string {
  return word.toLocaleLowerCase('pt-BR')
}
