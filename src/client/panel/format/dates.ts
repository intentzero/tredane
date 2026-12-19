import { midSentence } from '../../ui/midSentence'
import { spokenHour, type ClockText } from './hour'
/**
 * Datas e horas do painel, por papel, sempre no fuso da clínica (DEC-008).
 *
 * É o único sítio de `src/client` que lê um instante como dia e hora. Quem mostra uma data
 * escolhe o papel, nunca as opções do `Intl`: assim a mesma coisa tem a mesma forma em toda
 * a parte e nenhuma tela cai no fuso do navegador. `dateFormatFence.test.ts` recusa
 * `Intl.DateTimeFormat`, `toLocale*String` e os `getHours()`/`getDate()`… locais fora daqui.
 *
 * Formas (17/12/2026; hora pela DEC-379, «frases sim, colunas não», 18/12/2026):
 * - hora numa frase, num resumo ou num rótulo de leitor de tela: `spokenTime` («14h», «14h30»)
 *   e `spokenTimeRange` («14h às 15h»)
 * - hora em coluna ou dado tabular (régua, lista do dia, mensagem, cartão da grade, botão de
 *   horário): `clockTime` («14:00») e `clockTimeRange` («12:30–13:30»). Cada arquivo que as usa
 *   está na lista de `hour.test.ts`, com o motivo.
 * - data curta: «qua. 16/12» (com o ano, «qua. 16/12/2025», a mais de meio ano de hoje)
 * - data com hora sozinha (célula, título, carimbo): «qua. 16/12 · 14:00»; com intervalo:
 *   «qua. 16/12 · 12:30–13:30»; com palavra, «Hoje · 14:00», «Amanhã · 09:30», «Ontem · 18:10»
 * - data com hora numa frase: `formatWhenInSentence` («hoje às 14h») e
 *   `formatDateTimeInSentence` («qua. 16/12 às 14h»); a cerca em `hour.test.ts` recusa as
 *   formas de cima dentro de uma frase
 * - dia por extenso: «Quarta, 16 de dezembro»
 *
 * Os nomes dos dias e dos meses são tabelas daqui, não do ICU do aparelho: a forma não muda
 * de navegador para navegador. O `Intl` só serve para ler as partes do instante no fuso.
 */

const WEEKDAY_SHORT = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'] as const
const WEEKDAY_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'] as const
const MONTH_LONG = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const
const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const

/** Partes civis de um instante no fuso dado; `weekday` 0 = domingo … 6 = sábado. */
export type ZonedParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    })
    partsFormatters.set(timeZone, f)
  }
  return f
}

const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Ano, mês, dia, hora, minuto e dia da semana de `ms` no fuso `timeZone`. */
export function zonedParts(ms: number, timeZone: string): ZonedParts {
  const out: Record<string, string> = {}
  for (const p of partsFormatter(timeZone).formatToParts(new Date(ms))) out[p.type] = p.value
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    weekday: EN_WEEKDAYS.indexOf(out.weekday ?? ''),
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Dia civil «AAAA-MM-DD» de `ms` no fuso da clínica (para comparar dias, não para mostrar). */
export function civilDateKey(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** Minuto do dia (0–1439) de `ms` no fuso da clínica. */
export function minuteOfDay(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone)
  return p.hour * 60 + p.minute
}

/** Dias civis de `fromMs` até `toMs` no fuso da clínica (0 = o mesmo dia; negativo = antes). */
export function civilDayDiff(toMs: number, fromMs: number, timeZone: string): number {
  const a = zonedParts(toMs, timeZone)
  const b = zonedParts(fromMs, timeZone)
  return Math.round(
    (Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / 86_400_000,
  )
}

/**
 * «14:00»: a hora de relógio, para onde as horas se alinham em coluna ou são um dado tabular
 * (DEC-379). Numa frase use `spokenTime`; a cerca em `hour.test.ts` recusa esta forma em frase,
 * em rótulo de leitor de tela e fora dos arquivos da lista.
 */
export function clockTime(ms: number, timeZone: string): ClockText {
  const p = zonedParts(ms, timeZone)
  return `${pad(p.hour)}:${pad(p.minute)}` as ClockText
}

/** «12:30–13:30»: o intervalo de relógio, para os mesmos lugares de `clockTime`. */
export function clockTimeRange(startMs: number, endMs: number, timeZone: string): string {
  return `${clockTime(startMs, timeZone)}–${clockTime(endMs, timeZone)}`
}

/** «14h» ou «14h30»: a hora lida de um instante, para frases, resumos e rótulos (DEC-379). */
export function spokenTime(ms: number, timeZone: string): string {
  return spokenHour(minuteOfDay(ms, timeZone))
}

/** «14h às 15h»: o intervalo lido de dois instantes. */
export function spokenTimeRange(startMs: number, endMs: number, timeZone: string): string {
  return `${spokenTime(startMs, timeZone)} às ${spokenTime(endMs, timeZone)}`
}

/** «qua.». */
export function formatWeekdayShort(ms: number, timeZone: string): string {
  return WEEKDAY_SHORT[zonedParts(ms, timeZone).weekday]!
}

/** «Quarta» (sem «-feira»). */
export function formatWeekdayLong(ms: number, timeZone: string): string {
  return WEEKDAY_LONG[zonedParts(ms, timeZone).weekday]!
}

/** Até meio ano de `now` o dia e o mês bastam; mais longe, o ano entra para não haver dúvida. */
const YEARLESS_SPAN_MS = 183 * 86_400_000

/**
 * «16/12»; com o ano («16/12/2025») quando o dia está a mais de meio ano de `now`. Na virada
 * do ano, «09/01» em dezembro é o janeiro que vem, sem ano.
 */
export function formatDayMonth(ms: number, timeZone: string, now: number = Date.now()): string {
  const p = zonedParts(ms, timeZone)
  const base = `${pad(p.day)}/${pad(p.month)}`
  return Math.abs(ms - now) < YEARLESS_SPAN_MS ? base : `${base}/${p.year}`
}

/** «qua. 16/12» (ou «qua. 16/12/2025» a mais de meio ano de hoje). */
export function formatShortDate(ms: number, timeZone: string, now: number = Date.now()): string {
  return `${formatWeekdayShort(ms, timeZone)} ${formatDayMonth(ms, timeZone, now)}`
}

/** «qua. 16/12 · 14:00». */
export function formatDateTime(ms: number, timeZone: string, now: number = Date.now()): string {
  return `${formatShortDate(ms, timeZone, now)} · ${clockTime(ms, timeZone)}`
}

/** «qua. 16/12 · 12:30–13:30». */
export function formatDateTimeRange(
  startMs: number,
  endMs: number,
  timeZone: string,
  now: number = Date.now(),
): string {
  return `${formatShortDate(startMs, timeZone, now)} · ${clockTimeRange(startMs, endMs, timeZone)}`
}

/** «Hoje», «Amanhã» ou «Ontem» quando o dia é um desses no fuso da clínica; senão `null`. */
export function relativeDayWord(ms: number, timeZone: string, now: number = Date.now()): string | null {
  const diff = civilDayDiff(ms, now, timeZone)
  if (diff === 0) return 'Hoje'
  if (diff === 1) return 'Amanhã'
  if (diff === -1) return 'Ontem'
  return null
}

/** «Hoje», «Amanhã», «Ontem» ou «qua. 16/12». */
export function formatDay(ms: number, timeZone: string, now: number = Date.now()): string {
  return relativeDayWord(ms, timeZone, now) ?? formatShortDate(ms, timeZone, now)
}

/** «Hoje · 14:00», «Amanhã · 09:30», «Ontem · 18:10» ou «qua. 16/12 · 14:00». */
export function formatWhen(ms: number, timeZone: string, now: number = Date.now()): string {
  return `${formatDay(ms, timeZone, now)} · ${clockTime(ms, timeZone)}`
}

/**
 * O quando dito numa frase (DEC-379): «desde hoje às 14h», «vence amanhã às 9h30», «desde
 * qua. 16/12 às 14h». Sozinho numa célula ou num título use `formatWhen`.
 */
export function formatWhenInSentence(ms: number, timeZone: string, now: number = Date.now()): string {
  const word = relativeDayWord(ms, timeZone, now)
  const day = word ? midSentence(word) : formatShortDate(ms, timeZone, now)
  return `${day} às ${spokenTime(ms, timeZone)}`
}

/** A data com hora dita numa frase (DEC-379), sempre com a data: «vale até qua. 16/12 às 14h». */
export function formatDateTimeInSentence(ms: number, timeZone: string, now: number = Date.now()): string {
  return `${formatShortDate(ms, timeZone, now)} às ${spokenTime(ms, timeZone)}`
}

/** «16 de dezembro». */
export function formatDayMonthLong(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone)
  return `${p.day} de ${MONTH_LONG[p.month - 1]}`
}

/** «16 dez»: dia e mês abreviado, para cabeçalhos estreitos. */
export function formatDayMonthShort(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone)
  return `${p.day} ${MONTH_SHORT[p.month - 1]}`
}

/** «Quarta, 16 de dezembro». */
export function formatLongDate(ms: number, timeZone: string): string {
  return `${formatWeekdayLong(ms, timeZone)}, ${formatDayMonthLong(ms, timeZone)}`
}

/** «dezembro de 2026». */
export function formatMonthYear(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone)
  return `${MONTH_LONG[p.month - 1]} de ${p.year}`
}

/** «Dezembro» no ano de `now`, «Dezembro de 2025» noutro ano (títulos de grupos por mês). */
export function formatMonthHeading(ms: number, timeZone: string, now: number = Date.now()): string {
  const p = zonedParts(ms, timeZone)
  const name = MONTH_LONG[p.month - 1]!
  const cap = `${name.charAt(0).toUpperCase()}${name.slice(1)}`
  return p.year === zonedParts(now, timeZone).year ? cap : `${cap} de ${p.year}`
}

/** Dia da semana (0 = domingo … 6 = sábado) de uma data civil «AAAA-MM-DD». */
export function civilWeekday(isoDate: string): number {
  const [y, m, d] = civilParts(isoDate)
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()
}

/** Ano, mês e dia de uma data civil «AAAA-MM-DD» (sem fuso: não é um instante). */
export function civilParts(isoDate: string): [number, number, number] {
  const [y, m, d] = isoDate.split('-').map(Number)
  return [y!, m!, d!]
}

/**
 * «qua. 16/12» para uma data civil «AAAA-MM-DD» (o dia da agenda, do Agendar, de uma folga):
 * a mesma forma de `formatShortDate`, com o ano a mais de meio ano de `now`.
 */
export function formatCivilShortDate(isoDate: string, now: number = Date.now()): string {
  const [y, m, d] = civilParts(isoDate)
  const base = `${pad(d)}/${pad(m)}`
  const noon = Date.UTC(y, m - 1, d, 12)
  const dayMonth = Math.abs(noon - now) < YEARLESS_SPAN_MS ? base : `${base}/${y}`
  return `${WEEKDAY_SHORT[civilWeekday(isoDate)]} ${dayMonth}`
}

/**
 * «16/12/1990»: uma data civil guardada como «AAAA-MM-DD» (aniversário), que não é um
 * instante e por isso não tem fuso.
 */
export function formatCivilDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-')
  return `${d}/${m}/${y}`
}
