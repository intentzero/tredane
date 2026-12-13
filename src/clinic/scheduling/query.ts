import type { Clock } from '../../db/clock'
import { NotFoundError, ValidationError } from '../errors'
import type { ClinicDb } from '../store'
import { listEffectiveWeeklyWindows } from '../config/availability'
import { computeConfigReadiness } from '../config/readiness'
import { getResource, listResources } from '../config/resources'
import { getService } from '../config/services'
import { ensureClinicSettings } from '../config/settings'
import { occupiedMinutes } from '../config/validation'
import type { ResourceRow, WeeklyWindowRow } from '../config/types'
import {
  clinicDayBounds,
  clinicDayOfWeek,
  slotStartUtc,
} from './timezone'
import {
  createOccupancyDayIndex,
  gridStartMinutes,
  occupyingForRange,
  peakConcurrentPeople,
  resourceBusyReasons,
  resourceCapacity,
  serviceOfferingAllows,
  weeklyCovers,
  type OccupancyDayIndex,
} from './occupancy'
import { earliestBookableStartsAt } from './booking-lead'
import { bookingLeadForService } from '../pix/signal-deadline'
import { candidateBreaksHolds } from './hold-fit'
import { roomSexConflict } from './sex-block'
import type {
  AvailabilityQueryInput,
  AvailabilityQueryResult,
  AvailableSlot,
  UnavailabilityReason,
} from './types'

function resolveProfessionals(
  db: ClinicDb,
  tenantId: string,
  serviceProfessionalIds: string[],
  filterId: string | null | undefined,
  clock: Clock,
): ResourceRow[] {
  // Lista vazia = ninguém faz o serviço (Conferir / DEC-085). Antes tratava-se
  // como «qualquer profissional activa», o que deixava marcar pela página e pelo painel.
  const all = listResources(db, tenantId, clock).filter(
    (r) => r.kind === 'professional' && r.active,
  )
  const linked = all.filter((r) => serviceProfessionalIds.includes(r.id))

  if (filterId && filterId !== 'any') {
    const one = linked.find((r) => r.id === filterId)
    if (!one) {
      const raw = getResource(db, tenantId, filterId, clock)
      if (!raw || raw.kind !== 'professional') {
        throw new NotFoundError(
          'professional_not_found',
          `profissional ${filterId} não encontrado nesta clínica`,
        )
      }
      throw new ValidationError(
        'professional_not_linked',
        'profissional não habilitado para este serviço',
        { professionalId: filterId },
      )
    }
    return [one]
  }
  return [...linked].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

/** Salas ativas da lista do serviço, primeira por nome (DEC-082). */
export function activeRoomsForService(
  db: ClinicDb,
  tenantId: string,
  service: NonNullable<ReturnType<typeof getService>>,
  clock: Clock,
): ResourceRow[] {
  if (service.roomRequirement.mode !== 'rooms') return []
  const rooms: ResourceRow[] = []
  for (const id of service.roomRequirement.resourceIds) {
    const room = getResource(db, tenantId, id, clock)
    if (room && room.kind === 'room' && room.active) rooms.push(room)
  }
  rooms.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id))
  return rooms
}

/** Equipamento exigido pelo serviço (DEC-059: uma vaga), à parte da lista de salas. */
export function resolveRequiredEquipment(
  db: ClinicDb,
  tenantId: string,
  service: NonNullable<ReturnType<typeof getService>>,
  clock: Clock,
): ResourceRow | null {
  if (!service.equipmentResourceId) return null
  const res = getResource(db, tenantId, service.equipmentResourceId, clock)
  if (!res || res.kind !== 'equipment' || !res.active) return null
  return res
}

/** Profissional (e sala, se houver) livres neste bloco. Lista vazia = cabe. */
export function placementBlockers(
  db: ClinicDb,
  tenantId: string,
  service: NonNullable<ReturnType<typeof getService>>,
  pro: ResourceRow,
  room: ResourceRow | null,
  ctx: {
    range: { startsAt: number; endsAt: number }
    dayOfWeek: number
    startMinute: number
    occMins: number
    dayEndsAt: number
    allWindows: WeeklyWindowRow[]
    asOf: number
    timezone: string
    excludeAppointmentId?: string | null
    excludeHoldId?: string | null
    occupancyIndex?: OccupancyDayIndex
  },
  clock: Clock,
): UnavailabilityReason[] {
  const occIndex = ctx.occupancyIndex
  const groupRoomId =
    room && room.attendanceMode === 'uma_para_todas' && room.capacity > 1 ? room.id : null
  const reasons: UnavailabilityReason[] = [
    ...resourceBusyReasons(
      db,
      tenantId,
      pro.id,
      windowsByResource(ctx.allWindows, pro.id),
      ctx.dayOfWeek,
      ctx.startMinute,
      ctx.occMins,
      ctx.range,
      ctx.dayEndsAt,
      ctx.excludeAppointmentId,
      groupRoomId,
      room?.id,
      occIndex,
    ),
  ]
  if (
    !reasons.includes('outside_weekly_hours')
    && candidateBreaksHolds(
      db,
      tenantId,
      pro.id,
      ctx.range,
      { timezone: ctx.timezone, windows: windowsByResource(ctx.allWindows, pro.id), nowMs: ctx.asOf },
      {
        excludeAppointmentId: ctx.excludeAppointmentId,
        excludeHoldId: ctx.excludeHoldId,
        ...(occIndex ? { index: occIndex } : {}),
      },
    )
  ) {
    reasons.push('hold_conflict')
  }
  if (room) {
    reasons.push(
      ...resourceBusyReasons(
        db,
        tenantId,
        room.id,
        null,
        ctx.dayOfWeek,
        ctx.startMinute,
        ctx.occMins,
        ctx.range,
        ctx.dayEndsAt,
        ctx.excludeAppointmentId,
        undefined,
        undefined,
        occIndex,
      ),
    )
    if (roomSexConflict(db, tenantId, room.id, ctx.range, service.audiencia, {
      excludeAppointmentId: ctx.excludeAppointmentId,
    })) {
      reasons.push('room_sex_mismatch')
    }
  }
  const requiredEquipment = resolveRequiredEquipment(db, tenantId, service, clock)
  if (requiredEquipment) {
    reasons.push(
      ...resourceBusyReasons(
        db,
        tenantId,
        requiredEquipment.id,
        null,
        ctx.dayOfWeek,
        ctx.startMinute,
        ctx.occMins,
        ctx.range,
        ctx.dayEndsAt,
        ctx.excludeAppointmentId,
        undefined,
        undefined,
        occIndex,
      ),
    )
  }
  return [...new Set(reasons)]
}

function windowsByResource(
  all: WeeklyWindowRow[],
  resourceId: string,
): WeeklyWindowRow[] {
  return all.filter((w) => w.resourceId === resourceId)
}

/**
 * Leituras que não mudam durante um pedido (definições e prontidão da clínica). Quem consulta
 * vários dias ou profissionais seguidos (página da cliente, calendário) lê-as uma vez.
 */
export type AvailabilityShared = {
  settings: ReturnType<typeof ensureClinicSettings>
  readiness: ReturnType<typeof computeConfigReadiness>
}

export function prepareAvailabilityShared(db: ClinicDb, tenantId: string, clock: Clock): AvailabilityShared {
  return {
    settings: ensureClinicSettings(db, tenantId, clock),
    readiness: computeConfigReadiness(db, tenantId, clock),
  }
}

/**
 * Consulta horários livres (leitura pura — nunca cria reserva).
 * Grade de 15 min no fuso da clínica; buffer ocupa profissional e sala (DEC-008).
 */
export function queryAvailability(
  db: ClinicDb,
  tenantId: string,
  input: AvailabilityQueryInput,
  clock: Clock,
  shared?: AvailabilityShared,
): AvailabilityQueryResult {
  const settings = shared?.settings ?? ensureClinicSettings(db, tenantId, clock)
  const timezone = settings.timezone
  const readiness = shared?.readiness ?? computeConfigReadiness(db, tenantId, clock)
  const asOf = clock.nowMs()

  const service = getService(db, tenantId, input.serviceId)
  if (!service || !service.active) {
    throw new NotFoundError(
      'service_not_found',
      `serviço ${input.serviceId} não encontrado ou inactivo nesta clínica`,
    )
  }
  // DEC-256: com sinal, só horários que ainda deixam tempo para pagar antes do início.
  const earliest = earliestBookableStartsAt(
    asOf,
    input.applyBookingLead === false
      ? 0
      : bookingLeadForService(settings.bookingLeadMinutes, input.signalRequired ?? service.requiresSignal),
  )

  const durationMinutes = input.durationMinutesOverride ?? service.durationMinutes
  const occMins = occupiedMinutes(durationMinutes, service.bufferMinutes)
  const { dayStartsAt, dayEndsAt, civil } = clinicDayBounds(timezone, input.date)
  const dayOfWeek = clinicDayOfWeek(timezone, dayStartsAt)

  const empty = (slots: AvailableSlot[]): AvailabilityQueryResult => ({
    tenantId,
    timezone,
    serviceId: service.id,
    serviceName: service.name,
    durationMinutes,
    bufferMinutes: service.bufferMinutes,
    occupiedMinutes: occMins,
    date: input.date,
    dayOfWeek,
    dayStartsAt,
    dayEndsAt,
    schedulingAllowed: readiness.schedulingAllowed,
    asOf,
    slots,
    createdReservation: false,
  })

  if (!readiness.schedulingAllowed) {
    return empty([])
  }

  const professionals = resolveProfessionals(
    db,
    tenantId,
    service.professionalIds,
    input.professionalId,
    clock,
  )
  if (professionals.length === 0) {
    return empty([])
  }

  const allWindows = listEffectiveWeeklyWindows(db, tenantId)
  // Sem expediente neste dia da semana nenhuma hora pode sair («outside_weekly_hours» bloqueia sempre):
  // poupa as ~96 horas do dia e as suas consultas (DEC-227, custo do «Próximo livre»).
  const proWindows = new Map(professionals.map((p) => [p.id, windowsByResource(allWindows, p.id)]))
  const openProfessionals = professionals.filter((p) =>
    proWindows.get(p.id)!.some((w) => w.dayOfWeek === dayOfWeek),
  )
  if (
    openProfessionals.length === 0
    || (service.weeklyWindows.length > 0 && !service.weeklyWindows.some((w) => w.dayOfWeek === dayOfWeek))
  ) {
    return empty([])
  }
  const roomCandidates: Array<ResourceRow | null> =
    service.roomRequirement.mode === 'none'
      ? [null]
      : activeRoomsForService(db, tenantId, service, clock)
  const candidateStarts = gridStartMinutes(occMins)
  const slots: AvailableSlot[] = []
  const occupancyIndex = createOccupancyDayIndex(
    { startsAt: dayStartsAt, endsAt: dayEndsAt },
    input.excludeAppointmentId,
  )

  for (const startMinute of candidateStarts) {
    const startsAt = slotStartUtc(timezone, civil, startMinute)
    const endsAt = startsAt + durationMinutes * 60_000
    const occupiesUntil = startsAt + occMins * 60_000
    const range = { startsAt, endsAt: occupiesUntil }

    // Início no passado ou antes da antecedência mínima da clínica.
    if (startsAt < earliest) continue

    if (!serviceOfferingAllows(service.weeklyWindows, dayOfWeek, startMinute, occMins)) {
      continue
    }

    let chosen: AvailableSlot | null = null

    for (const pro of openProfessionals) {
      // Fora do expediente desta profissional: nem consulta o resto.
      if (!weeklyCovers(proWindows.get(pro.id)!, dayOfWeek, startMinute, occMins)) continue
      for (const room of roomCandidates) {
        const blockers = placementBlockers(
          db,
          tenantId,
          service,
          pro,
          room,
          {
            range,
            dayOfWeek,
            startMinute,
            occMins,
            dayEndsAt,
            allWindows,
            asOf,
            timezone,
            excludeHoldId: input.excludeHoldId,
            excludeAppointmentId: input.excludeAppointmentId,
            occupancyIndex,
          },
          clock,
        )
        if (blockers.length > 0) continue
        const roomCapacity = room ? resourceCapacity(db, tenantId, room.id) : 1
        const roomSeatsFree =
          room && roomCapacity > 1
            ? Math.max(
                0,
                roomCapacity
                  - peakConcurrentPeople(
                    range,
                    occupyingForRange(db, tenantId, room.id, range, occupancyIndex).map((a) => ({
                      startsAt: a.startsAt,
                      endsAt: a.occupiesUntil,
                      personKey: a.personKey,
                    })),
                  ),
              )
            : null
        chosen = {
          startsAt,
          endsAt,
          occupiesUntil,
          professionalId: pro.id,
          professionalName: pro.name,
          roomResourceId: room?.id ?? null,
          roomResourceName: room?.name ?? null,
          roomSharedNotice: room?.sharedSpaceNotice ?? null,
          roomCapacity: room && roomCapacity > 1 ? roomCapacity : null,
          roomSeatsFree,
        }
        break
      }
      if (chosen) break
    }

    if (chosen) slots.push(chosen)
  }

  return empty(slots)
}
