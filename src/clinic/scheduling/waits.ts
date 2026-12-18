/**
 * O que espera por você na agenda (DEC-372 (1)): a regra única de «Precisa de você».
 *
 * Antes havia duas: o Início contava Pix e pergunta de presença pelo servidor e a Agenda
 * contava, no cliente, as presenças de hoje por marcar e os Pix do dia carregado. Com 20
 * presenças por marcar, o Início dizia «Tudo em dia» e a Agenda «Precisa de você · 20».
 * Agora as duas leem esta lista: o Início junta-lhe as conversas (`buildHomeQueue`) e a Agenda
 * recebe-a inteira na resposta (`AgendaViewResult.waits`), sem depender do intervalo pedido.
 *
 * - **attendance**: marcação confirmada de hoje (fuso da clínica) que já começou e ainda não
 *   tem «Chegou» nem «Não veio» (DEC-235 (3)).
 * - **pix**: sinal Pix à espera de pagamento e ainda no prazo (DEC-236).
 * - **presence**: marcação futura com a pergunta de presença enviada e sem resposta (DEC-234).
 */
import { contactDisplayLabel } from '../inbox/contact-label'
import { primaryAddressJoin } from '../contacts'
import type { ClinicDb } from '../store'
import { clinicCivilDateFromUtc, clinicDayBounds } from './timezone'

export type AgendaWait =
  | {
      kind: 'attendance'
      key: string
      appointmentId: string
      contactLabel: string
      conversationId: string | null
      professionalId: string
      startsAt: number
    }
  | {
      kind: 'pix'
      key: string
      chargeId: string
      contactLabel: string
      conversationId: string | null
      professionalId: string | null
      amountCents: number
      startsAt: number | null
      expiresAt: number | null
    }
  | {
      kind: 'presence'
      key: string
      appointmentId: string
      contactLabel: string
      conversationId: string | null
      professionalId: string
      startsAt: number
      deadlineAt: number | null
    }

/** Ordem da lista: presenças por marcar (as mais antigas primeiro), Pix (vence primeiro), presença perguntada (prazo). */
export function listAgendaWaits(db: ClinicDb, tenantId: string, timezone: string, now: number): AgendaWait[] {
  const dayStartsAt = clinicDayBounds(timezone, clinicCivilDateFromUtc(timezone, now)).dayStartsAt
  const waits: AgendaWait[] = []

  const attendance = db.all<{
    id: string
    contact_label: string | null
    conversation_id: string | null
    professional_id: string
    starts_at: number
  }>(
    `SELECT id, contact_label, conversation_id, professional_id, starts_at FROM appointments
      WHERE tenant_id = ? AND status = 'confirmed' AND attendance IS NULL
        AND starts_at >= ? AND starts_at <= ?
      ORDER BY starts_at, id`,
    tenantId,
    dayStartsAt,
    now,
  )
  for (const r of attendance) {
    waits.push({
      kind: 'attendance',
      key: `attendance:${r.id}`,
      appointmentId: r.id,
      contactLabel: contactDisplayLabel(r.contact_label, null),
      conversationId: r.conversation_id,
      professionalId: r.professional_id,
      startsAt: r.starts_at,
    })
  }

  const pix = db.all<{
    id: string
    conversation_id: string | null
    professional_id: string | null
    amount_cents: number
    starts_at: number | null
    expires_at: number | null
    display_name: string | null
    address: string | null
  }>(
    `SELECT p.id, p.conversation_id, p.professional_id, p.amount_cents, p.starts_at, p.expires_at,
            ct.display_name, ca.address
       FROM pix_charges p
       LEFT JOIN contacts ct ON ct.tenant_id = p.tenant_id AND ct.id = p.contact_id
       ${primaryAddressJoin()}
      WHERE p.tenant_id = ? AND p.status = 'awaiting_payment'
        AND (p.expires_at IS NULL OR p.expires_at > ?)
      ORDER BY p.expires_at IS NULL, p.expires_at, p.id`,
    tenantId,
    now,
  )
  for (const r of pix) {
    waits.push({
      kind: 'pix',
      key: `pix:${r.id}`,
      chargeId: r.id,
      contactLabel: contactDisplayLabel(r.display_name, r.address),
      conversationId: r.conversation_id,
      professionalId: r.professional_id,
      amountCents: Number(r.amount_cents),
      startsAt: r.starts_at,
      expiresAt: r.expires_at,
    })
  }

  const presence = db.all<{
    id: string
    contact_label: string | null
    conversation_id: string | null
    professional_id: string
    starts_at: number
    presence_deadline_at: number | null
  }>(
    `SELECT id, contact_label, conversation_id, professional_id, starts_at, presence_deadline_at
       FROM appointments
      WHERE tenant_id = ? AND status = 'confirmed'
        AND presence_state = 'asked' AND starts_at > ?
      ORDER BY presence_deadline_at IS NULL, presence_deadline_at, starts_at, id`,
    tenantId,
    now,
  )
  for (const r of presence) {
    waits.push({
      kind: 'presence',
      key: `presence:${r.id}`,
      appointmentId: r.id,
      contactLabel: contactDisplayLabel(r.contact_label, null),
      conversationId: r.conversation_id,
      professionalId: r.professional_id,
      startsAt: r.starts_at,
      deadlineAt: r.presence_deadline_at,
    })
  }
  return waits
}
