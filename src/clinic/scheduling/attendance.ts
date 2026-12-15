/**
 * DEC-205 / REQ-119 — comparecimento no compromisso confirmado.
 */
import type { Clock } from '../../db/clock'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { ConflictError, NotFoundError, ValidationError } from '../errors'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { ensureClinicSettings } from '../config/settings'
export type AppointmentAttendance = 'arrived' | 'no_show' | null

export type SetAttendanceInput = {
  appointmentId: string
  attendance: AppointmentAttendance
  /** Quando a profissional marca: só a coluna dela. */
  restrictToProfessionalId?: string | null
}

export type SetAttendanceResult = {
  appointmentId: string
  attendance: AppointmentAttendance
  version: number
  professionalId: string
}

export function setAppointmentAttendanceOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetAttendanceInput,
  clock: Clock,
): SetAttendanceResult {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  ensureClinicSettings(db, meta.tenantId, clock)

  if (
    input.attendance !== null
    && input.attendance !== 'arrived'
    && input.attendance !== 'no_show'
  ) {
    throw new ValidationError('invalid_attendance', 'Comparecimento inválido')
  }

  return db.transactionSync(() => {
    const row = db.get<{
      id: string
      status: string
      professional_id: string
      version: number
      attendance: string | null
    }>(
      `SELECT id, status, professional_id, version, attendance
       FROM appointments WHERE tenant_id = ? AND id = ?`,
      meta.tenantId,
      input.appointmentId,
    )
    if (!row) {
      throw new NotFoundError('appointment_not_found', `compromisso ${input.appointmentId}`)
    }
    if (row.status !== 'confirmed') {
      throw new ConflictError(
        'appointment_not_confirmed',
        'Só dá para marcar chegada em horário confirmado',
      )
    }
    if (
      input.restrictToProfessionalId
      && row.professional_id !== input.restrictToProfessionalId
    ) {
      throw new ConflictError(
        'attendance_not_own',
        'Só marca chegada nos horários da sua coluna',
      )
    }

    const next = input.attendance
    const prev = row.attendance === 'arrived' || row.attendance === 'no_show' ? row.attendance : null
    if (prev === next) {
      return {
        appointmentId: row.id,
        attendance: next,
        version: row.version,
        professionalId: row.professional_id,
      }
    }

    const version = row.version + 1
    const now = clock.nowMs()
    const updated = db.run(
      `UPDATE appointments
       SET attendance = ?, version = ?, updated_at = ?,
           -- DEC-326 (6)(vi): o valor cobrado só vale com «Chegou».
           charged_cents = CASE WHEN ? = 'arrived' THEN charged_cents ELSE NULL END,
           charged_at = CASE WHEN ? = 'arrived' THEN charged_at ELSE NULL END
       WHERE tenant_id = ? AND id = ? AND version = ?`,
      next,
      version,
      now,
      next,
      next,
      meta.tenantId,
      row.id,
      row.version,
    )
    // O adaptador do Durable Object devolve -1 quando o runtime não expõe
    // quantas linhas foram alteradas; a transação síncrona já serializa este write.
    if (updated.changes !== -1 && updated.changes !== 1) {
      throw new ConflictError('version_conflict', 'O compromisso mudou; atualize a agenda')
    }

    return {
      appointmentId: row.id,
      attendance: next,
      version,
      professionalId: row.professional_id,
    }
  })
}

/** Teto do valor cobrado: R$ 100.000,00 (erro de digitação, não preço real). */
export const MAX_CHARGED_CENTS = 10_000_000

export type SetChargedInput = {
  appointmentId: string
  /** Centavos; `null` limpa. */
  chargedCents: number | null
}

/**
 * DEC-326 (6)(vi): regista (ou limpa) o valor cobrado num atendimento com «Chegou».
 * A rota só deixa a responsável chamar. Não muda a versão do horário: é um dado à parte da
 * marcação, que não conflita com remarcar nem com a presença.
 */
export function setAppointmentChargedOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetChargedInput,
  clock: Clock,
): { appointmentId: string; chargedCents: number | null } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const cents = input.chargedCents
  if (
    cents !== null
    && (typeof cents !== 'number' || !Number.isInteger(cents) || cents < 0 || cents > MAX_CHARGED_CENTS)
  ) {
    throw new ValidationError('invalid_charged', 'Valor cobrado inválido')
  }
  return db.transactionSync(() => {
    const row = db.get<{ id: string; status: string; attendance: string | null }>(
      `SELECT id, status, attendance FROM appointments WHERE tenant_id = ? AND id = ?`,
      meta.tenantId,
      input.appointmentId,
    )
    if (!row) throw new NotFoundError('appointment_not_found', `compromisso ${input.appointmentId}`)
    if (row.status !== 'confirmed' || row.attendance !== 'arrived') {
      throw new ConflictError('charged_needs_arrived', 'Marque «Chegou» antes de registrar o valor cobrado')
    }
    db.run(
      `UPDATE appointments SET charged_cents = ?, charged_at = ? WHERE tenant_id = ? AND id = ?`,
      cents,
      cents === null ? null : clock.nowMs(),
      meta.tenantId,
      row.id,
    )
    return { appointmentId: row.id, chargedCents: cents }
  })
}

/** O valor cobrado guardado, ou `null`. */
export function readChargedCents(db: ClinicDb, tenantId: string, appointmentId: string): number | null {
  const r = db.get<{ charged_cents: number | null }>(
    `SELECT charged_cents FROM appointments WHERE tenant_id = ? AND id = ?`,
    tenantId,
    appointmentId,
  )
  return r?.charged_cents == null ? null : Number(r.charged_cents)
}
