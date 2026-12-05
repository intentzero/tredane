/**
 * DEC-231 (1) — a espera na lista de Conversas fica em âmbar a partir de 15 min
 * contados só dentro do horário aberto da clínica.
 *
 * O servidor calcula, por conversa, o instante em que esses 15 min de horário
 * aberto se completam (`waitAlertAt`); o painel só compara com a hora atual.
 * Horário aberto = união das janelas das profissionais menos fechamentos da
 * clínica inteira — a mesma base do handoff fora do horário (DEC-224).
 */
import type { Clock } from '../../db/clock'
import { listBlocks } from '../config/blocks'
import { CLINIC_SCOPE_ID } from '../config/types'
import { ensureClinicSettings } from '../config/settings'
import { listProfessionalOpeningWindows, type OpeningWindow } from '../ai/opening-source'
import { addCivilDays, weekdayOfCivil } from '../ai/slot-offer'
import { clinicCivilDateFromUtc, zonedCivilToUtc } from '../scheduling/timezone'
import type { ClinicDb } from '../store'

export const WAIT_ALERT_OPEN_MINUTES = 15

/** Dias civis percorridos à procura de horário aberto (clínica fechada por muito tempo). */
const MAX_DAYS = 60

type Interval = { startsAt: number; endsAt: number }

function civilMinuteToUtc(tz: string, date: string, minute: number): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return zonedCivilToUtc(tz, y, m, d, Math.floor(minute / 60), minute % 60, 0)
}

function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a.startsAt - b.startsAt)
  const out: Interval[] = []
  for (const it of sorted) {
    const last = out[out.length - 1]
    if (last && it.startsAt <= last.endsAt) last.endsAt = Math.max(last.endsAt, it.endsAt)
    else out.push({ ...it })
  }
  return out
}

function subtract(open: Interval[], closed: readonly Interval[]): Interval[] {
  let out = open
  for (const c of closed) {
    const next: Interval[] = []
    for (const o of out) {
      if (c.endsAt <= o.startsAt || c.startsAt >= o.endsAt) {
        next.push(o)
        continue
      }
      if (c.startsAt > o.startsAt) next.push({ startsAt: o.startsAt, endsAt: c.startsAt })
      if (c.endsAt < o.endsAt) next.push({ startsAt: c.endsAt, endsAt: o.endsAt })
    }
    out = next
  }
  return out
}

/**
 * Instante em que `since` acumula `minutes` de horário aberto. Puro: recebe as
 * janelas semanais, os fechamentos da clínica e o fuso.
 * Sem janela nenhuma (clínica sem horário), conta o tempo corrido.
 */
export function openTimeDeadline(
  since: number,
  windows: readonly OpeningWindow[],
  closures: readonly Interval[],
  tz: string,
  minutes = WAIT_ALERT_OPEN_MINUTES,
): number | null {
  let remaining = minutes * 60_000
  if (windows.length === 0) return since + remaining
  let date = clinicCivilDateFromUtc(tz, since)
  for (let i = 0; i < MAX_DAYS; i++) {
    const dow = weekdayOfCivil(date)
    const day = mergeIntervals(
      windows
        .filter((w) => w.dayOfWeek === dow && w.endMinute > w.startMinute)
        .map((w) => ({
          startsAt: civilMinuteToUtc(tz, date, w.startMinute),
          endsAt: civilMinuteToUtc(tz, date, w.endMinute),
        })),
    )
    for (const it of subtract(day, closures)) {
      const s = Math.max(it.startsAt, since)
      if (it.endsAt <= s) continue
      const len = it.endsAt - s
      if (len >= remaining) return s + remaining
      remaining -= len
    }
    date = addCivilDays(date, 1)
  }
  return null
}

/** Calculadora por pedido: lê janelas, fechamentos e fuso uma vez. */
export function makeWaitAlertCalculator(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): (since: number) => number | null {
  const tz = ensureClinicSettings(db, tenantId, clock).timezone || 'America/Sao_Paulo'
  const windows = listProfessionalOpeningWindows(db, tenantId, clock)
  const closures = listBlocks(db, tenantId, CLINIC_SCOPE_ID).map((b) => ({
    startsAt: b.startsAt,
    endsAt: b.endsAt,
  }))
  return (since) => openTimeDeadline(since, windows, closures, tz)
}
