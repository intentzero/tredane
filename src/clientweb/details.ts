/**
 * DEC-349 — «Seus dados» na página da cliente (ADR-0018: a clínica e o contato vêm só da sessão).
 * Corre dentro do Clinic DO, depois de `sessionOwnsConversation`.
 */
import type { Clock } from '../db/clock'
import { promiseTeamFollowUp } from '../clinic/ai/promise-team-follow-up'
import type { ClinicCaller } from '../clinic/envelopes'
import { ValidationError } from '../clinic/errors'
import type { OutboxRow } from '../clinic/outbox'
import {
  clientWebDetailsView,
  markDataDeletionRequested,
  readContactDetails,
  setContactPhotoOp,
  updateClientDetails,
  type ClientDetailsPatch,
  type ClientWebDetails,
} from '../clinic/profile/contact-details'
import type { ClinicDb } from '../clinic/store'

/** Texto do alerta à equipe (cabe em `TEAM_ALERT_COMMENT_MAX`). */
export const DATA_DELETION_ALERT =
  // DEC-349 (v): prazo de 15 dias (janela de resposta da LGPD); nada se apaga sozinho.
  'Pediu pela página para apagar os dados. Responda em até 15 dias: confirme com a pessoa e exclua o contato pela ficha.'

function displayNameOf(db: ClinicDb, tenantId: string, contactId: string): string | null {
  return (
    db.get<{ display_name: string | null }>(
      'SELECT display_name FROM contacts WHERE tenant_id = ? AND id = ?',
      tenantId,
      contactId,
    )?.display_name ?? null
  )
}

export function readClientWebDetails(db: ClinicDb, tenantId: string, contactId: string): ClientWebDetails | null {
  const details = readContactDetails(db, tenantId, contactId)
  if (!details) return null
  return clientWebDetailsView(displayNameOf(db, tenantId, contactId), details)
}

export function updateClientWebDetails(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  patch: ClientDetailsPatch,
  clock: Clock,
): { details: ClientWebDetails } | { error: string } {
  try {
    const details = updateClientDetails(db, tenantId, contactId, patch, clock)
    return { details: clientWebDetailsView(displayNameOf(db, tenantId, contactId), details) }
  } catch (err) {
    if (err instanceof ValidationError) return { error: err.code }
    throw err
  }
}

export function setClientWebPhoto(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { tenantId: string; contactId: string; photoId: string | null },
  clock: Clock,
): { details: ClientWebDetails; previousPhotoId: string | null } {
  const result = setContactPhotoOp(
    db,
    caller,
    {
      contactId: input.contactId,
      photoId: input.photoId,
      source: 'client',
      actorClerkUserId: null,
      actorDisplayName: null,
    },
    clock,
  )
  return {
    details: clientWebDetailsView(displayNameOf(db, input.tenantId, input.contactId), result.details),
    previousPhotoId: result.previousPhotoId,
  }
}

export function requestClientWebDataDeletion(
  db: ClinicDb,
  input: { tenantId: string; contactId: string; conversationId: string },
  clock: Clock,
): { status: 'requested' | 'already'; outbox: OutboxRow[] } {
  const fresh = markDataDeletionRequested(db, input.tenantId, input.contactId, clock)
  if (!fresh) return { status: 'already', outbox: [] }
  const alert = promiseTeamFollowUp(
    db,
    input.tenantId,
    { conversationId: input.conversationId, detailText: DATA_DELETION_ALERT },
    clock,
  )
  return { status: 'requested', outbox: alert.outbox }
}
