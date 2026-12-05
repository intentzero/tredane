/**
 * Livres e ocupação do expediente (TEL-04), a partir do que a API da Agenda
 * devolve. Puro, sem React: o servidor continua a decidir o conflito.
 */
import type { AgendaPendingPix, AgendaProfessionalAvailability } from '../../api'

export type FreeSlot = {
  key: string
  professionalId: string
  professionalName: string
  startsAt: number
  endsAt: number
  /**
   * DEC-236: início do primeiro Pix pendente da mesma profissional que cai neste
   * livre («Pix pendente às HH:MM»). O livre continua livre (DEC-047).
   */
  pendingPixAt?: number
}

/** Blocos livres do dia, em ordem de hora, só das profissionais escolhidas (vazio = todas). */
export function freeSlotsOfDay(
  availability: AgendaProfessionalAvailability[] | undefined,
  date: string,
  professionalIds: readonly string[] = [],
  pendingPix: readonly AgendaPendingPix[] = [],
): FreeSlot[] {
  const out: FreeSlot[] = []
  for (const pro of availability ?? []) {
    if (professionalIds.length > 0 && !professionalIds.includes(pro.professionalId)) continue
    const day = pro.days.find((d) => d.date === date)
    for (const f of day?.free ?? []) {
      const pix = pendingPixIn(pendingPix, pro.professionalId, f.startsAt, f.endsAt)
      out.push({
        key: `${pro.professionalId}:${f.startsAt}`,
        professionalId: pro.professionalId,
        professionalName: pro.professionalName,
        startsAt: f.startsAt,
        endsAt: f.endsAt,
        ...(pix ? { pendingPixAt: pix.startsAt } : {}),
      })
    }
  }
  return out.sort((a, b) => a.startsAt - b.startsAt || a.key.localeCompare(b.key))
}

/**
 * DEC-236: o primeiro Pix pendente da profissional que se sobrepõe a [startsAt, endsAt).
 * Usado no livre da Agenda e no aviso do Agendar.
 */
export function pendingPixIn(
  pendingPix: readonly AgendaPendingPix[] | undefined,
  professionalId: string,
  startsAt: number,
  endsAt: number,
): AgendaPendingPix | null {
  let best: AgendaPendingPix | null = null
  for (const p of pendingPix ?? []) {
    if (p.professionalId !== professionalId) continue
    const end = Math.max(p.endsAt, p.startsAt + 1)
    if (p.startsAt < endsAt && end > startsAt && (!best || p.startsAt < best.startsAt)) best = p
  }
  return best
}

export type DayOccupancy = {
  professionalId: string
  professionalName: string
  openMinutes: number
  busyMinutes: number
  /** 0–100, arredondado; 0 com expediente fechado. */
  percent: number
}

/** Ocupação do expediente do dia por profissional com expediente aberto. */
export function occupancyOfDay(
  availability: AgendaProfessionalAvailability[] | undefined,
  date: string,
  professionalIds: readonly string[] = [],
): DayOccupancy[] {
  const out: DayOccupancy[] = []
  for (const pro of availability ?? []) {
    if (professionalIds.length > 0 && !professionalIds.includes(pro.professionalId)) continue
    const day = pro.days.find((d) => d.date === date)
    if (!day || day.openMinutes <= 0) continue
    out.push({
      professionalId: pro.professionalId,
      professionalName: pro.professionalName,
      openMinutes: day.openMinutes,
      busyMinutes: day.busyMinutes,
      percent: Math.min(100, Math.round((day.busyMinutes / day.openMinutes) * 100)),
    })
  }
  return out
}

/** Tempo livre do dia (ms), somando os blocos livres das profissionais escolhidas (vazio = todas). */
export function freeMsOfDay(
  availability: AgendaProfessionalAvailability[] | undefined,
  date: string,
  professionalIds: readonly string[] = [],
): number {
  let total = 0
  for (const pro of availability ?? []) {
    if (professionalIds.length > 0 && !professionalIds.includes(pro.professionalId)) continue
    for (const f of pro.days.find((d) => d.date === date)?.free ?? []) total += Math.max(0, f.endsAt - f.startsAt)
  }
  return total
}

/** Dia sem expediente para as profissionais escolhidas; `null` sem dados de disponibilidade. */
export function isClosedDay(
  availability: AgendaProfessionalAvailability[] | undefined,
  date: string,
  professionalIds: readonly string[] = [],
): boolean | null {
  let seen = false
  for (const pro of availability ?? []) {
    if (professionalIds.length > 0 && !professionalIds.includes(pro.professionalId)) continue
    const day = pro.days.find((d) => d.date === date)
    if (!day) continue
    seen = true
    if (day.openMinutes > 0) return false
  }
  return seen ? true : null
}
