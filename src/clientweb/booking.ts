/**
 * Agendar pela página web da cliente (ADR-0018, Fase 2; DEC-196/197/201).
 * Funções puras sobre o SQLite da clínica, chamadas pelo Clinic DO.
 *
 * Nada aqui marca: `planWebProposal` só cria a proposta versionada e a deixa autorizada;
 * a marcação (ou o Pix) sai do `executeProposalConfirmOp`, o mesmo executor do botão do
 * WhatsApp, com `channel: 'web'`.
 */
import type { Clock } from '../db/clock'
import { ConflictError, ValidationError } from '../clinic/errors'
import { listResources } from '../clinic/config/resources'
import { listServices, getService } from '../clinic/config/services'
import { quoteVisit } from '../clinic/config/zones'
import { ensureClinicSettings } from '../clinic/config/settings'
import { clinicCivilDateFromUtc, zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { prepareAvailabilityShared, queryAvailability } from '../clinic/scheduling/query'
import { listDayAttractors } from '../clinic/scheduling/attractors'
import { bestProfessionalByGravity } from '../clinic/scheduling/pick-slots'
import { clinicDayBounds } from '../clinic/scheduling/timezone'
import { addCivilDays, localHHMM } from '../clinic/ai/slot-offer'
import type { AbuseLimits } from '../clinic/ai/abuse-limits'
import type { ClinicDb } from '../clinic/store'
import { isPixChargeAvailable, isSignalRequired, resolveBookingSignal, type BookingSignal } from '../clinic/pix/booking-signal'
import type { ServiceRow } from '../clinic/config/types'
import {
  createOrSupersedeProposal,
  evaluateProposalAuthorization,
  markProposalSent,
} from '../clinic/proposals/proposals'
import type { ProposalConfirmHandoff } from '../clinic/proposals/buttons'
import type { AppointmentProposalRow } from '../clinic/proposals/types'
import {
  pickRoundRobinProfessional,
  readRrLastProfessional,
  writeRrLastProfessional,
} from './round-robin'
import { emptyDaysForRange, type ClientWebEmptyDay } from './empty-day-reason'

export type { ClientWebEmptyDay, ClientWebEmptyDayReason } from './empty-day-reason'

/**
 * Quantos dias à frente a página deixa marcar. **Provisório**: o horizonte é uma configuração
 * da clínica (DEC-201, Confirmado, ainda não implementada); até existir vale este valor fixo.
 */
export const CLIENT_WEB_HORIZON_DAYS = 30

/** Teto de horas devolvidas por pedido. */
export const CLIENT_WEB_MAX_SLOTS = 400

export type ClientWebLine = 'feminino' | 'masculino'

export type ClientWebCatalogZone = {
  id: string
  name: string
  /** DEC-110: só para a pesquisa casar; a página nunca os mostra. */
  synonyms: string[]
  audience: 'feminino' | 'masculino' | 'ambos'
  durationMinutes: number
  priceCents: number | null
}

/** Combo activo e aplicável (DEC-080) para a página mostrar e precificar. */
export type ClientWebCatalogCombo = {
  id: string
  name: string
  priceCents: number
  zoneIds: string[]
}

export type ClientWebCatalogProfessional = {
  id: string
  name: string
}

export type ClientWebCatalogService = {
  id: string
  name: string
  /** DEC-110: só para a pesquisa casar; a página nunca os mostra. */
  synonyms: string[]
  durationMinutes: number
  priceCents: number | null
  /** Audiência do serviço (DEC-075), não da pessoa. */
  audience: ServiceRow['audiencia']
  variantKind: string | null
  variantKindPlural: string | null
  variantSelection: 'uma' | 'varias'
  zones: ClientWebCatalogZone[]
  /** DEC-080 — vazio = sem combos. */
  combos: ClientWebCatalogCombo[]
  /**
   * DEC-287: `pix` = o sinal chega por Pix no WhatsApp (a página só avisa); `team` = pede sinal mas a
   * clínica não consegue cobrar agora, a página não marca e pede à equipe; `none` = sem sinal.
   */
  signal: BookingSignal
  /** Profissionais ativas ligadas ao serviço (DEC-218). Ordenadas por nome. */
  professionals: ClientWebCatalogProfessional[]
}

export type ClientWebCatalog = {
  timezone: string
  horizonDays: number
  today: string
  services: ClientWebCatalogService[]
}

/**
 * Serviço ativo e marcável (alinhado ao Conferir / DEC-085):
 * - com zonas, pelo menos uma activa (#540);
 * - pelo menos uma profissional activa ligada («Ninguém» → não entra no catálogo).
 */
function isBookable(service: ServiceRow, activeProfessionalIds: ReadonlySet<string>): boolean {
  if (!service.active) return false
  if (service.zones.length > 0 && !service.zones.some((z) => z.active)) return false
  if (!service.professionalIds.some((id) => activeProfessionalIds.has(id))) return false
  return true
}

export function readClientWebCatalog(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  /** Contacto da sessão: a dispensa do sinal (DEC-180) é dela. Sem ele, não há dispensa. */
  contactId: string | null = null,
): ClientWebCatalog {
  const settings = ensureClinicSettings(db, tenantId, clock)
  const pixAvailable = isPixChargeAvailable(db, tenantId)
  const timezone = settings.timezone || 'America/Sao_Paulo'
  const activePros = listResources(db, tenantId, clock)
    .filter((r) => r.kind === 'professional' && r.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id))
  const activeById = new Map(activePros.map((p) => [p.id, p]))
  const activeProfessionalIds = new Set(activeById.keys())
  const services = listServices(db, tenantId)
    .filter((s) => isBookable(s, activeProfessionalIds))
    .map<ClientWebCatalogService>((s) => {
      const professionals = s.professionalIds
        .map((id) => activeById.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id))
        .map((p) => ({ id: p.id, name: p.name }))
      const zones = s.zones
        .filter((z) => z.active)
        .map((z) => ({
          id: z.id,
          name: z.name,
          synonyms: [...z.synonyms],
          audience: z.audience,
          durationMinutes: z.durationMinutes,
          priceCents: z.priceCents,
        }))
      const zoneById = new Map(zones.map((z) => [z.id, z]))
      // DEC-080: só combos activos cuja soma das zonas activas ainda sai mais barata.
      const combos =
        s.variantSelection === 'varias'
          ? s.combos
              .filter((c) => c.active && c.zoneIds.length >= 2)
              .filter((c) => {
                let sum = 0
                for (const id of c.zoneIds) {
                  const z = zoneById.get(id)
                  if (!z || z.priceCents == null) return false
                  sum += z.priceCents
                }
                return sum > c.priceCents
              })
              .map((c) => ({
                id: c.id,
                name: c.name,
                priceCents: c.priceCents,
                zoneIds: [...c.zoneIds],
              }))
          : []
      return {
        id: s.id,
        name: s.name,
        synonyms: [...s.synonyms],
        durationMinutes: s.durationMinutes,
        priceCents: s.priceCents,
        audience: s.audiencia,
        variantKind: s.variantKind,
        variantKindPlural: s.variantKindPlural,
        variantSelection: s.variantSelection,
        signal: resolveBookingSignal(db, tenantId, { contactId: contactId ?? '', service: s }, clock, pixAvailable),
        professionals,
        zones,
        combos,
      }
    })
  return {
    timezone,
    horizonDays: CLIENT_WEB_HORIZON_DAYS,
    today: clinicCivilDateFromUtc(timezone, clock.nowMs()),
    services,
  }
}

export type ClientWebSlot = { id: string; date: string; time: string }

/**
 * DEC-287/DEC-256: a antecedência do sinal só vale quando esta marcação leva sinal para esta
 * cliente (a mesma regra do catálogo e da proposta), não pelo espelho do serviço.
 */
function webSignalLead(
  db: ClinicDb,
  tenantId: string,
  contactId: string | null | undefined,
  service: ServiceRow,
  clock: Clock,
): { signalRequired?: boolean } {
  return contactId ? { signalRequired: isSignalRequired(db, tenantId, { contactId, service }, clock) } : {}
}

export function visitDurationMinutes(db: ClinicDb, tenantId: string, service: ServiceRow, zoneIds: string[]): number {
  if (zoneIds.length === 0 && service.zones.every((z) => !z.active)) return service.durationMinutes
  return quoteVisit(db, tenantId, service, zoneIds.length > 0 ? zoneIds : null).durationMinutes
}

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Limita o intervalo pedido a [hoje, hoje + horizonte - 1]. */
export function clampDateRange(today: string, from: string, to: string): { from: string; to: string } | null {
  if (!CIVIL_DATE.test(from) || !CIVIL_DATE.test(to)) return null
  const last = addCivilDays(today, CLIENT_WEB_HORIZON_DAYS - 1)
  const lo = from < today ? today : from
  const hi = to > last ? last : to
  return lo <= hi ? { from: lo, to: hi } : null
}

export type ClientWebSlotsResult =
  | { ok: true; slots: ClientWebSlot[]; from: string; to: string; emptyDays: ClientWebEmptyDay[] }
  | { ok: false; error: 'service_unavailable' | 'variants_invalid' | 'range_invalid' | 'professional_invalid' }

/**
 * Horas livres entre duas datas civis da clínica, no mesmo motor do chat (sala, profissional,
 * audiência, antecedência). DEC-218: `professionalId` filtra; omitido/null = união («Sem preferência»).
 */
export async function listClientWebSlots(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  input: {
    serviceId: string
    variantIds: string[]
    from: string
    to: string
    /** Preferência da cliente; null/omitido = Sem preferência (união das vagas). */
    professionalId?: string | null
    /** Calendário: só a primeira hora de cada dia (sem o teto de horas). */
    daysOnly?: boolean
    /** A cliente da página: decide se o sinal impõe a antecedência (DEC-287). */
    contactId?: string | null
  },
): Promise<ClientWebSlotsResult> {
  const service = getService(db, tenantId, input.serviceId)
  const catalog = readClientWebCatalog(db, tenantId, clock)
  const catalogSvc = catalog.services.find((s) => s.id === service?.id)
  if (!service || !catalogSvc) {
    return { ok: false, error: 'service_unavailable' }
  }
  const preferredId = input.professionalId?.trim() || null
  if (preferredId && !catalogSvc.professionals.some((p) => p.id === preferredId)) {
    return { ok: false, error: 'professional_invalid' }
  }
  const range = clampDateRange(catalog.today, input.from, input.to)
  if (!range) return { ok: false, error: 'range_invalid' }
  let duration: number
  try {
    duration = visitDurationMinutes(db, tenantId, service, input.variantIds)
  } catch {
    return { ok: false, error: 'variants_invalid' }
  }
  const slots: ClientWebSlot[] = []
  const datesWithoutSlots: string[] = []
  const shared = prepareAvailabilityShared(db, tenantId, clock)
  const signal = webSignalLead(db, tenantId, input.contactId, service, clock)
  for (let date = range.from; date <= range.to; date = addCivilDays(date, 1)) {
    if (!input.daysOnly && slots.length >= CLIENT_WEB_MAX_SLOTS) break
    let avail: { slots: Array<{ startsAt: number }> }
    try {
      avail = queryAvailability(
        db,
        tenantId,
        {
          serviceId: service.id,
          date,
          durationMinutesOverride: duration,
          ...(preferredId ? { professionalId: preferredId } : {}),
          ...signal,
        },
        clock,
        shared,
      )
    } catch {
      break
    }
    const before = slots.length
    const seen = new Set<string>()
    for (const slot of avail.slots) {
      if (slot.startsAt <= clock.nowMs()) continue
      const time = localHHMM(catalog.timezone, slot.startsAt)
      if (seen.has(time)) continue
      seen.add(time)
      slots.push({ id: `${date}T${time}`, date, time })
      if (input.daysOnly) break
    }
    if (slots.length === before) datesWithoutSlots.push(date)
  }
  return {
    ok: true,
    slots,
    from: range.from,
    to: range.to,
    emptyDays: emptyDaysForRange(db, tenantId, clock, catalog.timezone, datesWithoutSlots),
  }
}

/** Resposta da página depois de Confirmar. Nunca leva ids internos de proposta. */
export type ClientWebBookResult =
  | {
      status: 'booked'
      appointment: {
        id: string
        startsAt: number
        endsAt: number
        serviceName: string
        /** DEC-218: nome atribuído (preferência ou rodízio). */
        professionalName: string | null
      }
    }
  | { status: 'pix_signal' }
  /** DEC-287: pede sinal e a clínica não consegue cobrar agora; nada marcado, a equipe foi chamada. */
  | { status: 'signal_team'; team: 'asked' | 'after_hours' }
  | { status: 'slot_taken' }
  | { status: 'paused' }
  | { status: 'error'; error: WebBookingError | 'expired' | 'not_allowed' | 'appointment_not_found' }

export type WebBookingInput = {
  serviceId: string
  variantIds: string[]
  line: ClientWebLine | null
  /** `YYYY-MM-DDTHH:MM` civil da clínica. */
  slotId: string
  /** Preferência; null/omitido = Sem preferência → round-robin (DEC-218). */
  professionalId?: string | null
}

export type WebBookingError =
  | 'service_unavailable'
  | 'variants_invalid'
  | 'line_required'
  | 'line_mismatch'
  | 'slot_invalid'
  | 'slot_unavailable'
  | 'professional_invalid'
  | 'limit_reached'
  | 'proposal_failed'

export type PlannedWebProposal =
  | {
      ok: true
      proposal: AppointmentProposalRow
      handoff: ProposalConfirmHandoff
    }
  | { ok: false; error: WebBookingError }

const SLOT_ID = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/

/**
 * Toque duplo ou reenvio: se a própria cliente já marcou este serviço neste horário nos últimos
 * 10 minutos, devolve essa marcação em vez de dizer que a hora «já não está livre».
 */
export function findRecentWebBooking(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  session: { contactId: string },
  input: { serviceId: string; slotId: string },
): {
  id: string
  startsAt: number
  endsAt: number
  serviceName: string
  professionalName: string | null
} | null {
  const m = SLOT_ID.exec(input.slotId)
  if (!m) return null
  const tz = ensureClinicSettings(db, tenantId, clock).timezone || 'America/Sao_Paulo'
  const [y, mo, d] = (m[1] as string).split('-').map(Number) as [number, number, number]
  const [h, mi] = (m[2] as string).split(':').map(Number) as [number, number]
  const startsAt = zonedCivilToUtc(tz, y, mo, d, h, mi)
  const row = db.get<{
    id: string
    starts_at: number
    ends_at: number
    name: string | null
    professional_name: string | null
  }>(
    `SELECT a.id, a.starts_at, a.ends_at, s.name, r.name AS professional_name
       FROM appointments a
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
       LEFT JOIN resources r ON r.tenant_id = a.tenant_id AND r.id = a.professional_id
      WHERE a.tenant_id = ? AND a.contact_id = ? AND a.service_id = ? AND a.starts_at = ?
        AND a.status = 'confirmed' AND a.created_at > ?
      ORDER BY a.created_at DESC LIMIT 1`,
    tenantId,
    session.contactId,
    input.serviceId,
    startsAt,
    clock.nowMs() - 10 * 60 * 1000,
  )
  return row
    ? {
        id: row.id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        serviceName: row.name ?? 'Atendimento',
        professionalName: row.professional_name,
      }
    : null
}

/**
 * Valida o pedido contra o catálogo e a agenda, cria a proposta versionada (30 min) e devolve
 * o handoff de confirmação. A marcação não acontece aqui.
 */
export async function planWebProposal(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  session: { contactId: string; conversationId: string },
  input: WebBookingInput,
  deps: { abuseLimits?: AbuseLimits } = {},
): Promise<PlannedWebProposal> {
  const service = getService(db, tenantId, input.serviceId)
  const catalog = readClientWebCatalog(db, tenantId, clock)
  if (!service || !catalog.services.some((s) => s.id === service.id)) {
    return { ok: false, error: 'service_unavailable' }
  }

  // Zonas escolhidas têm de existir, estar ativas e respeitar a linha (DEC-079).
  const activeZones = service.zones.filter((z) => z.active)
  const chosen = activeZones.filter((z) => input.variantIds.includes(z.id))
  if (chosen.length !== new Set(input.variantIds).size) return { ok: false, error: 'variants_invalid' }
  const needLine =
    activeZones.some((z) => z.audience === 'feminino') && activeZones.some((z) => z.audience === 'masculino')
  if (needLine && !input.line) return { ok: false, error: 'line_required' }
  if (input.line) {
    if (service.audiencia !== 'qualquer' && service.audiencia !== input.line) {
      return { ok: false, error: 'line_mismatch' }
    }
    if (chosen.some((z) => z.audience !== 'ambos' && z.audience !== input.line)) {
      return { ok: false, error: 'line_mismatch' }
    }
  }

  let duration: number
  try {
    duration = visitDurationMinutes(db, tenantId, service, input.variantIds)
  } catch {
    return { ok: false, error: 'variants_invalid' }
  }

  const m = SLOT_ID.exec(input.slotId)
  if (!m) return { ok: false, error: 'slot_invalid' }
  const [, date, time] = m as unknown as [string, string, string]
  if (!clampDateRange(catalog.today, date, date)) return { ok: false, error: 'slot_invalid' }

  const catalogSvc = catalog.services.find((s) => s.id === service.id)!
  const preferredId = input.professionalId?.trim() || null
  if (preferredId && !catalogSvc.professionals.some((p) => p.id === preferredId)) {
    return { ok: false, error: 'professional_invalid' }
  }

  // DEC-218: preferência fixa, ou rodízio entre quem está livre nesta hora.
  let slot: { startsAt: number; professionalId: string } | undefined
  let usedRoundRobin = false
  const signal = webSignalLead(db, tenantId, session.contactId, service, clock)
  try {
    if (preferredId) {
      const avail = queryAvailability(
        db,
        tenantId,
        {
          serviceId: service.id,
          date,
          durationMinutesOverride: duration,
          professionalId: preferredId,
          ...signal,
        },
        clock,
      )
      slot = avail.slots.find(
        (s) => s.startsAt > clock.nowMs() && localHHMM(catalog.timezone, s.startsAt) === time,
      )
    } else {
      const orderedIds = catalogSvc.professionals.map((p) => p.id)
      const freeIds = new Set<string>()
      let startsAt: number | undefined
      let occupiesUntil: number | undefined
      for (const proId of orderedIds) {
        const avail = queryAvailability(
          db,
          tenantId,
          {
            serviceId: service.id,
            date,
            durationMinutesOverride: duration,
            professionalId: proId,
            ...signal,
          },
          clock,
        )
        const hit = avail.slots.find(
          (s) => s.startsAt > clock.nowMs() && localHHMM(catalog.timezone, s.startsAt) === time,
        )
        if (hit) {
          freeIds.add(proId)
          startsAt = hit.startsAt
          occupiesUntil = hit.occupiesUntil
        }
      }
      // DEC-227: a gravidade das marcações confirmadas vem antes do rodízio; sem nenhuma
      // marcação perto (pontuação 0) o rodízio da DEC-218 decide como antes.
      let gravityPick: string | null = null
      if (startsAt != null && occupiesUntil != null && freeIds.size > 1) {
        const attractors = listDayAttractors(db, tenantId, clinicDayBounds(catalog.timezone, date))
        const best = bestProfessionalByGravity(
          startsAt,
          occupiesUntil,
          orderedIds.filter((id) => freeIds.has(id)),
          attractors,
        )
        if (best && best.score > 0) gravityPick = best.professionalId
      }
      const picked =
        gravityPick ??
        pickRoundRobinProfessional(
          orderedIds,
          freeIds,
          readRrLastProfessional(db, tenantId, service.id),
        )
      if (picked && startsAt != null) {
        slot = { startsAt, professionalId: picked }
        usedRoundRobin = gravityPick == null
      }
    }
  } catch {
    return { ok: false, error: 'slot_unavailable' }
  }
  if (!slot) return { ok: false, error: 'slot_unavailable' }

  let proposal: AppointmentProposalRow
  try {
    proposal = createOrSupersedeProposal(
      db,
      tenantId,
      {
        contactId: session.contactId,
        conversationId: session.conversationId,
        serviceId: service.id,
        professionalId: slot.professionalId,
        startsAt: slot.startsAt,
        zoneIds: input.variantIds.length > 0 ? input.variantIds : null,
      },
      clock,
      deps.abuseLimits ? { abuseLimits: deps.abuseLimits } : {},
    ).proposal
  } catch (err) {
    if (err instanceof ConflictError && err.code === 'abuse_limit_reached') {
      return { ok: false, error: 'limit_reached' }
    }
    if (err instanceof ValidationError) return { ok: false, error: 'variants_invalid' }
    return { ok: false, error: 'proposal_failed' }
  }

  if (usedRoundRobin) {
    writeRrLastProfessional(db, tenantId, service.id, slot.professionalId, clock)
  }

  // A página é o canal de envio desta proposta: vale 30 min a partir de agora.
  const sent = markProposalSent(db, tenantId, proposal.id, clock)
  const authorization = evaluateProposalAuthorization(
    db,
    {
      tenantId,
      proposalId: sent.id,
      contactId: session.contactId,
      conversationId: session.conversationId,
    },
    clock,
  )
  return {
    ok: true,
    proposal: sent,
    handoff: {
      action: 'confirm',
      authorization,
      proposal: sent,
      s5Todo: 'confirmAppointment_or_pix_signal',
    },
  }
}

/**
 * DEC-320 (3): o pedido de marcação com sinal pela equipe (DEC-287) fica guardado com o serviço,
 * as zonas, a hora e a profissional pedidos. Devolve null se o serviço ou a hora forem inválidos
 * (o alerta à equipe já saiu; só não há pedido para mostrar).
 */
export function bookRequestFromWebInput(
  db: ClinicDb,
  tenantId: string,
  input: WebBookingInput,
): Omit<import('./requests').OpenBookRequestInput, 'contactId' | 'conversationId'> | null {
  const service = getService(db, tenantId, input.serviceId)
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input.slotId)
  if (!service || !m) return null
  const tz = ensureClinicSettingsTimezone(db, tenantId)
  const startsAt = zonedCivilToUtc(tz, Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]))
  const zones = service.zones.filter((z) => input.variantIds.includes(z.id))
  let minutes = service.durationMinutes
  try {
    minutes = visitDurationMinutes(db, tenantId, service, zones.map((z) => z.id))
  } catch {
    // Zona inválida: guarda a duração do serviço; a equipe confirma na conversa.
  }
  const pro = input.professionalId
    ? db.get<{ name: string | null }>(
        `SELECT name FROM resources WHERE tenant_id = ? AND id = ? AND kind = 'professional'`,
        tenantId,
        input.professionalId,
      )
    : null
  return {
    serviceId: service.id,
    serviceName: service.name,
    zoneIds: zones.map((z) => z.id),
    zoneNames: zones.map((z) => z.name),
    line: input.line,
    startsAt,
    endsAt: startsAt + minutes * 60_000,
    professionalId: pro ? (input.professionalId ?? null) : null,
    professionalName: pro?.name?.trim() || null,
  }
}

function ensureClinicSettingsTimezone(db: ClinicDb, tenantId: string): string {
  return (
    db.get<{ timezone: string }>('SELECT timezone FROM clinic_settings WHERE tenant_id = ?', tenantId)?.timezone ??
    'America/Sao_Paulo'
  )
}
