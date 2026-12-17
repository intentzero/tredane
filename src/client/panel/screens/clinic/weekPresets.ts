import type { WeekDraft } from './clinicHours'

/**
 * Semanas prontas do primeiro horário da clínica (proposta do passo Horário, 17/12/2026).
 * A responsável escolhe a semana mais parecida e ajusta abertura, fecho e almoço; «Outra semana»
 * volta ao editor dia a dia. Tudo aqui é rascunho: nada grava até «Salvar e continuar».
 */
export type PresetDays = 'weekdays' | 'weekdays_sat'

export type PresetInput = {
  days: PresetDays
  /** Minutos desde a meia-noite, múltiplos de 15. */
  open: number
  close: number
  /** Pausa de almoço de LUNCH_START a LUNCH_END, só se couber dentro do dia. */
  lunch: boolean
  /** Com segunda a sábado: o sábado fecha às SATURDAY_CLOSE. */
  saturdayMorning: boolean
}

export const LUNCH_START = 12 * 60
export const LUNCH_END = 13 * 60
export const SATURDAY_CLOSE = 12 * 60
export const PRESET_DEFAULT: PresetInput = {
  days: 'weekdays',
  open: 8 * 60,
  close: 18 * 60,
  lunch: false,
  saturdayMorning: true,
}

/** A pausa só se oferece quando o dia abre antes do almoço e fecha depois dele. */
export function lunchFits(open: number, close: number): boolean {
  return open < LUNCH_START && close > LUNCH_END
}

/** Por que a semana não se pode guardar; `null` quando pode. */
export function presetProblem(p: PresetInput): string | null {
  if (p.close <= p.open) return 'A hora de fechar tem de ser depois da de abrir.'
  if (p.open % 15 !== 0 || p.close % 15 !== 0) return 'Use horas em múltiplos de 15 min.'
  return null
}

function dayWindows(open: number, close: number, lunch: boolean) {
  if (lunch && lunchFits(open, close)) {
    return [
      { startMinute: open, endMinute: LUNCH_START },
      { startMinute: LUNCH_END, endMinute: close },
    ]
  }
  return [{ startMinute: open, endMinute: close }]
}

export function presetWeek(p: PresetInput): WeekDraft {
  const week: WeekDraft = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] }
  for (let d = 1; d <= 5; d++) week[d] = dayWindows(p.open, p.close, p.lunch)
  if (p.days === 'weekdays_sat') {
    const satClose = p.saturdayMorning ? Math.min(p.close, SATURDAY_CLOSE) : p.close
    // Se a clínica só abre depois do meio-dia, «sábado de manhã» não tem horas: fica fechado.
    week[6] = satClose > p.open ? dayWindows(p.open, satClose, p.saturdayMorning ? false : p.lunch) : []
  }
  return week
}
