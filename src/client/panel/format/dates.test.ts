import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  civilDateKey,
  civilParts,
  civilWeekday,
  civilDayDiff,
  formatCivilDate,
  formatCivilShortDate,
  formatDateTime,
  formatDateTimeRange,
  formatDay,
  formatDayMonth,
  formatDayMonthLong,
  formatDayMonthShort,
  formatHourCompact,
  formatLongDate,
  formatMonthHeading,
  formatMonthYear,
  formatShortDate,
  formatTime,
  formatTimeRange,
  formatWhen,
  formatWhenInSentence,
  minuteOfDay,
  relativeDayWord,
  zonedParts,
} from './dates'

/*
 * O aparelho está noutro fuso (Tóquio, UTC+9) e a clínica em São Paulo (UTC−3): doze horas
 * de diferença põem o dia do aparelho e o da clínica em datas diferentes em boa parte do
 * dia. Cada forma tem de sair no dia e na hora da clínica.
 */
const SP = 'America/Sao_Paulo'
let previousTz: string | undefined

beforeAll(() => {
  previousTz = process.env.TZ
  process.env.TZ = 'Asia/Tokyo'
})
afterAll(() => {
  if (previousTz === undefined) delete process.env.TZ
  else process.env.TZ = previousTz
})

// Quarta, 16/12/2026, 23:30 em São Paulo = quinta, 17/12, 02:30 UTC = 11:30 em Tóquio.
const LATE_WED = Date.UTC(2026, 11, 17, 2, 30)
// Quinta, 17/12/2026, 00:10 em São Paulo (03:10 UTC).
const EARLY_THU = Date.UTC(2026, 11, 17, 3, 10)

describe('o aparelho noutro fuso não muda o dia da clínica', () => {
  it('o próprio aparelho estaria noutro dia (prova de que o teste corre noutro fuso)', () => {
    expect(new Date(LATE_WED).getDate()).toBe(17)
    expect(new Date(LATE_WED).getHours()).toBe(11)
  })

  it('lê o dia e a hora no fuso da clínica', () => {
    expect(zonedParts(LATE_WED, SP)).toEqual({ year: 2026, month: 12, day: 16, hour: 23, minute: 30, weekday: 3 })
    expect(civilDateKey(LATE_WED, SP)).toBe('2026-12-16')
    expect(civilDateKey(EARLY_THU, SP)).toBe('2026-12-17')
    expect(minuteOfDay(LATE_WED, SP)).toBe(23 * 60 + 30)
  })

  it('formata cada papel no dia da clínica, de um lado e do outro da meia-noite', () => {
    expect(formatTime(LATE_WED, SP)).toBe('23:30')
    expect(formatShortDate(LATE_WED, SP, LATE_WED)).toBe('qua. 16/12')
    expect(formatShortDate(EARLY_THU, SP, LATE_WED)).toBe('qui. 17/12')
    expect(formatDateTime(LATE_WED, SP, LATE_WED)).toBe('qua. 16/12 · 23:30')
    expect(formatLongDate(LATE_WED, SP)).toBe('Quarta, 16 de dezembro')
    expect(formatLongDate(EARLY_THU, SP)).toBe('Quinta, 17 de dezembro')
  })

  it('«Hoje», «Amanhã» e «Ontem» contam dias da clínica, não 24 horas', () => {
    // 40 min de diferença, mas já é o dia seguinte na clínica.
    expect(relativeDayWord(EARLY_THU, SP, LATE_WED)).toBe('Amanhã')
    expect(relativeDayWord(LATE_WED, SP, EARLY_THU)).toBe('Ontem')
    expect(relativeDayWord(LATE_WED, SP, LATE_WED)).toBe('Hoje')
    // 20 horas depois, ainda quinta na clínica.
    expect(relativeDayWord(EARLY_THU + 20 * 3_600_000, SP, EARLY_THU)).toBe('Hoje')
    expect(civilDayDiff(EARLY_THU, LATE_WED, SP)).toBe(1)
    expect(formatWhen(EARLY_THU, SP, LATE_WED)).toBe('Amanhã · 00:10')
    expect(formatWhenInSentence(EARLY_THU, SP, LATE_WED)).toBe('amanhã · 00:10')
    expect(formatDay(LATE_WED + 3 * 86_400_000, SP, LATE_WED)).toBe('sáb. 19/12')
  })

  it('o mesmo instante dá o dia de cada clínica', () => {
    expect(formatShortDate(LATE_WED, 'Asia/Tokyo', LATE_WED)).toBe('qui. 17/12')
    expect(formatTime(LATE_WED, 'America/Manaus')).toBe('22:30')
    expect(formatTime(LATE_WED, 'America/Noronha')).toBe('00:30')
  })
})

describe('formas por papel', () => {
  const at = Date.UTC(2026, 11, 16, 17, 0) // qua. 16/12/2026 14:00 em São Paulo
  const end = Date.UTC(2026, 11, 16, 18, 30)

  it('hora, intervalo e hora compacta', () => {
    expect(formatTime(Date.UTC(2026, 11, 16, 12, 5), SP)).toBe('09:05')
    expect(formatTimeRange(at, end, SP)).toBe('14:00–15:30')
    expect(formatHourCompact(at, SP)).toBe('14h')
    expect(formatHourCompact(end, SP)).toBe('15h30')
  })

  it('datas curtas, com hora e por extenso', () => {
    expect(formatDayMonth(at, SP, at)).toBe('16/12')
    expect(formatShortDate(at, SP, at)).toBe('qua. 16/12')
    expect(formatDateTime(at, SP, at)).toBe('qua. 16/12 · 14:00')
    expect(formatDateTimeRange(at, end, SP, at)).toBe('qua. 16/12 · 14:00–15:30')
    expect(formatDayMonthLong(at, SP)).toBe('16 de dezembro')
    expect(formatDayMonthShort(at, SP)).toBe('16 dez')
    expect(formatMonthYear(at, SP)).toBe('dezembro de 2026')
  })

  it('o ano aparece só a mais de meio ano de hoje; o título do mês, fora do ano corrente', () => {
    const farAhead = Date.UTC(2027, 7, 5, 15, 0)
    expect(formatShortDate(at, SP, farAhead)).toBe('qua. 16/12/2026')
    // Na virada do ano, o janeiro que vem fica sem ano.
    const nextJanuary = Date.UTC(2027, 0, 9, 15, 0)
    expect(formatDayMonth(nextJanuary, SP, at)).toBe('09/01')
    expect(formatMonthHeading(at, SP, nextJanuary)).toBe('Dezembro de 2026')
    expect(formatMonthHeading(at, SP, at)).toBe('Dezembro')
    // Réveillon: 31/12 22:00 na clínica já é 2027 em UTC; o dia é o da clínica.
    const newYearsEve = Date.UTC(2027, 0, 1, 1, 0)
    expect(formatDayMonth(newYearsEve, SP, at)).toBe('31/12')
  })

  it('data civil sem fuso (aniversário)', () => {
    expect(formatCivilDate('1990-03-07')).toBe('07/03/1990')
  })

  it('data civil do dia da agenda: a mesma forma curta, sem depender do fuso do aparelho', () => {
    const at = Date.UTC(2026, 11, 16, 15)
    expect(civilParts('2026-12-16')).toEqual([2026, 12, 16])
    expect(civilWeekday('2026-12-16')).toBe(3)
    expect(formatCivilShortDate('2026-12-16', at)).toBe('qua. 16/12')
    expect(formatCivilShortDate('2026-12-20', at)).toBe('dom. 20/12')
    expect(formatCivilShortDate('2027-01-04', at)).toBe('seg. 04/01')
    expect(formatCivilShortDate('2026-12-16', Date.UTC(2027, 8, 1))).toBe('qua. 16/12/2026')
    // O dia civil e o instante do mesmo dia escrevem-se igual.
    expect(formatCivilShortDate('2026-12-16', at)).toBe(formatShortDate(at, SP, at))
  })
})
