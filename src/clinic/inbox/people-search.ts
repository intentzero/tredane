import type { Clock } from '../../db/clock'
import type { ConversationStatus, MessageDirection, OpportunityStage } from '../constants'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { listContactsDirectory, NEEDS_PERSON_SQL } from './conversations'
import type { ContactDirectoryItem } from './types'
import { makeWaitAlertCalculator } from './wait-alert'

/** Abaixo disto a busca não consulta nada: uma letra acha meia clínica. */
export const PEOPLE_SEARCH_MIN_CHARS = 2
export const PEOPLE_SEARCH_LIMIT = 8

/** A conversa que a busca mostra: a aberta mais recente ou, sem aberta, a última. */
export type PersonSearchConversation = {
  id: string
  status: ConversationStatus
  assigneeClerkUserId: string | null
  assigneeDisplayName: string | null
  lastMessageAt: number | null
  lastMessageDirection: MessageDirection | null
  unreadCount: number
  needsPerson: boolean
  /** DEC-231(1): a espera fica em âmbar a partir deste instante; só com a cliente à espera. */
  waitAlertAt: number | null
}

/** Etapa do ciclo mais recente; `open` false = ciclo já fechado (Concluído ou Perdido). */
export type PersonSearchStage = { stage: OpportunityStage; open: boolean }

export type PersonSearchItem = ContactDirectoryItem & {
  conversation: PersonSearchConversation | null
  stage: PersonSearchStage | null
}

/**
 * Telefone escrito com máscara («(11) 90000-0142») procura-se só pelos dígitos,
 * porque o `wa_id` guarda só dígitos. Nome continua como foi escrito.
 */
export function normalizePeopleQuery(raw: string | null | undefined): string {
  const q = (raw ?? '').trim()
  if (/^[\d\s()+.-]+$/.test(q)) return q.replace(/\D/g, '')
  return q
}

/**
 * Busca única do painel (DEC-269(c)): a pessoa, com a conversa, a etapa, a próxima
 * marcação e a última visita. Só leitura; tudo vem do SQLite desta clínica.
 */
export function searchPeopleOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { q?: string | null; limit?: number },
  clock: Clock,
): { people: PersonSearchItem[] } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const q = normalizePeopleQuery(input.q)
  if (q.length < PEOPLE_SEARCH_MIN_CHARS) return { people: [] }
  const limit = Math.min(Math.max(input.limit ?? PEOPLE_SEARCH_LIMIT, 1), 20)
  const nowMs = clock.nowMs()
  const { items } = listContactsDirectory(db, meta.tenantId, { q, limit, nowMs })
  if (items.length === 0) return { people: [] }

  const ids = items.map((c) => c.id)
  const conversations = latestConversationByContact(db, meta.tenantId, ids)
  const stages = latestStageByContact(db, meta.tenantId, ids)
  const waitAlertAt = makeWaitAlertCalculator(db, meta.tenantId, clock)

  return {
    people: items.map((contact) => {
      const conv = conversations.get(contact.id) ?? null
      const waiting =
        conv != null &&
        conv.status !== 'closed' &&
        conv.lastMessageDirection === 'inbound' &&
        conv.lastMessageAt != null
      return {
        ...contact,
        conversation: conv
          ? { ...conv, waitAlertAt: waiting ? waitAlertAt(conv.lastMessageAt!) : null }
          : null,
        stage: stages.get(contact.id) ?? null,
      }
    }),
  }
}

function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ')
}

function latestConversationByContact(
  db: ClinicDb,
  tenantId: string,
  contactIds: string[],
): Map<string, Omit<PersonSearchConversation, 'waitAlertAt'>> {
  const rows = db.all<{
    id: string
    contact_id: string
    status: ConversationStatus
    assignee_clerk_user_id: string | null
    assignee_display_name: string | null
    last_message_at: number | null
    last_message_direction: MessageDirection | null
    unread_count: number
    needs_person: number
  }>(
    `SELECT c.id, c.contact_id, c.status, c.assignee_clerk_user_id, c.assignee_display_name,
            c.last_message_at, c.last_message_direction, c.unread_count,
            CASE WHEN ${NEEDS_PERSON_SQL} THEN 1 ELSE 0 END AS needs_person
     FROM conversations c
     WHERE c.tenant_id = ? AND c.contact_id IN (${placeholders(contactIds.length)})
     ORDER BY CASE WHEN c.status = 'closed' THEN 1 ELSE 0 END,
              IFNULL(c.last_message_at, c.updated_at) DESC,
              c.id`,
    tenantId,
    ...contactIds,
  )
  const map = new Map<string, Omit<PersonSearchConversation, 'waitAlertAt'>>()
  for (const r of rows) {
    if (map.has(r.contact_id)) continue
    map.set(r.contact_id, {
      id: r.id,
      status: r.status,
      assigneeClerkUserId: r.assignee_clerk_user_id,
      assigneeDisplayName: r.assignee_display_name,
      lastMessageAt: r.last_message_at,
      lastMessageDirection: r.last_message_direction,
      unreadCount: r.unread_count,
      needsPerson: r.needs_person === 1,
    })
  }
  return map
}

function latestStageByContact(
  db: ClinicDb,
  tenantId: string,
  contactIds: string[],
): Map<string, PersonSearchStage> {
  const rows = db.all<{ contact_id: string; stage: OpportunityStage; status: 'open' | 'closed' }>(
    `SELECT o.contact_id, o.stage, o.status
     FROM opportunities o
     WHERE o.tenant_id = ? AND o.contact_id IN (${placeholders(contactIds.length)})
     ORDER BY CASE WHEN o.status = 'open' THEN 0 ELSE 1 END, o.updated_at DESC, o.id`,
    tenantId,
    ...contactIds,
  )
  const map = new Map<string, PersonSearchStage>()
  for (const r of rows) {
    if (map.has(r.contact_id)) continue
    // DEC-228: «Horário proposto» lê-se como Em atendimento.
    const stage: OpportunityStage = r.stage === 'horario_proposto' ? 'em_atendimento' : r.stage
    map.set(r.contact_id, { stage, open: r.status === 'open' })
  }
  return map
}
