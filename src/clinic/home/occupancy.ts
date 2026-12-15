/**
 * Histórico da ocupação (DEC-326 (6)(iv)): o Início grava cada dia civil que já fechou, com o
 * expediente de todas as profissionais e os minutos tomados, para o cartão Ocupação ter a linha
 * das oito janelas. Grava na primeira leitura do Início depois de o dia fechar e não recupera o
 * passado: na primeira vez grava só ontem; depois, os dias que faltam desde o último (até 7).
 * O expediente é o que vale na hora da gravação. Não entra no contexto da IA e nenhuma regra
 * automática o lê (DEC-286).
 */
import type { Clock } from '../../db/clock'
import { addCivilDays } from '../ai/slot-offer'
import { buildAgendaAvailability } from '../scheduling/agenda-availability'
import { clinicDayBounds } from '../scheduling/timezone'
import type { ClinicDb } from '../store'

/** Quantos dias para trás, no máximo, uma leitura grava de uma vez. */
export const OCCUPANCY_CATCH_UP_DAYS = 7

export function recordClosedDays(
  db: ClinicDb,
  tenantId: string,
  timezone: string,
  today: string,
  clock: Clock,
): string[] {
  const yesterday = addCivilDays(today, -1)
  const last = db.get<{ day: string | null }>(
    `SELECT MAX(day) AS day FROM daily_occupancy WHERE tenant_id = ?`,
    tenantId,
  )?.day
  const floor = addCivilDays(today, -OCCUPANCY_CATCH_UP_DAYS)
  let from = last ? addCivilDays(last, 1) : yesterday
  if (from < floor) from = floor
  const days: string[] = []
  for (let d = from; d <= yesterday; d = addCivilDays(d, 1)) days.push(d)
  if (days.length === 0) return []
  const asOf = clinicDayBounds(timezone, today).dayStartsAt
  const pros = buildAgendaAvailability(db, tenantId, timezone, days, null, asOf, clock)
  const at = clock.nowMs()
  for (const day of days) {
    let open = 0
    let busy = 0
    for (const p of pros) {
      const d = p.days.find((x) => x.date === day)
      if (!d) continue
      open += d.openMinutes
      busy += Math.min(d.busyMinutes, d.openMinutes)
    }
    db.run(
      `INSERT OR IGNORE INTO daily_occupancy (tenant_id, day, open_minutes, busy_minutes, recorded_at)
       VALUES (?, ?, ?, ?, ?)`,
      tenantId,
      day,
      open,
      busy,
      at,
    )
  }
  return days
}

/**
 * A ocupação de cada janela de sete dias (percentagem inteira), só com os dias gravados.
 * `null` numa janela sem nenhum dia gravado ou sem expediente.
 */
export function occupancyByWindow(
  db: ClinicDb,
  tenantId: string,
  starts: string[],
  today: string,
): Array<number | null> {
  if (starts.length === 0) return []
  const rows = db.all<{ day: string; open_minutes: number; busy_minutes: number }>(
    `SELECT day, open_minutes, busy_minutes FROM daily_occupancy
      WHERE tenant_id = ? AND day >= ? AND day <= ?`,
    tenantId,
    starts[0]!,
    today,
  )
  return starts.map((start, i) => {
    const end = starts[i + 1] ?? addCivilDays(today, 1)
    let open = 0
    let busy = 0
    for (const r of rows) {
      if (r.day >= start && r.day < end) {
        open += Number(r.open_minutes)
        busy += Number(r.busy_minutes)
      }
    }
    return open > 0 ? Math.round((busy / open) * 100) : null
  })
}
