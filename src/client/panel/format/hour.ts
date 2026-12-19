/**
 * A hora do dia, numa só casa (DEC-379).
 *
 * Classe que isto fecha: cada tela formatava a hora à sua maneira e a mesma tela mostrava três
 * formas («9h às 18h» na sugestão, «09:00» no campo, «09:00–12:00» no resumo).
 *
 * - Hora lida, para frases, resumos e sugestões: `spokenHour` («9h», «9h30») e `spokenRange`
 *   («9h às 18h»).
 * - Valor de um campo de hora: `timeInputValue` («09:00»). Só serve o `value` de um campo; a
 *   cerca em `hour.test.ts` recusa-o noutro lugar.
 * - Hora que chega escrita «HH:MM» (o horário da página da cliente): `spokenClock` para a frase.
 *
 * A hora lida a partir de um instante vive em `dates.ts`, que conhece o fuso: `spokenTime` e
 * `spokenTimeRange` para frases, `clockTime` e `clockTimeRange` para colunas («frases sim,
 * colunas não», Paulo, 18/12/2026). `dates.ts` importa daqui, nunca ao contrário.
 */

function parts(minuteOfDay: number): { h: number; m: string } {
  return { h: Math.floor(minuteOfDay / 60), m: String(minuteOfDay % 60).padStart(2, '0') }
}

/** 540 → «9h», 570 → «9h30». */
export function spokenHour(minuteOfDay: number): string {
  const { h, m } = parts(minuteOfDay)
  return m === '00' ? `${h}h` : `${h}h${m}`
}

/** «9h às 18h». */
export function spokenRange(startMinute: number, endMinute: number): string {
  return `${spokenHour(startMinute)} às ${spokenHour(endMinute)}`
}

/**
 * Hora do dia escrita de relógio («09:00») que chega como dado: a hora de um horário livre, a hora
 * pedida, «o mais cedo possível». O tipo diz o que o valor é, para a cerca em `hour.test.ts` o
 * recusar dentro de uma frase: numa frase passa por `spokenClock`.
 */
export type ClockText = `${number}:${number}`

/** «09:00» → «9h», «14:30» → «14h30»: a hora que chega escrita de relógio, dita numa frase. */
export function spokenClock(clock: string): string {
  const [h, m] = clock.split(':').map(Number)
  return spokenHour((h ?? 0) * 60 + (m ?? 0))
}

/** 540 → «09:00»: o valor que um campo de hora nativo recebe. */
export function timeInputValue(minuteOfDay: number): string {
  return clockKey(minuteOfDay)
}

/**
 * 540 → «09:00» como dado: a chave de um pedido, de uma rota ou de uma comparação. Numa frase,
 * `spokenClock` ou `spokenHour`; a cerca em `hour.test.ts` segue o tipo `ClockText`.
 */
export function clockKey(minuteOfDay: number): ClockText {
  const { h, m } = parts(minuteOfDay)
  return `${String(h).padStart(2, '0')}:${m}` as ClockText
}

/** O texto é uma hora «HH:MM» válida? Para o que chega de fora (rota, campo), sem outra regex. */
export function parseClock(text: string | null | undefined): ClockText | undefined {
  return text != null && /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? (text as ClockText) : undefined
}
