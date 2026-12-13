/**
 * DEC-281 — a equipe escolhe ou limpa o sexo do contato na ficha. A escolha da equipe vale
 * mais do que a sugestão lida das marcações; limpar devolve a vez à sugestão.
 */
import type { Clock } from '../../db/clock'
import { writeOperationalAudit } from '../audit'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { NotFoundError, ValidationError } from '../errors'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { readContactProfile, type ContactProfile } from './contact-profile'

export type SetContactSexInput = {
  contactId: string
  /** `null` limpa a escolha da equipe. */
  sex: 'feminino' | 'masculino' | null
  actorClerkUserId: string
  actorDisplayName: string
}

export function setContactSexOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetContactSexInput,
  clock: Clock,
): { profile: ContactProfile } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  if (input.sex !== null && input.sex !== 'feminino' && input.sex !== 'masculino') {
    throw new ValidationError('invalid_sex', 'Sexo tem de ser feminino, masculino ou vazio')
  }
  const exists = db.get<{ id: string }>(
    `SELECT id FROM contacts WHERE tenant_id = ? AND id = ?`,
    meta.tenantId,
    input.contactId,
  )
  if (!exists) {
    throw new NotFoundError('contact_not_found', 'Contato não encontrado nesta clínica')
  }
  db.run(
    `UPDATE contacts
     SET sex = ?, sex_set_by_clerk_user_id = ?, sex_set_by_display_name = ?, sex_set_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.sex,
    input.sex ? input.actorClerkUserId : null,
    input.sex ? input.actorDisplayName : null,
    input.sex ? clock.nowMs() : null,
    meta.tenantId,
    input.contactId,
  )
  // O valor não vai para a auditoria: basta saber quem mexeu e quando.
  writeOperationalAudit(
    db,
    {
      tenantId: meta.tenantId,
      actor: input.actorClerkUserId,
      action: input.sex ? 'contact.sex_set' : 'contact.sex_cleared',
      objectType: 'contact',
      objectId: input.contactId,
      detail: {},
    },
    clock,
  )
  return { profile: readContactProfile(db, meta.tenantId, input.contactId, clock)! }
}
