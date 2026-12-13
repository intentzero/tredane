/**
 * DEC-287 — uma só regra para «esta marcação pede sinal?» fora do painel.
 *
 * O sinal é global da clínica (DEC-179/180) e é espelhado em `services.requires_signal` só para
 * caminhos antigos. Ler o espelho sozinho ignora a dispensa da cliente (DEC-180) e a conta Pix: a
 * página da cliente oferecia uma marcação que o executor recusava (`pix_adapter_required`).
 * Esta regra é a mesma do Agendar do painel (global ligado, serviço com sinal, cliente sem dispensa)
 * mais a conta capaz de cobrar (AC-45):
 *
 * - `none` — marca sem sinal;
 * - `pix` — marca e envia o Pix do sinal;
 * - `team` — pede sinal mas a clínica não consegue cobrar agora: a página não marca e pede à equipe.
 */
import type { Clock } from '../../db/clock'
import type { ClinicDb } from '../store'
import { getPixAccount, toPixAccountPublic } from './account'
import { effectiveSignalForCharge, getPixSignalSettings } from './signal-settings'

export type BookingSignal = 'none' | 'pix' | 'team'

export function isContactSignalWaived(db: ClinicDb, tenantId: string, contactId: string): boolean {
  return (
    db.get<{ signal_waived: number | null }>(
      'SELECT signal_waived FROM contacts WHERE tenant_id = ? AND id = ?',
      tenantId,
      contactId,
    )?.signal_waived === 1
  )
}

/** A conta de recebimento consegue criar cobrança agora (mesmo critério do painel, AC-45). */
export function isPixChargeAvailable(db: ClinicDb, tenantId: string): boolean {
  const row = getPixAccount(db, tenantId)
  return row != null && toPixAccountPublic(row).canCreateCharge
}

/** O sinal vale para esta cliente e este serviço (sem olhar para a conta). */
export function isSignalRequired(
  db: ClinicDb,
  tenantId: string,
  input: { contactId: string; service: { requiresSignal: boolean } },
  clock: Clock,
): boolean {
  if (!input.service.requiresSignal) return false
  const settings = getPixSignalSettings(db, tenantId, clock)
  return effectiveSignalForCharge(settings, isContactSignalWaived(db, tenantId, input.contactId)).requiresSignal
}

export function resolveBookingSignal(
  db: ClinicDb,
  tenantId: string,
  input: { contactId: string; service: { requiresSignal: boolean } },
  clock: Clock,
  /** Lido uma vez quando a mesma página resolve vários serviços. */
  pixAvailable: boolean = isPixChargeAvailable(db, tenantId),
): BookingSignal {
  if (!isSignalRequired(db, tenantId, input, clock)) return 'none'
  return pixAvailable ? 'pix' : 'team'
}
