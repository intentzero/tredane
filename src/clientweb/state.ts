/**
 * Leitura de estado da página web da cliente, dentro do Clinic DO (ADR-0018, só leitura).
 * Pura sobre `ClinicDb`, para ser testada sem Durable Object.
 *
 * Isolamento: o contacto tem de ser o da conversa da sessão. Qualquer outra combinação
 * devolve `null` (a rota responde 401) e nunca lê marcações de outro contacto.
 */
import { suggestedSexForContact } from '../clinic/profile/contact-profile'
import type { Clock } from '../db/clock'
import type { ClinicDb } from '../clinic/store'
import { loadUpcomingAppointments } from '../clinic/ai/upcoming'
import { readComboSnapshot } from '../clinic/config/combos'
import { readZoneSnapshots } from '../clinic/config/zones'
import { clientWebGreetingName } from './first-name'
import { hasPaidSignal } from './manage'
import { addressFromMapUrl } from './address'
import { listOpenRequests, type ClientWebRequest } from './requests'

export type ClientWebClinicAppointment = {
  id: string
  serviceName: string
  startsAt: number
  endsAt: number
  serviceId: string
  professionalId: string
  professionalName: string
  hasPaidSignal: boolean
  /** Nomes das variantes na ordem do snapshot (vazio sem zonas). */
  zoneNames: string[]
  /** Nome do combo aplicado na visita, se houver. */
  comboName: string | null
  /**
   * Preço cotado na visita: combo → soma das zonas → preço da linha do serviço.
   * Null se alguma zona não tem preço ou o serviço não tem.
   */
  priceCents: number | null
  /** DEC-323 (2): o cliente pediu à equipe o cancelamento (sinal pago) e o pedido segue aberto. */
  cancelRequested: boolean
}

/** DEC-322 (1): a última marcação a que o cliente compareceu, para «Repetir» no Início vazio. */
export type ClientWebLastVisit = {
  serviceId: string
  serviceName: string
  zoneIds: string[]
  professionalId: string
  professionalName: string
  startsAt: number
  priceCents: number | null
}

/** DEC-323 (1): Pix do sinal à espera de pagamento; o horário só fica reservado depois (DEC-047). */
export type ClientWebPendingSignal = {
  id: string
  serviceName: string
  startsAt: number
  endsAt: number
  professionalName: string | null
  amountCents: number
  expiresAt: number
}

export type ClientWebRequestView = Pick<
  ClientWebRequest,
  'id' | 'kind' | 'serviceId' | 'serviceName' | 'zoneIds' | 'zoneNames' | 'line' | 'startsAt' | 'endsAt' | 'professionalId' | 'professionalName' | 'appointmentId' | 'createdAt'
>

export type ClientWebClinicState = {
  firstName: string | null
  timezone: string
  /** DEC-211: link do Google Business («Como chegar»); null sem link cadastrado. */
  locationUrl: string | null
  /**
   * DEC-281: sexo a pré-escolher em «Para quem é?» (ficha ou marcações da própria pessoa).
   * A página só o usa como ponto de partida; a troca continua à vista.
   */
  suggestedLine: 'feminino' | 'masculino' | null
  /** DEC-349: a cliente já disse o aniversário (o cartão opcional deixa de aparecer). */
  birthdayKnown: boolean
  /** DEC-323 (4): morada lida do link do mapa; null quando o link não a traz. */
  address: string | null
  appointments: ClientWebClinicAppointment[]
  lastVisit: ClientWebLastVisit | null
  /** DEC-322 (1): até três serviços mais marcados na clínica nos últimos 90 dias. */
  popularServiceIds: string[]
  pendingSignals: ClientWebPendingSignal[]
  /** DEC-323 (3): pedidos à equipe ainda abertos. */
  requests: ClientWebRequestView[]
}

const POPULAR_WINDOW_MS = 90 * 24 * 60 * 60 * 1000

/** Última marcação a que o próprio cliente compareceu (sem marcações para terceiros). */
export function readLastVisit(db: ClinicDb, tenantId: string, contactId: string, now: number): ClientWebLastVisit | null {
  const row = db.get<{
    id: string
    service_id: string
    service_name: string | null
    professional_id: string
    professional_name: string | null
    starts_at: number
  }>(
    `SELECT a.id, a.service_id, s.name AS service_name, a.professional_id, r.name AS professional_name, a.starts_at
     FROM appointments a
     JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
     LEFT JOIN resources r ON r.tenant_id = a.tenant_id AND r.id = a.professional_id
     WHERE a.tenant_id = ? AND a.contact_id = ? AND a.status = 'confirmed' AND a.attendance = 'arrived'
       AND a.starts_at < ?
       AND NOT EXISTS (
         SELECT 1 FROM appointment_proposals p
         WHERE p.tenant_id = a.tenant_id AND p.appointment_id = a.id AND p.beneficiary_kind = 'terceiro'
       )
     ORDER BY a.starts_at DESC, a.id DESC LIMIT 1`,
    tenantId,
    contactId,
    now,
  )
  if (!row) return null
  const visit = visitCardFields(db, tenantId, row.id, row.service_id)
  return {
    serviceId: row.service_id,
    serviceName: row.service_name ?? 'Atendimento',
    zoneIds: readZoneSnapshots(db, tenantId, 'appointment', row.id).flatMap((z) => (z.zoneId ? [z.zoneId] : [])),
    professionalId: row.professional_id,
    professionalName: row.professional_name?.trim() || 'Profissional',
    startsAt: row.starts_at,
    priceCents: visit.priceCents,
  }
}

/** Os serviços com mais marcações confirmadas nos últimos 90 dias (a página filtra pelos que pode mostrar). */
export function readPopularServiceIds(db: ClinicDb, tenantId: string, now: number, limit = 3): string[] {
  return db
    .all<{ service_id: string }>(
      `SELECT a.service_id
       FROM appointments a
       JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
       WHERE a.tenant_id = ? AND a.status = 'confirmed' AND a.starts_at >= ?
       GROUP BY a.service_id
       ORDER BY COUNT(*) DESC, MIN(s.name)
       LIMIT ?`,
      tenantId,
      now - POPULAR_WINDOW_MS,
      limit,
    )
    .map((r) => r.service_id)
}

/** Pix do sinal desta cliente à espera de pagamento e ainda no prazo. */
export function readPendingSignals(db: ClinicDb, tenantId: string, contactId: string, now: number): ClientWebPendingSignal[] {
  return db
    .all<{
      id: string
      service_name: string | null
      starts_at: number | null
      ends_at: number | null
      professional_name: string | null
      amount_cents: number
      expires_at: number | null
    }>(
      `SELECT c.id, s.name AS service_name, c.starts_at, c.ends_at, r.name AS professional_name, c.amount_cents, c.expires_at
       FROM pix_charges c
       LEFT JOIN services s ON s.tenant_id = c.tenant_id AND s.id = c.service_id
       LEFT JOIN resources r ON r.tenant_id = c.tenant_id AND r.id = c.professional_id
       WHERE c.tenant_id = ? AND c.contact_id = ? AND c.status = 'awaiting_payment' AND c.appointment_id IS NULL
         AND c.expires_at IS NOT NULL AND c.expires_at > ? AND c.starts_at IS NOT NULL AND c.starts_at > ?
       ORDER BY c.created_at DESC`,
      tenantId,
      contactId,
      now,
      now,
    )
    .map((r) => ({
      id: r.id,
      serviceName: r.service_name ?? 'Atendimento',
      startsAt: r.starts_at as number,
      endsAt: r.ends_at ?? (r.starts_at as number),
      professionalName: r.professional_name?.trim() || null,
      amountCents: r.amount_cents,
      expiresAt: r.expires_at as number,
    }))
}

/** Preço e rótulos da visita a partir dos snapshots (e fallback do catálogo sem zonas). */
export function visitCardFields(
  db: ClinicDb,
  tenantId: string,
  appointmentId: string,
  serviceId: string,
): Pick<ClientWebClinicAppointment, 'zoneNames' | 'comboName' | 'priceCents'> {
  const zones = readZoneSnapshots(db, tenantId, 'appointment', appointmentId)
  const combo = readComboSnapshot(db, tenantId, 'appointment', appointmentId)
  const zoneNames = zones.map((z) => z.name)
  const comboName = combo?.name ?? null
  if (combo) return { zoneNames, comboName, priceCents: combo.priceCents }
  if (zones.length > 0) {
    const prices = zones.map((z) => z.priceCents)
    const priceCents = prices.every((p) => p != null)
      ? prices.reduce<number>((n, p) => n + (p ?? 0), 0)
      : null
    return { zoneNames, comboName: null, priceCents }
  }
  const row = db.get<{ price_cents: number | null }>(
    'SELECT price_cents FROM services WHERE tenant_id = ? AND id = ?',
    tenantId,
    serviceId,
  )
  return { zoneNames: [], comboName: null, priceCents: row?.price_cents ?? null }
}

/** O contacto tem de ser o da conversa da sessão, nesta clínica (ADR-0018 §4). */
export function sessionOwnsConversation(
  db: ClinicDb,
  input: { tenantId: string; contactId: string; conversationId: string },
): boolean {
  const conv = db.get<{ contact_id: string }>(
    'SELECT contact_id FROM conversations WHERE tenant_id = ? AND id = ?',
    input.tenantId,
    input.conversationId,
  )
  return Boolean(conv && conv.contact_id === input.contactId)
}

export function readClientWebState(
  db: ClinicDb,
  clock: Clock,
  input: { tenantId: string; contactId: string; conversationId: string },
): ClientWebClinicState | null {
  if (!sessionOwnsConversation(db, input)) return null
  const contact = db.get<{ display_name: string | null; preferred_name: string | null; birthday_month: number | null }>(
    'SELECT display_name, preferred_name, birthday_month FROM contacts WHERE tenant_id = ? AND id = ?',
    input.tenantId,
    input.contactId,
  )
  if (!contact) return null
  const tz = db.get<{ timezone: string }>(
    'SELECT timezone FROM clinic_settings WHERE tenant_id = ?',
    input.tenantId,
  )
  const gb = db.get<{ google_business_url: string | null }>(
    'SELECT google_business_url FROM clinic_settings WHERE tenant_id = ?',
    input.tenantId,
  )
  const now = clock.nowMs()
  const upcoming = loadUpcomingAppointments(db, input.tenantId, input.contactId, now, 20)
  const requests = listOpenRequests(db, input.tenantId, input.contactId, clock)
  const cancelAsked = new Set(requests.flatMap((r) => (r.kind === 'cancel' && r.appointmentId ? [r.appointmentId] : [])))
  const locationUrl = gb?.google_business_url?.trim() || null
  return {
    firstName: clientWebGreetingName(contact.preferred_name, contact.display_name),
    birthdayKnown: contact.birthday_month !== null,
    timezone: tz?.timezone ?? 'America/Sao_Paulo',
    locationUrl,
    address: addressFromMapUrl(locationUrl),
    suggestedLine: suggestedSexForContact(db, input.tenantId, input.contactId),
    appointments: upcoming.map((a) => {
      const pro = db.get<{ name: string | null }>(
        'SELECT name FROM resources WHERE tenant_id = ? AND id = ?',
        input.tenantId,
        a.professionalId,
      )
      const visit = visitCardFields(db, input.tenantId, a.id, a.serviceId)
      return {
        id: a.id,
        serviceName: a.serviceName,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        serviceId: a.serviceId,
        professionalId: a.professionalId,
        professionalName: pro?.name?.trim() || 'Profissional',
        hasPaidSignal: hasPaidSignal(db, input.tenantId, a.id),
        zoneNames: visit.zoneNames,
        comboName: visit.comboName,
        priceCents: visit.priceCents,
        cancelRequested: cancelAsked.has(a.id),
      }
    }),
    lastVisit: readLastVisit(db, input.tenantId, input.contactId, now),
    popularServiceIds: readPopularServiceIds(db, input.tenantId, now),
    pendingSignals: readPendingSignals(db, input.tenantId, input.contactId, now),
    requests: requests.map((r) => ({
      id: r.id,
      kind: r.kind,
      serviceId: r.serviceId,
      serviceName: r.serviceName,
      zoneIds: r.zoneIds,
      zoneNames: r.zoneNames,
      line: r.line,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      professionalId: r.professionalId,
      professionalName: r.professionalName,
      appointmentId: r.appointmentId,
      createdAt: r.createdAt,
    })),
  }
}
