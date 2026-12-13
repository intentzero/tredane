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
  computeInfraMonth,
  invoiceForMonth,
  listCloudflareInvoices,
  monthlyMessages,
  setCloudflareInvoice,
  validateInvoiceInput,
} from './infra-cost'
import { MAX_DILUTION_MONTHS, computePeopleCostMonth, monthStartBefore } from './people-cost'
import { computeRevenueMonth, listTenantPlans, planOn, setTenantPlan, validatePlanInput } from './plans'
import { monthlyVolume, premisesOn } from './premise'
import { isTestTenant, setTestClinic, testTenantIds, TestClinicInputError, validateTestClinicInput } from './test-clinics'
import {
  CostRateError,
  BILLING_CYCLES,
  MODEL_METRICS,
  PLANS,
  PLAN_METRIC,
  PLATFORM_METRICS,
  PREMISE_LINES,
  PREMISE_METRIC,
  RateBook,
  premiseKey,
  validatePremiseValue,
  isBillingCycle,
  isPlan,
  planKey,
  validatePlanFee,
  fromMicros,
  isPlatformMetric,
  listCostRates,
  setCostRates,
  validateModelName,
  validateModelPrice,
  validatePlatformValue,
  type ModelMetric,
  type PlatformMetric,
} from './rates'
import {
  createTimeEntry,
  deleteTimeEntry,
  listSupportSessionTime,
  listTimeEntries,
  tenantCreatedDay,
  updateTimeEntry,
  validateTimeEntry,
} from './time-entries'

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

export type HandlerResult = { status: 200 | 201 | 400 | 404; body: Record<string, unknown> }

const bad = (err: unknown): HandlerResult | null =>
  err instanceof CostRateError ? { status: 400, body: { error: err.code, message: err.message } } : null

/** PA-25: em vigor hoje, modelos com uso e sem preço, e o histórico (mais recente primeiro). */
export async function getCostRates(db: AsyncAdminDb, nowMs: number): Promise<HandlerResult> {
  const today = costToday(nowMs)
  const [rows, invoices] = await Promise.all([listCostRates(db), listCloudflareInvoices(db)])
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
      plans: PLANS.flatMap((plan) =>
        BILLING_CYCLES.map((cycle) => ({ plan, cycle, fee: cell(PLAN_METRIC, planKey(plan, cycle)) })),
      ),
      // Premissas do estudo (piloto), por plano e linha, em vigor hoje.
      premises: PLANS.map((plan) => ({
        plan,
        lines: Object.fromEntries(PREMISE_LINES.map((line) => [line, cell(PREMISE_METRIC, premiseKey(plan, line))])),
      })),
      // PA-25 e PA-26: faturas da Cloudflare, mais recente primeiro; a primeira de cada mês é a que vale.
      invoices,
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

/** Mensalidade de um plano num ciclo (PA-28, passo 5); a mesma regra de vigência dos outros valores. */
export async function postPlanFee(
  db: AsyncAdminDb,
  body: unknown,
  ctx: { actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<HandlerResult> {
  try {
    const b = (body ?? {}) as { plan?: unknown; cycle?: unknown; value?: unknown; validFrom?: unknown; source?: unknown }
    if (!isPlan(b.plan)) throw new CostRateError('invalid_plan', 'Plano inválido.')
    if (!isBillingCycle(b.cycle)) throw new CostRateError('invalid_cycle', 'Escolha mensal ou anual.')
    const rows = await setCostRates(db, {
      actorClerkUserId: ctx.actorClerkUserId,
      validFrom: typeof b.validFrom === 'string' ? b.validFrom.trim() : '',
      source: b.source,
      rates: [{ metric: PLAN_METRIC, model: planKey(b.plan, b.cycle), value: validatePlanFee(b.value) }],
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

/** Premissas do estudo de um plano: as cinco linhas mudam juntas, com a mesma data. */
export async function postPremise(
  db: AsyncAdminDb,
  body: unknown,
  ctx: { actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<HandlerResult> {
  try {
    const b = (body ?? {}) as { plan?: unknown; values?: unknown; validFrom?: unknown; source?: unknown }
    if (!isPlan(b.plan)) throw new CostRateError('invalid_plan', 'Plano inválido.')
    const plan = b.plan
    const values = (b.values ?? {}) as Record<string, unknown>
    const rows = await setCostRates(db, {
      actorClerkUserId: ctx.actorClerkUserId,
      validFrom: typeof b.validFrom === 'string' ? b.validFrom.trim() : '',
      source: b.source,
      rates: PREMISE_LINES.map((line) => ({
        metric: PREMISE_METRIC,
        model: premiseKey(plan, line),
        value: validatePremiseValue(values[line]),
      })),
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

/** Premissa de cada plano no mês (último dia, ou hoje no mês aberto) e conversas e marcações por clínica. */
export async function getPremise(db: AsyncAdminDb, nowMs: number, monthParam: string | undefined): Promise<HandlerResult> {
  const w = monthWindow(nowMs, monthParam)
  if (!w) return { status: 400, body: { error: 'invalid_month' } }
  const today = costToday(nowMs)
  const refDay = w.lastDay < today ? w.lastDay : today
  const [rows, volume] = await Promise.all([listCostRates(db), monthlyVolume(db, w.month)])
  return {
    status: 200,
    body: {
      month: w.month,
      timeZone: COST_TIMEZONE,
      closed: nowMs >= w.toMs,
      refDay,
      premises: premisesOn(new RateBook(rows), refDay),
      volume,
    },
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

type MonthWindow = { month: string; fromMs: number; toMs: number; lastDay: string }

function monthWindow(nowMs: number, monthParam: string | undefined): MonthWindow | null {
  const month = monthParam?.trim() || costToday(nowMs).slice(0, 7)
  const bounds = aiUsageMonthBounds(month, (y, m, d) => zonedCivilToUtc(COST_TIMEZONE, y, m, d, 0, 0, 0))
  if (!bounds) return null
  return { month, ...bounds, lastDay: clinicCivilDateFromUtc(COST_TIMEZONE, bounds.toMs - 1) }
}

/** Custo de gente por clínica no mês (suporte e onboarding diluído), passo 4. */
export async function getPeopleCost(db: AsyncAdminDb, nowMs: number, monthParam: string | undefined): Promise<HandlerResult> {
  const w = monthWindow(nowMs, monthParam)
  if (!w) return { status: 400, body: { error: 'invalid_month' } }
  const [rows, entries, sessions] = await Promise.all([
    listCostRates(db),
    listTimeEntries(db, { fromDay: monthStartBefore(w.month, MAX_DILUTION_MONTHS - 1), toDay: w.lastDay }),
    listSupportSessionTime(db, { fromMs: w.fromMs, toMs: w.toMs, nowMs, timeZone: COST_TIMEZONE }),
  ])
  const cost = computePeopleCostMonth(new RateBook(rows), { month: w.month, entries, sessions })
  return {
    status: 200,
    body: { month: w.month, timeZone: COST_TIMEZONE, closed: nowMs >= w.toMs, ...cost, clinicalAccess: false },
  }
}

/** Valores de um dia em diante, para o diálogo mostrar o custo do lançamento no dia escolhido. */
function rateSteps(book: RateBook, rows: { metric: string; validFrom: string }[], metric: PlatformMetric) {
  const days = [...new Set(rows.filter((r) => r.metric === metric).map((r) => r.validFrom))].sort()
  return days.map((validFrom) => ({ validFrom, value: book.valueOn(metric, '', validFrom) }))
}

/** PA-23 e PA-24: tempo lançado e sessões de suporte da clínica no mês. */
export async function getTenantTime(
  db: AsyncAdminDb,
  nowMs: number,
  tenantId: string,
  monthParam: string | undefined,
): Promise<HandlerResult> {
  const w = monthWindow(nowMs, monthParam)
  if (!w) return { status: 400, body: { error: 'invalid_month' } }
  const createdDay = await tenantCreatedDay(db, tenantId, COST_TIMEZONE)
  if (!createdDay) return { status: 404, body: { error: 'tenant_not_found' } }
  const [rows, entries, sessions] = await Promise.all([
    listCostRates(db),
    listTimeEntries(db, { fromDay: `${w.month}-01`, toDay: w.lastDay, tenantId }),
    listSupportSessionTime(db, { fromMs: w.fromMs, toMs: w.toMs, nowMs, timeZone: COST_TIMEZONE, tenantId }),
  ])
  const book = new RateBook(rows)
  return {
    status: 200,
    body: {
      month: w.month,
      timeZone: COST_TIMEZONE,
      today: costToday(nowMs),
      createdDay,
      entries,
      sessions,
      rates: {
        internalHourBrl: rateSteps(book, rows, 'internal_hour_brl'),
        onboardingDilutionMonths: rateSteps(book, rows, 'onboarding_dilution_months'),
      },
    },
  }
}

type TimeCtx = { tenantId: string; actorClerkUserId: string; nowMs: number; newId: () => string }

async function timeBounds(db: AsyncAdminDb, ctx: TimeCtx) {
  const createdDay = await tenantCreatedDay(db, ctx.tenantId, COST_TIMEZONE)
  return createdDay ? { today: costToday(ctx.nowMs), createdDay } : null
}

const tenantMissing: HandlerResult = { status: 404, body: { error: 'tenant_not_found' } }
const entryMissing: HandlerResult = { status: 404, body: { error: 'time_entry_not_found' } }

/** PA-24 «Lançar». */
export async function postTimeEntry(db: AsyncAdminDb, body: unknown, ctx: TimeCtx): Promise<HandlerResult> {
  try {
    const bounds = await timeBounds(db, ctx)
    if (!bounds) return tenantMissing
    const entry = await createTimeEntry(db, { ...ctx, entry: validateTimeEntry(body, bounds) })
    return { status: 201, body: { entry } }
  } catch (err) {
    const r = bad(err)
    if (r) return r
    throw err
  }
}

/** Corrigir um lançamento (o mês, mesmo fechado, recalcula-se na leitura). */
export async function patchTimeEntry(db: AsyncAdminDb, id: string, body: unknown, ctx: TimeCtx): Promise<HandlerResult> {
  try {
    const bounds = await timeBounds(db, ctx)
    if (!bounds) return tenantMissing
    const entry = await updateTimeEntry(db, { ...ctx, id, entry: validateTimeEntry(body, bounds) })
    return entry ? { status: 200, body: { entry } } : entryMissing
  } catch (err) {
    const r = bad(err)
    if (r) return r
    throw err
  }
}

/** Apagar um lançamento. */
export async function removeTimeEntry(db: AsyncAdminDb, id: string, ctx: TimeCtx): Promise<HandlerResult> {
  if (!(await timeBounds(db, ctx))) return tenantMissing
  return (await deleteTimeEntry(db, { ...ctx, id })) ? { status: 200, body: { ok: true } } : entryMissing
}

/** Mensalidade e imposto da nota por clínica no mês (passo 5). */
export async function getRevenue(db: AsyncAdminDb, nowMs: number, monthParam: string | undefined): Promise<HandlerResult> {
  const w = monthWindow(nowMs, monthParam)
  if (!w) return { status: 400, body: { error: 'invalid_month' } }
  const today = costToday(nowMs)
  const refDay = w.lastDay < today ? w.lastDay : today
  const [rows, plans] = await Promise.all([listCostRates(db), listTenantPlans(db)])
  const revenue = computeRevenueMonth(new RateBook(rows), { refDay, plans })
  return { status: 200, body: { month: w.month, timeZone: COST_TIMEZONE, closed: nowMs >= w.toMs, ...revenue } }
}

/** Plano da clínica: o de hoje, os que vêm e o histórico (mais recente primeiro). */
export async function getTenantPlan(db: AsyncAdminDb, nowMs: number, tenantId: string): Promise<HandlerResult> {
  const createdDay = await tenantCreatedDay(db, tenantId, COST_TIMEZONE)
  if (!createdDay) return tenantMissing
  const today = costToday(nowMs)
  const [plans, rows, isTest] = await Promise.all([listTenantPlans(db, tenantId), listCostRates(db), isTestTenant(db, tenantId)])
  const book = new RateBook(rows)
  const current = planOn(plans, today)
  const fee = (p: { plan: string; cycle: string | null } | null, day: string) =>
    p && p.plan !== 'none' && p.cycle ? book.valueOn(PLAN_METRIC, `${p.plan}:${p.cycle}`, day) : null
  return {
    status: 200,
    body: {
      today,
      createdDay,
      timeZone: COST_TIMEZONE,
      testClinic: isTest === true,
      current: current ? { ...current, feeBrl: fee(current, today) } : null,
      history: plans
        .slice()
        .reverse()
        .map((p) => ({ ...p, feeBrl: fee(p, p.validFrom < today ? today : p.validFrom) })),
    },
  }
}

/** Mudar o plano da clínica: acrescenta uma linha com a data em que começa. */
export async function postTenantPlan(db: AsyncAdminDb, body: unknown, ctx: TimeCtx): Promise<HandlerResult> {
  try {
    const createdDay = await tenantCreatedDay(db, ctx.tenantId, COST_TIMEZONE)
    if (!createdDay) return tenantMissing
    const today = costToday(ctx.nowMs)
    const plans = await listTenantPlans(db, ctx.tenantId)
    const input = validatePlanInput(body, { today, createdDay, hasPlanBeforeToday: plans.some((p) => p.validFrom < today) })
    const plan = await setTenantPlan(db, { ...ctx, plan: input, today })
    return { status: 201, body: { plan } }
  } catch (err) {
    const r = bad(err)
    if (r) return r
    throw err
  }
}

/** Infra Cloudflare por clínica no mês (passo 6): rateio da fatura pelas mensagens, sem o mínimo da conta. */
export async function getInfraCost(db: AsyncAdminDb, nowMs: number, monthParam: string | undefined): Promise<HandlerResult> {
  const w = monthWindow(nowMs, monthParam)
  if (!w) return { status: 400, body: { error: 'invalid_month' } }
  const [rows, invoice, messages, tests] = await Promise.all([
    listCostRates(db),
    invoiceForMonth(db, w.month),
    monthlyMessages(db, w.month),
    testTenantIds(db),
  ])
  const infra = computeInfraMonth(new RateBook(rows), { lastDay: w.lastDay, invoice, messages, testTenantIds: tests })
  return { status: 200, body: { month: w.month, timeZone: COST_TIMEZONE, closed: nowMs >= w.toMs, ...infra } }
}

/** Ligar ou desligar a marca de clínica de teste (DEC-269). */
export async function postTestClinic(db: AsyncAdminDb, body: unknown, ctx: TimeCtx): Promise<HandlerResult> {
  let isTest: boolean
  try {
    isTest = validateTestClinicInput(body)
  } catch (err) {
    if (err instanceof TestClinicInputError) return { status: 400, body: { error: 'invalid_test_clinic', message: err.message } }
    throw err
  }
  const out = await setTestClinic(db, {
    tenantId: ctx.tenantId,
    isTest,
    actorClerkUserId: ctx.actorClerkUserId,
    nowMs: ctx.nowMs,
    newId: ctx.newId,
  })
  if (!out) return tenantMissing
  return { status: 200, body: out }
}

/** PA-26: lançar a fatura de um mês fechado; lançar de novo substitui e as duas ficam no histórico. */
export async function postCloudflareInvoice(
  db: AsyncAdminDb,
  body: unknown,
  ctx: { actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<HandlerResult> {
  try {
    const invoice = validateInvoiceInput(body, costToday(ctx.nowMs))
    const row = await setCloudflareInvoice(db, { ...ctx, invoice })
    return { status: 201, body: { invoice: row } }
  } catch (err) {
    const r = bad(err)
    if (r) return r
    throw err
  }
}
