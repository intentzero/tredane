/**
 * Expediente por data (DEC-361): o único sítio que responde «que horas atende este recurso
 * nesta data». Quem decide se uma data ou um instante está aberto (oferta de horários, agenda,
 * reservas por bloco, «aberta agora», próxima abertura, página da cliente) lê daqui; a cerca
 * `working-hours-fence.test.ts` recusa ler o horário semanal à parte.
 *
 * Hoje a data só repete o padrão semanal do seu dia da semana. A DEC-361 põe aqui o horário de
 * uma data (abrir num dia que costuma fechar, mudar as horas de um dia), e todos os leitores o
 * veem ao mesmo tempo. Os bloqueios (`resource_blocks`) continuam a tirar tempo por cima.
 */
import type { ClinicDb } from '../store'
import { listEffectiveWeeklyWindows } from './availability'
import type { WeeklyWindowRow } from './types'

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

/** Expediente a partir de janelas semanais já efetivas (herança do horário da clínica feita). */
export function workingHoursFromWeekly(weekly: readonly WeeklyWindowRow[]): WorkingHours {
  const byResource = new Map<string, WeeklyWindowRow[]>()
  for (const w of weekly) {
    const list = byResource.get(w.resourceId) ?? []
    list.push(w)
    byResource.set(w.resourceId, list)
  }
  for (const list of byResource.values()) {
    list.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute)
  }
  return {
    dayWindows(resourceId, civilDate) {
      const dow = civilWeekday(civilDate)
      return (byResource.get(resourceId) ?? [])
        .filter((w) => w.dayOfWeek === dow)
        .map((w) => ({ startMinute: w.startMinute, endMinute: w.endMinute }))
    },
    weeklyPattern(resourceId) {
      return [...(byResource.get(resourceId) ?? [])]
    },
    hasHours(resourceId) {
      return (byResource.get(resourceId)?.length ?? 0) > 0
    },
    resourceIds() {
      return [...byResource.keys()]
    },
  }
}

/**
 * Expediente efetivo de cada profissional (o próprio, ou o da clínica quando o segue). Ler uma vez
 * por pedido e passar adiante.
 */
export function loadWorkingHours(db: ClinicDb, tenantId: string): WorkingHours {
  return workingHoursFromWeekly(listEffectiveWeeklyWindows(db, tenantId))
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
