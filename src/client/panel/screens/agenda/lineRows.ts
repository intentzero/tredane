/**
 * DEC-264 — linhas da vista «Linhas» (Semana e Dia, tablet e desktop), puro.
 *
 * Com mais de uma profissional à vista, uma linha por profissional (DEC-262).
 * Com uma só, a primeira linha é a dela (livre e expediente) e segue-se uma linha
 * por sala, com as marcações dessa sala; «Sem sala» só aparece se houver marcação sem sala.
 */
import type { AgendaAppointmentItem } from '../../api'
import { PROFESSIONAL_TONES } from './dayList'

type Named = { id: string; name: string }

export type LineRow = {
  /** Chave estável da linha. */
  key: string
  name: string
  /** Profissional cujo expediente desenha a linha. */
  professionalId: string
  /** `undefined`: linha da profissional; `null`: «Sem sala»; texto: a sala. */
  roomId?: string | null
  /** Tom 0–3 da cor da linha; null = neutro. */
  tone: number | null
}

export type LayoutMode = 'lines' | 'grid'

/** Marcações que pertencem à linha (todas as da profissional, ou só as da sala). */
export function itemsOfRow(row: LineRow, items: readonly AgendaAppointmentItem[]): AgendaAppointmentItem[] {
  return items.filter(
    (a) =>
      a.professionalId === row.professionalId &&
      (row.roomId === undefined || (a.roomResourceId ?? null) === row.roomId),
  )
}

export function lineRowsOf(
  shown: readonly Named[],
  allProfessionals: readonly Named[],
  rooms: readonly Named[],
  items: readonly AgendaAppointmentItem[],
): LineRow[] {
  const proTone = (id: string) => Math.max(0, allProfessionals.findIndex((p) => p.id === id)) % PROFESSIONAL_TONES
  const pros: LineRow[] = shown.map((p) => ({ key: p.id, name: p.name, professionalId: p.id, tone: proTone(p.id) }))
  if (shown.length !== 1 || rooms.length === 0) return pros
  const pro = shown[0]!
  // A cor fica para as salas; a linha da profissional (livre e expediente) é neutra.
  pros[0]!.tone = null
  const mine = items.filter((a) => a.professionalId === pro.id)
  const roomRows: LineRow[] = rooms.map((r, i) => ({
    key: `room:${r.id}`,
    name: r.name,
    professionalId: pro.id,
    roomId: r.id,
    tone: i % PROFESSIONAL_TONES,
  }))
  const loose = mine.some((a) => !a.roomResourceId)
  if (loose) roomRows.push({ key: 'room:none', name: 'Sem sala', professionalId: pro.id, roomId: null, tone: null })
  return [...pros, ...roomRows]
}

/** Sem escolha guardada: Linhas com mais de uma profissional à vista, senão Grade. */
export function defaultLayout(shownCount: number): LayoutMode {
  return shownCount > 1 ? 'lines' : 'grid'
}

/** Chave da preferência na conta (a mesma no servidor, `member_preferences`). */
export const LAYOUT_PREF = { day: 'agenda.layout.day', week: 'agenda.layout.week' } as const

/** Cópia neste aparelho, por clínica, só para abrir já na vista certa; a conta manda. */
export const layoutCacheKey = (view: 'day' | 'week', tenantId: string) => `tredane.${LAYOUT_PREF[view]}:${tenantId}`

export const asLayout = (v: unknown): LayoutMode | null => (v === 'lines' || v === 'grid' ? v : null)

export function readLayout(view: 'day' | 'week', tenantId: string): LayoutMode | null {
  try {
    return asLayout(window.localStorage.getItem(layoutCacheKey(view, tenantId)))
  } catch {
    return null
  }
}

export function writeLayout(view: 'day' | 'week', tenantId: string, mode: LayoutMode): void {
  try {
    window.localStorage.setItem(layoutCacheKey(view, tenantId), mode)
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

/**
 * DEC-264: frase curta que diz o que a vista mostra (coluna da esquerda do desktop).
 * `byRoom`: uma só profissional à vista e salas para distinguir (linhas ou colunas por sala).
 */
export function layoutHint(view: 'day' | 'week', layout: LayoutMode, byRoom: boolean): string {
  if (layout === 'lines') {
    const rows = byRoom ? 'a linha da profissional e uma por sala' : 'uma linha por profissional'
    return view === 'day'
      ? `Linhas: ${rows}, com as horas da esquerda para a direita. Bom para ver de relance o que está livre agora.`
      : `Linhas: ${rows} e, em cada dia, a barra do expediente. Toque numa barra para abrir o dia.`
  }
  if (view === 'day') {
    return `Grade: as horas de cima para baixo e uma coluna por ${byRoom ? 'sala' : 'profissional'}. Bom para ver a duração e o encaixe de cada marcação.`
  }
  return `Grade: uma coluna por dia com as horas de cima para baixo e os horários ${byRoom ? 'na cor da sala' : 'de todas as profissionais'}.`
}
