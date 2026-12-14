/**
 * DEC-320 (3): pedidos da página da cliente à equipe, guardados no DO da clínica.
 *
 * Dois tipos: `book` (serviço com sinal combinado pela equipe, DEC-287: a página não marca) e
 * `cancel` (cancelar uma marcação com sinal pago, DEC-232 (3): a equipe conclui). A cliente vê o
 * pedido no Início, pode mudá-lo (um pedido `book` novo substitui o anterior) ou desistir; a equipe
 * vê o mesmo pedido na agenda do contato e pode fechá-lo.
 *
 * O pedido fecha sozinho, na leitura, quando o efeito já aconteceu: uma marcação nova do contacto
 * criada depois do pedido (`book` → `booked`), a marcação cancelada (`cancel` → `cancelled`) ou a
 * hora pedida passou (`expired`). Nada aqui marca, cancela ou envia mensagens.
 */
import type { Clock } from '../db/clock'
import { newId } from '../clinic/ids'
import type { ClinicDb } from '../clinic/store'

export type ClientWebRequestKind = 'book' | 'cancel'
export type ClientWebRequestState = 'open' | 'withdrawn' | 'booked' | 'cancelled' | 'closed' | 'expired'

export type ClientWebRequest = {
  id: string
  kind: ClientWebRequestKind
  state: ClientWebRequestState
  serviceId: string
  serviceName: string
  zoneIds: string[]
  zoneNames: string[]
  line: 'feminino' | 'masculino' | null
  startsAt: number
  endsAt: number
  professionalId: string | null
  professionalName: string | null
  appointmentId: string | null
  createdAt: number
  closedAt: number | null
  closedBy: string | null
}

type Row = {
  id: string
  kind: ClientWebRequestKind
  state: ClientWebRequestState
  service_id: string
  service_name: string
  zone_ids_json: string
  zone_names_json: string
  line: string | null
  starts_at: number
  ends_at: number
  professional_id: string | null
  professional_name: string | null
  appointment_id: string | null
  created_at: number
  closed_at: number | null
  closed_by: string | null
}

const COLS = `id, kind, state, service_id, service_name, zone_ids_json, zone_names_json, line, starts_at,
  ends_at, professional_id, professional_name, appointment_id, created_at, closed_at, closed_by`

function strList(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function fromRow(r: Row): ClientWebRequest {
  return {
    id: r.id,
    kind: r.kind,
    state: r.state,
    serviceId: r.service_id,
    serviceName: r.service_name,
    zoneIds: strList(r.zone_ids_json),
    zoneNames: strList(r.zone_names_json),
    line: r.line === 'feminino' || r.line === 'masculino' ? r.line : null,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    professionalId: r.professional_id,
    professionalName: r.professional_name,
    appointmentId: r.appointment_id,
    createdAt: r.created_at,
    closedAt: r.closed_at,
    closedBy: r.closed_by,
  }
}

function close(db: ClinicDb, tenantId: string, id: string, state: ClientWebRequestState, by: string, now: number): void {
  db.run(
    `UPDATE client_web_requests SET state = ?, closed_at = ?, closed_by = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ? AND state = 'open'`,
    state,
    now,
    by,
    now,
    tenantId,
    id,
  )
}

export type OpenBookRequestInput = {
  contactId: string
  conversationId: string
  serviceId: string
  serviceName: string
  zoneIds: string[]
  zoneNames: string[]
  line: 'feminino' | 'masculino' | null
  startsAt: number
  endsAt: number
  professionalId: string | null
  professionalName: string | null
}

/** Guarda o pedido de marcação; o pedido `book` aberto anterior do contacto passa a `withdrawn` («Mudar o pedido»). */
export function openBookRequest(db: ClinicDb, tenantId: string, input: OpenBookRequestInput, clock: Clock): ClientWebRequest {
  const now = clock.nowMs()
  for (const r of db.all<{ id: string }>(
    `SELECT id FROM client_web_requests WHERE tenant_id = ? AND contact_id = ? AND kind = 'book' AND state = 'open'`,
    tenantId,
    input.contactId,
  )) {
    close(db, tenantId, r.id, 'withdrawn', 'contact:web', now)
  }
  const id = newId('cwr')
  db.run(
    `INSERT INTO client_web_requests (id, tenant_id, contact_id, conversation_id, kind, state, service_id, service_name,
       zone_ids_json, zone_names_json, line, starts_at, ends_at, professional_id, professional_name, appointment_id,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, 'book', 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    id,
    tenantId,
    input.contactId,
    input.conversationId,
    input.serviceId,
    input.serviceName,
    JSON.stringify(input.zoneIds),
    JSON.stringify(input.zoneNames),
    input.line,
    input.startsAt,
    input.endsAt,
    input.professionalId,
    input.professionalName,
    now,
    now,
  )
  return getRequest(db, tenantId, id) as ClientWebRequest
}

/** Guarda o pedido de cancelamento de uma marcação com sinal pago; idempotente por marcação. */
export function openCancelRequest(
  db: ClinicDb,
  tenantId: string,
  input: { contactId: string; conversationId: string; appointmentId: string },
  clock: Clock,
): ClientWebRequest | null {
  const existing = db.get<Row>(
    `SELECT ${COLS} FROM client_web_requests
     WHERE tenant_id = ? AND contact_id = ? AND kind = 'cancel' AND state = 'open' AND appointment_id = ?`,
    tenantId,
    input.contactId,
    input.appointmentId,
  )
  if (existing) return fromRow(existing)
  const apt = db.get<{
    service_id: string
    service_name: string | null
    starts_at: number
    ends_at: number
    professional_id: string
    professional_name: string | null
  }>(
    `SELECT a.service_id, s.name AS service_name, a.starts_at, a.ends_at, a.professional_id, r.name AS professional_name
     FROM appointments a
     LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
     LEFT JOIN resources r ON r.tenant_id = a.tenant_id AND r.id = a.professional_id
     WHERE a.tenant_id = ? AND a.id = ? AND a.contact_id = ? AND a.status = 'confirmed'`,
    tenantId,
    input.appointmentId,
    input.contactId,
  )
  if (!apt) return null
  const now = clock.nowMs()
  const id = newId('cwr')
  db.run(
    `INSERT INTO client_web_requests (id, tenant_id, contact_id, conversation_id, kind, state, service_id, service_name,
       zone_ids_json, zone_names_json, line, starts_at, ends_at, professional_id, professional_name, appointment_id,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, 'cancel', 'open', ?, ?, '[]', '[]', NULL, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    tenantId,
    input.contactId,
    input.conversationId,
    apt.service_id,
    apt.service_name ?? 'Atendimento',
    apt.starts_at,
    apt.ends_at,
    apt.professional_id,
    apt.professional_name?.trim() || null,
    input.appointmentId,
    now,
    now,
  )
  return getRequest(db, tenantId, id)
}

export function getRequest(db: ClinicDb, tenantId: string, id: string): ClientWebRequest | null {
  const r = db.get<Row>(`SELECT ${COLS} FROM client_web_requests WHERE tenant_id = ? AND id = ?`, tenantId, id)
  return r ? fromRow(r) : null
}

/** Fecha os pedidos abertos cujo efeito já aconteceu ou cuja hora passou. */
export function reconcileRequests(db: ClinicDb, tenantId: string, contactId: string, clock: Clock): void {
  const now = clock.nowMs()
  const open = db.all<Row>(
    `SELECT ${COLS} FROM client_web_requests WHERE tenant_id = ? AND contact_id = ? AND state = 'open'`,
    tenantId,
    contactId,
  )
  for (const r of open) {
    if (r.kind === 'book') {
      const booked = db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM appointments
         WHERE tenant_id = ? AND contact_id = ? AND status = 'confirmed' AND created_at >= ?`,
        tenantId,
        contactId,
        r.created_at,
      )
      if ((booked?.n ?? 0) > 0) close(db, tenantId, r.id, 'booked', 'system', now)
      else if (r.starts_at <= now) close(db, tenantId, r.id, 'expired', 'system', now)
      continue
    }
    const apt = db.get<{ status: string; starts_at: number }>(
      'SELECT status, starts_at FROM appointments WHERE tenant_id = ? AND id = ?',
      tenantId,
      r.appointment_id ?? '',
    )
    if (!apt || apt.status === 'cancelled') close(db, tenantId, r.id, 'cancelled', 'system', now)
    else if (apt.starts_at <= now) close(db, tenantId, r.id, 'expired', 'system', now)
  }
}

/** Pedidos abertos do contacto, mais recentes primeiro (depois de reconciliar). */
export function listOpenRequests(db: ClinicDb, tenantId: string, contactId: string, clock: Clock): ClientWebRequest[] {
  reconcileRequests(db, tenantId, contactId, clock)
  return db
    .all<Row>(
      `SELECT ${COLS} FROM client_web_requests
       WHERE tenant_id = ? AND contact_id = ? AND state = 'open'
       ORDER BY created_at DESC, id DESC`,
      tenantId,
      contactId,
    )
    .map(fromRow)
}

/** «Desistir» na página: só o próprio contacto e só um pedido aberto. */
export function withdrawRequest(
  db: ClinicDb,
  tenantId: string,
  input: { contactId: string; requestId: string },
  clock: Clock,
): 'withdrawn' | 'not_found' {
  const r = db.get<{ state: string }>(
    'SELECT state FROM client_web_requests WHERE tenant_id = ? AND id = ? AND contact_id = ?',
    tenantId,
    input.requestId,
    input.contactId,
  )
  if (!r || r.state !== 'open') return 'not_found'
  close(db, tenantId, input.requestId, 'withdrawn', 'contact:web', clock.nowMs())
  return 'withdrawn'
}

/** A equipe fecha o pedido no painel (recusou, combinou de outra forma ou já tratou). */
export function closeRequestByTeam(
  db: ClinicDb,
  tenantId: string,
  input: { contactId: string; requestId: string; actor: string },
  clock: Clock,
): 'closed' | 'not_found' {
  const r = db.get<{ state: string }>(
    'SELECT state FROM client_web_requests WHERE tenant_id = ? AND id = ? AND contact_id = ?',
    tenantId,
    input.requestId,
    input.contactId,
  )
  if (!r || r.state !== 'open') return 'not_found'
  close(db, tenantId, input.requestId, 'closed', input.actor, clock.nowMs())
  return 'closed'
}
