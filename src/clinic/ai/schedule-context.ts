/**
 * Contexto de agenda/clínica para o rascunho da IA (aprovado por Paulo, 27/10/2026).
 * Leitura pura: consulta horários livres reais; nunca cria compromisso nem reserva.
 */
import type { Clock } from '../../db/clock'
import type {
  AiAgendaFacts,
  AiClinicContext,
  AiFreeSlotDay,
  AiUpcomingAppointment,
} from '../../ai/types'
import { listServices } from '../config/services'
import { ensureClinicSettings } from '../config/settings'
import { effectiveSignalPolicyParts, getPixSignalSettings, signalPolicyInForce } from '../pix/signal-settings'
import type { ClinicDb } from '../store'
import { spokenRange, spokenTimeAt } from '../scheduling/spoken-time'
import { clinicCivilDateFromUtc, clinicMinuteOfDay } from '../scheduling/timezone'
import { queryAvailability } from '../scheduling/query'
import { clinicClosureLinesForAi, clinicWideClosureOnCivilDay, loadClinicOpening, type ClinicOpening } from './opening-source'
import { addCivilDays } from './slot-offer'

export const AI_FREE_SLOT_DAYS = 7
export const AI_FREE_SLOT_MAX_SERVICES = 3
export const AI_FREE_SLOT_MAX_PER_DAY = 12
/** Espaçamento mínimo entre horários listados (min), para não inundar o contexto. */
export const AI_FREE_SLOT_SPACING_MIN = 30

const WEEKDAYS = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']

function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/** «HH:MM» dos horários livres: dado do validador local (DEC-118), nunca texto ao contato. */
function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

/**
 * Faixas do expediente sem unir o almoço, com a hora lida (DEC-379 (e)): «segunda: 9h às 12h e
 * 13h às 18h». Estas linhas vão ao contato (resposta do expediente) e ao modelo (facto do expediente).
 * Sobreposição no mesmo dia junta-se; um vão no meio permanece.
 */
export function formatOpeningHours(
  windows: readonly { dayOfWeek: number; startMinute: number; endMinute: number }[],
): string[] {
  const byDow = new Map<number, { start: number; end: number }[]>()
  for (const w of windows) {
    const list = byDow.get(w.dayOfWeek) ?? []
    list.push({ start: w.startMinute, end: w.endMinute })
    byDow.set(w.dayOfWeek, list)
  }
  const lines: string[] = []
  for (let dow = 1; dow <= 7; dow++) {
    const name = WEEKDAYS[dow]!
    const raw = byDow.get(dow)
    if (!raw || raw.length === 0) {
      lines.push(`${name}: fechado`)
      continue
    }
    const sorted = [...raw].sort((a, b) => a.start - b.start || a.end - b.end)
    const merged: { start: number; end: number }[] = []
    for (const span of sorted) {
      const last = merged[merged.length - 1]
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
      else merged.push({ start: span.start, end: span.end })
    }
    lines.push(`${name}: ${merged.map((h) => spokenRange(h.start, h.end)).join(' e ')}`)
  }
  return lines
}

/** Horas de uma data («9h às 12h e 13h às 18h» ou «fechado»), pelas janelas dessa data. */
export function formatOpeningHoursOn(
  windows: readonly { startMinute: number; endMinute: number }[],
): string {
  const line = formatOpeningHours(windows.map((w) => ({ ...w, dayOfWeek: 1 })))[0]!
  return line.slice(line.indexOf(':') + 1).trim()
}

/** As horas de `formatOpeningHoursOn` dentro de uma frase: «das 9h às 12h e das 13h às 18h». */
export function openingHoursInSentence(hours: string): string {
  return `das ${hours.split(' e ').join(' e das ')}`
}

/** Data dos próximos dias com horas diferentes das da sua semana (DEC-369 (c)). */
export type SpecialHoursDay = { date: string; hours: string }

/**
 * Datas de `today` a `today + days - 1` cujas horas (união das profissionais) diferem das do seu
 * dia da semana. Dias fechados pela clínica ficam de fora: esses são fechamentos.
 */
export function upcomingSpecialHours(
  opening: ClinicOpening,
  today: string,
  isClosed: (date: string) => boolean,
  days = 7,
): SpecialHoursDay[] {
  const weekly = formatOpeningHours(opening.weekly)
  const out: SpecialHoursDay[] = []
  for (let i = 0; i < days; i++) {
    const date = addCivilDays(today, i)
    const usual = weekly[weekdayOf(date) - 1] ?? ''
    const hours = formatOpeningHoursOn(opening.onDate(date))
    if (hours === usual.slice(usual.indexOf(':') + 1).trim()) continue
    if (isClosed(date)) continue
    out.push({ date, hours })
  }
  return out
}

/** «sábado, 20/12» */
export function specialDayLabel(date: string): string {
  const [, m, d] = date.split('-')
  return `${WEEKDAYS[weekdayOf(date)]}, ${d}/${m}`
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return dt.toISOString().slice(0, 10)
}

function dayLabel(date: string, offset: number, dow: number): string {
  const [, m, d] = date.split('-')
  const rel = offset === 0 ? 'hoje, ' : offset === 1 ? 'amanhã, ' : ''
  return `${rel}${WEEKDAYS[dow]}-feira ${d}/${m}`.replace('sábado-feira', 'sábado').replace('domingo-feira', 'domingo')
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = domingo
  return js === 0 ? 7 : js
}

/** Escolhe serviços citados nas mensagens; senão, os primeiros activos.
 * Com `serviceIdInPlay` (#411), restringe ao serviço do funil. */
export function pickServicesForSlots(
  services: Array<{ id: string; name: string }>,
  recentTexts: string[],
  serviceIdInPlay?: string | null,
): Array<{ id: string; name: string }> {
  if (serviceIdInPlay) {
    const hit = services.find((s) => s.id === serviceIdInPlay)
    if (hit) return [hit]
  }
  const hay = norm(recentTexts.join(' \n '))
  // Pontua por palavras do nome citadas (ex.: «depilação masculina» > «depilação feminina»).
  const mentioned = services
    .map((s, i) => {
      const words = norm(s.name).split(/[^a-z0-9]+/).filter((w) => w.length >= 4)
      const hits = words.filter((w) => hay.includes(w)).length
      return { s, i, score: words.length ? hits / words.length : 0 }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.s)
  const list = mentioned.length > 0 ? mentioned : services
  return list.slice(0, AI_FREE_SLOT_MAX_SERVICES)
}

function thin(mins: number[]): number[] {
  const out: number[] = []
  for (const m of [...new Set(mins)].sort((a, b) => a - b)) {
    if (out.length === 0 || m - out[out.length - 1]! >= AI_FREE_SLOT_SPACING_MIN) out.push(m)
    if (out.length >= AI_FREE_SLOT_MAX_PER_DAY) break
  }
  return out
}

export async function buildClinicAiContext(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  opts: {
    clinicName?: string | null
    contactId: string
    recentTexts: string[]
    /**
     * `full` (defeito): freeSlots via queryAvailability × dias (pesado).
     * `hours`: só expediente / agora / políticas — para snapshot redact DEC-188
     * (Lab: freeSlots no DO matava CPU em ca03).
     */
    agendaMode?: 'full' | 'hours'
    /** #411: reusa settings/catálogo e restringe horários ao serviço em jogo. */
    turn?: {
      settings: import('../config/types').ClinicSettingsRow
      catalog: { services: import('../config/types').ServiceRow[]; resources: import('../config/types').ResourceRow[] }
      serviceIdInPlay: string | null
    }
  },
): Promise<{ clinic: AiClinicContext; agendaFacts: AiAgendaFacts }> {
  const settings = opts.turn?.settings ?? ensureClinicSettings(db, tenantId, clock)
  const tz = settings.timezone || 'America/Sao_Paulo'
  const now = clock.nowMs()
  const today = clinicCivilDateFromUtc(tz, now)
  const agendaMode = opts.agendaMode ?? 'full'

  // «sexta-feira, 19/12/2026, 14h05»: o facto «agora» também pode ir à cliente (DEC-379 (e)).
  const nowDay = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(now))
  const nowLabel = `${nowDay}, ${spokenTimeAt(tz, now)}`

  // Horário de funcionamento = união das janelas semanais dos profissionais
  // (salas/equipamentos não têm expediente — decisão 28/10/2026), mais
  // fechamentos da clínica inteira — a mesma fonte do handoff e do FAQ.
  const opening = loadClinicOpening(db, tenantId, clock)
  const openingHours = formatOpeningHours(opening.weekly)
  const closureLines = clinicClosureLinesForAi(db, tenantId, today, tz, opening)
  const specialLines = upcomingSpecialHours(opening, today, (date) =>
    clinicWideClosureOnCivilDay(db, tenantId, date, tz, opening).closed,
  ).map((s) => `Horário especial ${specialDayLabel(s.date)}: ${s.hours}`)

  const freeSlots: AiFreeSlotDay[] = []
  if (agendaMode === 'full') {
    const active = opts.turn?.catalog.services ?? listServices(db, tenantId).filter((s) => s.active)
    const chosen = pickServicesForSlots(active, opts.recentTexts, opts.turn?.serviceIdInPlay)
    for (const svc of chosen) {
      for (let i = 0; i < AI_FREE_SLOT_DAYS; i++) {
        const date = addDays(today, i)
        let times: string[] = []
        try {
          const r = queryAvailability(db, tenantId, { serviceId: svc.id, date }, clock)
          if (!r.schedulingAllowed) continue
          const mins = r.slots
            .filter((s) => s.startsAt > now)
            .map((s) => clinicMinuteOfDay(tz, s.startsAt))
          times = thin(mins).map(hhmm)
        } catch {
          // Serviço sem recurso utilizável etc.: sem horários para ele.
          continue
        }
        if (times.length === 0) continue
        freeSlots.push({
          serviceName: svc.name,
          date,
          dayLabel: dayLabel(date, i, weekdayOf(date)),
          times,
        })
      }
    }
  }

  const appts = db.all<{ starts_at: number; service_name: string | null }>(
    `SELECT a.starts_at AS starts_at, s.name AS service_name
     FROM appointments a
     LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
     WHERE a.tenant_id = ? AND a.contact_id = ? AND a.status = 'confirmed' AND a.starts_at > ?
     ORDER BY a.starts_at LIMIT 5`,
    tenantId,
    opts.contactId,
    now,
  )
  const upcomingAppointments: AiUpcomingAppointment[] = appts.map((a) => {
    const date = clinicCivilDateFromUtc(tz, a.starts_at)
    const [, m, d] = date.split('-')
    return {
      serviceName: a.service_name ?? 'Atendimento',
      when: `${WEEKDAYS[weekdayOf(date)]} ${d}/${m} às ${spokenTimeAt(tz, a.starts_at)}`,
    }
  })

  // DEC-118: freeSlots/upcoming ficam só em agendaFacts (validador local), nunca no payload ao modelo.
  return {
    clinic: {
      name: opts.clinicName?.trim() || null,
      googleBusinessUrl: settings.googleBusinessUrl || null,
      timezone: tz,
      nowLabel,
      today,
      openingHours: opening.weekly.length > 0 ? [...openingHours, ...specialLines, ...closureLines] : [],
      reschedulePolicy: settings.reschedulePolicy || null,
      // DEC-180/210: o texto do sinal só com o sinal ligado — a mesma regra da resposta
      // «Remarcar e cancelar» (`signalPolicyInForce`).
      cancellationPolicy: signalPolicyInForce(db, tenantId, clock) || null,
      signalPolicy: effectiveSignalPolicyParts(db, tenantId, clock),
      signalEnabled: getPixSignalSettings(db, tenantId, clock).enabled,
    },
    agendaFacts: { freeSlots, upcomingAppointments },
  }
}
