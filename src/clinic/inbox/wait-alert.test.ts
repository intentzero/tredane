import { describe, expect, it } from 'vitest'
import { openingFromWeekly } from '../ai/opening-source'
import { openTimeDeadline } from './wait-alert'

const TZ = 'America/Sao_Paulo' // UTC-3, sem horário de verão
// 2026-12-03 é quinta-feira (dayOfWeek 4); 2026-12-04 sexta; 2026-12-05 sábado.
const at = (day: number, h: number, m = 0) => Date.UTC(2026, 11, day, h + 3, m)
const MIN = 60_000

// Seg–sex 09:00–12:00 e 13:00–19:00 (almoço fora); sábado fechado.
const weekly = [1, 2, 3, 4, 5].flatMap((d) => [
  { dayOfWeek: d, startMinute: 9 * 60, endMinute: 12 * 60 },
  { dayOfWeek: d, startMinute: 13 * 60, endMinute: 19 * 60 },
])
const windows = openingFromWeekly(weekly)

describe('openTimeDeadline (DEC-231)', () => {
  it('dentro do horário: 15 min corridos', () => {
    expect(openTimeDeadline(at(3, 10), windows, [], TZ)).toBe(at(3, 10, 15))
  })
  it('perto do fecho do almoço, continua quando reabre', () => {
    expect(openTimeDeadline(at(3, 11, 50), windows, [], TZ)).toBe(at(3, 13, 5))
  })
  it('mensagem à noite só conta a partir da abertura do dia seguinte', () => {
    expect(openTimeDeadline(at(3, 22), windows, [], TZ)).toBe(at(4, 9, 15))
  })
  it('sexta à noite salta o fim de semana', () => {
    expect(openTimeDeadline(at(4, 20), windows, [], TZ)).toBe(at(7, 9, 15))
  })
  it('fechamento da clínica inteira não conta como horário aberto', () => {
    const feriado = [{ startsAt: at(4, 0), endsAt: at(5, 0) }]
    expect(openTimeDeadline(at(3, 18, 55), windows, feriado, TZ)).toBe(at(7, 9, 10))
  })
  it('janelas sobrepostas de profissionais diferentes contam uma vez', () => {
    const w = openingFromWeekly([...weekly, { dayOfWeek: 4, startMinute: 10 * 60, endMinute: 11 * 60 }])
    expect(openTimeDeadline(at(3, 10, 50), w, [], TZ)).toBe(at(3, 11, 5))
  })
  it('clínica sem horário cadastrado conta o tempo corrido', () => {
    expect(openTimeDeadline(at(3, 23), openingFromWeekly([]), [], TZ)).toBe(at(3, 23) + 15 * MIN)
  })
})
