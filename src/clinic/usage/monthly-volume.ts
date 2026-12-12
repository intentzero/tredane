/**
 * Volume da clínica por mês (DEC-269), lido pelo resumo de saúde no `getOpsSnapshot` do DO.
 *
 * - Mensagens: recebidas e enviadas (as de sistema não contam); divisor do rateio da infra.
 * - Conversas: conversas com pelo menos uma mensagem da cliente no mês; divisor do custo por conversa.
 * - Marcações: criadas no mês e ainda confirmadas; a remarcação muda a mesma linha e conta uma vez, no mês
 *   em que a marcação nasceu. Divisor do custo por marcação.
 *
 * Só quantidades: nada de conteúdo sai do DO.
 */
import type { ClinicDb } from '../store'
import type { MonthlyMessageCount, UsageMonthWindow } from '../../ops/usage-months'

export function monthlyVolume(db: ClinicDb, tenantId: string, windows: readonly UsageMonthWindow[]): MonthlyMessageCount[] {
  const count = (sql: string, w: UsageMonthWindow) => db.get<{ n: number }>(sql, tenantId, w.fromMs, w.toMs)?.n ?? 0
  return windows.map((w) => ({
    month: w.month,
    messages: count(
      `SELECT COUNT(*) AS n FROM messages
        WHERE tenant_id = ? AND direction IN ('inbound', 'outbound') AND created_at >= ? AND created_at < ?`,
      w,
    ),
    conversations: count(
      `SELECT COUNT(DISTINCT conversation_id) AS n FROM messages
        WHERE tenant_id = ? AND direction = 'inbound' AND created_at >= ? AND created_at < ?`,
      w,
    ),
    bookings: count(
      `SELECT COUNT(*) AS n FROM appointments
        WHERE tenant_id = ? AND status = 'confirmed' AND created_at >= ? AND created_at < ?`,
      w,
    ),
  }))
}
