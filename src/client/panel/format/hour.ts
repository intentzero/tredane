/**
 * A hora do dia, numa só casa (DEC-379).
 *
 * Classe que isto fecha: cada tela formatava a hora à sua maneira e a mesma tela mostrava três
 * formas («9h às 18h» na sugestão, «09:00» no campo, «09:00–12:00» no resumo).
 *
 * - Hora lida, para frases, resumos e sugestões: `spokenHour` («9h», «9h30») e `spokenRange`
 *   («9h às 18h»).
 * - Valor de um campo de hora: `timeInputValue` («09:00»). Só serve o `value` de um campo; a
 *   cerca `hour.fence.test.ts` recusa-o noutro lugar.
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

/** 540 → «09:00»: o valor que um campo de hora nativo recebe. */
export function timeInputValue(minuteOfDay: number): string {
  const { h, m } = parts(minuteOfDay)
  return `${String(h).padStart(2, '0')}:${m}`
}
