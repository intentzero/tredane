/**
 * Tabela de preços com vigência (DEC-269, passo 2; PA-25, PA-27, PA-28).
 *
 * Regras (platform-admin.md §6.2):
 * - Só se acrescentam linhas; nada se apaga nem se edita. Cada mudança vai para a auditoria.
 * - Um valor novo começa hoje ou depois, por isso um mês fechado nunca muda.
 * - Exceção «Definir preço»: se nunca houve valor em vigor antes de hoje para esse
 *   preço, a data pode recuar, porque não há preço anterior a reescrever.
 * - Duas linhas com a mesma data: vale a gravada por último (corrige um erro do próprio dia).
 *
 * Valores em micros (× 1 000 000) para não somar vírgulas flutuantes no D1.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'

/** Preço de um modelo, em US$ por milhão de tokens, um por tipo de token. */
export const MODEL_METRICS = ['ai_input', 'ai_output', 'ai_cache_write', 'ai_cache_read'] as const
export type ModelMetric = (typeof MODEL_METRICS)[number]

/** Valores da plataforma (PA-28). */
export const PLATFORM_METRICS = [
  'fx_usd_brl',
  'remittance_tax',
  'invoice_tax',
  'internal_hour_brl',
  'onboarding_dilution_months',
  /** Mínimo da conta Cloudflare em US$ (Workers Paid): fica fora do rateio da fatura (Q-PA-07). */
  'cf_minimum_usd',
  /**
   * Preços públicos da Cloudflare em US$ por milhão de unidades (DEC-285, fase 3): estimam o uso
   * do dia em `cf-usage.ts`. Não entram no rateio da fatura, que continua a ser a fatura real.
   */
  'cf_workers_requests_usd',
  'cf_workers_cpu_usd',
  'cf_do_requests_usd',
  'cf_do_duration_usd',
  'cf_rows_read_usd',
  'cf_rows_written_usd',
] as const
export type PlatformMetric = (typeof PLATFORM_METRICS)[number]

/**
 * Preço de um plano, em reais por mês (DEC-269, passo 5). `model` guarda o plano e o ciclo,
 * `estudio:mensal`, `clinica:anual`…; no anual, o valor é o mensal equivalente.
 */
export const PLAN_METRIC = 'plan_fee_brl' as const
export type PlanMetric = typeof PLAN_METRIC

export const PLANS = ['estudio', 'clinica', 'casa'] as const
export type Plan = (typeof PLANS)[number]
export const BILLING_CYCLES = ['mensal', 'anual'] as const
export type BillingCycle = (typeof BILLING_CYCLES)[number]

export function planKey(plan: Plan, cycle: BillingCycle): string {
  return `${plan}:${cycle}`
}
export function isPlan(v: unknown): v is Plan {
  return typeof v === 'string' && (PLANS as readonly string[]).includes(v)
}
export function isBillingCycle(v: unknown): v is BillingCycle {
  return typeof v === 'string' && (BILLING_CYCLES as readonly string[]).includes(v)
}

/** Teto de sanidade da mensalidade de um plano, em reais. */
const PLAN_FEE_MAX = 100_000

export function validatePlanFee(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > PLAN_FEE_MAX) {
    throw new CostRateError('invalid_value', 'Mensalidade entre R$ 0,01 e R$ 100 000.')
  }
  return value
}

/**
 * Premissa do estudo de preços (unit-economics-assinatura, piloto), em reais por mês, por plano e
 * linha (DEC-269; Paulo, 12/12/2026: «Tabela editável»). `model` guarda `plano:linha`.
 */
export const PREMISE_METRIC = 'premise_brl' as const
export type PremiseMetric = typeof PREMISE_METRIC
export const PREMISE_LINES = ['ai', 'infra', 'remittance', 'support', 'onboarding'] as const
export type PremiseLine = (typeof PREMISE_LINES)[number]

export function premiseKey(plan: Plan, line: PremiseLine): string {
  return `${plan}:${line}`
}

/** Teto de sanidade de uma linha da premissa, em reais por mês. */
const PREMISE_MAX = 100_000

export function validatePremiseValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > PREMISE_MAX) {
    throw new CostRateError('invalid_value', 'Cada linha da premissa fica entre R$ 0 e R$ 100 000.')
  }
  return value
}

export type CostMetric = ModelMetric | PlatformMetric | PlanMetric | PremiseMetric

const PLATFORM_RANGE: Record<PlatformMetric, { min: number; max: number; minExclusive: boolean; integer?: boolean }> = {
  fx_usd_brl: { min: 0, max: 100, minExclusive: true },
  remittance_tax: { min: 0, max: 1, minExclusive: false },
  invoice_tax: { min: 0, max: 1, minExclusive: false },
  internal_hour_brl: { min: 0, max: 10_000, minExclusive: true },
  onboarding_dilution_months: { min: 1, max: 60, minExclusive: false, integer: true },
  cf_minimum_usd: { min: 0, max: 1_000, minExclusive: false },
  cf_workers_requests_usd: { min: 0, max: 1_000, minExclusive: false },
  cf_workers_cpu_usd: { min: 0, max: 1_000, minExclusive: false },
  cf_do_requests_usd: { min: 0, max: 1_000, minExclusive: false },
  cf_do_duration_usd: { min: 0, max: 1_000, minExclusive: false },
  cf_rows_read_usd: { min: 0, max: 1_000, minExclusive: false },
  cf_rows_written_usd: { min: 0, max: 1_000, minExclusive: false },
}

/** Teto de sanidade do preço de um modelo, em US$ por milhão de tokens. */
const MODEL_PRICE_MAX = 1_000
/** Uma vigência marcada para mais de um ano à frente é quase sempre um erro de digitação. */
const MAX_DAYS_AHEAD = 366

const MODEL_RE = /^[a-z0-9][a-z0-9.-]{2,79}$/
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export type CostRateRow = {
  id: string
  metric: CostMetric
  /** '' nos valores da plataforma. */
  model: string
  valueMicros: number
  validFrom: string
  source: string | null
  createdAt: number
  actorClerkUserId: string
}

export class CostRateError extends Error {
  constructor(
    readonly code:
      | 'invalid_model'
      | 'invalid_metric'
      | 'invalid_value'
      | 'invalid_date'
      | 'date_in_past'
      | 'date_too_far'
      | 'invalid_source'
      // Tempo de gente (passo 4, `time-entries.ts`).
      | 'invalid_day'
      | 'day_in_future'
      | 'day_before_clinic'
      | 'invalid_minutes'
      | 'invalid_kind'
      | 'invalid_note'
      // Plano da clínica (passo 5, `plans.ts`).
      | 'invalid_plan'
      | 'invalid_cycle'
      // Fatura da Cloudflare (passo 6, `infra-cost.ts`).
      | 'invalid_month'
      | 'month_open'
      | 'invalid_amount'
      | 'invalid_reference',
    message: string,
  ) {
    super(message)
  }
}

export function isModelMetric(v: string): v is ModelMetric {
  return (MODEL_METRICS as readonly string[]).includes(v)
}
export function isPlatformMetric(v: string): v is PlatformMetric {
  return (PLATFORM_METRICS as readonly string[]).includes(v)
}

export function toMicros(value: number): number {
  return Math.round(value * 1_000_000)
}
export function fromMicros(micros: number): number {
  return micros / 1_000_000
}

function parseDate(date: string): number | null {
  const m = DATE_RE.exec(date)
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const d = new Date(ms)
  if (d.toISOString().slice(0, 10) !== date) return null
  return ms
}

export function validateModelName(model: string): string {
  const m = model.trim()
  if (!MODEL_RE.test(m)) throw new CostRateError('invalid_model', 'Nome de modelo inválido.')
  return m
}

export function validateModelPrice(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MODEL_PRICE_MAX) {
    throw new CostRateError('invalid_value', `Preço entre 0 e ${MODEL_PRICE_MAX} US$ por milhão de tokens.`)
  }
  return value
}

export function validatePlatformValue(metric: PlatformMetric, value: unknown): number {
  const r = PLATFORM_RANGE[metric]
  const ok =
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (r.minExclusive ? value > r.min : value >= r.min) &&
    value <= r.max &&
    (!r.integer || Number.isInteger(value))
  if (!ok) throw new CostRateError('invalid_value', `Valor fora do intervalo para ${metric}.`)
  return value as number
}

function validateSource(source: unknown): string | null {
  if (source == null) return null
  if (typeof source !== 'string' || source.length > 200) {
    throw new CostRateError('invalid_source', 'Fonte com até 200 caracteres.')
  }
  const s = source.trim()
  return s === '' ? null : s
}

/**
 * Aplica a regra da data de início a cada preço que a mudança toca. `today` é o dia civil
 * de referência (America/Sao_Paulo).
 */
export async function checkValidFrom(
  db: AsyncAdminDb,
  keys: Array<{ metric: CostMetric; model: string }>,
  validFrom: string,
  today: string,
): Promise<void> {
  const dayMs = parseDate(validFrom)
  const todayMs = parseDate(today)
  if (dayMs == null || todayMs == null) throw new CostRateError('invalid_date', 'Data inválida (AAAA-MM-DD).')
  if (dayMs - todayMs > MAX_DAYS_AHEAD * 86_400_000) {
    throw new CostRateError('date_too_far', 'A data de início fica a mais de um ano.')
  }
  if (validFrom >= today) return
  // «Definir preço»: só recua se nunca houve valor em vigor antes de hoje.
  for (const k of keys) {
    const prior = await db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cost_rates WHERE metric = ? AND model = ? AND valid_from < ?`,
      k.metric,
      k.model,
      today,
    )
    if (Number(prior?.n ?? 0) > 0) {
      throw new CostRateError(
        'date_in_past',
        'Um valor novo começa hoje ou depois: os meses fechados não mudam.',
      )
    }
  }
}

export type SetRatesInput = {
  actorClerkUserId: string
  validFrom: string
  source?: unknown
  rates: Array<{ metric: CostMetric; model: string; value: number }>
  nowMs: number
  today: string
  newId: () => string
}

/**
 * Grava uma mudança (uma ou várias linhas com a mesma data) e a linha de auditoria.
 * As linhas de preço saem num único INSERT, para a mudança ficar inteira ou não ficar.
 */
export async function setCostRates(db: AsyncAdminDb, input: SetRatesInput): Promise<CostRateRow[]> {
  const source = validateSource(input.source)
  await checkValidFrom(db, input.rates, input.validFrom, input.today)
  const rows: CostRateRow[] = input.rates.map((r) => ({
    id: input.newId(),
    metric: r.metric,
    model: r.model,
    valueMicros: toMicros(r.value),
    validFrom: input.validFrom,
    source,
    createdAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
  }))
  const placeholders = rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')
  await db.run(
    `INSERT INTO cost_rates (id, metric, model, value_micros, valid_from, source, created_at, actor_clerk_user_id)
     VALUES ${placeholders}`,
    ...rows.flatMap((r) => [r.id, r.metric, r.model, r.valueMicros, r.validFrom, r.source, r.createdAt, r.actorClerkUserId]),
  )
  const audit = centralAuditInsert({
    id: input.newId(),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    action: 'cost_rate.set',
    objectType: 'cost_rate',
    objectId: rows[0]?.id ?? null,
    outcome: 'success',
    metadataJson: JSON.stringify({
      validFrom: input.validFrom,
      rates: rows.map((r) => ({ metric: r.metric, model: r.model || null, value: fromMicros(r.valueMicros) })),
    }),
  })
  await db.run(audit.sql, ...audit.params)
  return rows
}

export async function listCostRates(db: AsyncAdminDb): Promise<CostRateRow[]> {
  const rows = await db.all<{
    id: string
    metric: string
    model: string
    value_micros: number
    valid_from: string
    source: string | null
    created_at: number
    actor_clerk_user_id: string
  }>(
    `SELECT id, metric, model, value_micros, valid_from, source, created_at, actor_clerk_user_id
       FROM cost_rates ORDER BY valid_from, created_at, id`,
  )
  return rows
    .filter(
      (r) => isModelMetric(r.metric) || isPlatformMetric(r.metric) || r.metric === PLAN_METRIC || r.metric === PREMISE_METRIC,
    )
    .map((r) => ({
      id: r.id,
      metric: r.metric as CostMetric,
      model: r.model,
      valueMicros: Number(r.value_micros),
      validFrom: r.valid_from,
      source: r.source,
      createdAt: Number(r.created_at),
      actorClerkUserId: r.actor_clerk_user_id,
    }))
}

/**
 * Resolve o valor em vigor num dia: a última linha com `valid_from <= dia`; empate na
 * data → a gravada por último. Espera as linhas na ordem de `listCostRates`.
 */
export class RateBook {
  #byKey = new Map<string, CostRateRow[]>()

  constructor(rows: CostRateRow[]) {
    for (const r of rows) {
      const k = `${r.metric}|${r.model}`
      const list = this.#byKey.get(k)
      if (list) list.push(r)
      else this.#byKey.set(k, [r])
    }
  }

  /** Valor (já fora dos micros) ou `null` se nada vale nesse dia. */
  valueOn(metric: CostMetric, model: string, day: string): number | null {
    const list = this.#byKey.get(`${metric}|${model}`)
    if (!list) return null
    let found: CostRateRow | null = null
    for (const r of list) {
      if (r.validFrom <= day) found = r
      else break
    }
    return found ? fromMicros(found.valueMicros) : null
  }

  /** Linha em vigor num dia (para «Em vigor hoje», com a data de início). */
  rowOn(metric: CostMetric, model: string, day: string): CostRateRow | null {
    const list = this.#byKey.get(`${metric}|${model}`)
    if (!list) return null
    let found: CostRateRow | null = null
    for (const r of list) {
      if (r.validFrom <= day) found = r
      else break
    }
    return found
  }

  models(): string[] {
    const out = new Set<string>()
    for (const k of this.#byKey.keys()) {
      const [metric, model] = k.split('|')
      if (metric && isModelMetric(metric) && model) out.add(model)
    }
    return [...out].sort()
  }
}
