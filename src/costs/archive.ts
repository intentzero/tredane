/**
 * Arquivo de custo na purga (DEC-269; Q-PA-06 resolvida por Paulo a 12/12/2026: «Totais sem a clínica»).
 *
 * Antes de a purga apagar a razão de uso da clínica, grava-se por mês o plano (o do último dia do mês,
 * como a mensalidade) e as quantidades: tokens e chamadas por modelo, minutos de sessão de suporte, de
 * suporte por chat e de onboarding lançados, mensagens, conversas e marcações. Sem `tenant_id` nem nome:
 * `archive_id` é aleatório e só junta os meses da mesma clínica. Só quantidades: o custo calcula-se na
 * leitura com a tabela de preços, que nunca se apaga (a mesma regra da razão de uso).
 *
 * Idempotente: o arquivo grava-se no mesmo lote que os DELETE da razão de uso; se a purga repetir o
 * passo, a razão já não existe e nada se grava.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { clinicCivilDateFromUtc } from '../clinic/scheduling/timezone'
import { listTenantPlans, planOn } from './plans'
import { listSupportSessionTime } from './time-entries'

export const ARCHIVE_TIMEZONE = 'America/Sao_Paulo'

type ArchiveMetric =
  | 'ai_input'
  | 'ai_output'
  | 'ai_cache_write'
  | 'ai_cache_read'
  | 'ai_calls'
  | 'support_session_minutes'
  | 'support_chat_minutes'
  | 'onboarding_minutes'
  | 'messages'
  | 'conversations'
  | 'bookings'

export type ArchiveRow = { month: string; metric: ArchiveMetric; model: string; quantity: number }

const monthOfMs = (ms: number) => clinicCivilDateFromUtc(ARCHIVE_TIMEZONE, ms).slice(0, 7)

function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/** As quantidades da clínica por mês, a partir da razão de uso que a purga vai apagar. */
export async function collectArchiveRows(db: AsyncAdminDb, tenantId: string, nowMs: number): Promise<ArchiveRow[]> {
  const sums = new Map<string, ArchiveRow>()
  const add = (month: string, metric: ArchiveMetric, model: string, quantity: number) => {
    if (!Number.isFinite(quantity) || quantity <= 0) return
    const key = `${month}|${metric}|${model}`
    const row = sums.get(key)
    if (row) row.quantity += Math.round(quantity)
    else sums.set(key, { month, metric, model, quantity: Math.round(quantity) })
  }

  const ai = await db.all<{
    occurred_at: number
    model: string
    input_tokens: number
    output_tokens: number
    cache_write_tokens: number
    cache_read_tokens: number
  }>(
    `SELECT occurred_at, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens
       FROM tenant_ai_usage WHERE tenant_id = ?`,
    tenantId,
  )
  for (const r of ai) {
    const month = monthOfMs(Number(r.occurred_at))
    add(month, 'ai_calls', r.model, 1)
    add(month, 'ai_input', r.model, Number(r.input_tokens))
    add(month, 'ai_output', r.model, Number(r.output_tokens))
    add(month, 'ai_cache_write', r.model, Number(r.cache_write_tokens))
    add(month, 'ai_cache_read', r.model, Number(r.cache_read_tokens))
  }

  const time = await db.all<{ day: string; kind: string; minutes: number }>(
    `SELECT day, kind, minutes FROM tenant_time_entries WHERE tenant_id = ? AND deleted_at IS NULL`,
    tenantId,
  )
  for (const t of time) {
    add(t.day.slice(0, 7), t.kind === 'onboarding' ? 'onboarding_minutes' : 'support_chat_minutes', '', Number(t.minutes))
  }

  const volume = await db.all<{ month: string; metric: string; quantity: number }>(
    `SELECT month, metric, quantity FROM tenant_usage_monthly WHERE tenant_id = ?`,
    tenantId,
  )
  for (const v of volume) {
    if (v.metric === 'messages' || v.metric === 'conversations' || v.metric === 'bookings') {
      add(v.month, v.metric, '', Number(v.quantity))
    }
  }

  // As sessões de suporte ficam na tabela delas (auditoria); o arquivo leva os minutos para ser completo.
  const sessions = await listSupportSessionTime(db, {
    fromMs: 0,
    toMs: nowMs + 1,
    nowMs,
    timeZone: ARCHIVE_TIMEZONE,
    tenantId,
  })
  for (const s of sessions) add(s.day.slice(0, 7), 'support_session_minutes', '', s.minutes)

  return [...sums.values()].sort((a, b) =>
    a.month === b.month ? (a.metric === b.metric ? a.model.localeCompare(b.model) : a.metric.localeCompare(b.metric)) : a.month.localeCompare(b.month),
  )
}

export type ArchiveStatement = { sql: string; params: Array<string | number | null> }

/**
 * Instruções que gravam o arquivo da clínica, para correr no mesmo lote (D1 `batch`, atómico) que os
 * DELETE da razão de uso: se a purga repetir o passo, a razão já não existe e não sai um segundo arquivo.
 * O plano de cada mês é o do último dia (como a mensalidade); a marca de teste é a de hoje.
 */
export async function archiveStatements(
  db: AsyncAdminDb,
  input: { tenantId: string; nowMs: number; newId: () => string },
): Promise<ArchiveStatement[]> {
  const rows = await collectArchiveRows(db, input.tenantId, input.nowMs)
  if (rows.length === 0) return []
  const [plans, test] = await Promise.all([
    listTenantPlans(db, input.tenantId),
    db.get<{ is_test: number }>(`SELECT is_test FROM tenants WHERE id = ?`, input.tenantId),
  ])
  const archiveId = input.newId()
  const isTest = Number(test?.is_test ?? 0) === 1 ? 1 : 0
  return rows.map((r) => {
    const plan = planOn(plans, lastDayOf(r.month))
    return {
      sql: `INSERT INTO cost_archive (archive_id, month, plan, cycle, is_test, metric, model, quantity, archived_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        archiveId,
        r.month,
        plan?.plan ?? 'none',
        plan && plan.plan !== 'none' ? plan.cycle : null,
        isTest,
        r.metric,
        r.model,
        r.quantity,
        input.nowMs,
      ],
    }
  })
}

/** A razão de uso que a purga apaga (a mesma lista nos dois caminhos da purga). */
export function costLedgerDeletes(tenantId: string): ArchiveStatement[] {
  return [
    ...['tenant_ai_usage', 'tenant_time_entries', 'tenant_plans', 'tenant_usage_monthly'].map((table) => ({
      sql: `DELETE FROM ${table} WHERE tenant_id = ?`,
      params: [tenantId],
    })),
    // DEC-285: a linha do interruptor desta clínica sai com ela.
    { sql: 'DELETE FROM ai_switches WHERE scope = ?', params: [tenantId] },
  ]
}
