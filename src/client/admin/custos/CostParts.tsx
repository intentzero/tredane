import { CircleAlert, Clock } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AiCostMonth, AiCostTenant, CostMissing, PeopleCostMonth, PeopleCostTenant } from '../api'
import { useAdminApi } from '../useAdminApi'
import { costToday, formatBrl, formatReadAt, missingLabels, monthLabel, monthName, recentMonths, shiftMonth } from './costFormat'

/** IA e remessa (passo 2) e tempo de gente (passo 4) do mesmo mês. */
export type CostMonthData = { ai: AiCostMonth; people: PeopleCostMonth }

export type CostLoad =
  | { phase: 'loading' }
  | { phase: 'error' }
  | { phase: 'ready'; data: CostMonthData; month: string; readAt: number }

/** Uma clínica com o que se mede dela no mês: IA, remessa e gente. */
export type CostRow = {
  tenantId: string
  ai: AiCostTenant | null
  people: PeopleCostTenant | null
  /** IA + remessa + gente, em reais. */
  total: number
  complete: boolean
}

export function costRows(data: CostMonthData): CostRow[] {
  const ids = new Set([...data.ai.tenants.map((t) => t.tenantId), ...data.people.tenants.map((t) => t.tenantId)])
  return [...ids]
    .map((tenantId) => {
      const ai = data.ai.tenants.find((t) => t.tenantId === tenantId) ?? null
      const people = data.people.tenants.find((t) => t.tenantId === tenantId) ?? null
      const total = (ai ? ai.brl + ai.remittanceBrl : 0) + (people?.brl ?? 0)
      return {
        tenantId,
        ai,
        people,
        total: Math.round(total * 100) / 100,
        complete: (ai?.complete ?? true) && (people?.complete ?? true),
      }
    })
    .sort((a, b) => b.total - a.total)
}

/** O que falta na tabela, da IA e da gente juntas. */
export function costMissing(data: CostMonthData): CostMissing[] {
  return [...data.ai.missing, ...data.people.missing]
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
    const readMonth = async (m: string): Promise<CostMonthData> => {
      const [ai, people] = await Promise.all([api.getAiCost(m, opts), api.getPeopleCost(m, opts)])
      return { ai, people }
    }
    const read = async (): Promise<{ data: CostMonthData; month: string }> => {
      if (chosen) return { data: await readMonth(chosen), month: chosen }
      const previous = shiftMonth(today.slice(0, 7), -1)
      const data = await readMonth(previous)
      const rows = costRows(data)
      const used = tenantId ? rows.some((r) => r.tenantId === tenantId) : rows.length > 0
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
        o mês fechar. A infra e a mensalidade ainda não são medidas: o custo é IA, remessa e gente.
      </span>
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
