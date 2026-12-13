/**
 * Custo do modelo por clínica num mês, calculado na leitura (DEC-269, passo 2).
 *
 * Cada dia usa o preço do modelo, o câmbio e o tributo da remessa em vigor nesse dia:
 * mudar um preço nunca reescreve o uso gravado. Um dia com uso e sem preço não entra no
 * custo e fica em `missing`, com o primeiro dia em falta, e a clínica fica incompleta
 * (aviso da PA-25 e «Definir preço»).
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { MODEL_METRICS, RateBook, type CostMetric, type ModelMetric } from './rates'

const DAY_MS = 86_400_000

type Tokens = Record<ModelMetric, number>

export type AiCostModelLine = {
  model: string
  calls: number
  tokens: Tokens
  /** US$ dos dias com preço; os dias sem preço não entram. */
  usd: number
}

/** Custo por papel do pedido (ADR-0021; DEC-271 revista). `desconhecido` = linhas sem papel. */
export type AiCostRoleLine = {
  role: string
  calls: number
  /** US$ dos dias com preço; os dias sem preço não entram. */
  usd: number
}

export type AiCostTenant = {
  tenantId: string
  calls: number
  usd: number
  /** Reais ao câmbio de cada dia; dias sem câmbio não entram. */
  brl: number
  /** Tributo da remessa sobre os reais acima (linha «Remessa» da PA-22). */
  remittanceBrl: number
  complete: boolean
  models: AiCostModelLine[]
  roles: AiCostRoleLine[]
}

export type MissingRate = {
  metric: CostMetric
  /** `null` nos valores da plataforma. */
  model: string | null
  firstDay: string
}

export type AiCostMonth = {
  tenants: AiCostTenant[]
  totals: { calls: number; usd: number; brl: number; remittanceBrl: number }
  /** Soma de todas as clínicas por papel. */
  roles: AiCostRoleLine[]
  missing: MissingRate[]
  complete: boolean
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

const zeroTokens = (): Tokens => ({ ai_input: 0, ai_output: 0, ai_cache_write: 0, ai_cache_read: 0 })

/**
 * `offsetMs`: diferença do fuso de referência para UTC no mês (negativa em São Paulo).
 * O fuso de São Paulo não tem horário de verão desde 2019, por isso um só deslocamento
 * marca os dias do mês inteiro.
 */
export async function computeAiCostMonth(
  db: AsyncAdminDb,
  rates: RateBook,
  window: { fromMs: number; toMs: number; offsetMs: number },
): Promise<AiCostMonth> {
  const rows = await db.all<{
    tenant_id: string
    model: string
    role: string | null
    day_index: number
    calls: number
    input_tokens: number
    output_tokens: number
    cache_write_tokens: number
    cache_read_tokens: number
  }>(
    `SELECT tenant_id, model, COALESCE(role, 'desconhecido') AS role,
            CAST((occurred_at + ?) / ${DAY_MS} AS INTEGER) AS day_index,
            COUNT(*) AS calls,
            SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
            SUM(cache_write_tokens) AS cache_write_tokens, SUM(cache_read_tokens) AS cache_read_tokens
       FROM tenant_ai_usage
      WHERE occurred_at >= ? AND occurred_at < ?
      GROUP BY tenant_id, model, role, day_index
      ORDER BY tenant_id, model, role, day_index`,
    window.offsetMs,
    window.fromMs,
    window.toMs,
  )

  const missing = new Map<string, MissingRate>()
  const markMissing = (metric: CostMetric, model: string | null, day: string) => {
    const k = `${metric}|${model ?? ''}`
    const prev = missing.get(k)
    if (!prev || day < prev.firstDay) missing.set(k, { metric, model, firstDay: day })
  }

  const tenants = new Map<string, AiCostTenant>()
  const modelLines = new Map<string, AiCostModelLine>()
  const roleLines = new Map<string, AiCostRoleLine>()
  const allRoles = new Map<string, AiCostRoleLine>()

  for (const r of rows) {
    const day = new Date(Number(r.day_index) * DAY_MS).toISOString().slice(0, 10)
    const tokens: Tokens = {
      ai_input: Number(r.input_tokens),
      ai_output: Number(r.output_tokens),
      ai_cache_write: Number(r.cache_write_tokens),
      ai_cache_read: Number(r.cache_read_tokens),
    }
    let tenant = tenants.get(r.tenant_id)
    if (!tenant) {
      tenant = { tenantId: r.tenant_id, calls: 0, usd: 0, brl: 0, remittanceBrl: 0, complete: true, models: [], roles: [] }
      tenants.set(r.tenant_id, tenant)
    }
    const lineKey = `${r.tenant_id}|${r.model}`
    let line = modelLines.get(lineKey)
    if (!line) {
      line = { model: r.model, calls: 0, tokens: zeroTokens(), usd: 0 }
      modelLines.set(lineKey, line)
      tenant.models.push(line)
    }

    let dayUsd = 0
    for (const metric of MODEL_METRICS) {
      const n = tokens[metric]
      line.tokens[metric] += n
      if (n <= 0) continue
      const price = rates.valueOn(metric, r.model, day)
      if (price == null) {
        markMissing(metric, r.model, day)
        tenant.complete = false
        continue
      }
      dayUsd += (n * price) / 1_000_000
    }
    line.calls += Number(r.calls)
    line.usd += dayUsd
    const role = r.role ?? 'desconhecido'
    let roleLine = roleLines.get(`${r.tenant_id}|${role}`)
    if (!roleLine) {
      roleLine = { role, calls: 0, usd: 0 }
      roleLines.set(`${r.tenant_id}|${role}`, roleLine)
      tenant.roles.push(roleLine)
    }
    roleLine.calls += Number(r.calls)
    roleLine.usd += dayUsd
    let allRole = allRoles.get(role)
    if (!allRole) {
      allRole = { role, calls: 0, usd: 0 }
      allRoles.set(role, allRole)
    }
    allRole.calls += Number(r.calls)
    allRole.usd += dayUsd
    tenant.calls += Number(r.calls)
    tenant.usd += dayUsd

    if (dayUsd > 0) {
      const fx = rates.valueOn('fx_usd_brl', '', day)
      if (fx == null) {
        markMissing('fx_usd_brl', null, day)
        tenant.complete = false
        continue
      }
      const brl = dayUsd * fx
      tenant.brl += brl
      const tax = rates.valueOn('remittance_tax', '', day)
      if (tax == null) {
        markMissing('remittance_tax', null, day)
        tenant.complete = false
      } else {
        tenant.remittanceBrl += brl * tax
      }
    }
  }

  const out = [...tenants.values()].map((t) => ({
    ...t,
    usd: round(t.usd, 4),
    brl: round(t.brl, 2),
    remittanceBrl: round(t.remittanceBrl, 2),
    models: t.models.map((m) => ({ ...m, usd: round(m.usd, 4) })),
    roles: t.roles.map((x) => ({ ...x, usd: round(x.usd, 4) })),
  }))
  const totals = out.reduce(
    (acc, t) => ({
      calls: acc.calls + t.calls,
      usd: acc.usd + t.usd,
      brl: acc.brl + t.brl,
      remittanceBrl: acc.remittanceBrl + t.remittanceBrl,
    }),
    { calls: 0, usd: 0, brl: 0, remittanceBrl: 0 },
  )
  const missingList = [...missing.values()].sort((a, b) =>
    a.firstDay === b.firstDay ? `${a.model}${a.metric}`.localeCompare(`${b.model}${b.metric}`) : a.firstDay.localeCompare(b.firstDay),
  )
  return {
    tenants: out,
    totals: {
      calls: totals.calls,
      usd: round(totals.usd, 4),
      brl: round(totals.brl, 2),
      remittanceBrl: round(totals.remittanceBrl, 2),
    },
    roles: [...allRoles.values()].map((x) => ({ ...x, usd: round(x.usd, 4) })).sort((a, b) => b.usd - a.usd),
    missing: missingList,
    complete: missingList.length === 0,
  }
}
