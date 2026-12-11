/**
 * Custo de gente por clínica num mês, calculado na leitura (DEC-269, passo 4).
 *
 * Suporte = suporte por chat lançado no mês + sessões de suporte ativadas no mês, à hora
 * interna em vigor no dia. Onboarding = cada lançamento dilui-se em N meses a partir do
 * mês do dia (N = diluição em vigor nesse dia); o mês recebe 1/N do custo de cada
 * lançamento ainda a diluir. Sem hora ou diluição na tabela, o lançamento não entra e a
 * clínica fica incompleta, como um modelo sem preço.
 */
import type { MissingRate } from './ai-cost'
import { RateBook, type CostMetric } from './rates'
import type { SupportSessionTime, TimeEntryRow } from './time-entries'

/** Teto de `onboarding_dilution_months` (ver `PLATFORM_RANGE`): até onde recuar a leitura. */
export const MAX_DILUTION_MONTHS = 60

export type OnboardingSource = { month: string; minutes: number; months: number }

export type PeopleCostTenant = {
  tenantId: string
  support: {
    minutes: number
    brl: number
    sessions: number
    sessionMinutes: number
    chatEntries: number
    chatMinutes: number
  }
  onboarding: {
    /** Custo diluído que cabe a este mês. */
    brl: number
    /** Minutos lançados com dia neste mês (o custo deles reparte-se por N meses). */
    minutesInMonth: number
    sources: OnboardingSource[]
  }
  brl: number
  complete: boolean
}

export type PeopleCostMonth = {
  tenants: PeopleCostTenant[]
  totals: { supportMinutes: number; onboardingMinutesInMonth: number; supportBrl: number; onboardingBrl: number; brl: number }
  missing: MissingRate[]
  complete: boolean
}

const round2 = (v: number) => Math.round(v * 100) / 100
const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1

/** Primeiro dia do mês que fica `back` meses antes de `month` (AAAA-MM). */
export function monthStartBefore(month: string, back: number): string {
  const idx = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 - back
  const y = Math.floor(idx / 12)
  const m = (idx % 12) + 1
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`
}

export function computePeopleCostMonth(
  rates: RateBook,
  input: {
    month: string
    /** Lançamentos vivos desde `monthStartBefore(month, MAX_DILUTION_MONTHS - 1)` até ao fim do mês. */
    entries: TimeEntryRow[]
    /** Sessões ativadas no mês. */
    sessions: SupportSessionTime[]
  },
): PeopleCostMonth {
  const target = monthIndex(`${input.month}-01`)
  const missing = new Map<string, MissingRate>()
  const markMissing = (metric: CostMetric, day: string) => {
    const prev = missing.get(metric)
    if (!prev || day < prev.firstDay) missing.set(metric, { metric, model: null, firstDay: day })
  }

  const tenants = new Map<string, PeopleCostTenant>()
  const tenant = (id: string) => {
    let t = tenants.get(id)
    if (!t) {
      t = {
        tenantId: id,
        support: { minutes: 0, brl: 0, sessions: 0, sessionMinutes: 0, chatEntries: 0, chatMinutes: 0 },
        onboarding: { brl: 0, minutesInMonth: 0, sources: [] },
        brl: 0,
        complete: true,
      }
      tenants.set(id, t)
    }
    return t
  }
  const hourCost = (t: PeopleCostTenant, minutes: number, day: string): number | null => {
    const hour = rates.valueOn('internal_hour_brl', '', day)
    if (hour == null) {
      markMissing('internal_hour_brl', day)
      t.complete = false
      return null
    }
    return (minutes / 60) * hour
  }

  for (const s of input.sessions) {
    const t = tenant(s.tenantId)
    t.support.sessions += 1
    t.support.sessionMinutes += s.minutes
    t.support.minutes += s.minutes
    if (s.minutes > 0) t.support.brl += hourCost(t, s.minutes, s.day) ?? 0
  }

  const sources = new Map<string, OnboardingSource>()
  for (const e of input.entries) {
    const age = target - monthIndex(e.day)
    if (age < 0) continue
    if (e.kind === 'support_chat') {
      if (age !== 0) continue
      const t = tenant(e.tenantId)
      t.support.chatEntries += 1
      t.support.chatMinutes += e.minutes
      t.support.minutes += e.minutes
      t.support.brl += hourCost(t, e.minutes, e.day) ?? 0
      continue
    }
    const months = rates.valueOn('onboarding_dilution_months', '', e.day)
    if (months == null) {
      if (age === 0) {
        const t = tenant(e.tenantId)
        t.onboarding.minutesInMonth += e.minutes
        markMissing('onboarding_dilution_months', e.day)
        t.complete = false
      }
      continue
    }
    if (age >= months) continue
    const t = tenant(e.tenantId)
    if (age === 0) t.onboarding.minutesInMonth += e.minutes
    const key = `${e.tenantId}|${e.day.slice(0, 7)}|${months}`
    let src = sources.get(key)
    if (!src) {
      src = { month: e.day.slice(0, 7), minutes: 0, months }
      sources.set(key, src)
      t.onboarding.sources.push(src)
    }
    src.minutes += e.minutes
    const cost = hourCost(t, e.minutes, e.day)
    if (cost != null) t.onboarding.brl += cost / months
  }

  const out = [...tenants.values()].map((t) => {
    const supportBrl = round2(t.support.brl)
    const onboardingBrl = round2(t.onboarding.brl)
    return {
      ...t,
      support: { ...t.support, brl: supportBrl },
      onboarding: { ...t.onboarding, brl: onboardingBrl, sources: t.onboarding.sources.sort((a, b) => b.month.localeCompare(a.month)) },
      brl: round2(supportBrl + onboardingBrl),
    }
  })
  const totals = out.reduce(
    (acc, t) => ({
      supportMinutes: acc.supportMinutes + t.support.minutes,
      onboardingMinutesInMonth: acc.onboardingMinutesInMonth + t.onboarding.minutesInMonth,
      supportBrl: acc.supportBrl + t.support.brl,
      onboardingBrl: acc.onboardingBrl + t.onboarding.brl,
      brl: acc.brl + t.brl,
    }),
    { supportMinutes: 0, onboardingMinutesInMonth: 0, supportBrl: 0, onboardingBrl: 0, brl: 0 },
  )
  const missingList = [...missing.values()].sort((a, b) => a.firstDay.localeCompare(b.firstDay))
  return {
    tenants: out,
    totals: {
      ...totals,
      supportBrl: round2(totals.supportBrl),
      onboardingBrl: round2(totals.onboardingBrl),
      brl: round2(totals.brl),
    },
    missing: missingList,
    complete: missingList.length === 0,
  }
}
