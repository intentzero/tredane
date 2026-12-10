/**
 * Leitura do corpo «combos» de um serviço (DEC-080). Usada pelo PUT do painel e pela
 * ferramenta `lab_config_combos` do laboratório: uma só validação de forma; as regras de
 * negócio (opções do serviço, preço, nomes) continuam em `replaceServiceCombosOp`.
 */
import { ValidationError } from '../errors'
import type { ServiceComboInput } from './types'

export function parseServiceComboInputs(raw: unknown): ServiceComboInput[] {
  if (!Array.isArray(raw)) {
    throw new ValidationError('invalid_combos', 'combos deve ser uma lista')
  }
  return raw.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new ValidationError('invalid_combos', 'combo inválido')
    }
    const k = item as Record<string, unknown>
    if (typeof k.name !== 'string') {
      throw new ValidationError('invalid_combos', 'o nome do combo é obrigatório')
    }
    if (typeof k.priceCents !== 'number') {
      throw new ValidationError('invalid_combo_price', 'o preço do combo é obrigatório')
    }
    if (!Array.isArray(k.zoneIds) || k.zoneIds.some((id) => typeof id !== 'string')) {
      throw new ValidationError('invalid_combos', 'zoneIds deve ser uma lista de ids')
    }
    return {
      id: typeof k.id === 'string' ? k.id : undefined,
      name: k.name,
      priceCents: k.priceCents,
      zoneIds: k.zoneIds as string[],
      active: typeof k.active === 'boolean' ? k.active : undefined,
    }
  })
}
