import { CircleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { AiCostMonth, BillingCycle, CostRates, PlanId, PlatformCostMetric } from '../api'
import { AdminLoadError, AdminLoading } from '../AdminUi'
import { adminHref, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import {
  PLAN_IDS,
  PLAN_LABEL,
  PLATFORM_METRICS,
  PLATFORM_METRIC_LABEL,
  PLATFORM_METRIC_NOTE,
  PREMISE_LINES,
  PREMISE_LINE_LABEL,
  PRICE_FIELDS,
  actorLabel,
  formatChangedAt,
  formatDay,
  formatMetricValue,
  formatBrl,
  formatModelPrice,
  formatShortDay,
  formatTokens,
  metricLabel,
  modelLabel,
  monthName,
  planLabel,
  recentMonths,
  formatUsd,
  monthLabel,
} from './costFormat'
import { LancarFaturaDialog, MensalidadeDialog, MudarValorDialog, NovoPrecoDialog, PremissaDialog } from './RateDialogs'
import { midSentence } from '../../ui/midSentence'

type Load =
  | { phase: 'loading' }
  | { phase: 'error' }
  | { phase: 'ready'; rates: CostRates; month: AiCostMonth | null }

type Open =
  | { kind: 'model'; model: string }
  | { kind: 'value'; metric: PlatformCostMetric }
  | { kind: 'plan'; plan: PlanId; cycle: BillingCycle }
  | { kind: 'premise'; plan: PlanId }
  | { kind: 'invoice' }
  | null

/**
 * PA-25 — Preços e câmbio (DEC-269). Em vigor hoje, fatura da Cloudflare (PA-26, passo 6),
 * mensalidades dos planos (passo 5), preços dos modelos de IA e histórico. Nada se apaga: cada
 * mudança acrescenta uma linha e vai para a auditoria.
 */
export function PrecosCambio() {
  const api = useAdminApi()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState<Open>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const opts = { signal: controller.signal }
    setLoad((prev) => (prev.phase === 'ready' ? prev : { phase: 'loading' }))
    api
      .getCostRates(opts)
      .then(async (rates) => {
        // O mês aberto diz quantos tokens ficam fora do custo por falta de preço.
        const month = await api.getAiCost(rates.today.slice(0, 7), opts).catch(() => null)
        if (!controller.signal.aborted) setLoad({ phase: 'ready', rates, month })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, attempt])

  const back = (
    <a
      className="admin-back"
      href={adminHref('custos')}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        navigateAdmin(adminHref('custos'))
      }}
    >
      ‹ Custos
    </a>
  )

  const header = (
    <div className="admin-page-header">
      <div className="admin-page-title">
        <h1>Preços e câmbio</h1>
        <span className="admin-muted">
          Cada valor vale a partir de uma data. Um preço novo só começa hoje ou depois: os meses já fechados não mudam.
        </span>
      </div>
    </div>
  )

  if (load.phase !== 'ready') {
    return (
      <>
        {back}
        {header}
        {load.phase === 'loading' ? <AdminLoading label="Carregando os preços…" /> : null}
        {load.phase === 'error' ? <AdminLoadError what="os preços" onRetry={() => setAttempt((n) => n + 1)} /> : null}
      </>
    )
  }

  const { rates, month } = load
  const saved = (what: string) => {
    setOpen(null)
    setNotice(what)
    setAttempt((n) => n + 1)
  }
  const target = open?.kind === 'model' ? rates.models.find((m) => m.model === open.model) : undefined
  const premiseTarget = open?.kind === 'premise' ? rates.premises.find((p) => p.plan === open.plan) : undefined
  const planTarget = open?.kind === 'plan' ? rates.plans.find((p) => p.plan === open.plan && p.cycle === open.cycle) : undefined

  return (
    <>
      {back}
      {header}
      {notice ? (
        <p className="admin-muted" role="status">
          {notice}
        </p>
      ) : null}
      <UnpricedNote rates={rates} month={month} onShow={(model) => setOpen({ kind: 'model', model })} />

      <section className="admin-card" aria-labelledby="adm-precos-hoje">
        <div className="admin-title-row">
          <h2 id="adm-precos-hoje" className="admin-card-title">
            Em vigor hoje
          </h2>
          <span className="admin-toolbar-spacer" />
          <button type="button" className="admin-btn admin-btn--sm" onClick={() => setOpen({ kind: 'value', metric: 'fx_usd_brl' })}>
            Mudar um valor
          </button>
        </div>
        <div className="admin-stats">
          {PLATFORM_METRICS.map((m) => {
            const cell = rates.platform[m]
            return (
              <div key={m} className={cell ? 'admin-card admin-stat' : 'admin-card admin-stat admin-cost-empty'}>
                <b>{cell ? formatMetricValue(m, cell.value) : '—'}</b>
                <span>{PLATFORM_METRIC_LABEL[m]}</span>
                <span className="admin-muted">
                  {cell ? `desde ${formatDay(cell.validFrom)}` : 'sem valor'} · {PLATFORM_METRIC_NOTE[m]}
                </span>
              </div>
            )
          })}
        </div>
      </section>

      <InvoiceTable rates={rates} onOpen={() => setOpen({ kind: 'invoice' })} />
      <PlanTable rates={rates} onOpen={(plan, cycle) => setOpen({ kind: 'plan', plan, cycle })} />
      <PremiseTable rates={rates} onOpen={(plan) => setOpen({ kind: 'premise', plan })} />
      <ModelTable rates={rates} month={month} onOpen={(model) => setOpen({ kind: 'model', model })} />
      <History rates={rates} />

      {target ? (
        <NovoPrecoDialog
          target={target}
          today={rates.today}
          firstMissingDay={firstMissingDay(month, target.model)}
          onClose={() => setOpen(null)}
          onSaved={() => saved(`Preço de ${modelLabel(target.model)} guardado.`)}
        />
      ) : null}
      {planTarget ? (
        <MensalidadeDialog
          target={planTarget}
          today={rates.today}
          onClose={() => setOpen(null)}
          onSaved={() => saved(`Mensalidade ${planLabel(planTarget.plan, planTarget.cycle)} guardada.`)}
        />
      ) : null}
      {premiseTarget ? (
        <PremissaDialog
          target={premiseTarget}
          today={rates.today}
          onClose={() => setOpen(null)}
          onSaved={() => saved(`Premissa de ${PLAN_LABEL[premiseTarget.plan]} guardada.`)}
        />
      ) : null}
      {open?.kind === 'invoice' ? (
        <LancarFaturaDialog
          rates={rates}
          months={closedMonths(rates.today)}
          initialMonth={invoiceMonth(rates)}
          onClose={() => setOpen(null)}
          onSaved={(m) => saved(`Fatura de ${midSentence(monthLabel(m))} lançada.`)}
        />
      ) : null}
      {open?.kind === 'value' ? (
        <MudarValorDialog
          platform={rates.platform}
          today={rates.today}
          initialMetric={open.metric}
          onClose={() => setOpen(null)}
          onSaved={() => saved('Valor guardado.')}
        />
      ) : null}
    </>
  )
}

/** Os últimos 12 meses fechados, do mais recente para o mais antigo. */
function closedMonths(today: string): string[] {
  return recentMonths(today, 13).slice(1)
}

/** O mês que o diálogo propõe: o fechado mais recente sem fatura, ou o último fechado. */
function invoiceMonth(rates: CostRates): string {
  const months = closedMonths(rates.today)
  return months.find((m) => !rates.invoices.some((i) => i.month === m)) ?? months[0]!
}

/** PA-26: faturas da Cloudflare por mês; a última lançada é a que vale. */
function InvoiceTable({ rates, onOpen }: { rates: CostRates; onOpen: () => void }) {
  const minimum = rates.platform.cf_minimum_usd
  const seen = new Set<string>()
  return (
    <section className="admin-card" aria-labelledby="adm-precos-fatura">
      <div className="admin-title-row">
        <h2 id="adm-precos-fatura" className="admin-card-title">
          Fatura da Cloudflare
        </h2>
        <span className="admin-toolbar-spacer" />
        <button type="button" className="admin-btn admin-btn--sm admin-btn--primary" onClick={onOpen}>
          Lançar fatura
        </button>
      </div>
      {rates.invoices.length === 0 ? (
        <p className="admin-muted">Nenhuma fatura lançada: a infra aparece «não medido» em todos os meses.</p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Mês</th>
                <th scope="col" className="admin-num">Valor</th>
                <th scope="col">Referência</th>
                <th scope="col">Quem</th>
                <th scope="col">Quando</th>
              </tr>
            </thead>
            <tbody>
              {rates.invoices.map((i) => {
                const replaced = seen.has(i.month)
                seen.add(i.month)
                return (
                  <tr key={i.id} className={replaced ? 'admin-muted' : undefined}>
                    <td>
                      {monthLabel(i.month)}
                      {replaced ? <div className="admin-muted">substituída</div> : null}
                    </td>
                    <td className="admin-num">{formatUsd(i.amountUsd)}</td>
                    <td className="admin-muted">{i.reference || '—'}</td>
                    <td title={i.actorClerkUserId}>{actorLabel(i.actorClerkUserId)}</td>
                    <td className="admin-muted admin-nowrap">{formatChangedAt(i.createdAt)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted">
        Menos o mínimo da conta ({minimum ? formatUsd(minimum.value) : 'sem valor'}), a fatura reparte-se pelas clínicas na
        proporção das mensagens de cada uma no mês, ao câmbio e ao tributo da remessa do último dia. O mínimo fica como
        custo fixo da plataforma.
      </p>
    </section>
  )
}

function firstMissingDay(month: AiCostMonth | null, model: string): string | null {
  const days = (month?.missing ?? []).filter((m) => m.model === model).map((m) => m.firstDay)
  return days.length ? days.sort()[0]! : null
}

/** Tokens do mês aberto de um modelo, em todas as clínicas. */
function monthTokens(month: AiCostMonth | null, model: string): number {
  let n = 0
  for (const t of month?.tenants ?? []) {
    for (const line of t.models) {
      if (line.model !== model) continue
      n += line.tokens.ai_input + line.tokens.ai_output + line.tokens.ai_cache_write + line.tokens.ai_cache_read
    }
  }
  return n
}

function UnpricedNote({
  rates,
  month,
  onShow,
}: {
  rates: CostRates
  month: AiCostMonth | null
  onShow: (model: string) => void
}) {
  const unpriced = rates.models.filter((m) => m.unpriced)
  const missingPlatform = (month?.missing ?? []).filter((m) => m.model == null)
  if (unpriced.length === 0 && missingPlatform.length === 0) return null
  const name = monthName(rates.today.slice(0, 7))
  return (
    <div className="admin-note admin-note--bad" role="note">
      <CircleAlert aria-hidden="true" size={20} strokeWidth={2} />
      <span className="admin-note-text">
        {unpriced.length > 0
          ? `${unpriced.length === 1 ? 'Um modelo usado não tem' : `${unpriced.length} modelos usados não têm`} preço. `
          : ''}
        {missingPlatform.length > 0
          ? `Sem valor na tabela: ${missingPlatform.map((m) => midSentence(PLATFORM_METRIC_LABEL[m.metric as PlatformCostMetric])).join(' e ')}. `
          : ''}
        O custo de {name} fica marcado como incompleto até definir.
      </span>
      {unpriced.length > 0 ? (
        <button type="button" className="admin-link-btn" onClick={() => onShow(unpriced[0]!.model)}>
          Definir preço
        </button>
      ) : null}
    </div>
  )
}

function ModelTable({
  rates,
  month,
  onOpen,
}: {
  rates: CostRates
  month: AiCostMonth | null
  onOpen: (model: string) => void
}) {
  return (
    <section className="admin-card" aria-labelledby="adm-precos-modelos">
      <h2 id="adm-precos-modelos" className="admin-card-title">
        Modelos de IA
      </h2>
      {rates.models.length === 0 ? (
        <p className="admin-muted">Nenhum modelo com uso ou preço ainda.</p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Modelo</th>
                {PRICE_FIELDS.map(({ field, label }) => (
                  <th key={field} scope="col" className="admin-num">
                    {label}
                  </th>
                ))}
                <th scope="col">Desde</th>
                <th scope="col">
                  <span className="admin-visually-hidden">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rates.models.map((m) => {
                const since = PRICE_FIELDS.map(({ field }) => m.prices[field]?.validFrom).filter(Boolean).sort().pop()
                const tokens = monthTokens(month, m.model)
                return (
                  <tr key={m.model} className={m.unpriced ? 'admin-cost-row--bad' : undefined}>
                    <td>
                      <strong>{modelLabel(m.model)}</strong>
                      <div className="admin-muted">{m.model}</div>
                    </td>
                    {PRICE_FIELDS.map(({ field }) => {
                      const cell = m.prices[field]
                      return (
                        <td key={field} className="admin-num">
                          {cell ? formatModelPrice(cell.value) : <span className="admin-cost-missing">sem preço</span>}
                        </td>
                      )
                    })}
                    <td>
                      {since ? formatDay(since) : '—'}
                      {m.unpriced && tokens > 0 ? (
                        <div className="admin-cost-missing">{formatTokens(tokens)} tokens neste mês fora do custo</div>
                      ) : null}
                    </td>
                    <td className="admin-actions-cell">
                      <button
                        type="button"
                        className={m.unpriced ? 'admin-btn admin-btn--sm admin-btn--primary' : 'admin-btn admin-btn--sm'}
                        onClick={() => onOpen(m.model)}
                        aria-label={`${m.unpriced ? 'Definir preço' : 'Novo preço'} de ${modelLabel(m.model)}`}
                      >
                        {m.unpriced ? 'Definir preço' : 'Novo preço'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted">
        US$ por milhão de tokens, até 100 mil tokens de prompt por pedido. O preço mais alto do Haiku 5.5 acima desse
        limite ainda não entra no cálculo.
      </p>
    </section>
  )
}

function History({ rates }: { rates: CostRates }) {
  // Valor anterior de cada linha: a gravada antes dela para a mesma métrica e modelo.
  const before = useMemo(() => {
    const out = new Map<string, number | null>()
    const chrono = [...rates.history].reverse()
    const last = new Map<string, number>()
    for (const r of chrono) {
      const key = `${r.metric}|${r.model ?? ''}`
      out.set(r.id, last.get(key) ?? null)
      last.set(key, r.value)
    }
    return out
  }, [rates.history])

  return (
    <section className="admin-card" aria-labelledby="adm-precos-historico">
      <h2 id="adm-precos-historico" className="admin-card-title">
        Histórico
      </h2>
      {rates.history.length === 0 ? (
        <p className="admin-muted">Nenhum valor lançado ainda.</p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Vale desde</th>
                <th scope="col">O quê</th>
                <th scope="col" className="admin-num">Antes</th>
                <th scope="col" className="admin-num">Depois</th>
                <th scope="col">Fonte</th>
                <th scope="col">Quem</th>
                <th scope="col">Quando</th>
              </tr>
            </thead>
            <tbody>
              {rates.history.map((r) => {
                const prev = before.get(r.id)
                return (
                  <tr key={r.id}>
                    <td>{formatDay(r.validFrom)}</td>
                    <td>{metricLabel(r.metric, r.model)}</td>
                    <td className="admin-num admin-muted">{prev == null ? '—' : formatMetricValue(r.metric, prev)}</td>
                    <td className="admin-num">{formatMetricValue(r.metric, r.value)}</td>
                    <td className="admin-muted">{r.source || '—'}</td>
                    <td title={r.actorClerkUserId}>{actorLabel(r.actorClerkUserId)}</td>
                    <td className="admin-muted admin-nowrap">{formatChangedAt(r.createdAt)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin-muted">Nada se apaga. Cada mudança fica também na auditoria.</p>
    </section>
  )
}

/**
 * Premissas do estudo (DEC-269; Paulo, 12/12/2026): o custo de uma clínica de cada plano no piloto, linha a
 * linha, ao lado do qual a aba Custos e a vista por plano põem o medido.
 */
function PremiseTable({ rates, onOpen }: { rates: CostRates; onOpen: (plan: PlanId) => void }) {
  return (
    <section className="admin-card" aria-labelledby="adm-precos-premissas">
      <h2 id="adm-precos-premissas" className="admin-card-title">
        Premissas do estudo
      </h2>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Plano</th>
              {PREMISE_LINES.map((line) => (
                <th key={line} scope="col" className="admin-num">
                  {PREMISE_LINE_LABEL[line]}
                </th>
              ))}
              <th scope="col" className="admin-num">
                Total
              </th>
              <th scope="col">
                <span className="admin-visually-hidden">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {PLAN_IDS.map((plan) => {
              const p = rates.premises.find((x) => x.plan === plan)
              const cells = PREMISE_LINES.map((line) => p?.lines[line] ?? null)
              const total = cells.every((c) => c != null) ? cells.reduce((a, c) => a + c!.value, 0) : null
              const since = cells.reduce<string | null>((a, c) => (c && (!a || c.validFrom > a) ? c.validFrom : a), null)
              return (
                <tr key={plan}>
                  <th scope="row">
                    {PLAN_LABEL[plan]}
                    {since ? <div className="admin-muted">desde {formatShortDay(since)}</div> : null}
                  </th>
                  {cells.map((c, i) => (
                    <td key={PREMISE_LINES[i]} className="admin-num admin-nowrap">
                      {c ? formatBrl(c.value) : <span className="admin-cost-missing">sem valor</span>}
                    </td>
                  ))}
                  <td className="admin-num admin-nowrap">
                    <strong>{total == null ? '—' : formatBrl(total)}</strong>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="admin-link-btn"
                      aria-label={`Mudar a premissa de ${PLAN_LABEL[plan]}`}
                      onClick={() => onOpen(plan)}
                    >
                      Mudar
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="admin-muted">
        Custo de uma clínica de cada plano no piloto, por mês, no estudo de preços de 18/11/2026. A aba Custos de cada
        clínica e a vista por plano põem o medido ao lado. O WhatsApp é pago pela clínica e fica de fora.
      </p>
    </section>
  )
}

/** Mensalidades dos planos (passo 5): mensal e anual (mensal equivalente) por plano. */
function PlanTable({ rates, onOpen }: { rates: CostRates; onOpen: (plan: PlanId, cycle: BillingCycle) => void }) {
  return (
    <section className="admin-card" aria-labelledby="adm-precos-planos">
      <h2 id="adm-precos-planos" className="admin-card-title">
        Mensalidades dos planos
      </h2>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Plano</th>
              <th scope="col" className="admin-num">Mensal</th>
              <th scope="col" className="admin-num">No anual, por mês</th>
            </tr>
          </thead>
          <tbody>
            {PLAN_IDS.map((plan) => (
              <tr key={plan}>
                <th scope="row">{PLAN_LABEL[plan]}</th>
                {(['mensal', 'anual'] as BillingCycle[]).map((cycle) => {
                  const fee = rates.plans.find((p) => p.plan === plan && p.cycle === cycle)?.fee ?? null
                  return (
                    <td key={cycle} className="admin-num admin-nowrap">
                      {fee ? formatBrl(fee.value) : <span className="admin-cost-missing">sem valor</span>}
                      <div className="admin-muted">
                        {fee ? `desde ${formatShortDay(fee.validFrom)} · ` : null}
                        <button
                          type="button"
                          className="admin-link-btn"
                          aria-label={`Mudar a mensalidade ${planLabel(plan, cycle)}`}
                          onClick={() => onOpen(plan, cycle)}
                        >
                          Mudar
                        </button>
                      </div>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-muted">
        A mensalidade de cada clínica sai do plano no cadastro dela (aba Custos da clínica), ao preço em vigor no último
        dia do mês.
      </p>
    </section>
  )
}
