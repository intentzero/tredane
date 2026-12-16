/**
 * Mensagens determinísticas de resultado após commit (S4 / DEC-061).
 * Sucesso só se anuncia depois do commit; falha de envio → comunicação pendente (H7).
 */
import type { Clock } from '../../db/clock'
import {
  PROPOSAL_RESULT_CLIENT_REQUEST_PREFIX,
  PROPOSAL_SEND_ACTOR,
  PROPOSAL_SEND_ACTOR_DISPLAY,
  type ProposalResultKind,
} from '../constants'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller, workerCaller } from '../envelopes'
import { NotFoundError, ValidationError } from '../errors'
import { insertMessage } from '../inbox/messages'
import { sendOutboundMessageOp } from '../inbox/operations'
import { requireConversation, touchConversationMessage } from '../inbox/conversations'
import { messagingWindowForConversation } from '../inbox/window'
import type { MessageRow } from '../inbox/types'
import type { OutboundMessageRow } from '../inbox/outbound'
import { assertClinicSchemaReady } from '../migrations'
import { insertOutboxEvent, type OutboxRow } from '../outbox'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import {
  findProposalByResultOutboundId,
  getProposal,
  linkProposalResult,
} from './proposals'
import {
  openPendingCommunication,
  resolvePendingByProposalKind,
} from './pending-communication'
import { readZoneSnapshots } from '../config/zones'
import { readComboSnapshot } from '../config/combos'
import { sendPostBookingFollowupOp } from '../followup/post-booking'
import { locationMapLink } from '../ai/location-map-offer'
import { intentWithChoices } from '../channel/intent'
import {
  proposalBookedMapUrl,
  proposalResultClientRequestId,
  renderProposalResultBody,
} from './render'
import type { AppointmentProposalRow } from './types'

export type SendProposalResultOutcome =
  | {
      status: 'queued'
      proposal: AppointmentProposalRow
      message: MessageRow
      outbound: OutboundMessageRow
      duplicate: boolean
      body: string
      outbox: OutboxRow[]
    }
  | {
      status: 'handed_off_closed_window'
      proposal: AppointmentProposalRow
      systemMessage: MessageRow
      body: string
      outbox: OutboxRow[]
    }
  | {
      status: 'already_queued'
      proposal: AppointmentProposalRow
      outbox: OutboxRow[]
    }

function startsAtFromEventJson(raw: string | null | undefined): number | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { startsAt?: unknown }
    return typeof parsed.startsAt === 'number' && Number.isFinite(parsed.startsAt)
      ? parsed.startsAt
      : null
  } catch {
    return null
  }
}

/**
 * Horário civil do compromisso *antes* da remarcação (DEC-091 / DEC-198).
 *
 * A remarcação web move a mesma linha (`replacesAppointmentId` = id actual).
 * Quando o recibo corre depois do commit, `appointments.starts_at` já é o novo —
 * ler a linha viva dava «Remarcado: de X para X». Preferimos o `previous_json`
 * do evento `rescheduled` cuja chegada bate com a proposta; senão o evento mais
 * recente; só caímos na linha viva se ainda diferir da proposta (pré-move).
 */
export function resolveReplacedStartsAt(
  db: ClinicDb,
  tenantId: string,
  proposal: Pick<AppointmentProposalRow, 'replacesAppointmentId' | 'startsAt'>,
): number | null {
  const appointmentId = proposal.replacesAppointmentId?.trim() || null
  if (!appointmentId) return null

  const events = db.all<{ previous_json: string | null; new_json: string | null }>(
    `SELECT previous_json, new_json FROM appointment_events
     WHERE tenant_id = ? AND appointment_id = ? AND operation = 'rescheduled'
     ORDER BY occurred_at DESC, id DESC`,
    tenantId,
    appointmentId,
  )
  let latestPrev: number | null = null
  for (const row of events) {
    const prev = startsAtFromEventJson(row.previous_json)
    if (prev == null) continue
    if (latestPrev == null) latestPrev = prev
    const next = startsAtFromEventJson(row.new_json)
    if (next == null || next === proposal.startsAt) return prev
  }
  if (latestPrev != null) return latestPrev

  const live = db.get<{ starts_at: number }>(
    `SELECT starts_at FROM appointments WHERE tenant_id = ? AND id = ?`,
    tenantId,
    appointmentId,
  )?.starts_at
  if (live != null && Number.isFinite(live) && live !== proposal.startsAt) return live
  return null
}

/**
 * Envia o texto fixo de resultado. Nunca inventa sucesso antes do commit —
 * o chamador (S5) só invoca depois de book / slot_refused / pix path.
 */
export function sendProposalResultMessageOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: {
    proposalId: string
    resultKind: ProposalResultKind
    /** #511 — horários livres do mesmo pedido no corpo (expirada / vaga perdida). */
    alternativesListing?: string | null
    /** DEC-086 / baseline 15/11: follow-up depois do Agendado na mesma cadeia (item 10). */
    postBookingAppointmentId?: string | null
    /** DEC-197: `web` acrescenta o recibo «Não foi você?» ao texto de marcado. */
    channel?: 'whatsapp' | 'web'
    /**
     * Instantâneo do horário substituído (opcional). Sem isto, resolve-se via
     * `appointment_events` / linha viva — ver {@link resolveReplacedStartsAt}.
     */
    replacedStartsAt?: number | null
  },
  clock: Clock,
): SendProposalResultOutcome {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const proposal = getProposal(db, meta.tenantId, input.proposalId)
  if (!proposal) throw new NotFoundError('proposal_not_found', 'Proposta não encontrada')

  if (proposal.resultOutboundId && proposal.resultKind === input.resultKind) {
    return { status: 'already_queued', proposal, outbox: [] }
  }
  // DEC-202 / ADR-0018 §8 eng. #4: canal web — a página já mostra o erro; não espalhar
  // «Horário já não está livre… Tenho … Qual fica melhor?» no WhatsApp.
  if (
    input.channel === 'web' &&
    (input.resultKind === 'slot_refused' || input.resultKind === 'expired')
  ) {
    if (proposal.resultKind === input.resultKind) {
      return { status: 'already_queued', proposal, outbox: [] }
    }
    linkProposalResult(
      db,
      meta.tenantId,
      proposal.id,
      { resultKind: input.resultKind },
      clock,
    )
    return {
      status: 'already_queued',
      proposal: getProposal(db, meta.tenantId, proposal.id)!,
      outbox: [],
    }
  }

  requireConversation(db, meta.tenantId, proposal.conversationId)
  const window = messagingWindowForConversation(
    db,
    meta.tenantId,
    proposal.conversationId,
    clock.nowMs(),
  )
  // DEC-174: variantes no rótulo; rodapé de dúvida só se o follow-up DEC-086 não seguir
  // (mesma janela 24 h que `appendPostBookingFollowup` exige).
  const zones =
    input.resultKind === 'booked'
      ? readZoneSnapshots(db, meta.tenantId, 'proposal', proposal.id)
      : []
  const replacedStartsAt =
    input.resultKind === 'booked' && proposal.replacesAppointmentId
      ? input.replacedStartsAt != null && Number.isFinite(input.replacedStartsAt)
        ? input.replacedStartsAt
        : resolveReplacedStartsAt(db, meta.tenantId, proposal)
      : null
  const combo =
    input.resultKind === 'booked' ? readComboSnapshot(db, meta.tenantId, 'proposal', proposal.id) : null
  const body = renderProposalResultBody(proposal, input.resultKind, {
    alternativesListing: input.alternativesListing,
    ...(input.resultKind === 'booked'
      ? {
          zones,
          combo,
          omitDoubtFallback: window.open,
          ...(input.channel === 'web' ? { webReceipt: true } : {}),
          ...(replacedStartsAt != null ? { replacedStartsAt } : {}),
        }
      : {}),
  })
  const clientRequestId = proposalResultClientRequestId(
    proposal.id,
    proposal.version,
    input.resultKind,
  )

  if (!window.open) {
    const now = clock.nowMs()
    const systemMessage = insertMessage(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: proposal.conversationId,
        direction: 'system',
        body:
          `Resultado «${input.resultKind}» pronto, mas a janela WhatsApp está fechada. ` +
          `Comunicação pendente — a equipe deve avisar o cliente. Texto: ${body}`,
        externalMessageId: null,
        deliveryState: 'received',
        authorClerkUserId: PROPOSAL_SEND_ACTOR,
        authorDisplayName: PROPOSAL_SEND_ACTOR_DISPLAY,
        createdAt: now,
      },
      clock,
    )
    touchConversationMessage(db, {
      tenantId: meta.tenantId,
      conversationId: proposal.conversationId,
      preview: systemMessage.body,
      direction: 'system',
      at: now,
      bumpUnread: true,
      reopenIfClosed: true,
    })
    linkProposalResult(
      db,
      meta.tenantId,
      proposal.id,
      { resultKind: input.resultKind },
      clock,
    )
    openPendingCommunication(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: proposal.conversationId,
        contactId: proposal.contactId,
        proposalId: proposal.id,
        kind: 'result_send',
        messageId: systemMessage.id,
        detailText: `Resultado ${input.resultKind} não enviado (janela fechada)`,
      },
      clock,
    )
    const outbox = insertOutboxEvent(
      db,
      {
        tenantId: meta.tenantId,
        type: 'message.created',
        aggregateType: 'message',
        aggregateId: systemMessage.id,
        idempotencyKey: `proposal.result.handoff:${proposal.id}:${input.resultKind}`,
        payload: {
          conversationId: proposal.conversationId,
          messageId: systemMessage.id,
          direction: 'system',
          proposalId: proposal.id,
          resultKind: input.resultKind,
        },
      },
      clock,
    )
    return {
      status: 'handed_off_closed_window',
      proposal: getProposal(db, meta.tenantId, proposal.id)!,
      systemMessage,
      body,
      outbox: [outbox],
    }
  }

  // DEC-211 opção B: Agendado / Remarcado com localização → cta_url «Abrir mapa»
  // (mesmo padrão da FAQ; Meta não cola URL cru no corpo).
  const mapUrl =
    input.resultKind === 'booked' ? proposalBookedMapUrl(proposal) : null
  let sent
  try {
    sent = sendOutboundMessageOp(
      db,
      caller.actorId ? caller : workerCaller(meta.tenantId, PROPOSAL_SEND_ACTOR),
      {
        conversationId: proposal.conversationId,
        intent: intentWithChoices('proposta', body, mapUrl ? { link: locationMapLink(mapUrl) } : null),
        clientRequestId,
        authorClerkUserId: PROPOSAL_SEND_ACTOR,
        authorDisplayName: PROPOSAL_SEND_ACTOR_DISPLAY,
      },
      clock,
    )
  } catch (err) {
    openPendingCommunication(
      db,
      {
        tenantId: meta.tenantId,
        conversationId: proposal.conversationId,
        contactId: proposal.contactId,
        proposalId: proposal.id,
        kind: 'result_send',
        detailText: err instanceof Error ? err.message.slice(0, 200) : 'falha_resultado',
      },
      clock,
    )
    if (err instanceof ValidationError) throw err
    throw err
  }

  linkProposalResult(
    db,
    meta.tenantId,
    proposal.id,
    {
      resultOutboundId: sent.value.outbound.id,
      resultKind: input.resultKind,
    },
    clock,
  )
  openPendingCommunication(
    db,
    {
      tenantId: meta.tenantId,
      conversationId: proposal.conversationId,
      contactId: proposal.contactId,
      proposalId: proposal.id,
      kind: 'result_send',
      outboundId: sent.value.outbound.id,
      messageId: sent.value.message.id,
      detailText: `Aguardando envio do resultado ${input.resultKind}`,
    },
    clock,
  )

  // DEC-086 / P10 item 10: «Posso ajudar…» só após o Agendado ser entregue (reconcile).
  const outbox = sent.outbox

  return {
    status: 'queued',
    proposal: getProposal(db, meta.tenantId, proposal.id)!,
    message: sent.value.message,
    outbound: sent.value.outbound,
    duplicate: sent.value.duplicate,
    body,
    outbox,
  }
}

export function reconcileProposalResultOutboundSend(
  db: ClinicDb,
  tenantId: string,
  outbound: OutboundMessageRow,
  outcome: 'succeeded' | 'failed' | 'uncertain',
  clock: Clock,
  caller: ClinicCaller = workerCaller(tenantId, PROPOSAL_SEND_ACTOR),
  /**
   * URL https da página para o follow-up «Posso ajudar…» (cta_url Abrir agenda).
   * Sem URL → reply legado Abrir agenda|Terminar.
   */
  agendaUrl?: string | null,
): { proposal: AppointmentProposalRow | null; outbox: OutboxRow[] } {
  if (
    !outbound.clientRequestId.startsWith(PROPOSAL_RESULT_CLIENT_REQUEST_PREFIX) &&
    !findProposalByResultOutboundId(db, tenantId, outbound.id)
  ) {
    return { proposal: null, outbox: [] }
  }
  const proposal =
    findProposalByResultOutboundId(db, tenantId, outbound.id) ??
    (() => {
      const m = /^proposal\.result:([^:]+):v(\d+):([^:]+)$/.exec(outbound.clientRequestId)
      return m ? getProposal(db, tenantId, m[1]!) : null
    })()
  if (!proposal) return { proposal: null, outbox: [] }

  linkProposalResult(
    db,
    tenantId,
    proposal.id,
    { resultOutboundId: outbound.id, resultKind: proposal.resultKind },
    clock,
  )

  if (outcome === 'succeeded') {
    resolvePendingByProposalKind(db, tenantId, proposal.id, 'result_send', clock)
  } else {
    openPendingCommunication(
      db,
      {
        tenantId,
        conversationId: proposal.conversationId,
        contactId: proposal.contactId,
        proposalId: proposal.id,
        kind: 'result_send',
        outboundId: outbound.id,
        messageId: outbound.messageId,
        detailText:
          outcome === 'uncertain'
            ? 'Resultado com envio incerto — sem retry cego'
            : outbound.failureReason ?? 'Falha no envio do resultado',
      },
      clock,
    )
  }

  let outbox: OutboxRow[] = []
  const fresh = getProposal(db, tenantId, proposal.id)
  const appointmentId = fresh?.appointmentId?.trim() || null
  if (
    outcome === 'succeeded' &&
    fresh?.resultKind === 'booked' &&
    appointmentId &&
    fresh.conversationId
  ) {
    const agCreated =
      db.get<{ created_at: number }>(`SELECT created_at FROM messages WHERE id = ?`, outbound.messageId)
        ?.created_at ?? clock.nowMs()
    const followClock: Clock = {
      nowMs: () => Math.max(clock.nowMs(), agCreated + 1),
    }
    const follow = sendPostBookingFollowupOp(
      db,
      caller,
      { conversationId: fresh.conversationId, appointmentId, agendaUrl },
      followClock,
    )
    if (follow.status === 'queued') outbox = follow.outbox
  }

  return { proposal: fresh, outbox }
}
