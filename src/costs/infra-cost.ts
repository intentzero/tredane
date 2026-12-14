/**
 * Infra Cloudflare por clínica (DEC-269, passo 6; Q-PA-07 resolvida a 12/12/2026).
 *
 * A fatura do mês fechado (PA-26), em US$, menos o mínimo da conta (`cf_minimum_usd`, o plano
 * Workers Paid) reparte-se pelas clínicas na proporção das mensagens de cada uma nesse mês
 * (`tenant_usage_monthly`, contadas no DO). O mínimo fica como custo fixo da plataforma, como no
 * estudo. Câmbio, tributo da remessa e mínimo: os valores em vigor no último dia do mês.
 *
 * A fatura não se edita: lançar de novo para o mesmo mês acrescenta uma linha e vale a última.
 *
 * Clínicas de teste (`test-clinics.ts`): a parte delas calcula-se pelas mensagens como as outras,
 * mas sai de `tenants` e vai para `test`, que se soma ao custo fixo da plataforma.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'
import type { MissingRate } from './ai-cost'
import { CostRateError, fromMicros, toMicros, type RateBook } from './rates'

const MONTH_RE = /^(\d{4})-(\d{2})$/
/** Teto de sanidade de uma fatura mensal, em US$. */
const INVOICE_MAX_USD = 100_000
const REFERENCE_MAX = 120

export type CloudflareInvoice = {
  id: string
  month: string
  amountUsd: number
  reference: string | null
  createdAt: number
  actorClerkUserId: string
}

export type InfraTenant = {
  tenantId: string
  messages: number
  usd: number
  /** Reais ao câmbio do último dia do mês. */
  brl: number
  /** Tributo da remessa sobre a parte da infra. */
  remittanceBrl: number
}

export type InfraMonth = {
  /** Fatura em vigor do mês (a última lançada) ou `null`: a infra fica «não medido». */
  invoice: CloudflareInvoice | null
  messagesTotal: number
  /** Mensagens por clínica no mês, mesmo sem fatura (quantidade da linha Infra). */
  messages: Array<{ tenantId: string; messages: number }>
  minimumUsd: number | null
  fxUsdBrl: number | null
  remittanceTax: number | null
  /** Parte repartida: fatura − mínimo (nunca abaixo de zero). */
  sharedUsd: number
  /**
   * Custo fixo da plataforma, em reais e com a remessa: o mínimo (ou a fatura, se for menor) e,
   * num mês sem mensagens, a fatura toda (DEC-269, Paulo 14/12/2026).
   */
  fixed: { usd: number; brl: number; remittanceBrl: number } | null
  /** Mês com fatura e sem mensagens: nada se reparte e a fatura toda fica em `fixed`. */
  noMessages: boolean
  /** Só as clínicas reais; as de teste vão para `test`. */
  tenants: InfraTenant[]
  /** Clínicas marcadas como de teste (hoje): à parte na área Custos. */
  testTenantIds: string[]
  /** Parte das clínicas de teste na fatura: custo da plataforma, ao lado do mínimo. */
  test: { messages: number; usd: number; brl: number; remittanceBrl: number } | null
  missing: MissingRate[]
  /** Com fatura e todos os valores na tabela. */
  complete: boolean
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

type RawInvoice = {
  id: string
  month: string
  amount_usd_micros: number
  reference: string | null
  created_at: number
  actor_clerk_user_id: string
}

const mapInvoice = (r: RawInvoice): CloudflareInvoice => ({
  id: r.id,
  month: r.month,
  amountUsd: fromMicros(Number(r.amount_usd_micros)),
  reference: r.reference,
  createdAt: Number(r.created_at),
  actorClerkUserId: r.actor_clerk_user_id,
})

/** Todas as faturas, mais recente primeiro (histórico da PA-25). */
export async function listCloudflareInvoices(db: AsyncAdminDb): Promise<CloudflareInvoice[]> {
  const rows = await db.all<RawInvoice>(
    `SELECT id, month, amount_usd_micros, reference, created_at, actor_clerk_user_id
       FROM cloudflare_invoices ORDER BY created_at DESC, rowid DESC`,
  )
  return rows.map(mapInvoice)
}

/** A fatura em vigor de um mês: a última lançada. */
export async function invoiceForMonth(db: AsyncAdminDb, month: string): Promise<CloudflareInvoice | null> {
  const row = await db.get<RawInvoice>(
    `SELECT id, month, amount_usd_micros, reference, created_at, actor_clerk_user_id
       FROM cloudflare_invoices WHERE month = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    month,
  )
  return row ? mapInvoice(row) : null
}

export async function monthlyMessages(db: AsyncAdminDb, month: string): Promise<Array<{ tenantId: string; messages: number }>> {
  const rows = await db.all<{ tenant_id: string; quantity: number }>(
    `SELECT tenant_id, quantity FROM tenant_usage_monthly
      WHERE month = ? AND metric = 'messages' AND quantity > 0 ORDER BY tenant_id`,
    month,
  )
  return rows.map((r) => ({ tenantId: r.tenant_id, messages: Number(r.quantity) }))
}

export function computeInfraMonth(
  rates: RateBook,
  input: {
    lastDay: string
    invoice: CloudflareInvoice | null
    messages: Array<{ tenantId: string; messages: number }>
    testTenantIds?: readonly string[]
  },
): InfraMonth {
  const messagesTotal = input.messages.reduce((a, m) => a + m.messages, 0)
  const testIds = new Set(input.testTenantIds ?? [])
  const base = {
    invoice: input.invoice,
    messagesTotal,
    messages: input.messages,
    testTenantIds: [...testIds].sort(),
  }
  if (!input.invoice) {
    return {
      ...base,
      minimumUsd: null,
      fxUsdBrl: null,
      remittanceTax: null,
      sharedUsd: 0,
      fixed: null,
      noMessages: false,
      tenants: [],
      test: null,
      missing: [],
      complete: false,
    }
  }
  const day = input.lastDay
  const minimumUsd = rates.valueOn('cf_minimum_usd', '', day)
  const fx = rates.valueOn('fx_usd_brl', '', day)
  const tax = rates.valueOn('remittance_tax', '', day)
  const missing: MissingRate[] = []
  if (minimumUsd == null) missing.push({ metric: 'cf_minimum_usd', model: null, firstDay: day })
  if (fx == null) missing.push({ metric: 'fx_usd_brl', model: null, firstDay: day })
  if (tax == null) missing.push({ metric: 'remittance_tax', model: null, firstDay: day })

  const amount = input.invoice.amountUsd
  // Sem o mínimo na tabela não se sabe o que repartir: nada vai às clínicas até definir.
  // Sem mensagens no mês, a parte repartida não tem a quem ir: soma-se ao custo fixo da
  // plataforma, como o mínimo e a parte das clínicas de teste (DEC-269, Paulo 14/12/2026).
  const noMessages = minimumUsd != null && messagesTotal === 0
  const sharedUsd = minimumUsd == null || noMessages ? 0 : Math.max(0, amount - minimumUsd)
  const fixedUsd = minimumUsd == null ? 0 : noMessages ? amount : Math.min(amount, minimumUsd)
  const toBrl = (usd: number) => (fx == null ? 0 : usd * fx)
  const remittance = (brl: number) => (tax == null ? 0 : brl * tax)

  const shares: InfraTenant[] =
    messagesTotal > 0 && minimumUsd != null
      ? input.messages.map((m) => {
          const usd = (sharedUsd * m.messages) / messagesTotal
          const brl = toBrl(usd)
          return {
            tenantId: m.tenantId,
            messages: m.messages,
            usd: round(usd, 4),
            brl: round(brl, 2),
            remittanceBrl: round(remittance(brl), 2),
          }
        })
      : []
  const tenants = shares.filter((t) => !testIds.has(t.tenantId))
  const testShares = shares.filter((t) => testIds.has(t.tenantId))
  const test =
    testShares.length > 0
      ? {
          messages: testShares.reduce((a, t) => a + t.messages, 0),
          usd: round(testShares.reduce((a, t) => a + t.usd, 0), 4),
          brl: round(testShares.reduce((a, t) => a + t.brl, 0), 2),
          remittanceBrl: round(testShares.reduce((a, t) => a + t.remittanceBrl, 0), 2),
        }
      : null
  const fixedBrl = toBrl(fixedUsd)
  return {
    ...base,
    minimumUsd,
    fxUsdBrl: fx,
    remittanceTax: tax,
    sharedUsd: round(sharedUsd, 4),
    fixed: minimumUsd == null ? null : { usd: round(fixedUsd, 4), brl: round(fixedBrl, 2), remittanceBrl: round(remittance(fixedBrl), 2) },
    noMessages,
    tenants,
    test,
    missing,
    complete: missing.length === 0,
  }
}

export type InvoiceInput = { month: string; amountUsd: number; reference: string | null }

/** Só meses fechados (antes do mês de `today`) e não anteriores à conta da plataforma. */
export function validateInvoiceInput(body: unknown, today: string): InvoiceInput {
  const b = (body ?? {}) as { month?: unknown; amountUsd?: unknown; reference?: unknown }
  const month = typeof b.month === 'string' ? b.month.trim() : ''
  const m = MONTH_RE.exec(month)
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new CostRateError('invalid_month', 'Mês inválido (AAAA-MM).')
  if (month >= today.slice(0, 7)) {
    throw new CostRateError('month_open', 'A fatura lança-se depois de o mês fechar.')
  }
  const amount = b.amountUsd
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > INVOICE_MAX_USD) {
    throw new CostRateError('invalid_amount', 'Valor da fatura entre US$ 0,01 e US$ 100 000.')
  }
  let reference: string | null = null
  if (b.reference != null) {
    if (typeof b.reference !== 'string' || b.reference.length > REFERENCE_MAX || /[\r\n]/.test(b.reference)) {
      throw new CostRateError('invalid_reference', 'Referência numa linha, até 120 caracteres.')
    }
    reference = b.reference.trim() || null
  }
  return { month, amountUsd: amount, reference }
}

export async function setCloudflareInvoice(
  db: AsyncAdminDb,
  input: { invoice: InvoiceInput; actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<CloudflareInvoice> {
  const before = await invoiceForMonth(db, input.invoice.month)
  const row: CloudflareInvoice = {
    id: input.newId(),
    month: input.invoice.month,
    amountUsd: fromMicros(toMicros(input.invoice.amountUsd)),
    reference: input.invoice.reference,
    createdAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
  }
  await db.run(
    `INSERT INTO cloudflare_invoices (id, month, amount_usd_micros, reference, created_at, actor_clerk_user_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    row.id,
    row.month,
    toMicros(row.amountUsd),
    row.reference,
    row.createdAt,
    row.actorClerkUserId,
  )
  const audit = centralAuditInsert({
    id: input.newId(),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    action: 'cost_invoice.set',
    objectType: 'cloudflare_invoice',
    objectId: row.id,
    outcome: 'success',
    metadataJson: JSON.stringify({
      month: row.month,
      after: { amountUsd: row.amountUsd, reference: row.reference },
      before: before ? { amountUsd: before.amountUsd, reference: before.reference } : null,
    }),
  })
  await db.run(audit.sql, ...audit.params)
  return row
}
