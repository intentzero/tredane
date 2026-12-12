/**
 * Após N incompreensões consecutivas, oferece atendente humano (baseline 15/11/2026;
 * fundador aprovou «Ok para a regra», 15/11/2026 17:46 BRT).
 */
import type { Clock } from '../../db/clock'
import type { ClinicDb } from '../store'

/** Limite aprovado pelo fundador — ativo por defeito. */
export const CONSECUTIVE_MISUNDERSTANDING_THRESHOLD = 2

export const MISUNDERSTANDING_ESCALATION_TEXT =
  'Percebi que ainda não ficou claro por aqui. Deixei seu pedido para a equipe e, se quiser, sigo te ajudando por aqui.'

export function readMisunderstandingStreak(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): number {
  const row = db.get<{ n: number | null }>(
    `SELECT ai_misunderstanding_streak AS n FROM conversations WHERE tenant_id = ? AND id = ?`,
    tenantId,
    conversationId,
  )
  return row?.n ?? 0
}

export function resetMisunderstandingStreak(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  clock: Clock,
): void {
  db.run(
    `UPDATE conversations SET ai_misunderstanding_streak = 0, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    clock.nowMs(),
    tenantId,
    conversationId,
  )
}

export function shouldEscalateAfterMisunderstanding(streak: number): boolean {
  return streak >= CONSECUTIVE_MISUNDERSTANDING_THRESHOLD
}

export function setMisunderstandingStreak(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  streak: number,
  clock: Clock,
): void {
  db.run(
    `UPDATE conversations SET ai_misunderstanding_streak = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    streak,
    clock.nowMs(),
    tenantId,
    conversationId,
  )
}