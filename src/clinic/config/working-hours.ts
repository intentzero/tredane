/**
 * Expediente por data (DEC-369): o único sítio que responde «que horas atende este recurso
 * nesta data». Quem decide se uma data ou um instante está aberto (oferta de horários, agenda,
 * reservas por bloco, «aberta agora», próxima abertura, página da cliente) lê daqui; a cerca
 * `working-hours-fence.test.ts` recusa ler o horário semanal à parte.
 *
 * Uma data com horário próprio (`date_hours`, gravado em `date-hours.ts`) usa essas janelas no
 * lugar das do seu dia da semana; sem ele, vale o padrão semanal. Quem segue o horário da clínica
 * herda também as datas da clínica. Os bloqueios (`resource_blocks`) tiram tempo por cima.
 */
import type { ClinicDb } from '../store'
import { listEffectiveWeeklyWindows } from './availability'
import { CLINIC_SCOPE_ID, type WeeklyWindowRow } from './types'

/** Janela de um dia, em minutos desde a meia-noite no fuso da clínica. */
export type DayWindow = { startMinute: number; endMinute: number }

export type WorkingHours = {
  /** Janelas do recurso nesta data civil (AAAA-MM-DD, fuso da clínica), antes dos bloqueios. */
  dayWindows(resourceId: string, civilDate: string): DayWindow[]
  /**
   * Padrão semanal do recurso, só para descrever («seg–sex 9h às 18h»). Não serve para decidir
   * se uma data está aberta: para isso, `dayWindows`.
   */
  weeklyPattern(resourceId: string): WeeklyWindowRow[]
  /** O recurso tem algum horário? */
  hasHours(resourceId: string): boolean
  /** Recursos com algum horário. */
  resourceIds(): string[]
}

/** Dia da semana de uma data civil: 1 = segunda … 7 = domingo. */
export function civilWeekday(civilDate: string): number {
  const [y, m, d] = civilDate.split('-').map(Number) as [number, number, number]
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return js === 0 ? 7 : js
}

/** Janela de uma data com horário próprio, como vem de `date_hours`. */
export type DatedWindow = { resourceId: string; civilDate: string } & DayWindow

/**
 * Expediente a partir de janelas semanais já efetivas (herança do horário da clínica feita), das
 * janelas por data e de quem segue o horário da clínica (herda as datas de `__clinic__`).
 */
export function workingHoursFromWeekly(
  weekly: readonly WeeklyWindowRow[],
  dated: readonly DatedWindow[] = [],
  clinicFollowers: ReadonlySet<string> = new Set(),
): WorkingHours {
  const byDate = new Map<string, DayWindow[]>()
  for (const w of dated) {
    const key = `${w.resourceId}|${w.civilDate}`
    const list = byDate.get(key) ?? []
    list.push({ startMinute: w.startMinute, endMinute: w.endMinute })
    byDate.set(key, list)
  }
  for (const list of byDate.values()) list.sort((a, b) => a.startMinute - b.startMinute)
  const datedOwner = (resourceId: string) =>
    clinicFollowers.has(resourceId) ? CLINIC_SCOPE_ID : resourceId
  const byResource = new Map<string, WeeklyWindowRow[]>()
  for (const w of weekly) {
    const list = byResource.get(w.resourceId) ?? []
    list.push(w)
    byResource.set(w.resourceId, list)
  }
  for (const list of byResource.values()) {
    list.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute)
  }
  const resourceIds = new Set(byResource.keys())
  for (const w of dated) {
    if (w.resourceId !== CLINIC_SCOPE_ID) resourceIds.add(w.resourceId)
    else for (const id of clinicFollowers) resourceIds.add(id)
  }
  return {
    dayWindows(resourceId, civilDate) {
      const own = byDate.get(`${datedOwner(resourceId)}|${civilDate}`)
      if (own) return own.map((w) => ({ ...w }))
      const dow = civilWeekday(civilDate)
      return (byResource.get(resourceId) ?? [])
        .filter((w) => w.dayOfWeek === dow)
        .map((w) => ({ startMinute: w.startMinute, endMinute: w.endMinute }))
    },
    weeklyPattern(resourceId) {
      return [...(byResource.get(resourceId) ?? [])]
    },
    hasHours(resourceId) {
      return resourceIds.has(resourceId)
    },
    resourceIds() {
      return [...resourceIds]
    },
  }
}

/**
 * Expediente efetivo de cada profissional (o próprio, ou o da clínica quando o segue). Ler uma vez
 * por pedido e passar adiante.
 */
export function loadWorkingHours(db: ClinicDb, tenantId: string): WorkingHours {
  const dated = db
    .all<{ resource_id: string; civil_date: string; start_minute: number; end_minute: number }>(
      `SELECT resource_id, civil_date, start_minute, end_minute FROM date_hours
       WHERE tenant_id = ? ORDER BY civil_date, start_minute`,
      tenantId,
    )
    .map((r) => ({
      resourceId: r.resource_id,
      civilDate: r.civil_date,
      startMinute: r.start_minute,
      endMinute: r.end_minute,
    }))
  const followers = new Set(
    db
      .all<{ id: string }>(
        `SELECT id FROM resources
         WHERE tenant_id = ? AND kind = 'professional' AND hours_mode = 'clinic'`,
        tenantId,
      )
      .map((r) => r.id),
  )
  return workingHoursFromWeekly(listEffectiveWeeklyWindows(db, tenantId), dated, followers)
}

/** As janelas cobrem [startMinute, startMinute + minutes]? */
export function windowsCover(
  windows: readonly DayWindow[],
  startMinute: number,
  minutes: number,
): boolean {
  const endMinute = startMinute + minutes
  if (endMinute > 24 * 60) return false
  return windows.some((w) => w.startMinute <= startMinute && w.endMinute >= endMinute)
}
