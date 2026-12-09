/**
 * Combos que valem hoje (DEC-080), lidos do cadastro do serviço.
 *
 * Uma só regra para as duas camadas que falam de preço à cliente: o contexto do modelo
 * (`context.ts`) e a tabela de respostas determinísticas (`catalog-info-table.ts`). Antes só o
 * contexto do modelo via os combos; depois de a resposta de preço passar a ser do código
 * (DEC-104/DEC-222), a cliente que perguntava o preço deixou de os ver.
 *
 * Um combo vale quando está ativo, todas as variantes existem, estão em uso e têm preço, e sai
 * mais barato que a soma (DEC-080 (5), `bestCombo`).
 */
import { formatBRL } from '../../ai/prompt'
import { bestCombo } from '../catalog/combo'
import type { ServiceRow, ServiceZoneRow } from '../config/types'

export type UsableCombo = {
  id: string
  name: string
  priceCents: number
  /** Variantes do combo, na ordem do catálogo (a mesma da tabela de preços). */
  zones: ServiceZoneRow[]
  /** Soma das durações das variantes (DEC-090: sem o intervalo da agenda). */
  durationMinutes: number
}

export function usableCombos(service: Pick<ServiceRow, 'zones' | 'combos'>): UsableCombo[] {
  const zones = new Map(service.zones.map((zone) => [zone.id, zone]))
  const order = new Map(service.zones.map((zone, index) => [zone.id, index]))
  const out: UsableCombo[] = []
  const combos = [...(service.combos ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
  )
  for (const combo of combos) {
    const members = combo.zoneIds.map((id) => zones.get(id))
    if (members.some((zone) => !zone)) continue
    const present = (members as ServiceZoneRow[]).sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    if (!bestCombo(present, [combo])) continue
    out.push({
      id: combo.id,
      name: combo.name,
      priceCents: combo.priceCents,
      zones: present,
      durationMinutes: present.reduce((sum, zone) => sum + zone.durationMinutes, 0),
    })
  }
  return out
}

/** Combos cujas variantes estão todas no conjunto dado (a linha F/M já filtrada, por exemplo). */
export function combosWithin(combos: readonly UsableCombo[], zoneIds: Iterable<string>): UsableCombo[] {
  const pool = new Set(zoneIds)
  return combos.filter((combo) => combo.zones.every((zone) => pool.has(zone.id)))
}

/** Combos que incluem pelo menos uma das variantes dadas. */
export function combosTouching(combos: readonly UsableCombo[], zoneIds: Iterable<string>): UsableCombo[] {
  const pool = new Set(zoneIds)
  return combos.filter((combo) => combo.zones.some((zone) => pool.has(zone.id)))
}

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/**
 * «Verão (Axila + Buço)». Sem nome, ou com o nome sugerido pelas opções em qualquer ordem
 * («Buço + axila», DEC-080), só o nome: as opções não se repetem.
 */
export function comboLabel(combo: UsableCombo): string {
  const joined = combo.zones.map((zone) => zone.name).join(' + ')
  const name = combo.name.trim()
  if (!name) return joined
  const parts = name.split('+').map(fold).sort()
  const zoneNames = combo.zones.map((zone) => fold(zone.name)).sort()
  const isJunction = parts.length === zoneNames.length && parts.every((part, i) => part === zoneNames[i])
  return isJunction ? name : `${name} (${joined})`
}

/** «Combo Verão (Axila + Buço) — R$ 70,00 (40 min)». */
export function comboPriceLine(combo: UsableCombo): string {
  return `Combo ${comboLabel(combo)} — ${formatBRL(combo.priceCents)} (${combo.durationMinutes} min)`
}
