/**
 * Formatação da área Custos (DEC-269, PA-22 a PA-30). Os valores chegam como o servidor os guarda:
 * preços em US$ por milhão de tokens, câmbio em reais por dólar, tributos como fração (0,0638 = 6,38 %).
 */
import type { BillingCycle, CostMetric, ModelCostMetric, ModelPriceField, PlanId, PlatformCostMetric, PremiseLine } from '../api'
import { midSentence } from '../../ui/midSentence'

/** Fuso em que o mês e o dia de custo se contam (o mesmo do servidor). */
export const COST_TIME_ZONE = 'America/Sao_Paulo'

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const NUM = (min: number, max: number) =>
  new Intl.NumberFormat('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max })

/** Reais com centavos; abaixo de um centavo, até quatro casas, para o custo de poucas chamadas não virar «R$ 0,00». */
export function formatBrl(value: number): string {
  if (value !== 0 && Math.abs(value) < 0.01) return `R$ ${NUM(2, 4).format(value)}`
  return BRL.format(value).replace(/\u00a0/g, ' ')
}

/** Diferença com sinal: «+R$ 0,60», «−R$ 0,70», «R$ 0,00». */
export function formatBrlDiff(value: number): string {
  const v = Math.round(value * 100) / 100
  if (v === 0) return formatBrl(0)
  return `${v > 0 ? '+' : '−'}${formatBrl(Math.abs(v))}`
}

export function formatUsd(value: number): string {
  return `US$ ${NUM(2, 4).format(value)}`
}

/** Preço de um modelo, em US$ por milhão de tokens: 0,10 · 0,125 · 0,01. */
export function formatModelPrice(value: number): string {
  return NUM(2, 4).format(value)
}

/** Tokens em «mil» e «M», como no mock: 980 · 10,9 mil · 1,25 M. */
export function formatTokens(n: number): string {
  if (n < 1_000) return String(n)
  if (n < 1_000_000) return `${NUM(0, 1).format(n / 1_000)} mil`
  return `${NUM(0, 2).format(n / 1_000_000)} M`
}

/** `claude-<família>-<maior>-<menor>` → «Família maior.menor» (ex.: «Haiku 5.5»); outro nome fica como está. */
export function modelLabel(model: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(model)
  if (!m) return model
  const family = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1)
  return `${family} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}

export const PLATFORM_METRIC_LABEL: Record<PlatformCostMetric, string> = {
  fx_usd_brl: 'Câmbio do dólar',
  remittance_tax: 'Tributos da remessa',
  invoice_tax: 'Imposto da nota',
  internal_hour_brl: 'Hora interna',
  onboarding_dilution_months: 'Diluição do onboarding',
  cf_minimum_usd: 'Mínimo da Cloudflare',
  cf_workers_requests_usd: 'Cloudflare · pedidos aos Workers',
  cf_workers_cpu_usd: 'Cloudflare · CPU dos Workers (ms)',
  cf_do_requests_usd: 'Cloudflare · pedidos aos Durable Objects',
  cf_do_duration_usd: 'Cloudflare · duração dos Durable Objects (GB-s)',
  cf_rows_read_usd: 'Cloudflare · linhas lidas',
  cf_rows_written_usd: 'Cloudflare · linhas escritas',
}

/** Onde o valor entra hoje no custo; os que ainda não entram dizem-no. */
export const PLATFORM_METRIC_NOTE: Record<PlatformCostMetric, string> = {
  fx_usd_brl: 'Converte a IA ao câmbio de cada dia',
  remittance_tax: 'Sobre a IA e a infra convertidas em reais',
  invoice_tax: 'Entra com a mensalidade',
  internal_hour_brl: 'Custo do suporte e do onboarding',
  onboarding_dilution_months: 'Meses em que o onboarding se reparte',
  cf_minimum_usd: 'Sai da fatura antes do rateio; custo fixo da plataforma',
  cf_workers_requests_usd: 'Por milhão; só estima o uso do dia em Custos agora',
  cf_workers_cpu_usd: 'Por milhão; só estima o uso do dia em Custos agora',
  cf_do_requests_usd: 'Por milhão; só estima o uso do dia em Custos agora',
  cf_do_duration_usd: 'Por milhão; só estima o uso do dia em Custos agora',
  cf_rows_read_usd: 'Por milhão; só estima o uso do dia em Custos agora',
  cf_rows_written_usd: 'Por milhão; só estima o uso do dia em Custos agora',
}

export const PLATFORM_METRICS: readonly PlatformCostMetric[] = [
  'fx_usd_brl',
  'remittance_tax',
  'invoice_tax',
  'internal_hour_brl',
  'onboarding_dilution_months',
  'cf_minimum_usd',
  'cf_workers_requests_usd',
  'cf_workers_cpu_usd',
  'cf_do_requests_usd',
  'cf_do_duration_usd',
  'cf_rows_read_usd',
  'cf_rows_written_usd',
]

export const PRICE_FIELDS: ReadonlyArray<{ field: ModelPriceField; metric: ModelCostMetric; label: string }> = [
  { field: 'input', metric: 'ai_input', label: 'Entrada' },
  { field: 'output', metric: 'ai_output', label: 'Saída' },
  { field: 'cacheWrite', metric: 'ai_cache_write', label: 'Escrita de cache' },
  { field: 'cacheRead', metric: 'ai_cache_read', label: 'Leitura de cache' },
]

const MODEL_METRIC_LABEL: Record<ModelCostMetric, string> = {
  ai_input: 'entrada',
  ai_output: 'saída',
  ai_cache_write: 'escrita de cache',
  ai_cache_read: 'leitura de cache',
}

const isPlatform = (m: CostMetric): m is PlatformCostMetric => m in PLATFORM_METRIC_LABEL

/** Nomes dos planos (unit-economics-assinatura.md, Confirmados a 19/11/2026). */
export const PLAN_LABEL: Record<PlanId, string> = { estudio: 'Estúdio', clinica: 'Clínica', casa: 'Casa' }
export const CYCLE_LABEL: Record<BillingCycle, string> = { mensal: 'mensal', anual: 'anual' }
export const PLAN_IDS: readonly PlanId[] = ['estudio', 'clinica', 'casa']

/** «Clínica · anual»; `estudio:mensal` vem da tabela de preços. */
/** Linhas da premissa do estudo, na ordem da tabela «Linha a linha». */
export const PREMISE_LINES: readonly PremiseLine[] = ['ai', 'infra', 'remittance', 'support', 'onboarding']
export const PREMISE_LINE_LABEL: Record<PremiseLine, string> = {
  ai: 'IA',
  infra: 'Infra Cloudflare',
  remittance: 'Tributos da remessa',
  support: 'Suporte',
  onboarding: 'Onboarding',
}

export function planLabel(plan: PlanId | 'none', cycle: BillingCycle | null): string {
  if (plan === 'none') return 'Sem mensalidade'
  return cycle ? `${PLAN_LABEL[plan]} · ${CYCLE_LABEL[cycle]}` : PLAN_LABEL[plan]
}

function planKeyLabel(key: string | null): string {
  const [plan, cycle] = (key ?? '').split(':')
  return plan && plan in PLAN_LABEL ? planLabel(plan as PlanId, (cycle as BillingCycle) || null) : key ?? ''
}

/** «Câmbio do dólar», «Haiku 5.5 · leitura de cache» ou «Mensalidade Clínica · mensal». */
export function metricLabel(metric: CostMetric, model: string | null): string {
  if (isPlatform(metric)) return PLATFORM_METRIC_LABEL[metric]
  if (metric === 'plan_fee_brl') return `Mensalidade ${planKeyLabel(model)}`
  if (metric === 'premise_brl') {
    const [plan, line] = (model ?? '').split(':')
    return `Premissa ${plan && plan in PLAN_LABEL ? PLAN_LABEL[plan as PlanId] : plan} · ${PREMISE_LINE_LABEL[line as PremiseLine] ?? line}`
  }
  return `${modelLabel(model ?? '')} · ${MODEL_METRIC_LABEL[metric]}`
}

/** Unidade do campo no diálogo «Mudar um valor». */
export type ValueUnit = { prefix?: string; suffix?: string; integer?: boolean }

export const PLATFORM_UNIT: Record<PlatformCostMetric, ValueUnit> = {
  fx_usd_brl: { prefix: 'R$' },
  remittance_tax: { suffix: '%' },
  invoice_tax: { suffix: '%' },
  internal_hour_brl: { prefix: 'R$' },
  onboarding_dilution_months: { suffix: 'meses', integer: true },
  cf_minimum_usd: { prefix: 'US$' },
  cf_workers_requests_usd: { prefix: 'US$', suffix: 'por milhão' },
  cf_workers_cpu_usd: { prefix: 'US$', suffix: 'por milhão' },
  cf_do_requests_usd: { prefix: 'US$', suffix: 'por milhão' },
  cf_do_duration_usd: { prefix: 'US$', suffix: 'por milhão' },
  cf_rows_read_usd: { prefix: 'US$', suffix: 'por milhão' },
  cf_rows_written_usd: { prefix: 'US$', suffix: 'por milhão' },
}

const isPercent = (m: PlatformCostMetric) => m === 'remittance_tax' || m === 'invoice_tax'

/** Valor guardado → texto: «R$ 5,7344», «6,38 %», «R$ 80,00», «12 meses». */
export function formatMetricValue(metric: CostMetric, value: number): string {
  if (metric === 'plan_fee_brl' || metric === 'premise_brl') return formatBrl(value)
  if (!isPlatform(metric)) return formatUsd(value)
  switch (metric) {
    case 'fx_usd_brl':
      return `R$ ${NUM(2, 4).format(value)}`
    case 'remittance_tax':
    case 'invoice_tax':
      return `${NUM(0, 2).format(value * 100)} %`
    case 'internal_hour_brl':
      return formatBrl(value)
    case 'onboarding_dilution_months':
      return `${value} ${value === 1 ? 'mês' : 'meses'}`
    case 'cf_minimum_usd':
      return formatUsd(value)
    case 'cf_workers_requests_usd':
    case 'cf_workers_cpu_usd':
    case 'cf_do_requests_usd':
    case 'cf_do_duration_usd':
    case 'cf_rows_read_usd':
    case 'cf_rows_written_usd':
      return `US$ ${NUM(2, 4).format(value)} por milhão`
  }
}

/** Valor guardado → texto do campo (sem unidade): a percentagem aparece em pontos. */
export function metricInputValue(metric: PlatformCostMetric, value: number): string {
  const shown = isPercent(metric) ? value * 100 : value
  return NUM(0, 4).format(shown).replace(/\./g, '')
}

/** Lê um número escrito à brasileira («5,48», «1.234,5»); `null` se não for número. */
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(/\s/g, '')
  if (!t) return null
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null
  const n = Number(normalized)
  return Number.isFinite(n) ? n : null
}

/** Texto do campo → valor a guardar (a percentagem volta a fração). */
export function metricValueFromInput(metric: PlatformCostMetric, text: string): number | null {
  const n = parseDecimal(text)
  if (n == null) return null
  return isPercent(metric) ? Math.round(n * 1_000_000) / 100_000_000 : n
}

/** Intervalo aceito pelo servidor (`src/costs/rates.ts`), para avisar antes de enviar. */
export function platformValueError(metric: PlatformCostMetric, value: number | null): string | null {
  if (value == null) return 'Escreva um número.'
  switch (metric) {
    case 'fx_usd_brl':
      return value > 0 && value <= 100 ? null : 'O câmbio fica entre 0 e 100 reais por dólar.'
    case 'remittance_tax':
    case 'invoice_tax':
      return value >= 0 && value <= 1 ? null : 'A porcentagem fica entre 0 e 100 %.'
    case 'internal_hour_brl':
      return value > 0 && value <= 10_000 ? null : 'A hora fica entre 0 e 10 000 reais.'
    case 'onboarding_dilution_months':
      return Number.isInteger(value) && value >= 1 && value <= 60 ? null : 'Um número inteiro de 1 a 60 meses.'
    case 'cf_minimum_usd':
      return value >= 0 && value <= 1_000 ? null : 'O mínimo fica entre 0 e 1 000 dólares.'
    case 'cf_workers_requests_usd':
    case 'cf_workers_cpu_usd':
    case 'cf_do_requests_usd':
    case 'cf_do_duration_usd':
    case 'cf_rows_read_usd':
    case 'cf_rows_written_usd':
      return value >= 0 && value <= 1_000 ? null : 'Entre 0 e 1 000 dólares por milhão.'
  }
}

export function modelPriceError(value: number | null): string | null {
  if (value == null) return 'Escreva um número.'
  return value >= 0 && value <= 1_000 ? null : 'Entre 0 e 1 000 US$ por milhão de tokens.'
}

/** Dia de hoje (AAAA-MM-DD) no fuso de custo. */
export function costToday(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: COST_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs))
}

/** «2026-12-11» → «11/12/2026». */
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-')
  return `${d}/${m}/${y}`
}

/** «2026-12-11» → «11/12». */
export function formatShortDay(day: string): string {
  const [, m, d] = day.split('-')
  return `${d}/${m}`
}

const MONTH = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** «2026-12» → «Dezembro de 2026». */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const text = MONTH.format(new Date(Date.UTC(y!, m! - 1, 15)))
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** «2026-12» → «dezembro». */
export function monthName(month: string): string {
  return midSentence(monthLabel(month).split(' ')[0]!)
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** O mês corrente e os `count - 1` anteriores, do mais recente para o mais antigo. */
export function recentMonths(today: string, count = 12): string[] {
  const current = today.slice(0, 7)
  return Array.from({ length: count }, (_, i) => shiftMonth(current, -i))
}

const TIME = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: COST_TIME_ZONE })
const DAY_MONTH = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: COST_TIME_ZONE })

/** «10/12, 14:00», hora da leitura do mês aberto. */
export function formatReadAt(ms: number): string {
  return `${DAY_MONTH.format(new Date(ms))}, ${TIME.format(new Date(ms))}`
}

/**
 * «31/10 17:55», momento de uma mudança no histórico. As linhas semeadas por uma migração D1
 * gravam `created_at = 0` (não há momento de gravação): ficam «—» em vez de 31/12/1969 21:00.
 */
export function formatChangedAt(ms: number): string {
  if (!(ms > 0)) return '—'
  return `${DAY_MONTH.format(new Date(ms))} ${TIME.format(new Date(ms))}`
}

/**
 * Quem gravou: uma migração D1 aparece com o número («Migração 0044»), outro agente que lançou
 * direto no D1 fica à vista, a pessoa aparece como superadmin.
 */
export function actorLabel(actorClerkUserId: string): string {
  const migration = /^agent:migration-(\d+)$/.exec(actorClerkUserId)
  if (migration) return `Migração ${migration[1]}`
  return actorClerkUserId.startsWith('agent:') ? 'Agente (D1 direto)' : 'Superadmin'
}

/**
 * O que falta na tabela, uma entrada por modelo ou valor: «Opus 5.5 desde 03/12», «Tributos da remessa
 * desde 01/12». Os quatro preços de um modelo contam como um só, com o dia mais antigo.
 */
export function missingLabels(missing: ReadonlyArray<{ metric: CostMetric; model: string | null; firstDay: string }>): string[] {
  const first = new Map<string, { label: string; day: string }>()
  for (const m of missing) {
    const isModel = m.model != null && m.metric !== 'plan_fee_brl'
    const key = isModel ? `model|${m.model}` : `value|${m.metric}|${m.model ?? ''}`
    const label = isModel ? modelLabel(m.model ?? '') : metricLabel(m.metric, m.model)
    const prev = first.get(key)
    if (!prev || m.firstDay < prev.day) first.set(key, { label, day: m.firstDay })
  }
  return [...first.values()].map((v) => `${v.label} desde ${formatShortDay(v.day)}`)
}

/** Tokens de uma linha de IA numa frase, como na PA-23. */
export function tokensSentence(t: Record<ModelCostMetric, number>): string {
  const parts = [
    `${formatTokens(t.ai_input)} de entrada`,
    `${formatTokens(t.ai_output)} de saída`,
  ]
  if (t.ai_cache_write > 0) parts.push(`${formatTokens(t.ai_cache_write)} escritos no cache`)
  if (t.ai_cache_read > 0) parts.push(`${formatTokens(t.ai_cache_read)} lidos do cache`)
  return parts.join(' · ')
}

/** CSV com `;` (o Excel em pt-BR abre sem perguntar) e aspas só quando é preciso. */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  const cell = (v: string | number) => {
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return rows.map((r) => r.map(cell).join(';')).join('\n')
}

/** «25 min», «1 h», «1 h 35». */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`
}

/** Valor em vigor num dia a partir dos degraus `{ validFrom, value }` ordenados. */
export function stepOn(steps: ReadonlyArray<{ validFrom: string; value: number | null }>, day: string): number | null {
  let found: number | null = null
  for (const s of steps) {
    if (s.validFrom <= day) found = s.value
    else break
  }
  return found
}

/** «4 h em outubro, diluído em 12 meses» (o onboarding) para cada mês que ainda conta. */
export function onboardingSentence(sources: ReadonlyArray<{ month: string; minutes: number; months: number }>): string {
  return sources
    .map((s) => `${formatMinutes(s.minutes)} em ${monthName(s.month)}, diluído em ${s.months} ${s.months === 1 ? 'mês' : 'meses'}`)
    .join(' · ')
}

/** «2 sessões de suporte e 3 lançamentos», como na PA-23. */
export function supportSentence(s: { minutes: number; sessions: number; chatEntries: number }): string {
  const parts: string[] = []
  if (s.sessions > 0) parts.push(`${s.sessions} ${s.sessions === 1 ? 'sessão de suporte' : 'sessões de suporte'}`)
  if (s.chatEntries > 0) parts.push(`${s.chatEntries} ${s.chatEntries === 1 ? 'lançamento' : 'lançamentos'}`)
  return parts.length ? `${formatMinutes(s.minutes)} · ${parts.join(' e ')}` : 'Nenhum suporte neste mês'
}
