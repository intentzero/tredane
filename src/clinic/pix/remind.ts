/**
 * «Lembrar» da fila do Início (DEC-271(a)): reenvia à cliente a mesma mensagem da cobrança
 * Pix ainda à espera, com o mesmo código e o prazo que já corre. Não cria cobrança nova,
 * não muda o prazo e não reserva horário (DEC-047).
 */
import type { Clock } from '../../db/clock'
import { writeOperationalAudit } from '../audit'
import { getContact } from '../contacts'
import { getService } from '../config/services'
import { readZoneSnapshots, zoneLabel } from '../config/zones'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { ConflictError, NotFoundError, ValidationError } from '../errors'
import { sendOutboundMessageOp } from '../inbox/operations'
import { messagingWindowForConversation } from '../inbox/window'
import { assertClinicSchemaReady } from '../migrations'
import type { OutboxRow } from '../outbox'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { getPixCharge } from './charges'
import { getPixSignalSettings } from './signal-settings'
import {
  chargeMessageSendInput,
  formatBrl,
  formatDeadlineLabel,
  formatSlotLocal,
} from './signal-charge'
import type { PixChargeRow } from './types'

/** Um lembrete por cobrança a cada 10 min: dois toques seguidos não mandam duas mensagens. */
export const PIX_REMINDER_COOLDOWN_MS = 10 * 60_000
export const PIX_REMINDED_AUDIT_ACTION = 'pix.charge_reminded'

export type RemindPixChargeInput = {
  chargeId: string
  authorDisplayName?: string | null
}

export type RemindPixChargeResult = {
  charge: PixChargeRow
  messageId: string
  /** Com a janela de 24 h fechada sai o modelo da cobrança. */
  viaTemplate: boolean
  outbox: OutboxRow[]
}

export function remindPixChargeOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: RemindPixChargeInput,
  clock: Clock,
  deps: { clinicName?: string | null } = {},
): RemindPixChargeResult {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const actorId = caller.actorId
  if (!actorId) throw new ValidationError('actor_required', 'Actor obrigatório')
  const now = clock.nowMs()

  const charge = getPixCharge(db, meta.tenantId, input.chargeId)
  if (!charge) throw new NotFoundError('charge_not_found', 'Cobrança não encontrada')
  if (charge.status !== 'awaiting_payment') {
    throw new ConflictError('charge_not_pending', 'Esta cobrança já não espera pagamento')
  }
  if (charge.expiresAt != null && charge.expiresAt <= now) {
    throw new ConflictError('charge_expired', 'O prazo deste Pix já acabou')
  }
  if (charge.providerCreateState !== 'confirmed' || !charge.pixCopyPaste) {
    throw new ConflictError('charge_not_ready', 'A cobrança ainda não tem código Pix')
  }
  if (!charge.conversationId || !charge.contactId || !charge.serviceId || charge.startsAt == null) {
    throw new ConflictError('charge_incomplete', 'Cobrança sem conversa, cliente ou horário')
  }

  const last = db.get<{ at: number | null }>(
    `SELECT MAX(occurred_at) AS at FROM operational_audit
     WHERE tenant_id = ? AND action = ? AND object_type = 'pix_charge' AND object_id = ?`,
    meta.tenantId,
    PIX_REMINDED_AUDIT_ACTION,
    charge.id,
  )?.at
  if (last != null && now - last < PIX_REMINDER_COOLDOWN_MS) {
    throw new ConflictError('reminder_too_soon', 'O lembrete deste Pix acabou de sair')
  }

  const contact = getContact(db, meta.tenantId, charge.contactId)
  const service = getService(db, meta.tenantId, charge.serviceId)
  if (!contact || !service) {
    throw new ConflictError('charge_incomplete', 'Cobrança sem cliente ou serviço')
  }
  const settings = getPixSignalSettings(db, meta.tenantId, clock)
  const snaps = readZoneSnapshots(db, meta.tenantId, 'pix_charge', charge.id)
  const timezone = charge.timezone ?? 'America/Sao_Paulo'
  const deadlineSeconds = charge.deadlineSecondsSnapshot ?? settings.deadlineSeconds
  const window = messagingWindowForConversation(db, meta.tenantId, charge.conversationId, now)

  const sendInput = chargeMessageSendInput({
    windowOpen: window.open,
    conversationId: charge.conversationId,
    // Um pedido por cobrança e janela de 10 min: repetir a chamada não duplica a mensagem.
    clientRequestId: `pix-remind:${charge.id}:${Math.floor(now / PIX_REMINDER_COOLDOWN_MS)}`,
    contactName: contact.displayName?.trim() || contact.waId || 'Cliente',
    clinicName: deps.clinicName ?? null,
    serviceName: zoneLabel(service.name, snaps),
    totalLabel:
      snaps.length > 0 && charge.servicePriceCentsSnapshot != null
        ? formatBrl(charge.servicePriceCentsSnapshot)
        : null,
    slotLabel: formatSlotLocal(charge.startsAt, timezone),
    amountLabel: formatBrl(charge.amountCents),
    // O prazo já corre: a mensagem diz a hora em vez da duração (DEC-256).
    deadlineLabel: formatDeadlineLabel(
      charge.expiresAt ?? now + deadlineSeconds * 1000,
      deadlineSeconds,
      now,
      timezone,
    ),
    policy: charge.cancellationPolicySnapshot ?? settings.cancellationPolicy,
    pixCopyPaste: charge.pixCopyPaste,
    authorClerkUserId: actorId,
    authorDisplayName: input.authorDisplayName?.trim() || 'Atendente',
  })

  const sent = sendOutboundMessageOp(db, caller, sendInput, clock)
  writeOperationalAudit(
    db,
    {
      tenantId: meta.tenantId,
      actor: actorId,
      action: PIX_REMINDED_AUDIT_ACTION,
      objectType: 'pix_charge',
      objectId: charge.id,
      detail: { messageId: sent.value.message.id, viaTemplate: !window.open },
    },
    clock,
  )
  return {
    charge,
    messageId: sent.value.message.id,
    viaTemplate: !window.open,
    outbox: sent.outbox,
  }
}
