/**
 * Quando curto partilhado (DEC-174 WhatsApp Agendado + push de agendamento).
 * Sem ano, sem hora de fim, sem «em …-feira», sem IANA no texto.
 */
import { spokenTimeAt } from './spoken-time'
import { clinicCivilDateFromUtc } from './timezone'

const WEEKDAY_LABEL = [
  '',
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
  'domingo',
] as const

function weekdayOfCivil(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return js === 0 ? 7 : js
}

/**
 * Forma: `terça 17/11 às 10h`, `terça 17/11 às 10h30` (relógio da clínica, hora lida: DEC-379 (e)).
 * Sem «hoje»/«amanhã» — o push e a mensagem Agendado usam weekday+DD/MM.
 */
export function formatBookedWhenAt(timezone: string, startsAt: number): string {
  try {
    const civil = clinicCivilDateFromUtc(timezone, startsAt)
    const [, month, day] = civil.split('-')
    const weekday = WEEKDAY_LABEL[weekdayOfCivil(civil)] ?? ''
    const time = spokenTimeAt(timezone, startsAt)
    return `${weekday} ${day}/${month} às ${time}`
  } catch {
    return new Date(startsAt).toISOString()
  }
}
