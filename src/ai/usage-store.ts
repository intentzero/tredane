/**
 * Gravação e leitura do uso do modelo por clínica no D1 central (DEC-269, passo 1).
 * Tabela `tenant_ai_usage` (migração 0038; `role` na 0049): um evento por chamada ao provedor.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import type { AiUsageEvent, AiUsageSink, AiUsageSource } from './usage-meter'

export async function insertAiUsageEvent(
  db: AsyncAdminDb,
  tenantId: string,
  source: AiUsageSource,
  e: AiUsageEvent,
): Promise<void> {
  await db.run(
    `INSERT INTO tenant_ai_usage
       (call_id, tenant_id, occurred_at, source, model, purpose, role, ok,
        input_tokens, output_tokens, cache_write_tokens, cache_read_tokens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(call_id) DO NOTHING`,
    e.callId,
    tenantId,
    e.occurredAt,
    source,
    e.model,
    e.purpose,
    e.role ?? null,
    e.ok ? 1 : 0,
    e.inputTokens ?? 0,
    e.outputTokens ?? 0,
    e.cacheWriteTokens ?? 0,
    e.cacheReadTokens ?? 0,
  )
}

/**
 * Sink que grava no D1 sem bloquear a chamada ao modelo. `flush()` espera as
 * gravações pendentes: o consumidor da fila chama-o antes de terminar a mensagem,
 * para o Worker não acabar com escritas a meio. Falhas só ficam no log.
 */
export class D1AiUsageRecorder {
  #db: AsyncAdminDb
  #tenantId: string
  #source: AiUsageSource
  #pending: Promise<void>[] = []

  constructor(db: AsyncAdminDb, tenantId: string, source: AiUsageSource) {
    this.#db = db
    this.#tenantId = tenantId
    this.#source = source
  }

  readonly sink: AiUsageSink = (event) => {
    const p = insertAiUsageEvent(this.#db, this.#tenantId, this.#source, event).catch((err: unknown) => {
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'ai.usage.write_failed',
          tenantId: this.#tenantId,
          source: this.#source,
          message: err instanceof Error ? err.message : 'erro',
        }),
      )
    })
    this.#pending.push(p)
  }

  async flush(): Promise<void> {
    const pending = this.#pending
    this.#pending = []
    await Promise.all(pending)
  }
}

export type AiUsageMonthRow = {
  tenantId: string
  model: string
  calls: number
  inputTokens: number
  outputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
}

/**
 * Soma por clínica e modelo num intervalo [fromMs, toMs). Sem preço: o custo
 * entra com a tabela de preços (DEC-269, passo 3).
 */
export async function sumAiUsageByTenant(
  db: AsyncAdminDb,
  fromMs: number,
  toMs: number,
): Promise<AiUsageMonthRow[]> {
  const rows = await db.all<{
    tenant_id: string
    model: string
    calls: number
    input_tokens: number
    output_tokens: number
    cache_write_tokens: number
    cache_read_tokens: number
  }>(
    `SELECT tenant_id, model, COUNT(*) AS calls,
            SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
            SUM(cache_write_tokens) AS cache_write_tokens, SUM(cache_read_tokens) AS cache_read_tokens
       FROM tenant_ai_usage
      WHERE occurred_at >= ? AND occurred_at < ?
      GROUP BY tenant_id, model
      ORDER BY tenant_id, model`,
    fromMs,
    toMs,
  )
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    model: r.model,
    calls: Number(r.calls),
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    cacheWriteTokens: Number(r.cache_write_tokens),
    cacheReadTokens: Number(r.cache_read_tokens),
  }))
}

/** Fuso de referência dos meses de custo (o mesmo do estudo de preços e da PA-22). */
export const AI_USAGE_MONTH_TIMEZONE = 'America/Sao_Paulo'

/**
 * `YYYY-MM` → [início, fim) em ms, no fuso de referência. `null` se o texto não for um mês.
 */
export function aiUsageMonthBounds(
  month: string,
  toUtc: (y: number, m: number, d: number) => number,
): { fromMs: number; toMs: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month.trim())
  if (!m) return null
  const year = Number(m[1])
  const mon = Number(m[2])
  if (mon < 1 || mon > 12) return null
  const next = mon === 12 ? { y: year + 1, m: 1 } : { y: year, m: mon + 1 }
  return { fromMs: toUtc(year, mon, 1), toMs: toUtc(next.y, next.m, 1) }
}
