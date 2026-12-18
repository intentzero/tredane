/**
 * Horário da clínica, folgas e fechamentos (Proposto, ux-ui.md TEL-09).
 * Puro, sem React. O escopo `__clinic__` guarda o horário e os fechamentos
 * da clínica inteira nas mesmas tabelas de horários e bloqueios.
 */
import type { ClinicBlock, ClinicConfigSnapshot, ClinicDateHours, ClinicResource, ClinicWeeklyWindow } from '../../api'
import { civilMinuteToEpoch } from '../holds/holdFormat'
import { formatMinutes } from './format'
import { civilDateKey, zonedParts } from '../../format/dates'

export const CLINIC_SCOPE_ID = '__clinic__'

export type DayWindows = Array<{ startMinute: number; endMinute: number }>
/** Faixas por dia da semana (1 = segunda … 7 = domingo). */
export type WeekDraft = Record<number, DayWindows>

export function windowsOf(snap: Pick<ClinicConfigSnapshot, 'weeklyWindows'>, resourceId: string): ClinicWeeklyWindow[] {
  if (!snap.weeklyWindows) return []
  return snap.weeklyWindows.filter((w) => w.resourceId === resourceId)
}

/** DEC-369: datas com horário diferente de um recurso, por data (AAAA-MM-DD). */
export type DatedHours = ReadonlyMap<string, DayWindows>

export function datedOf(snap: Pick<ClinicConfigSnapshot, 'dateHours'>, resourceId: string): DatedHours {
  const out = new Map<string, DayWindows>()
  for (const w of snap.dateHours ?? ([] as ClinicDateHours[])) {
    if (w.resourceId !== resourceId) continue
    const list = out.get(w.civilDate) ?? []
    list.push({ startMinute: w.startMinute, endMinute: w.endMinute })
    out.set(w.civilDate, list)
  }
  for (const list of out.values()) list.sort((a, b) => a.startMinute - b.startMinute)
  return out
}

/** Dia da semana de uma data civil: 1 = segunda … 7 = domingo. */
export function weekdayOfIso(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return js === 0 ? 7 : js
}

/** Faixas de uma data: as da data com horário diferente, senão as do seu dia da semana. */
export function dayWindowsOn(week: WeekDraft, dated: DatedHours, iso: string): DayWindows {
  return dated.get(iso) ?? week[weekdayOfIso(iso)] ?? []
}

/**
 * DEC-369: de quem é o horário de um recurso. A profissional que segue o horário da clínica
 * (`hoursMode: 'clinic'`) herda o da clínica, também nas datas com horário diferente (a mesma
 * regra de `listEffectiveWeeklyWindows` e `effectiveWindowsOn` do servidor).
 */
/** O que a regra do expediente lê do snapshot da configuração. */
export type HoursSnapshot = Pick<ClinicConfigSnapshot, 'weeklyWindows' | 'dateHours' | 'blocks'> & {
  resources?: ReadonlyArray<Pick<ClinicResource, 'id' | 'kind' | 'hoursMode'>>
}

export function hoursScopeOf(snap: Pick<HoursSnapshot, 'resources'>, resourceId: string): string {
  const r = snap.resources?.find((x) => x.id === resourceId)
  return r?.kind === 'professional' && r.hoursMode === 'clinic' ? CLINIC_SCOPE_ID : resourceId
}

/** O expediente de um recurso numa data, como a Clínica › Horário o guarda. */
export type ResourceDay = {
  /** Faixas que sobram nessa data, já sem os bloqueios (folgas e fechamentos). */
  windows: DayWindows
  /** O recurso tem algum horário no cadastro (semana ou datas). */
  configured: boolean
  /**
   * A data foi mudada por exceção: tem horário diferente (DEC-369) ou um fechamento ou folga
   * tira-lhe tempo. Distingue «ninguém atende nesta data» de «neste dia da semana».
   */
  exception: boolean
}

/** Subtrai intervalos [a, b) de minutos do dia. */
function subtractMinutes(list: DayWindows, cuts: ReadonlyArray<{ startMinute: number; endMinute: number }>): DayWindows {
  let out = [...list]
  for (const c of cuts) {
    const next: DayWindows = []
    for (const w of out) {
      if (c.endMinute <= w.startMinute || c.startMinute >= w.endMinute) {
        next.push(w)
        continue
      }
      if (c.startMinute > w.startMinute) next.push({ startMinute: w.startMinute, endMinute: c.startMinute })
      if (c.endMinute < w.endMinute) next.push({ startMinute: c.endMinute, endMinute: w.endMinute })
    }
    out = next
  }
  return out
}

/**
 * O expediente de um recurso numa data (DEC-369), a regra única do painel: a semana do seu
 * escopo (o da clínica para quem a segue), substituída pela data com horário diferente se
 * houver, e menos os bloqueios do recurso e da clínica inteira (a mesma ordem de
 * `effectiveWindowsOn` do servidor). Usa `datedOf` e `dayWindowsOn`, como o «Aberta agora»
 * e a próxima abertura do resumo da Clínica; lê-a o dia vazio do Agendar.
 */
export function resourceWindowsOn(
  snap: HoursSnapshot,
  resourceId: string,
  iso: string,
  tz: string,
): ResourceDay {
  const scope = hoursScopeOf(snap, resourceId)
  const weekly = windowsOf(snap, scope)
  const dated = datedOf(snap, scope)
  const planned = dayWindowsOn(toWeekDraft(weekly), dated, iso)
  const dayStart = civilMinuteToEpoch(iso, 0, tz)
  const toMinute = (ms: number) => Math.round((ms - dayStart) / 60_000)
  const cuts = (snap.blocks ?? [])
    .filter((b) => b.resourceId === resourceId || b.resourceId === CLINIC_SCOPE_ID)
    .map((b) => ({ startMinute: toMinute(b.startsAt), endMinute: toMinute(b.endsAt) }))
    .filter((c) => c.endMinute > 0 && c.startMinute < 24 * 60)
  const windows = subtractMinutes(planned, cuts)
  const minutes = (l: DayWindows) => l.reduce((t, w) => t + w.endMinute - w.startMinute, 0)
  return {
    windows,
    configured: weekly.length > 0 || dated.size > 0,
    exception: dated.has(iso) || minutes(windows) < minutes(planned),
  }
}

const DATE_SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

/** «Sáb, 20/12» */
export function dateShortLabel(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${DATE_SHORT[weekdayOfIso(iso)]}, ${d}/${m}`
}

/** «abre 09:00–13:00», «abre 09:00–12:00 e 13:00–18:00». */
export function describeDateHours(list: DayWindows): string {
  return `abre ${list.map((w) => `${formatMinutes(w.startMinute)}–${formatMinutes(w.endMinute)}`).join(' e ')}`
}

export function blocksOf(snap: ClinicConfigSnapshot, resourceId: string): ClinicBlock[] {
  return snap.blocks.filter((b) => b.resourceId === resourceId)
}

export function toWeekDraft(windows: ClinicWeeklyWindow[]): WeekDraft {
  const out: WeekDraft = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] }
  for (const w of windows) out[w.dayOfWeek]?.push({ startMinute: w.startMinute, endMinute: w.endMinute })
  for (const d of Object.keys(out)) out[Number(d)]!.sort((a, b) => a.startMinute - b.startMinute)
  return out
}

export function fromWeekDraft(draft: WeekDraft): Array<{ dayOfWeek: number; startMinute: number; endMinute: number }> {
  const out: Array<{ dayOfWeek: number; startMinute: number; endMinute: number }> = []
  for (let d = 1; d <= 7; d++) for (const w of draft[d] ?? []) out.push({ dayOfWeek: d, ...w })
  return out
}

const SHORT = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']

function dayKey(list: DayWindows): string {
  return list.map((w) => `${w.startMinute}-${w.endMinute}`).join('+')
}

/** «Seg–sex 08:00–18:00 · sáb 08:00–13:00»; «Sem horário» quando vazio. */
export function describeWeek(draft: WeekDraft): string {
  const parts: string[] = []
  let d = 1
  while (d <= 7) {
    const list = draft[d] ?? []
    if (list.length === 0) {
      d += 1
      continue
    }
    let end = d
    while (end + 1 <= 7 && dayKey(draft[end + 1] ?? []) === dayKey(list)) end += 1
    const label = end === d ? SHORT[d]! : `${SHORT[d]}–${SHORT[end]}`
    parts.push(`${label} ${list.map((w) => `${formatMinutes(w.startMinute)}–${formatMinutes(w.endMinute)}`).join(' e ')}`)
    d = end + 1
  }
  if (parts.length === 0) return 'Sem horário'
  const first = parts[0]!
  parts[0] = first.charAt(0).toUpperCase() + first.slice(1)
  return parts.join(' · ')
}

export function civilOf(ms: number, tz: string): string {
  return civilDateKey(ms, tz)
}

function dm(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${Number(d)}/${Number(m)}`
}

/** «15/11» para um dia; «10/11 – 20/11» para período; fim exclusivo à meia-noite não conta. */
export function formatPeriod(startsAt: number, endsAt: number, tz: string): string {
  const a = civilOf(startsAt, tz)
  const b = civilOf(endsAt - 1, tz)
  return a === b ? dm(a) : `${dm(a)} – ${dm(b)}`
}

export function countDays(startsAt: number, endsAt: number, tz: string): number {
  const a = civilOf(startsAt, tz)
  const b = civilOf(endsAt - 1, tz)
  const [ya, ma, da] = a.split('-').map(Number)
  const [yb, mb, db] = b.split('-').map(Number)
  return Math.round((Date.UTC(yb!, mb! - 1, db!) - Date.UTC(ya!, ma! - 1, da!)) / 86_400_000) + 1
}

/** Início e fim (epoch) de «de … até» no fuso da clínica; dia inteiro ou faixa de horas no primeiro/último dia. */
export function blockRange(
  fromDate: string,
  toDate: string,
  allDay: boolean,
  startMinute: number,
  endMinute: number,
  tz: string,
): { startsAt: number; endsAt: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return null
  if (toDate < fromDate) return null
  if (allDay) {
    return { startsAt: civilMinuteToEpoch(fromDate, 0, tz), endsAt: civilMinuteToEpoch(toDate, 24 * 60, tz) }
  }
  if (endMinute <= startMinute) return null
  return { startsAt: civilMinuteToEpoch(fromDate, startMinute, tz), endsAt: civilMinuteToEpoch(toDate, endMinute, tz) }
}

/**
 * Cores das pessoas na grade e nas folgas (Confirmado, Paulo, 29/10/2026, #223): azul, laranja e
 * verde; vermelho fica só para fechamento e perigo, e o roxo é a cor da IA. Da 4.ª pessoa em
 * diante (Confirmado, Paulo, 29/10/2026, #223): cinza neutro (`text.muted`) com as iniciais no
 * ponto; o nome continua sempre ao lado, então a cor nunca é o único sinal.
 */
export const PERSON_COLORS = ['#2563A8', '#C2410C', '#2F7D4F'] as const
export const OTHER_PERSON_COLOR = '#566160'
export const personColor = (index: number): string => PERSON_COLORS[index] ?? OTHER_PERSON_COLOR
/** Iniciais no ponto das pessoas sem cor própria (4.ª em diante); `undefined` para as demais. */
export const personMark = (index: number, name: string): string | undefined =>
  index < PERSON_COLORS.length
    ? undefined
    : name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]!.toUpperCase())
        .join('')

/**
 * «Quem fica fora»: «Clínica inteira» é exclusiva. Marcá-la desmarca as pessoas; marcar uma
 * pessoa depois dela desmarca a clínica.
 */
export function normalizeScopes(prev: string[], next: string[]): string[] {
  if (next.includes(CLINIC_SCOPE_ID) && !prev.includes(CLINIC_SCOPE_ID)) return [CLINIC_SCOPE_ID]
  return next.filter((id) => id !== CLINIC_SCOPE_ID)
}

/** Faixas de um dia válidas: fim depois do início e sem sobreposição (ordenadas por início). */
export function validateDay(list: DayWindows): string | null {
  const sorted = [...list].sort((a, b) => a.startMinute - b.startMinute)
  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i]!
    if (w.endMinute <= w.startMinute) return 'O fim da faixa precisa ser depois do início.'
    const next = sorted[i + 1]
    if (next && next.startMinute < w.endMinute) return 'As faixas do dia não podem se sobrepor.'
  }
  return null
}

/** Dias (1 = segunda … 7 = domingo) cujas faixas diferem entre dois rascunhos. */
export function changedDays(a: WeekDraft, b: WeekDraft): number[] {
  return [1, 2, 3, 4, 5, 6, 7].filter((d) => dayKey(a[d] ?? []) !== dayKey(b[d] ?? []))
}

/** Dia da semana (1 = segunda … 7 = domingo) e minuto do dia em `tz`. */
export function civilClock(ms: number, tz: string): { day: number; minute: number } {
  const p = zonedParts(ms, tz)
  return { day: p.weekday === 0 ? 7 : p.weekday, minute: p.hour * 60 + p.minute }
}

/**
 * Se a clínica está aberta agora: expediente da semana, menos bloqueios
 * da clínica inteira (`__clinic__` / Folgas e fechamentos) que cobrem `ms`.
 */
export function openNow(
  week: WeekDraft,
  ms: number,
  tz: string,
  clinicBlocks: ReadonlyArray<{ startsAt: number; endsAt: number }> = [],
  dated: DatedHours = new Map(),
): { open: boolean; closesAt?: number } {
  if (clinicBlocks.some((b) => b.startsAt <= ms && ms < b.endsAt)) {
    return { open: false }
  }
  const { minute } = civilClock(ms, tz)
  const w = dayWindowsOn(week, dated, civilOf(ms, tz)).find(
    (x) => minute >= x.startMinute && minute < x.endMinute,
  )
  return w ? { open: true, closesAt: w.endMinute } : { open: false }
}

/**
 * Um dia como a responsável o pensa (DEC-360): abre, fecha e, se houver, uma pausa. É a mesma
 * lista de faixas do servidor dita de outra forma: sem pausa, uma faixa; com pausa, duas.
 */
export type DayShape = {
  open: boolean
  start: number
  end: number
  pause: { start: number; end: number } | null
}

export const DEFAULT_SHAPE: DayShape = { open: true, start: 9 * 60, end: 18 * 60, pause: null }
export const DEFAULT_PAUSE = { start: 12 * 60, end: 13 * 60 }

/**
 * Faixas → forma. Mais de duas faixas (dados antigos) viram abre, fecha e a primeira pausa;
 * `lossy` diz que, ao salvar, o dia perde as outras pausas.
 */
export function toShape(list: DayWindows): DayShape & { lossy: boolean } {
  if (list.length === 0) return { ...DEFAULT_SHAPE, open: false, lossy: false }
  const sorted = [...list].sort((a, b) => a.startMinute - b.startMinute)
  const first = sorted[0]!
  const last = sorted[sorted.length - 1]!
  const second = sorted[1]
  return {
    open: true,
    start: first.startMinute,
    end: last.endMinute,
    pause: second ? { start: first.endMinute, end: second.startMinute } : null,
    lossy: sorted.length > 2,
  }
}

/** Forma → faixas. Fechado é a lista vazia. */
export function fromShape(shape: DayShape): DayWindows {
  if (!shape.open) return []
  if (!shape.pause) return [{ startMinute: shape.start, endMinute: shape.end }]
  return [
    { startMinute: shape.start, endMinute: shape.pause.start },
    { startMinute: shape.pause.end, endMinute: shape.end },
  ]
}

/** O que impede salvar a forma, em palavras da responsável; `null` se pode salvar. */
export function validateShape(shape: DayShape): string | null {
  if (!shape.open) return null
  if (shape.end <= shape.start) return 'A hora de fechar precisa ser depois da de abrir.'
  const p = shape.pause
  if (!p) return null
  if (p.end <= p.start) return 'A pausa precisa terminar depois de começar.'
  if (p.start <= shape.start || p.end >= shape.end) return 'A pausa precisa ficar entre a abertura e o fecho.'
  return null
}

/** Semana com a mesma forma nos dias marcados e fechada nos outros. */
export function weekFromShape(days: number[], shape: DayShape): WeekDraft {
  const out: WeekDraft = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] }
  for (const d of days) out[d] = fromShape({ ...shape, open: true })
  return out
}

/** «09:00–12:00 · 13:00–18:00», ou «Fechada». */
export function describeDay(list: DayWindows): string {
  if (list.length === 0) return 'Fechada'
  return list.map((w) => `${formatMinutes(w.startMinute)}–${formatMinutes(w.endMinute)}`).join(' · ')
}
