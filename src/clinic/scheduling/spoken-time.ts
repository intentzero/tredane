/**
 * A hora lida no texto que vai ao contato, numa só casa (DEC-379 (e), Paulo, 19/12/2026).
 *
 * Classe que isto fecha: cada mensagem ao contato escrevia a hora à sua maneira, quase sempre de
 * relógio («às 14:00», «até 09:30», «segunda: 09:00–18:00»), enquanto o painel já dizia «às 14h».
 * Agora toda frase ao contato (WhatsApp, página da cliente, valores das mensagens pré-aprovadas,
 * linhas do expediente dadas ao modelo) diz a hora como se fala: «9h», «14h30», «9h às 18h».
 *
 * Regra «frases sim, colunas não»: o que é dado (chave «HH:MM» de um horário da página, valor de
 * API, registo, comparação) continua de relógio e não passa por aqui. A cerca em
 * `spoken-time.test.ts` recusa construções de relógio novas fora desta casa.
 *
 * Mesmas formas que `spokenHour` / `spokenRange` do painel (`src/client/panel/format/hour.ts`).
 */
import { clinicMinuteOfDay } from './timezone'

/** 540 → «9h», 570 → «9h30», 10 → «0h10». Sem zero à esquerda; minutos só quando existem. */
export function spokenHour(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60)
  const m = minuteOfDay % 60
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`
}

/** «9h às 18h». */
export function spokenRange(startMinute: number, endMinute: number): string {
  return `${spokenHour(startMinute)} às ${spokenHour(endMinute)}`
}

/** «09:00» → «9h», «14:30» → «14h30»: uma hora que chega escrita de relógio (dado), dita numa frase. */
export function spokenClock(clock: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(clock.trim())
  if (!match) return clock
  return spokenHour(Number(match[1]) * 60 + Number(match[2]))
}

/** O instante no relógio da clínica, lido: «14h», «9h30». */
export function spokenTimeAt(timeZone: string, utcMs: number): string {
  return spokenHour(clinicMinuteOfDay(timeZone, utcMs))
}
