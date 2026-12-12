import { CircleAlert, Clock } from 'lucide-react'
import { useEffect, useState } from 'react'
import type {
  AiCostMonth,
  AiCostTenant,
  CostMissing,
  InfraMonth,
  InfraTenant,
  PeopleCostMonth,
  PeopleCostTenant,
  PlanId,
  PremiseMonth,
  RevenueMonth,
  RevenueTenant,
} from '../api'
import { useAdminApi } from '../useAdminApi'
import { costToday, formatBrl, formatReadAt, missingLabels, monthLabel, monthName, recentMonths, shiftMonth } from './costFormat'

/**
 * IA e remessa (passo 2), tempo de gente (passo 4), mensalidade (passo 5), infra (passo 6) e premissa do
 * estudo com o volume (conversas e marcações) do mesmo mês.
 */
export type CostMonthData = {
  ai: AiCostMonth
  people: PeopleCostMonth
  revenue: RevenueMonth
  infra: InfraMonth
  premise: PremiseMonth
}

/** Premissa do estudo de um plano no mês (`null` sem valores na tabela). */
export function premiseFor(data: CostMonthData, plan: PlanId | undefined) {
  return plan ? (data.premise.premises.find((p) => p.plan === plan) ?? null) : null
}

/** Custo dividido pelo volume; `null` sem volume. */
export function perUnit(total: number, count: number): number | null {
  return count > 0 ? round2(total / count) : null
}

/** A infra só entra no custo com a fatura da Cloudflare do mês lançada (PA-26). */
export function infraMeasured(data: CostMonthData): boolean {
  return data.infra.invoice != null
}

export type CostLoad =
  | { phase: 'loading' }
  | { phase: 'error' }
  | { phase: 'ready'; data: CostMonthData; month: string; readAt: number }

/** Uma clínica com o que se mede dela no mês: IA, remessa, gente e, com a fatura, a infra. */
export type CostRow = {
  tenantId: string
  ai: AiCostTenant | null
  people: PeopleCostTenant | null
  revenue: RevenueTenant | null
  /** Parte da fatura da Cloudflare; `null` sem fatura ou sem mensagens no mês. */
  infra: InfraTenant | null
  /** Mensagens da clínica no mês (divisor do rateio), mesmo sem fatura. */
  messages: number
  /** Conversas com mensagem da cliente e marcações criadas no mês (DEC-269). */
  conversations: number
  bookings: number
  /** Clínica de teste: à parte, fora dos totais e da sobra; a infra dela é da plataforma. */
  test: boolean
  /** IA + remessa + gente + infra (com a fatura), em reais. */
  total: number
  /** Tributo da remessa: sobre a IA e, com a fatura, sobre a infra. */
  remittanceBrl: number
  complete: boolean
  /**
   * Mensalidade − imposto da nota − custo; `null` sem plano pago, sem preço ou sem alíquota.
   * Sem fatura da Cloudflare a sobra é «antes da infra» (PA-26).
   */
  margin: number | null
}

export function costRows(data: CostMonthData): CostRow[] {
  const measured = infraMeasured(data)
  const ids = new Set([
    ...data.ai.tenants.map((t) => t.tenantId),
    ...data.people.tenants.map((t) => t.tenantId),
    ...data.revenue.tenants.map((t) => t.tenantId),
    ...data.infra.tenants.map((t) => t.tenantId),
    ...data.premise.volume.map((v) => v.tenantId),
  ])
  return [...ids]
    .map((tenantId) => {
      const ai = data.ai.tenants.find((t) => t.tenantId === tenantId) ?? null
      const people = data.people.tenants.find((t) => t.tenantId === tenantId) ?? null
      const revenue = data.revenue.tenants.find((t) => t.tenantId === tenantId) ?? null
      const test = data.infra.testTenantIds.includes(tenantId)
      // A parte da clínica de teste na fatura é custo da plataforma: não entra no custo dela.
      const infra = measured && !test ? (data.infra.tenants.find((t) => t.tenantId === tenantId) ?? null) : null
      const messages = data.infra.messages.find((m) => m.tenantId === tenantId)?.messages ?? 0
      const volume = data.premise.volume.find((v) => v.tenantId === tenantId)
      const remittanceBrl = round2((ai?.remittanceBrl ?? 0) + (infra?.remittanceBrl ?? 0))
      const total = round2((ai?.brl ?? 0) + (people?.brl ?? 0) + (infra?.brl ?? 0) + remittanceBrl)
      // Com a fatura lançada, um valor em falta na infra (mínimo, câmbio, remessa) deixa todas incompletas.
      const complete = (ai?.complete ?? true) && (people?.complete ?? true) && (!measured || data.infra.complete)
      return {
        tenantId,
        ai,
        people,
        revenue,
        infra,
        messages,
        conversations: volume?.conversations ?? 0,
        bookings: volume?.bookings ?? 0,
        test,
        total,
        remittanceBrl,
        complete,
        // Com o custo incompleto, a sobra sairia maior do que é: fica sem valor. A de teste não tem sobra.
        margin: complete && !test ? marginOf(revenue, total) : null,
      }
    })
    .sort((a, b) => b.total - a.total)
}

const round2 = (v: number) => Math.round(v * 100) / 100

function marginOf(revenue: RevenueTenant | null, cost: number): number | null {
  if (!revenue || revenue.feeBrl == null || revenue.invoiceTaxBrl == null) return null
  return round2(revenue.feeBrl - revenue.invoiceTaxBrl - cost)
}

/** Somas da plataforma: mensalidades, imposto, custo e sobra das clínicas que pagam. */
export function costTotals(rows: readonly CostRow[]) {
  const withMargin = rows.filter((r) => r.margin != null)
  return {
    fee: round2(rows.reduce((a, r) => a + (r.revenue?.feeBrl ?? 0), 0)),
    cost: round2(rows.reduce((a, r) => a + r.total, 0)),
    /** Clínicas com plano pago em vigor. */
    paying: rows.filter((r) => r.revenue != null).length,
    /** Das que pagam, quantas têm sobra (custo completo e valores na tabela). */
    withMargin: withMargin.length,
    margin: withMargin.length > 0 ? round2(withMargin.reduce((a, r) => a + (r.margin ?? 0), 0)) : null,
  }
}

/** O que falta na tabela: IA, gente e mensalidade juntas. */
export function costMissing(data: CostMonthData): CostMissing[] {
  return [...data.ai.missing, ...data.people.missing, ...data.revenue.missing, ...data.infra.missing]
}

/** As cinco leituras de um mês; a vista de um mês e a dos últimos seis usam a mesma. */
export async function readCostMonth(
  api: ReturnType<typeof useAdminApi>,
  month: string,
  opts: { signal: AbortSignal },
): Promise<CostMonthData> {
  const [ai, people, revenue, infra, premise] = await Promise.all([
    api.getAiCost(month, opts),
    api.getPeopleCost(month, opts),
    api.getRevenue(month, opts),
    api.getInfraCost(month, opts),
    api.getPremise(month, opts),
  ])
  return { ai, people, revenue, infra, premise }
}

/**
 * Custo do mês. Sem mês escolhido, abre no último mês fechado (spec §6.2); se esse mês não tiver
 * uso medido nem tempo, passa ao mês aberto, para a primeira leitura não ser uma tela vazia.
 * Com `tenantId` (aba da clínica), o «tem uso» do mês fechado é só desta clínica.
 */
export function useCostMonth(tenantId?: string) {
  const api = useAdminApi()
  const today = costToday()
  // Escolha do operador; `null` até ele escolher (o mês mostrado vem da leitura).
  const [chosen, setChosen] = useState<string | null>(null)
  const [load, setLoad] = useState<CostLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const opts = { signal: controller.signal }
    setLoad({ phase: 'loading' })
    const readMonth = (m: string) => readCostMonth(api, m, opts)
    const read = async (): Promise<{ data: CostMonthData; month: string }> => {
      if (chosen) return { data: await readMonth(chosen), month: chosen }
      const previous = shiftMonth(today.slice(0, 7), -1)
      const data = await readMonth(previous)
      const rows = costRows(data)
      // Uso medido ou tempo; só ter plano não faz um mês fechado «com uso».
      const used = rows.some((r) => (r.ai || r.people) && (!tenantId || r.tenantId === tenantId))
      if (used) return { data, month: previous }
      const current = today.slice(0, 7)
      return { data: await readMonth(current), month: current }
    }
    read()
      .then(({ data, month: m }) => {
        if (controller.signal.aborted) return
        setLoad({ phase: 'ready', data, month: m, readAt: Date.now() })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, chosen, attempt, today, tenantId])

  const month = chosen ?? (load.phase === 'ready' ? load.month : null)
  return { today, month, setMonth: setChosen, load, retry: () => setAttempt((n) => n + 1) }
}

export function MonthSelect({
  today,
  month,
  onChange,
}: {
  today: string
  month: string | null
  onChange: (month: string) => void
}) {
  const current = today.slice(0, 7)
  return (
    <label className="admin-field admin-inline-field">
      <span className="admin-visually-hidden">Mês</span>
      <select aria-label="Mês" value={month ?? ''} onChange={(e) => onChange(e.target.value)} disabled={!month}>
        {month ? null : <option value="">Carregando…</option>}
        {recentMonths(today, 12).map((m) => (
          <option key={m} value={m}>
            {monthLabel(m)}
            {m === current ? ' · aberto' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Faixa do mês aberto (PA-29, PA-30): o que os números ainda não têm. */
export function OpenMonthNote({ month, readAt }: { month: string; readAt: number }) {
  const name = monthName(month)
  return (
    <div className="admin-note admin-note--warn" role="note">
      <Clock aria-hidden="true" size={20} strokeWidth={2} />
      <span className="admin-note-text">
        {name.charAt(0).toUpperCase() + name.slice(1)} está aberto: os números vão até {formatReadAt(readAt)} e mudam até
        o mês fechar. A infra entra com a fatura da Cloudflare, depois do fecho: até lá, o custo é IA, remessa e gente, e
        a sobra fica antes da infra.
      </span>
    </div>
  )
}

/** Mês fechado sem fatura da Cloudflare: a infra fica por medir e a sobra antes da infra. */
export function MissingInvoiceNote({ month, onOpenPrices }: { month: string; onOpenPrices?: () => void }) {
  return (
    <div className="admin-note admin-note--warn" role="note">
      <Clock aria-hidden="true" size={20} strokeWidth={2} />
      <span className="admin-note-text">
        Falta a fatura da Cloudflare de {monthName(month)}: a infra fica «não medido» e a sobra antes da infra.
      </span>
      {onOpenPrices ? (
        <button type="button" className="admin-link-btn" onClick={onOpenPrices}>
          Lançar fatura
        </button>
      ) : null}
    </div>
  )
}

/** Faixa de preço em falta: o custo do mês fica incompleto até definir (PA-25). */
export function MissingRatesNote({
  missing,
  onOpenPrices,
}: {
  missing: CostMissing[]
  onOpenPrices?: () => void
}) {
  if (missing.length === 0) return null
  return (
    <div className="admin-note admin-note--bad" role="note">
      <CircleAlert aria-hidden="true" size={20} strokeWidth={2} />
      <span className="admin-note-text">
        Sem valor na tabela: {missingLabels(missing).join('; ')}. Esses dias ficam fora do custo, e o mês fica marcado
        como incompleto até definir.
      </span>
      {onOpenPrices ? (
        <button type="button" className="admin-link-btn" onClick={onOpenPrices}>
          Preços e câmbio
        </button>
      ) : null}
    </div>
  )
}

export function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="admin-card admin-stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  )
}

/** Linha que ainda não tem medição: a palavra fica escrita, não um zero. */
export function NotMeasured() {
  return <span className="admin-pill admin-pill--neutral admin-cost-unmeasured">não medido</span>
}

/** Sem tributo da remessa na tabela, a remessa não é zero: falta o valor. */
export function remittanceMissing(data: CostMonthData): boolean {
  return data.ai.missing.some((m) => m.metric === 'remittance_tax')
}

/** Gente: o valor em reais, ou «sem valor» quando há tempo e falta a hora interna. */
export function PeopleValue({ people }: { people: PeopleCostTenant | null }) {
  if (!people) return <>{formatBrl(0)}</>
  if (!people.complete && people.brl === 0) return <MissingValue />
  return <>{formatBrl(people.brl)}</>
}

export function MissingValue() {
  return <span className="admin-cost-missing">sem valor</span>
}
