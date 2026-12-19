/**
 * DEC-270 — «Ver por» da agenda (Dia e Semana, tablet e desktop), puro.
 *
 * Cada linha é sempre do mesmo tipo: ou profissionais, ou salas, nunca as duas juntas
 * (revê a DEC-264 (2), que punha a linha da profissional e uma por sala na mesma grade e
 * tirava as marcações da linha de quem atende). Em «Profissionais» a marcação fica na linha
 * de quem atende e a sala vai no cartão; em «Salas» a linha é a sala e o cartão diz quem
 * atende. A orientação deixa de ser escolha: uma só linha à vista → horas na vertical
 * (grade de uma coluna, larga); mais de uma → uma linha por profissional ou por sala.
 */
import type { AgendaAppointmentItem } from '../../api'
import { PROFESSIONAL_TONES } from './dayList'

type Named = { id: string; name: string }

export type GroupBy = 'professional' | 'room'

export type LineRow = {
  /** Chave estável da linha. */
  key: string
  name: string
  kind: GroupBy
  /** Id da profissional ou da sala; `null` só em «Sem sala». */
  id: string | null
  /** Tom 0–3 da cor da linha; null = neutro. */
  tone: number | null
}

export type LayoutMode = 'lines' | 'grid'

/** Marcações que pertencem à linha: as de quem atende, ou as da sala. */
export function itemsOfRow(row: LineRow, items: readonly AgendaAppointmentItem[]): AgendaAppointmentItem[] {
  return items.filter((a) =>
    row.kind === 'professional' ? a.professionalId === row.id : (a.roomResourceId ?? null) === row.id,
  )
}

export function lineRowsOf(
  groupBy: GroupBy,
  shownPros: readonly Named[],
  allProfessionals: readonly Named[],
  shownRooms: readonly Named[],
  allRooms: readonly Named[],
  items: readonly AgendaAppointmentItem[],
): LineRow[] {
  if (groupBy === 'professional') {
    const tone = (id: string) => Math.max(0, allProfessionals.findIndex((p) => p.id === id)) % PROFESSIONAL_TONES
    return shownPros.map((p) => ({ key: p.id, name: p.name, kind: 'professional', id: p.id, tone: tone(p.id) }))
  }
  const tone = (id: string) => Math.max(0, allRooms.findIndex((r) => r.id === id)) % PROFESSIONAL_TONES
  const rows: LineRow[] = shownRooms.map((r) => ({ key: `room:${r.id}`, name: r.name, kind: 'room', id: r.id, tone: tone(r.id) }))
  // «Sem sala» só quando há marcação sem sala e nenhum filtro de sala.
  if (shownRooms.length === allRooms.length && items.some((a) => !a.roomResourceId)) {
    rows.push({ key: 'room:none', name: 'Sem sala', kind: 'room', id: null, tone: null })
  }
  return rows
}

/** Uma linha à vista: horas na vertical, numa coluna larga; mais de uma: linhas. */
export function layoutOf(rowCount: number): LayoutMode {
  return rowCount > 1 ? 'lines' : 'grid'
}

/** Chave da preferência na conta (a mesma no servidor, `member_preferences`). */
export const GROUP_BY_PREF = 'agenda.groupBy'

/** Cópia neste aparelho, por clínica, só para abrir já na vista certa; a conta manda. */
export const groupByCacheKey = (tenantId: string) => `tredane.${GROUP_BY_PREF}:${tenantId}`

export const asGroupBy = (v: unknown): GroupBy | null => (v === 'professional' || v === 'room' ? v : null)

export function readGroupBy(tenantId: string): GroupBy | null {
  try {
    return asGroupBy(window.localStorage.getItem(groupByCacheKey(tenantId)))
  } catch {
    return null
  }
}

export function writeGroupBy(tenantId: string, value: GroupBy): void {
  try {
    window.localStorage.setItem(groupByCacheKey(tenantId), value)
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

/**
 * Largura de uma hora nas linhas: a marcação mais curta do dia precisa de `minBlock` px
 * para mostrar a hora e o nome sem cortar; nunca menos que `base` nem mais que `max`.
 */
export function hourWidthFor(
  items: readonly { startsAt: number; endsAt: number }[],
  base = 80,
  minBlock = 64,
  max = 256,
): number {
  const shortest = Math.min(...items.map((a) => (a.endsAt - a.startsAt) / 60_000).filter((m) => m > 0))
  if (!Number.isFinite(shortest)) return base
  return Math.min(max, Math.max(base, Math.ceil((minBlock * 60) / shortest)))
}

/**
 * DEC-372 (1): no desktop o que um bloco nunca deixa de mostrar é a hora de início («09:30»,
 * 31 px medidos na legenda em negrito) com 4 px de recheio e 1 px de borda de cada lado; o
 * nome só entra quando cabe inteiro (DEC-270). É esta a medida que pode alargar a hora.
 */
export const TIME_BLOCK_PX = 42

/**
 * DEC-380: a medida acima vale para a legenda de 12 px. Com a letra do desktop a legenda tem
 * 14 px e a hora «09:30» fica mais larga, por isso o mínimo do bloco segue o tamanho da letra
 * (31 px de texto a 12 px, mais 11 px de recheio e borda). Sem isto o bloco cortava a hora.
 */
export function timeBlockPx(captionPx: number): number {
  const size = Number.isFinite(captionPx) && captionPx > 0 ? captionPx : 12
  return Math.ceil((31 * size) / 12) + 11
}

/**
 * DEC-372 (1): a linha do tempo do Dia ocupa a largura que tem. A hora mede `available / hours`
 * e só alarga quando a marcação mais curta não teria `minBlock` px para a hora (DEC-270); aí a
 * faixa rola para os lados (`scrolls`) e abre na hora atual (`openingScrollLeft`).
 */
export function fitHourWidth(
  available: number,
  hours: number,
  items: readonly { startsAt: number; endsAt: number }[],
  minBlock = TIME_BLOCK_PX,
): { hourWidth: number; trackPx: number; scrolls: boolean } {
  const fit = available / Math.max(1, hours)
  const need = hourWidthFor(items, 0, minBlock, Number.POSITIVE_INFINITY)
  if (need <= fit) return { hourWidth: fit, trackPx: available, scrolls: false }
  return { hourWidth: need, trackPx: need * hours, scrolls: true }
}

/**
 * Onde a faixa abre quando rola (DEC-372 (1)): a hora atual uma hora depois da borda esquerda,
 * para se ver o que acabou de passar; nunca antes do começo. O navegador limita o fim.
 */
export function openingScrollLeft(nowMinutes: number, startHour: number, hourWidth: number): number {
  return Math.max(0, Math.round((nowMinutes / 60 - startHour - 1) * hourWidth))
}
