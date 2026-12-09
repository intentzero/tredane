/**
 * DEC-249 — de quem é a cor de um bloco da Agenda (puro, sem React).
 *
 * Com uma só profissional ativa, a cor da profissional não diz nada (todos os
 * blocos ficam iguais), por isso passa a ser a cor da sala. Com duas ou mais
 * profissionais, mantém-se a cor da profissional (DEC-165). A mesma regra vale
 * para a grade do dia, a grade da semana e a legenda das salas.
 */
import type { AgendaAppointmentItem } from '../../api'
import { PROFESSIONAL_TONES } from './dayList'

export type ToneMode = 'room' | 'professional'

type Named = { id: string }

/** Cor por sala só quando há uma profissional ativa e pelo menos duas salas para distinguir. */
export function toneMode(professionals: readonly Named[], rooms: readonly Named[]): ToneMode {
  return professionals.length === 1 && rooms.length > 1 ? 'room' : 'professional'
}

/** Tom (0 a PROFESSIONAL_TONES-1) da sala; null se a sala não está na lista. */
export function roomTone(rooms: readonly Named[], roomId: string | null | undefined): number | null {
  if (!roomId) return null
  const i = rooms.findIndex((r) => r.id === roomId)
  return i < 0 ? null : i % PROFESSIONAL_TONES
}

/** Tom de um compromisso segundo o modo; sem sala no modo sala, o tom neutro (null). */
export function itemTone(
  mode: ToneMode,
  professionals: readonly Named[],
  rooms: readonly Named[],
  item: Pick<AgendaAppointmentItem, 'professionalId' | 'roomResourceId'>,
): number | null {
  if (mode === 'room') return roomTone(rooms, item.roomResourceId)
  return Math.max(0, professionals.findIndex((p) => p.id === item.professionalId)) % PROFESSIONAL_TONES
}

/** Classe CSS do tom; o neutro usa `agenda-card--tone-none`. */
export function toneClass(tone: number | null): string {
  return tone == null ? 'agenda-card--tone-none' : `agenda-card--tone-${tone}`
}
