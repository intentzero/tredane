/**
 * Handlers das rotas de preços e custo (DEC-269, passo 2), sem Hono: recebem o D1 da
 * plataforma, o relógio e o corpo, devolvem o JSON. As rotas em `src/platform/routes.ts`
 * só verificam o superadmin e ligam estes handlers.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { AI_USAGE_MONTH_TIMEZONE, aiUsageMonthBounds } from '../ai/usage-store'
import { clinicCivilDateFromUtc, getTimeZoneOffsetMs, zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { computeAiCostMonth } from './ai-cost'
import {
  CostRateError,
  MODEL_METRICS,
  PLATFORM_METRICS,
  RateBook,
  fromMicros,
  isPlatformMetric,
  listCostRates,
  setCostRates,
  validateModelName,
  validateModelPrice,
  validatePlatformValue,
  type ModelMetric,
} from './rates'

export const COST_TIMEZONE = AI_USAGE_MONTH_TIMEZONE

export function costToday(nowMs: number): string {
  return clinicCivilDateFromUtc(COST_TIMEZONE, nowMs)
}

const PRICE_FIELD: Record<ModelMetric, 'input' | 'output' | 'cacheWrite' | 'cacheRead'> = {
  ai_input: 'input',
  ai_output: 'output',
  ai_cache_write: 'cacheWrite',
  ai_cache_read: 'cacheRead',
}

export type HandlerResult = { status: 200 | 201 | 400; body: Record<string, unknown> }

const bad = (err: unknown): HandlerResult | null =>
  err instanceof CostRateError ? { status: 400, body: { error: err.code, message: err.message } } : null

/** PA-25: em vigor hoje, modelos com uso e sem preço, e o histórico (mais recente primeiro). */
export async function getCostRates(db: AsyncAdminDb, nowMs: number): Promise<HandlerResult> {
  const today = costToday(nowMs)
  const rows = await listCostRates(db)
  const book = new RateBook(rows)
  const used = await db.all<{ model: string }>(`SELECT DISTINCT model FROM tenant_ai_usage ORDER BY model`)
  const models = [...new Set([...book.models(), ...used.map((u) => u.model)])].sort()
  const cell = (metric: Parameters<RateBook['rowOn']>[0], model: string) => {
    const r = book.rowOn(metric, model, today)
    return r ? { value: fromMicros(r.valueMicros), validFrom: r.validFrom } : null
  }
  return {
    status: 200,
    body: {
      today,
      timeZone: COST_TIMEZONE,
      models: models.map((model) => {
        const prices = Object.fromEntries(MODEL_METRICS.map((m) => [PRICE_FIELD[m], cell(m, model)]))
        return {
          model,
          prices,
          unpriced: MODEL_METRICS.some((m) => prices[PRICE_FIELD[m]] == null),
        }
      }),
      platform: Object.fromEntries(PLATFORM_METRICS.map((m) => [m, cell(m, '')])),
      history: rows
        .slice()
        .reverse()
        .map((r) => ({
          id: r.id,
          metric: r.metric,
          model: r.model || null,
          value: fromMicros(r.valueMicros),
          validFrom: r.validFrom,
          source: r.source,
          createdAt: r.createdAt,
          actorClerkUserId: r.actorClerkUserId,
        })),
    },
  }
}

/** PA-27: os quatro preços de um modelo, com a mesma data de início. */
export async function postModelPrices(
  db: AsyncAdminDb,
  body: unknown,
  ctx: { actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<HandlerResult> {
  try {
    const b = (body ?? {}) as { model?: unknown; validFrom?: unknown; prices?: Record<string, unknown>; source?: unknown }
    const model = validateModelName(typeof b.model === 'string' ? b.model : '')
    const prices = b.prices ?? {}
    const rates = MODEL_METRICS.map((metric) => ({
      metric,
      model,
      value: validateModelPrice(prices[PRICE_FIELD[metric]]),
    }))
    const rows = await setCostRates(db, {
      actorClerkUserId: ctx.actorClerkUserId,
      validFrom: typeof b.validFrom === 'string' ? b.validFrom.trim() : '',
      source: b.source,
      rates,
      nowMs: ctx.nowMs,
      today: costToday(ctx.nowMs),
      newId: ctx.newId,
    })
    return { status: 201, body: { ids: rows.map((r) => r.id) } }
  } catch (err) {
    const r = bad(err)
    if (r) return r
    throw err
  }
}

/** PA-28: um valor da plataforma (câmbio, tributos, hora interna, diluição). */
export async function postPlatformValue(
  db: AsyncAdminDb,
  body: unknown,
  ctx: { actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<HandlerResult> {
  try {
    const b = (body ?? {}) as { metric?: unknown; value?: unknown; validFrom?: unknown; source?: unknown }
    const metric = typeof b.metric === 'string' ? b.metric : ''
    if (!isPlatformMetric(metric)) throw new CostRateError('invalid_metric', 'Valor da plataforma desconhecido.')
    const value = validatePlatformValue(metric, b.value)
    const rows = await setCostRates(db, {
      actorClerkUserId: ctx.actorClerkUserId,
      validFrom: typeof b.validFrom === 'string' ? b.validFrom.trim() : '',
      source: b.source,
      rates: [{ metric, model: '', value }],
      nowMs: ctx.nowMs,
      today: costToday(ctx.nowMs),
      newId: ctx.newId,
    })
    return { status: 201, body: { ids: rows.map((r) => r.id) } }
  } catch (err) {
    const r = bad(err)
    if (r) return r
    throw err
  }
}

/** Custo do modelo por clínica no mês (padrão: o mês corrente). */
export async function getAiCost(db: AsyncAdminDb, nowMs: number, monthParam: string | undefined): Promise<HandlerResult> {
  const month = monthParam?.trim() || costToday(nowMs).slice(0, 7)
  const bounds = aiUsageMonthBounds(month, (y, m, d) => zonedCivilToUtc(COST_TIMEZONE, y, m, d, 0, 0, 0))
  if (!bounds) return { status: 400, body: { error: 'invalid_month' } }
  const book = new RateBook(await listCostRates(db))
  const cost = await computeAiCostMonth(db, book, {
    ...bounds,
    offsetMs: getTimeZoneOffsetMs(COST_TIMEZONE, bounds.fromMs),
  })
  return {
    status: 200,
    body: { month, timeZone: COST_TIMEZONE, closed: nowMs >= bounds.toMs, ...cost, clinicalAccess: false },
  }
}
