/**
 * Comparação com a premissa do estudo e divisor de volume (DEC-269; Paulo, 12/12/2026:
 * «Tabela editável», «Já neste passo»).
 *
 * - Premissa: o custo de uma clínica no piloto, por plano e linha (IA, infra, remessa, suporte e
 *   onboarding), em `cost_rates` (`premise_brl`, `plano:linha`), com vigência. A migração 0044 traz
 *   os números do estudo de 18/11/2026; mudam-se em Preços e câmbio.
 * - Volume: conversas (com mensagem da cliente no mês) e marcações (criadas no mês e não
 *   canceladas), contadas no DO e gravadas em `tenant_usage_monthly` pelo cron do resumo de saúde.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { PLANS, PREMISE_LINES, PREMISE_METRIC, premiseKey, type Plan, type PremiseLine, type RateBook } from './rates'

export type PlanPremise = {
  plan: Plan
  /** `null` na linha sem valor na tabela. */
  lines: Record<PremiseLine, number | null>
  /** Soma das linhas; `null` se faltar alguma. */
  total: number | null
}

export type TenantVolume = { tenantId: string; conversations: number; bookings: number }

const round2 = (v: number) => Math.round(v * 100) / 100

/** Premissa de cada plano em vigor no dia. */
export function premisesOn(book: RateBook, day: string): PlanPremise[] {
  return PLANS.map((plan) => {
    const lines = Object.fromEntries(
      PREMISE_LINES.map((line) => [line, book.valueOn(PREMISE_METRIC, premiseKey(plan, line), day)]),
    ) as Record<PremiseLine, number | null>
    const values = Object.values(lines)
    const total = values.some((v) => v == null) ? null : round2(values.reduce<number>((a, v) => a + (v ?? 0), 0))
    return { plan, lines, total }
  })
}

/** Conversas e marcações por clínica no mês (só as clínicas com alguma das duas). */
export async function monthlyVolume(db: AsyncAdminDb, month: string): Promise<TenantVolume[]> {
  const rows = await db.all<{ tenant_id: string; metric: string; quantity: number }>(
    `SELECT tenant_id, metric, quantity FROM tenant_usage_monthly
      WHERE month = ? AND metric IN ('conversations', 'bookings') ORDER BY tenant_id`,
    month,
  )
  const byTenant = new Map<string, TenantVolume>()
  for (const r of rows) {
    const v = byTenant.get(r.tenant_id) ?? { tenantId: r.tenant_id, conversations: 0, bookings: 0 }
    if (r.metric === 'conversations') v.conversations = Number(r.quantity)
    else v.bookings = Number(r.quantity)
    byTenant.set(r.tenant_id, v)
  }
  return [...byTenant.values()].filter((v) => v.conversations > 0 || v.bookings > 0)
}
