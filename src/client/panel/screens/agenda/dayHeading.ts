import { formatShortDate } from './format'
import { shiftCivil } from './weekStrip'

function civilProbe(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!, 15, 0, 0))
}

/**
 * DEC-316 — o dia é o título da Agenda no celular: «Hoje», «Amanhã», «Ontem» ou o dia da semana
 * («Quarta»), e por baixo a data curta («qua, 16 dez»).
 */
export function dayHeading(day: string, today: string, timeZone: string): { title: string; sub: string } {
  const sub = formatShortDate(day, timeZone)
  if (day === today) return { title: 'Hoje', sub }
  if (day === shiftCivil(today, 1)) return { title: 'Amanhã', sub }
  if (day === shiftCivil(today, -1)) return { title: 'Ontem', sub }
  const long = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'long' }).format(civilProbe(day))
  const word = long.split('-')[0] ?? long
  return { title: word.charAt(0).toLocaleUpperCase('pt-BR') + word.slice(1), sub }
}
