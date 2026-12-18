import type { ContactProfile } from '../../api'

type Label = ContactProfile['labels'][number]

/**
 * DEC-281: fora da ficha mostra-se uma etiqueta só, pela ordem Falta > Desmarca > Remarca >
 * Cliente frequente > Sem voltar. Uma lista com a ordem toda: uma etiqueta nova sem lugar aqui
 * não compila.
 */
export const PROFILE_LABEL_ORDER = [
  'falta',
  'desmarca',
  'remarca',
  'frequente',
  'semVoltar',
] as const satisfies readonly Label['id'][]

type MissingFromOrder = Exclude<Label['id'], (typeof PROFILE_LABEL_ORDER)[number]>
const everyLabelOrdered: MissingFromOrder extends never ? true : never = true
void everyLabelOrdered

export function primaryProfileLabel(labels: readonly Label[]): Label | null {
  for (const id of PROFILE_LABEL_ORDER) {
    const hit = labels.find((l) => l.id === id)
    if (hit) return hit
  }
  return null
}

/** Etiqueta boa (verde) ou de atenção (âmbar). */
export function profileLabelTone(id: Label['id']): 'open' | 'wait' {
  return id === 'frequente' ? 'open' : 'wait'
}
