/**
 * Datas civis e rótulos de dia e hora em português, usados pela página web da
 * cliente e pelo quadro da conversa. A oferta de horários no chat (#413,
 * `offerNearestSlots`) saiu com a DEC-202: o chat não marca.
 */
import { spokenClock } from '../scheduling/spoken-time'

const WEEKDAY_LABEL = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']

export function addCivilDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function weekdayOfCivil(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return js === 0 ? 7 : js
}

/**
 * Rótulo de dia civil à cliente (relógio da clínica).
 * Paulo 09/11/2026: «hoje» / «amanhã» quando o dia ofertado é o civil atual
 * ou o seguinte; a partir de depois de amanhã mantém «segunda 09/11».
 * Lista Horários same-day: só HH:MM (Paulo 13/11/2026); multi-dia: weekday+DD/MM+hora.
 */
export function dayTextPt(date: string, today?: string | null): string {
  if (today) {
    if (date === today) return 'hoje'
    if (date === addCivilDays(today, 1)) return 'amanhã'
  }
  const [, m, d] = date.split('-')
  return `${WEEKDAY_LABEL[weekdayOfCivil(date)]} ${d}/${m}`
}

/** Limite Meta do título da linha da lista (DEC-134 A / Cloud API). */
const SLOT_LIST_ROW_TITLE_MAX = 24

/** True when every offered slot shares the same civil YYYY-MM-DD. */
export function slotOfferSameCivilDay(slots: Array<{ date: string }>): boolean {
  if (slots.length === 0) return false
  const day = slots[0]!.date
  return slots.every((s) => s.date === day)
}

/**
 * Linha da lista Horários (DEC-138 / #507; Paulo 13/11/2026):
 * - same-day (`timeOnly`): só a hora lida («17h») — o dia já vai no corpo («disponíveis para terça 17/11»).
 * - multi-dia: `terça 03/11 17h` no relógio da clínica, sem fuso IANA e sem mês-dia (DEC-379 (e)).
 * `time` chega «HH:MM» (dado, a chave da opção); o rótulo diz a hora lida.
 * Título ≤24 (DEC-134 A); descrição só quando o título corta — o cliente
 * WhatsApp ecoa título e descrição no bubble da resposta; se forem iguais,
 * a cliente vê a linha duplicada.
 */
export function slotListRowCopy(
  date: string,
  time: string,
  opts?: { timeOnly?: boolean },
): { title: string; description: string } {
  const spoken = spokenClock(time)
  if (opts?.timeOnly) {
    return { title: spoken, description: '' }
  }
  const wd = weekdayOfCivil(date)
  const [, month, day] = date.split('-')
  const long = WEEKDAY_LABEL[wd] ?? ''
  const full = `${long} ${day}/${month} ${spoken}`.trim()
  if (full.length <= SLOT_LIST_ROW_TITLE_MAX) {
    return { title: full, description: '' }
  }
  return {
    title: `${full.slice(0, Math.max(1, SLOT_LIST_ROW_TITLE_MAX - 1)).trimEnd()}…`,
    description: full,
  }
}

/** «HH:MM» no relógio da clínica: chave dos horários da página e comparações (dado, não frase). */
export function localHHMM(tz: string, ms: number): string {
  const raw = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms))
  const match = raw.match(/(\d{1,2})\D(\d{2})/)
  if (!match) return raw
  return `${match[1]!.padStart(2, '0')}:${match[2]}`
}

