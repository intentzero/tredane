/**
 * «Quando prefere?» na página da cliente (DEC-227, Proposto).
 *
 * Em vez da grade do dia, devolve até 3 horas sugeridas pelo servidor para a conveniência
 * pedida e uma fila curada do dia (`rail`: poucas horas por período, afastadas entre si). A
 * agenda completa nunca sai daqui: uma clínica com poucas marcações não parece vazia. A pergunta
 * pontual «Outra hora?» (`askTime`) responde só sobre essa hora. Usa o mesmo motor da agenda
 * (`queryAvailability`, grade de 15 min); a escolha é do `pickSlots`: marcações confirmadas
 * atraem as seguintes e a hora pedida sai primeiro. Nada aqui marca.
 */
import type { Clock } from '../db/clock'
import { addCivilDays, localHHMM } from '../clinic/ai/slot-offer'
import { clinicDayBounds, zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { prepareAvailabilityShared, queryAvailability, type AvailabilityShared } from '../clinic/scheduling/query'
import { listDayAttractors } from '../clinic/scheduling/attractors'
import { PICK_PAGE_SIZE, pickSlots, type PickCandidate } from '../clinic/scheduling/pick-slots'
import type { ClinicDb } from '../clinic/store'
import { emptyDaysForRange } from './empty-day-reason'
import { readRrLastProfessional } from './round-robin'
import { getService } from '../clinic/config/services'
import {
  CLIENT_WEB_HORIZON_DAYS,
  clampDateRange,
  readClientWebCatalog,
  visitDurationMinutes,
  type ClientWebSlot,
} from './booking'
import { isSignalRequired } from '../clinic/pix/booking-signal'
import { listOwnDayVisits, nextToOwnVisit, overlapsOwnVisit, type NextTo, type NextToHit } from './own-visits'
import { bookingLeadForService } from '../clinic/pix/signal-deadline'

export type ClientWebDayPart = 'manha' | 'tarde' | 'noite'
export type ClientWebWhen =
  | 'agora'
  | 'hoje_manha'
  | 'hoje_tarde'
  | 'amanha'
  | 'amanha_manha'
  | 'amanha_tarde'
  | { date: string; dayPart?: ClientWebDayPart | null }

/** Janela de «Agora»: do instante actual até daqui a 2 h (DEC-227). */
export const NOW_WINDOW_MINUTES = 120

const PART_HOURS: Record<ClientWebDayPart, [number, number]> = {
  manha: [0, 12],
  tarde: [12, 18],
  noite: [18, 24],
}

/** Fila curada (DEC-227, revisão 24/11/2026): no máximo `RAIL_PER_PART` horas por período. */
export const RAIL_PER_PART = 4
/** Afastamento mínimo entre horas da fila, para a fila não parecer uma grade. */
export const RAIL_MIN_GAP_MINUTES = 45

/** Hora sugerida; `nextTo` quando fica colada a uma visita da própria cliente (DEC-334 (B)). */
export type ClientWebPickSlot = ClientWebSlot & { nextTo?: NextTo }

export type ClientWebPickResult =
  | {
      ok: true
      /** Dia civil pedido. */
      date: string
      slots: ClientWebPickSlot[]
      /** Fila curada do dia (inclui as sugeridas), em ordem de hora. Nunca é a lista completa. */
      rail: ClientWebSlot[]
      /** Só com `askTime`: a hora pedida se livre, senão a mais próxima do dia; null se o dia não tem vaga. */
      ask: { slot: ClientWebSlot; exact: boolean } | null
      /** Só quando a antecedência mínima cortou a primeira hora: «O mais cedo possível é às HH:MM.» */
      earliestPossible: string | null
      /** Sem horas na conveniência: porquê. */
      emptyReason: 'closed' | 'ended' | 'full' | 'past' | null
      /** Sem horas na conveniência: a primeira vaga depois dela, dentro do horizonte. */
      nextAvailable: ClientWebSlot | null
    }
  | { ok: false; error: 'range_invalid' | 'professional_invalid' | 'service_unavailable' | 'variants_invalid' }

export type PickContext = {
  serviceId: string
  durationMinutes: number
  /** Profissionais que podem atender, na ordem do catálogo (anel do rodízio). */
  professionalIds: string[]
  /** Preferência da cliente; null = Sem preferência. */
  preferredId: string | null
  /** Remarcar: a própria marcação não ocupa a vaga e a hora actual não é oferecida. */
  excludeAppointmentId?: string | null
  excludeStartsAt?: number | null
  timezone: string
  today: string
  /** DEC-287: a marcação leva sinal para esta cliente; omitido, vale o espelho do serviço. */
  signalRequired?: boolean
  /**
   * DEC-334 (B): a cliente da sessão. As visitas dela no dia tiram as horas que se sobrepõem e põem
   * primeiro as coladas. Omitido (testes, laboratório), nada muda.
   */
  contactId?: string | null
}

export type PickRequest = {
  when: ClientWebWhen
  /** `HH:MM` pedida pela cliente (chat ou calendário). */
  requestedTime?: string | null
  /** «Outra hora?»: `HH:MM` perguntada pela cliente; a resposta é só essa hora ou a mais próxima. */
  askTime?: string | null
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

function civilParts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return [y, m, d]
}

function dayHourMs(tz: string, date: string, hour: number): number {
  if (hour >= 24) return dayHourMs(tz, addCivilDays(date, 1), 0)
  const [y, m, d] = civilParts(date)
  return zonedCivilToUtc(tz, y, m, d, hour, 0)
}

/** Converte a conveniência num dia civil e numa janela [de, até) em ms UTC. */
export function resolveWhen(
  when: ClientWebWhen,
  ctx: { timezone: string; today: string },
  nowMs: number,
): { date: string; fromMs: number; toMs: number } {
  const { timezone: tz, today } = ctx
  const part = (date: string, p: ClientWebDayPart) => ({
    date,
    fromMs: dayHourMs(tz, date, PART_HOURS[p][0]),
    toMs: dayHourMs(tz, date, PART_HOURS[p][1]),
  })
  if (when === 'agora') {
    return { date: today, fromMs: nowMs, toMs: Math.min(nowMs + NOW_WINDOW_MINUTES * 60_000, dayHourMs(tz, today, 24)) }
  }
  if (when === 'hoje_manha') return part(today, 'manha')
  if (when === 'hoje_tarde') return part(today, 'tarde')
  if (when === 'amanha_manha' || when === 'amanha_tarde') {
    return part(addCivilDays(today, 1), when === 'amanha_manha' ? 'manha' : 'tarde')
  }
  if (when === 'amanha') {
    const date = addCivilDays(today, 1)
    return { date, fromMs: dayHourMs(tz, date, 0), toMs: dayHourMs(tz, date, 24) }
  }
  if (when.dayPart) return part(when.date, when.dayPart)
  return { date: when.date, fromMs: dayHourMs(tz, when.date, 0), toMs: dayHourMs(tz, when.date, 24) }
}

/**
 * Horas livres de um dia, com as profissionais livres em cada início. Uma consulta por
 * profissional (o motor devolve só a primeira livre por hora, e a gravidade precisa de todas).
 */
function dayCandidates(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  ctx: PickContext,
  date: string,
  applyBookingLead: boolean,
  shared: AvailabilityShared,
): PickCandidate[] {
  const now = clock.nowMs()
  // Anel do rodízio (DEC-218) como desempate: começa na profissional seguinte à última atribuída.
  const ring = ctx.professionalIds
  const last = readRrLastProfessional(db, tenantId, ctx.serviceId)
  const start = last ? ring.indexOf(last) : -1
  const rotated = ring.length > 0 ? [...ring.slice(start + 1), ...ring.slice(0, start + 1)] : []
  const pros = ctx.preferredId ? [ctx.preferredId] : rotated

  const byStart = new Map<number, PickCandidate>()
  for (const proId of pros) {
    let avail: { slots: Array<{ startsAt: number; occupiesUntil: number }> }
    try {
      avail = queryAvailability(
        db,
        tenantId,
        {
          serviceId: ctx.serviceId,
          date,
          durationMinutesOverride: ctx.durationMinutes,
          professionalId: proId,
          ...(ctx.excludeAppointmentId ? { excludeAppointmentId: ctx.excludeAppointmentId } : {}),
          ...(applyBookingLead ? {} : { applyBookingLead: false }),
          ...(ctx.signalRequired === undefined ? {} : { signalRequired: ctx.signalRequired }),
        },
        clock,
        shared,
      )
    } catch {
      continue
    }
    for (const s of avail.slots) {
      if (s.startsAt <= now) continue
      if (ctx.excludeStartsAt != null && s.startsAt === ctx.excludeStartsAt) continue
      const hit = byStart.get(s.startsAt)
      if (hit) hit.professionalIds.push(proId)
      else byStart.set(s.startsAt, { startsAt: s.startsAt, occupiesUntil: s.occupiesUntil, professionalIds: [proId] })
    }
  }
  const own = ctx.contactId
    ? listOwnDayVisits(db, tenantId, ctx.contactId, clinicDayBounds(ctx.timezone, date), now, ctx.excludeAppointmentId)
    : []
  return [...byStart.values()]
    .filter((c) => !overlapsOwnVisit(c.startsAt, ctx.durationMinutes, own))
    .sort((a, b) => a.startsAt - b.startsAt)
}

/**
 * DEC-334 (B): de cada lado de cada visita da cliente, a hora livre mais colada (até
 * `OWN_NEXT_TO_MAX_GAP_MINUTES`); primeiro as de «depois», no máximo `limit`.
 */
function ownNextToPicks(
  cands: readonly PickCandidate[],
  durationMinutes: number,
  own: ReturnType<typeof listOwnDayVisits>,
  limit: number,
): Map<number, NextToHit> {
  const best = new Map<string, { startsAt: number; hit: NextToHit }>()
  for (const c of cands) {
    const hit = nextToOwnVisit(c.startsAt, durationMinutes, own)
    if (!hit) continue
    const key = `${hit.visitIndex}:${hit.side}`
    const cur = best.get(key)
    if (!cur || hit.gapMinutes < cur.hit.gapMinutes) best.set(key, { startsAt: c.startsAt, hit })
  }
  const ordered = [...best.values()].sort(
    (a, b) =>
      (a.hit.side === 'after' ? 0 : 1) - (b.hit.side === 'after' ? 0 : 1) ||
      a.hit.gapMinutes - b.hit.gapMinutes ||
      a.startsAt - b.startsAt,
  )
  return new Map(ordered.slice(0, Math.max(0, limit)).map((x) => [x.startsAt, x.hit]))
}

function hhmmMs(t: string): number {
  return (Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) * 60_000
}

/**
 * Fila curada do dia: por período (manhã, tarde, noite) até `RAIL_PER_PART` horas escolhidas pela
 * gravidade, a `RAIL_MIN_GAP_MINUTES` ou mais umas das outras, mais as já sugeridas. Dias com
 * pouca ou muita agenda dão filas de tamanho parecido; a lista completa nunca sai.
 */
function curatedRail(
  tz: string,
  date: string,
  day: readonly PickCandidate[],
  attractors: ReturnType<typeof listDayAttractors>,
  nowMs: number,
  suggestedStarts: readonly number[],
): ClientWebSlot[] {
  const starts = new Set<number>(suggestedStarts)
  for (const part of ['manha', 'tarde', 'noite'] as const) {
    const fromMs = dayHourMs(tz, date, PART_HOURS[part][0])
    const toMs = dayHourMs(tz, date, PART_HOURS[part][1])
    const cands = day.filter((c) => c.startsAt >= fromMs && c.startsAt < toMs)
    if (cands.length === 0) continue
    for (const s of pickSlots(cands, attractors, {
      anchorMs: Math.max(fromMs, nowMs),
      limit: RAIL_PER_PART,
      minGapMinutes: RAIL_MIN_GAP_MINUTES,
    }).slots) {
      starts.add(s.startsAt)
    }
  }
  return [...starts].sort((a, b) => a - b).map((t) => toSlot(tz, date, t))
}

/** «Outra hora?»: a hora perguntada se livre, senão a mais próxima do dia (a anterior em caso de empate). */
function nearestTo(
  tz: string,
  date: string,
  day: readonly PickCandidate[],
  askTime: string,
): { slot: ClientWebSlot; exact: boolean } | null {
  if (day.length === 0) return null
  const target = dayHourMs(tz, date, 0) + hhmmMs(askTime)
  let best = day[0]!
  for (const c of day) {
    const d = Math.abs(c.startsAt - target)
    const bd = Math.abs(best.startsAt - target)
    if (d < bd) best = c
  }
  return { slot: toSlot(tz, date, best.startsAt), exact: best.startsAt === target }
}

function toSlot(tz: string, date: string, startsAt: number): ClientWebSlot {
  const time = localHHMM(tz, startsAt)
  return { id: `${date}T${time}`, date, time }
}

export function pickWebSlots(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  ctx: PickContext,
  req: PickRequest,
): ClientWebPickResult {
  const now = clock.nowMs()
  const win = resolveWhen(req.when, ctx, now)
  if (!clampDateRange(ctx.today, win.date, win.date)) return { ok: false, error: 'range_invalid' }
  // Definições e prontidão lidas uma vez: o pedido consulta vários dias e profissionais.
  const shared = prepareAvailabilityShared(db, tenantId, clock)
  // DEC-256: com sinal, a antecedência é pelo menos a que deixa tempo para pagar.
  const lead = bookingLeadForService(
    shared.settings.bookingLeadMinutes,
    ctx.signalRequired ?? getService(db, tenantId, ctx.serviceId)?.requiresSignal ?? false,
  )

  const all = dayCandidates(db, tenantId, clock, ctx, win.date, true, shared)
  const inWindow = all.filter((c) => c.startsAt >= win.fromMs && c.startsAt < win.toMs)
  const day = clinicDayBounds(ctx.timezone, win.date)
  const attractors = listDayAttractors(db, tenantId, day, ctx.excludeAppointmentId)

  const requested =
    req.requestedTime && TIME.test(req.requestedTime)
      ? dayHourMs(ctx.timezone, win.date, 0) +
        (Number(req.requestedTime.slice(0, 2)) * 60 + Number(req.requestedTime.slice(3))) * 60_000
      : null
  // DEC-334 (B): as horas coladas a uma visita dela vêm primeiro; a hora pedida guarda sempre um lugar.
  const own = ctx.contactId ? listOwnDayVisits(db, tenantId, ctx.contactId, day, now, ctx.excludeAppointmentId) : []
  const nextTo = ownNextToPicks(inWindow, ctx.durationMinutes, own, requested != null ? PICK_PAGE_SIZE - 1 : PICK_PAGE_SIZE)
  const rest = PICK_PAGE_SIZE - nextTo.size
  const others =
    rest > 0
      ? pickSlots(
          inWindow.filter((c) => !nextTo.has(c.startsAt)),
          attractors,
          { anchorMs: Math.max(win.fromMs, now), requestedStartMs: requested, limit: rest },
        ).slots
      : []
  const picked = [...[...nextTo.keys()].map((startsAt) => ({ startsAt })), ...others].sort((a, b) => a.startsAt - b.startsAt)
  const slots: ClientWebPickSlot[] = picked.map((s) => {
    const slot = toSlot(ctx.timezone, win.date, s.startsAt)
    const hit = nextTo.get(s.startsAt) ?? nextToOwnVisit(s.startsAt, ctx.durationMinutes, own)
    return hit ? { ...slot, nextTo: { side: hit.side, gapMinutes: hit.gapMinutes, serviceName: hit.serviceName } } : slot
  })
  const rail = curatedRail(ctx.timezone, win.date, all, attractors, now, picked.map((s) => s.startsAt))
  const ask = req.askTime && TIME.test(req.askTime) ? nearestTo(ctx.timezone, win.date, all, req.askTime) : null

  // Antecedência: só explica quando cortou a primeira hora que haveria sem ela.
  let earliestPossible: string | null = null
  if (lead > 0 && win.date === ctx.today) {
    const noLead = dayCandidates(db, tenantId, clock, ctx, win.date, false, shared).filter(
      (c) => c.startsAt >= win.fromMs && c.startsAt < win.toMs,
    )
    const firstNoLead = noLead[0]?.startsAt
    const firstWithLead = inWindow[0]?.startsAt
    if (firstNoLead != null && (firstWithLead == null || firstWithLead > firstNoLead)) {
      const nextAfter = all.find((c) => c.startsAt >= firstNoLead)
      if (nextAfter) earliestPossible = localHHMM(ctx.timezone, nextAfter.startsAt)
    }
  }

  let emptyReason: 'closed' | 'ended' | 'full' | 'past' | null = null
  let nextAvailable: ClientWebSlot | null = null
  if (slots.length === 0) {
    if (win.toMs <= now) emptyReason = 'past'
    else if (all.length === 0) {
      emptyReason = emptyDaysForRange(db, tenantId, clock, ctx.timezone, [win.date])[0]?.reason ?? 'full'
    } else emptyReason = 'full'
    nextAvailable = findNextAvailable(db, tenantId, clock, ctx, win.date, win.toMs, all, shared)
  }

  return { ok: true, date: win.date, slots, rail, ask, earliestPossible, emptyReason, nextAvailable }
}

/** Primeira vaga depois da conveniência pedida, até ao fim do horizonte. */
function findNextAvailable(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  ctx: PickContext,
  date: string,
  afterMs: number,
  dayAll: PickCandidate[],
  shared: AvailabilityShared,
): ClientWebSlot | null {
  const last = addCivilDays(ctx.today, CLIENT_WEB_HORIZON_DAYS - 1)
  for (let d = date; d <= last; d = addCivilDays(d, 1)) {
    const cands = (d === date ? dayAll : dayCandidates(db, tenantId, clock, ctx, d, true, shared)).filter(
      (c) => c.startsAt >= afterMs,
    )
    if (cands.length === 0) continue
    const attractors = listDayAttractors(db, tenantId, clinicDayBounds(ctx.timezone, d), ctx.excludeAppointmentId)
    const first = pickSlots(cands, attractors, { anchorMs: afterMs, limit: 1 }).slots[0]
    if (first) return toSlot(ctx.timezone, d, first.startsAt)
  }
  return null
}

/** Agendar: valida serviço, zonas e preferência como a lista de horas e escolhe as horas. */
export function pickClientWebSlots(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  input: {
    serviceId: string
    variantIds: string[]
    professionalId?: string | null
    /** A cliente da página: decide se o sinal impõe a antecedência (DEC-287). */
    contactId?: string | null
  } & PickRequest,
): ClientWebPickResult {
  const service = getService(db, tenantId, input.serviceId)
  const catalog = readClientWebCatalog(db, tenantId, clock)
  const catalogSvc = catalog.services.find((s) => s.id === service?.id)
  if (!service || !catalogSvc) return { ok: false, error: 'service_unavailable' }
  const preferredId = input.professionalId?.trim() || null
  if (preferredId && !catalogSvc.professionals.some((p) => p.id === preferredId)) {
    return { ok: false, error: 'professional_invalid' }
  }
  let durationMinutes: number
  try {
    durationMinutes = visitDurationMinutes(db, tenantId, service, input.variantIds)
  } catch {
    return { ok: false, error: 'variants_invalid' }
  }
  return pickWebSlots(
    db,
    tenantId,
    clock,
    {
      serviceId: service.id,
      durationMinutes,
      professionalIds: catalogSvc.professionals.map((p) => p.id),
      preferredId,
      timezone: catalog.timezone,
      today: catalog.today,
      ...(input.contactId
        ? {
            signalRequired: isSignalRequired(db, tenantId, { contactId: input.contactId, service }, clock),
            contactId: input.contactId,
          }
        : {}),
    },
    input,
  )
}
