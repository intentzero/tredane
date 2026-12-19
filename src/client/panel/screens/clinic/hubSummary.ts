/**
 * Valores do início da Clínica (DEC-275(b) e (c)): o que cada área tem hoje, lido do
 * snapshot já carregado, sem pedido novo ao servidor. Puro, sem React.
 */
import type { ClinicConfigSnapshot } from '../../api'
import { civilMinuteToEpoch } from '../holds/holdFormat'
import {
  CLINIC_SCOPE_ID,
  civilOf,
  datedOf,
  dayWindowsOn,
  openNow,
  weekdayOfIso,
  type DatedHours,
  toWeekDraft,
  windowsOf,
  type DayWindows,
  type WeekDraft,
} from './clinicHours'
import { formatPriceCents } from './format'
import { serviceRow } from './resourceRows'
import { spokenHour } from '../../format/hour'

const SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const WEEKDAY = ['', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.']

export type WeekRow = { label: string; windows: DayWindows }

function dayKey(list: DayWindows): string {
  return list.map((w) => `${w.startMinute}-${w.endMinute}`).join('+')
}

/** Dias seguidos com o mesmo horário numa linha: «Seg–Sex», «Sáb», «Dom» (fechado = sem faixas). */
export function weekRows(week: WeekDraft): WeekRow[] {
  const rows: WeekRow[] = []
  let d = 1
  while (d <= 7) {
    const list = week[d] ?? []
    let end = d
    while (end + 1 <= 7 && dayKey(week[end + 1] ?? []) === dayKey(list)) end += 1
    rows.push({
      label: end === d ? SHORT[d]! : `${SHORT[d]}–${SHORT[end]}`,
      windows: list,
    })
    d = end + 1
  }
  return rows
}

/** Régua das faixas, em horas inteiras: do início mais cedo ao fim mais tarde, com pelo menos 8 h. */
export function hourRange(week: WeekDraft): { start: number; end: number } {
  const all = Object.values(week).flat()
  if (all.length === 0) return { start: 7 * 60, end: 19 * 60 }
  let start = Math.floor(Math.min(...all.map((w) => w.startMinute)) / 60) * 60
  let end = Math.ceil(Math.max(...all.map((w) => w.endMinute)) / 60) * 60
  while (end - start < 8 * 60) {
    if (start > 0) start -= 60
    if (end - start < 8 * 60 && end < 24 * 60) end += 60
    if (start === 0 && end === 24 * 60) break
  }
  // A régua marca de 3 em 3 horas: o intervalo fecha num múltiplo de 3 h.
  while ((end - start) % 180 !== 0 && end < 24 * 60) end += 60
  return { start, end }
}

export function weekHours(week: WeekDraft): number {
  return Object.values(week)
    .flat()
    .reduce((t, w) => t + (w.endMinute - w.startMinute) / 60, 0)
}

/**
 * Próxima abertura da clínica depois de `ms`, nos próximos 8 dias, saltando as faixas que um
 * fechamento da clínica cobre. `null` sem horário.
 */
export function nextOpening(
  week: WeekDraft,
  ms: number,
  tz: string,
  clinicBlocks: ReadonlyArray<{ startsAt: number; endsAt: number }> = [],
  dated: DatedHours = new Map(),
): { day: number; minute: number; startsAt: number } | null {
  const today = civilOf(ms, tz)
  const [y, m, d] = today.split('-').map(Number)
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(Date.UTC(y!, m! - 1, d! + offset))
    const iso = date.toISOString().slice(0, 10)
    const wd = weekdayOfIso(iso)
    for (const w of dayWindowsOn(week, dated, iso)) {
      const startsAt = civilMinuteToEpoch(iso, w.startMinute, tz)
      if (startsAt <= ms) continue
      if (clinicBlocks.some((b) => b.startsAt <= startsAt && startsAt < b.endsAt)) continue
      return { day: wd, minute: w.startMinute, startsAt }
    }
  }
  return null
}

/** «Aberta agora · fecha às 18:00», «Fechada agora · abre seg., 09:00» ou «Sem horário da clínica». */
export function openLine(snap: ClinicConfigSnapshot, ms: number): string {
  const week = toWeekDraft(windowsOf(snap, CLINIC_SCOPE_ID))
  if (weekHours(week) === 0) return 'Sem horário da clínica'
  const tz = snap.settings?.timezone ?? snap.readiness.timezone
  const blocks = (snap.blocks ?? []).filter((b) => b.resourceId === CLINIC_SCOPE_ID)
  const dated = datedOf(snap, CLINIC_SCOPE_ID)
  const now = openNow(week, ms, tz, blocks, dated)
  if (now.open && now.closesAt != null)
    return `Aberta agora · fecha às ${spokenHour(now.closesAt)}`
  const next = nextOpening(week, ms, tz, blocks, dated)
  if (!next) return 'Fechada agora'
  const sameDay = civilOf(next.startsAt, tz) === civilOf(ms, tz)
  return `Fechada agora · abre ${sameDay ? 'hoje' : WEEKDAY[next.day]}, ${spokenHour(next.minute)}`
}

/** Menor e maior preço dos serviços ativos, contando as opções ativas; `null` sem preço. */
export function priceRangeLabel(snap: ClinicConfigSnapshot): string | null {
  const prices: number[] = []
  for (const s of snap.services ?? []) {
    if (!s.active) continue
    const zones = (s.zones ?? []).filter((z) => z.active && z.priceCents != null)
    if (zones.length > 0) prices.push(...zones.map((z) => z.priceCents as number))
    else if (s.priceCents != null) prices.push(s.priceCents)
  }
  if (prices.length === 0) return null
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  return min === max
    ? formatPriceCents(min)
    : `De ${formatPriceCents(min)} a ${formatPriceCents(max)}`
}

/** Serviços ativos sem profissional ativa (a mesma regra do selo «Sem profissional»). */
export function servicesWithoutProfessional(
  snap: ClinicConfigSnapshot,
): Array<{ id: string; name: string }> {
  return (snap.services ?? [])
    .filter((s) => s.active && serviceRow(snap, s).warning !== null)
    .map((s) => ({ id: s.id, name: s.name }))
}

/** «A», «A e B», «A, B e C». */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}
