/**
 * Plano da clínica e mensalidade (DEC-269, passo 5; Q-PA-08 resolvida a 11/12/2026, opção (a)).
 *
 * O plano tem vigência em `tenant_plans`, como os preços em `cost_rates`: mudar de plano
 * acrescenta uma linha com a data em que começa, e um mês fechado nunca muda. A primeira
 * definição pode recuar até à criação da clínica, porque não há plano anterior a reescrever.
 *
 * Mensalidade de um mês (regra **proposta** nesta implementação): o plano e o preço em vigor
 * no último dia do mês (no mês aberto, hoje), sem rateio de mês parcial. Imposto da nota =
 * mensalidade × alíquota em vigor nesse dia (fórmula do estudo).
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { MissingRate } from './ai-cost'
import {
  CostRateError,
  PLAN_METRIC,
  RateBook,
  isBillingCycle,
  isPlan,
  planKey,
  type BillingCycle,
  type Plan,
} from './rates'

const MAX_DAYS_AHEAD = 366
const DAY_MS = 86_400_000

export type TenantPlanRow = {
  id: string
  tenantId: string
  plan: Plan | 'none'
  cycle: BillingCycle | null
  validFrom: string
  createdAt: number
  actorClerkUserId: string
}

type DbPlan = {
  id: string
  tenant_id: string
  plan: Plan | 'none'
  cycle: BillingCycle | null
  valid_from: string
  created_at: number
  actor_clerk_user_id: string
}

const fromDb = (r: DbPlan): TenantPlanRow => ({
  id: r.id,
  tenantId: r.tenant_id,
  plan: r.plan,
  cycle: r.cycle,
  validFrom: r.valid_from,
  createdAt: Number(r.created_at),
  actorClerkUserId: r.actor_clerk_user_id,
})

/** Linhas de plano por ordem de vigência (no mesmo dia, a última gravada vem depois). */
export async function listTenantPlans(db: AsyncAdminDb, tenantId?: string): Promise<TenantPlanRow[]> {
  const rows = await db.all<DbPlan>(
    `SELECT id, tenant_id, plan, cycle, valid_from, created_at, actor_clerk_user_id
       FROM tenant_plans${tenantId ? ' WHERE tenant_id = ?' : ''}
      ORDER BY tenant_id, valid_from, created_at, id`,
    ...(tenantId ? [tenantId] : []),
  )
  return rows.map(fromDb)
}

/** Plano em vigor num dia, ou `null` se nenhum começou até lá. */
export function planOn(rows: readonly TenantPlanRow[], day: string): TenantPlanRow | null {
  let found: TenantPlanRow | null = null
  for (const r of rows) {
    if (r.validFrom <= day) found = r
    else break
  }
  return found
}

function dayMs(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const ms = Date.parse(`${day}T00:00:00Z`)
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms
}

export type PlanInput = { plan: Plan | 'none'; cycle: BillingCycle | null; validFrom: string }

/**
 * Regras: plano fechado (`estudio`, `clinica`, `casa` ou `none`), ciclo mensal ou anual (nenhum
 * com `none`), data de hoje até um ano à frente; recua só na primeira definição, e nunca antes
 * da criação da clínica.
 */
export function validatePlanInput(
  body: unknown,
  ctx: { today: string; createdDay: string; hasPlanBeforeToday: boolean },
): PlanInput {
  const b = (body ?? {}) as Record<string, unknown>
  const plan = b.plan
  if (!(isPlan(plan) || plan === 'none')) throw new CostRateError('invalid_plan', 'Plano inválido.')
  let cycle: BillingCycle | null = null
  if (plan !== 'none') {
    if (!isBillingCycle(b.cycle)) throw new CostRateError('invalid_cycle', 'Escolha mensal ou anual.')
    cycle = b.cycle
  }
  const validFrom = typeof b.validFrom === 'string' ? b.validFrom.trim() : ''
  const ms = dayMs(validFrom)
  const todayMs = dayMs(ctx.today)
  if (ms == null || todayMs == null) throw new CostRateError('invalid_date', 'Data inválida (AAAA-MM-DD).')
  if (ms - todayMs > MAX_DAYS_AHEAD * DAY_MS) throw new CostRateError('date_too_far', 'A data de início fica a mais de um ano.')
  if (validFrom < ctx.today) {
    if (ctx.hasPlanBeforeToday) {
      throw new CostRateError('date_in_past', 'Um plano novo começa hoje ou depois: os meses fechados não mudam.')
    }
    if (validFrom < ctx.createdDay) throw new CostRateError('day_before_clinic', 'A data é anterior à criação da clínica.')
  }
  return { plan, cycle, validFrom }
}

export async function setTenantPlan(
  db: AsyncAdminDb,
  input: { tenantId: string; plan: PlanInput; actorClerkUserId: string; nowMs: number; newId: () => string; today: string },
): Promise<TenantPlanRow> {
  const before = planOn(await listTenantPlans(db, input.tenantId), input.today)
  const row: TenantPlanRow = {
    id: input.newId(),
    tenantId: input.tenantId,
    ...input.plan,
    createdAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
  }
  await db.run(
    `INSERT INTO tenant_plans (id, tenant_id, plan, cycle, valid_from, created_at, actor_clerk_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.tenantId,
    row.plan,
    row.cycle,
    row.validFrom,
    row.createdAt,
    row.actorClerkUserId,
  )
  const audit = centralAuditInsert({
    id: input.newId(),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    tenantId: input.tenantId,
    action: 'tenant.plan_set',
    objectType: 'tenant_plan',
    objectId: row.id,
    outcome: 'success',
    metadataJson: JSON.stringify({
      validFrom: row.validFrom,
      after: { plan: row.plan, cycle: row.cycle },
      before: before ? { plan: before.plan, cycle: before.cycle } : null,
    }),
  })
  await db.run(audit.sql, ...audit.params)
  return row
}

export type RevenueTenant = {
  tenantId: string
  plan: Plan
  cycle: BillingCycle
  planSince: string
  /** `null` sem preço do plano na tabela nesse dia. */
  feeBrl: number | null
  /** `null` sem alíquota do imposto da nota nesse dia. */
  invoiceTaxBrl: number | null
}

export type RevenueMonth = {
  /** Dia que decide plano, preço e alíquota: o último do mês, ou hoje no mês aberto. */
  refDay: string
  tenants: RevenueTenant[]
  totals: { feeBrl: number; invoiceTaxBrl: number }
  missing: MissingRate[]
  complete: boolean
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** Mensalidade e imposto da nota por clínica com plano pago em vigor no `refDay`. */
export function computeRevenueMonth(rates: RateBook, input: { refDay: string; plans: readonly TenantPlanRow[] }): RevenueMonth {
  const byTenant = new Map<string, TenantPlanRow[]>()
  for (const r of input.plans) {
    const list = byTenant.get(r.tenantId)
    if (list) list.push(r)
    else byTenant.set(r.tenantId, [r])
  }
  const missing = new Map<string, MissingRate>()
  const tax = rates.valueOn('invoice_tax', '', input.refDay)
  const tenants: RevenueTenant[] = []
  for (const [tenantId, rows] of byTenant) {
    const current = planOn(rows, input.refDay)
    if (!current || current.plan === 'none' || !current.cycle) continue
    const key = planKey(current.plan, current.cycle)
    const fee = rates.valueOn(PLAN_METRIC, key, input.refDay)
    if (fee == null) missing.set(key, { metric: PLAN_METRIC, model: key, firstDay: input.refDay })
    if (fee != null && tax == null) missing.set('invoice_tax', { metric: 'invoice_tax', model: null, firstDay: input.refDay })
    tenants.push({
      tenantId,
      plan: current.plan,
      cycle: current.cycle,
      planSince: current.validFrom,
      feeBrl: fee,
      invoiceTaxBrl: fee != null && tax != null ? round2(fee * tax) : null,
    })
  }
  const missingList = [...missing.values()]
  return {
    refDay: input.refDay,
    tenants,
    totals: {
      feeBrl: round2(tenants.reduce((a, t) => a + (t.feeBrl ?? 0), 0)),
      invoiceTaxBrl: round2(tenants.reduce((a, t) => a + (t.invoiceTaxBrl ?? 0), 0)),
    },
    missing: missingList,
    complete: missingList.length === 0,
  }
}
