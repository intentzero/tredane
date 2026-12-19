import { useEffect, useMemo, useState } from 'react'
import type { AdminTenantRow, PlanId } from '../api'
import { AdminLoadError, AdminLoading, PageHeader } from '../AdminUi'
import { CUSTOS_AGORA_HREF, CUSTOS_PRECOS_HREF, clinicaHref, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import { EmptyState } from '../../panel/states/StatusScreens'
import {
  MissingInvoiceNote,
  MissingRatesNote,
  MissingValue,
  MonthSelect,
  NotMeasured,
  OpenMonthNote,
  PeopleValue,
  Stat,
  costMissing,
  costRows,
  costTotals,
  infraMeasured,
  perUnit,
  premiseFor,
  remittanceMissing,
  useCostMonth,
  type CostMonthData,
  type CostRow,
} from './CostParts'
import { formatBrl, formatBrlDiff, formatMinutes, formatUsd, modelLabel, monthLabel, planLabel, toCsv } from './costFormat'
import { midSentence } from '../../ui/midSentence'

/**
 * PA-22 e PA-29 — Custos por clínica (DEC-269, passos 3 a 6). Medidos: IA, remessa, tempo de gente
 * (suporte e onboarding diluído) e, com a fatura da Cloudflare do mês, a infra repartida pelas
 * mensagens (Q-PA-07); a mensalidade vem do plano no cadastro (Q-PA-08). Sem fatura, a infra
 * aparece «não medido» e a sobra é antes da infra, sem zeros inventados.
 * Lê só quantidades do D1 central; nenhuma conversa é lida.
 */
export function CustosGlobal() {
  const api = useAdminApi()
  const { today, month, setMonth, load, retry } = useCostMonth()
  const [clinics, setClinics] = useState<AdminTenantRow[]>([])

  useEffect(() => {
    const controller = new AbortController()
    api
      .listTenants({ signal: controller.signal })
      .then((rows) => {
        if (!controller.signal.aborted) setClinics(rows)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [api])

  const names = useMemo(() => new Map(clinics.map((c) => [c.id, c.name])), [clinics])
  const openPrices = () => navigateAdmin(CUSTOS_PRECOS_HREF)

  const exportCsv = (data: CostMonthData) => {
    const rows: Array<Array<string | number>> = [
      [
        'clinica',
        'tenant_id',
        'plano',
        'mensalidade_brl',
        'imposto_nota_brl',
        'chamadas',
        'ia_usd',
        'ia_brl',
        'remessa_brl',
        'mensagens',
        'infra_brl',
        'suporte_min',
        'suporte_brl',
        'onboarding_brl',
        'custo_brl',
        'sobra_brl',
        'sobra_com_infra',
        'completo',
        'teste',
        'conversas',
        'marcacoes',
        'custo_por_conversa_brl',
        'custo_por_marcacao_brl',
      ],
      ...costRows(data).map((r) => [
        names.get(r.tenantId) ?? r.tenantId,
        r.tenantId,
        r.revenue ? `${r.revenue.plan}:${r.revenue.cycle}` : '',
        r.revenue?.feeBrl ?? '',
        r.revenue?.invoiceTaxBrl ?? '',
        r.ai?.calls ?? 0,
        r.ai?.usd ?? 0,
        r.ai?.brl ?? 0,
        r.remittanceBrl,
        r.messages,
        infraMeasured(data) ? (r.infra?.brl ?? 0) : '',
        r.people?.support.minutes ?? 0,
        r.people?.support.brl ?? 0,
        r.people?.onboarding.brl ?? 0,
        r.total,
        r.margin ?? '',
        infraMeasured(data) ? 'sim' : 'não',
        r.complete ? 'sim' : 'não',
        r.test ? 'sim' : 'não',
        r.conversations,
        r.bookings,
        perUnit(r.total, r.conversations) ?? '',
        perUnit(r.total, r.bookings) ?? '',
      ]),
    ]
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `custos-${data.ai.month}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const ready = load.phase === 'ready' ? load : null
  const open = ready ? !ready.data.ai.closed : false

  return (
    <>
      <PageHeader
        title="Custos por clínica"
        sub={`Uso medido × preço vigente no dia · ${open ? 'mês aberto' : 'mês fechado'} · só quantidades, nenhuma mensagem é lida`}
        actions={
          <div className="admin-toolbar">
            <MonthSelect today={today} month={month} onChange={setMonth} />
            <button type="button" className="admin-btn" onClick={() => navigateAdmin(CUSTOS_AGORA_HREF)}>
              Custos agora
            </button>
            <button type="button" className="admin-btn" onClick={openPrices}>
              Preços e câmbio
            </button>
            <button
              type="button"
              className="admin-btn"
              disabled={!ready || costRows(ready.data).length === 0}
              onClick={() => ready && exportCsv(ready.data)}
            >
              Exportar CSV
            </button>
          </div>
        }
      />

      {load.phase === 'loading' ? <AdminLoading label="Carregando os custos…" /> : null}
      {load.phase === 'error' ? <AdminLoadError what="os custos" onRetry={retry} /> : null}
      {ready ? (
        <>
          {open ? <OpenMonthNote month={ready.month} readAt={ready.readAt} /> : null}
          {!open && !infraMeasured(ready.data) ? <MissingInvoiceNote month={ready.month} onOpenPrices={openPrices} /> : null}
          <MissingRatesNote missing={costMissing(ready.data)} onOpenPrices={openPrices} />
          {costRows(ready.data).length === 0 ? (
            <>
              <EmptyState
                title="Ainda não há uso medido neste mês"
                description={`Nenhuma chamada ao modelo, tempo de gente nem plano pago em ${midSentence(monthLabel(ready.month))}.`}
              />
              {/* A fatura lançada não depende de uso: o custo fixo da plataforma aparece também aqui. */}
              <PlatformFixedNote data={ready.data} />
            </>
          ) : (
            <Ready data={ready.data} names={names} open={open} />
          )}
        </>
      ) : null}
    </>
  )
}

/**
 * Custo fixo da plataforma do mês (DEC-269): o mínimo da conta, ou a fatura toda num mês sem
 * mensagens, e a parte das clínicas de teste. Só com a fatura lançada; aparece também quando
 * nenhuma clínica teve uso, porque a fatura não depende delas.
 */
function PlatformFixedNote({ data }: { data: CostMonthData }) {
  const fixed = data.infra.fixed
  if (!infraMeasured(data) || !fixed) return null
  return (
    <p className="admin-muted">
      Fora das clínicas, como custo fixo da plataforma:{' '}
      {data.infra.noMessages ? 'a fatura toda, porque não houve mensagens no mês' : 'o mínimo da conta'},{' '}
      {formatUsd(fixed.usd)} ({formatBrl(fixed.brl + fixed.remittanceBrl)} com a remessa)
      {data.infra.test
        ? `, e a parte das clínicas de teste, ${formatUsd(data.infra.test.usd)} (${formatBrl(data.infra.test.brl + data.infra.test.remittanceBrl)} com a remessa)`
        : ''}
      .
    </p>
  )
}

type PlanFilter = 'all' | PlanId | 'none'

function Ready({ data, names, open }: { data: CostMonthData; names: Map<string, string>; open: boolean }) {
  const [planFilter, setPlanFilter] = useState<PlanFilter>('all')
  const all = costRows(data)
  // Clínicas de teste à parte (DEC-269): fora das mensalidades, do custo, da sobra e dos cartões.
  const testRows = all.filter((r) => r.test)
  // PA-22: pela menor sobra; sem sobra (sem plano pago ou sem valor), no fim, pelo maior custo.
  const rows = all.filter((r) => !r.test).sort((a, b) => {
    if (a.margin != null && b.margin != null) return a.margin - b.margin
    if (a.margin != null) return -1
    if (b.margin != null) return 1
    return b.total - a.total
  })
  const totals = costTotals(rows)
  const peopleBrl = rows.reduce((a, r) => a + (r.people?.brl ?? 0), 0)
  const peopleMinutes = rows.reduce((a, r) => a + (r.people?.support.minutes ?? 0) + (r.people?.onboarding.minutesInMonth ?? 0), 0)
  const aiUsd = rows.reduce((a, r) => a + (r.ai?.usd ?? 0), 0)
  const aiCalls = rows.reduce((a, r) => a + (r.ai?.calls ?? 0), 0)
  const peopleShare = totals.cost > 0 ? Math.round((peopleBrl / totals.cost) * 100) : 0
  const tenantsLabel = `${rows.length} ${rows.length === 1 ? 'clínica' : 'clínicas'}`
  const payingLabel = `${totals.paying} ${totals.paying === 1 ? 'clínica paga' : 'clínicas pagam'}`
  const noRemittance = remittanceMissing(data)
  const measured = infraMeasured(data)
  const costParts = measured ? 'IA, infra, remessa e gente' : 'IA, remessa e gente'
  const marginWhen = measured ? 'Sobra' : 'Sobra antes da infra'
  const conversations = rows.reduce((a, r) => a + r.conversations, 0)
  // Filtro por plano (PA-22): só a tabela «Clínicas»; os cartões e a tabela por plano são da plataforma toda.
  const planOf = (r: CostRow): PlanFilter => r.revenue?.plan ?? 'none'
  const planCount = (f: PlanFilter) => (f === 'all' ? rows.length : rows.filter((r) => planOf(r) === f).length)
  const filters: PlanFilter[] = ['all', ...PLAN_ORDER, ...(planCount('none') > 0 ? (['none'] as const) : [])]
  const activeFilter = filters.includes(planFilter) ? planFilter : 'all'
  const shown = activeFilter === 'all' ? rows : rows.filter((r) => planOf(r) === activeFilter)
  const shownLabel = `${shown.length} ${shown.length === 1 ? 'clínica' : 'clínicas'}`
  const perConversation = perUnit(totals.cost, conversations)

  return (
    <>
      <div className="admin-stats">
        <Stat value={formatBrl(totals.fee)} label={`Mensalidades: ${payingLabel}`} />
        <Stat value={formatBrl(totals.cost)} label={`Custo ${open ? 'até agora' : 'do mês'}: ${costParts}`} />
        <Stat
          value={totals.margin == null ? '—' : formatBrl(totals.margin)}
          label={
            totals.paying === 0
              ? 'Sobra: nenhuma clínica com plano pago'
              : totals.margin == null
                ? 'Sobra: falta valor na tabela ou o custo está incompleto'
                : totals.withMargin < totals.paying
                  ? `${marginWhen} de ${totals.withMargin} de ${totals.paying} clínicas; as outras têm valor em falta`
                  : `${marginWhen}, já sem o imposto da nota`
          }
        />
        <Stat
          value={formatMinutes(peopleMinutes)}
          label={`Tempo de gente, ${peopleShare} % do custo`}
        />
        <Stat value={formatUsd(aiUsd)} label={`IA em dólar, ${aiCalls.toLocaleString('pt-BR')} chamadas`} />
        <Stat
          value={perConversation == null ? '—' : formatBrl(perConversation)}
          label={`Custo por conversa: ${conversations.toLocaleString('pt-BR')} ${conversations === 1 ? 'conversa' : 'conversas'}${measured ? '' : ', sem infra'}`}
        />
      </div>

      <section className="admin-card" aria-labelledby="adm-custos-clinicas">
        <div className="admin-title-row">
          <h2 id="adm-custos-clinicas" className="admin-card-title">
            Clínicas
          </h2>
          <span className="admin-toolbar-spacer" />
          <div className="admin-chips" role="group" aria-label="Plano">
            {filters.map((f) => (
              <button key={f} type="button" aria-pressed={activeFilter === f} onClick={() => setPlanFilter(f)}>
                {f === 'all' ? 'Todos' : f === 'none' ? 'Sem plano' : planLabel(f, null)} ({planCount(f)})
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="admin-muted" role="status">
            Nenhuma clínica no plano {planLabel(activeFilter as PlanId, null)} neste mês.
          </p>
        ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Clínica</th>
                <th scope="col" className="admin-num">Mensalidade</th>
                <th scope="col" className="admin-num">IA</th>
                <th scope="col" className="admin-num">Infra</th>
                <th scope="col" className="admin-num">Remessa</th>
                <th scope="col" className="admin-num">Gente</th>
                <th scope="col" className="admin-num">Custo</th>
                <th scope="col" className="admin-num" aria-sort="ascending">
                  Sobra ↑
                </th>
                <th scope="col" className="admin-num">Conversas</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const name = names.get(r.tenantId) ?? r.tenantId
                const href = clinicaHref(r.tenantId, 'custos')
                const minutes = (r.people?.support.minutes ?? 0) + (r.people?.onboarding.minutesInMonth ?? 0)
                return (
                  <tr key={r.tenantId}>
                    <td>
                      <a
                        href={href}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                          e.preventDefault()
                          navigateAdmin(href)
                        }}
                      >
                        {name}
                      </a>
                      <div className="admin-muted">
                        {r.ai ? r.ai.models.map((m) => modelLabel(m.model)).join(', ') : 'sem uso do modelo'}
                      </div>
                    </td>
                    <td className="admin-num admin-nowrap">
                      <FeeValue row={r} />
                    </td>
                    <td className="admin-num admin-nowrap">{formatBrl(r.ai?.brl ?? 0)}</td>
                    <td className="admin-num admin-nowrap">
                      {measured ? formatBrl(r.infra?.brl ?? 0) : <NotMeasured />}
                      <div className="admin-muted">{messagesLabel(r.messages)}</div>
                    </td>
                    <td className="admin-num admin-nowrap">
                      {noRemittance ? <MissingValue /> : formatBrl(r.remittanceBrl)}
                      <div className="admin-muted">{measured ? 'IA e infra' : 'só IA'}</div>
                    </td>
                    <td className="admin-num admin-nowrap">
                      <PeopleValue people={r.people} />
                      {minutes > 0 ? <div className="admin-muted">{formatMinutes(minutes)}</div> : null}
                    </td>
                    <td className="admin-num admin-nowrap">
                      <strong>{formatBrl(r.total)}</strong>
                      <div className="admin-muted">{r.complete ? (measured ? 'com infra' : 'sem infra') : 'incompleto: falta valor'}</div>
                    </td>
                    <td className="admin-num admin-nowrap">
                      {r.margin == null ? '—' : <strong>{formatBrl(r.margin)}</strong>}
                      <div className="admin-muted">
                        {r.margin == null ? (r.revenue ? 'falta valor' : 'sem plano') : measured ? 'depois da infra' : 'antes da infra'}
                      </div>
                    </td>
                    <td className="admin-num admin-nowrap">
                      {r.conversations.toLocaleString('pt-BR')}
                      <div className="admin-muted">
                        {r.conversations > 0 ? `${formatBrl(perUnit(r.total, r.conversations)!)} cada` : 'sem conversas'}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        )}
        <p className="admin-muted">
          {activeFilter === 'all' ? tenantsLabel : `${shownLabel} de ${rows.length}`} com uso, tempo ou plano · menor sobra primeiro · mensalidade = plano em vigor{' '}
          {open ? 'hoje' : 'no último dia do mês'} · sobra = mensalidade − imposto da nota − custo
          {measured
            ? ' · infra = fatura da Cloudflare menos o mínimo da conta, repartida pelas mensagens de cada clínica no mês'
            : ', antes da infra, que entra com a fatura da Cloudflare'}{' '}
          · gente = suporte do mês (sessões e chat) e a parte do onboarding diluída neste mês · conversas = com
          mensagem do cliente no mês.
        </p>
        <PlatformFixedNote data={data} />
      </section>
      <ByPlan data={data} rows={rows} open={open} measured={measured} />
      {testRows.length > 0 ? <TestClinics rows={testRows} names={names} measured={measured} /> : null}
    </>
  )
}

const PLAN_ORDER: readonly PlanId[] = ['estudio', 'clinica', 'casa']

/**
 * «Medido e premissa do estudo, por plano» (PA-22): custo médio das clínicas reais de cada plano com o
 * custo completo, ao lado do custo que o estudo previa no piloto. A diferença só se lê num mês fechado
 * com a fatura da Cloudflare; as clínicas de teste ficam fora das médias.
 */
function ByPlan({ data, rows, open, measured }: { data: CostMonthData; rows: CostRow[]; open: boolean; measured: boolean }) {
  const comparable = !open && measured
  const plans = PLAN_ORDER.map((plan) => {
    const inPlan = rows.filter((r) => r.revenue?.plan === plan)
    const done = inPlan.filter((r) => r.complete)
    const average = done.length > 0 ? done.reduce((a, r) => a + r.total, 0) / done.length : null
    const withMargin = inPlan.filter((r) => r.margin != null && r.revenue?.feeBrl)
    const fee = withMargin.reduce((a, r) => a + (r.revenue?.feeBrl ?? 0), 0)
    const marginShare = fee > 0 ? withMargin.reduce((a, r) => a + (r.margin ?? 0), 0) / fee : null
    return { plan, count: inPlan.length, incomplete: inPlan.length - done.length, average, marginShare, premise: premiseFor(data, plan)?.total ?? null }
  })
  return (
    <section className="admin-card" aria-labelledby="adm-custos-premissa">
      <h2 id="adm-custos-premissa" className="admin-card-title">
        Medido e premissa do estudo, por plano
      </h2>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Plano</th>
              <th scope="col" className="admin-num">Clínicas</th>
              <th scope="col" className="admin-num">Custo médio medido</th>
              <th scope="col" className="admin-num">Premissa no piloto</th>
              <th scope="col" className="admin-num">Diferença</th>
              <th scope="col" className="admin-num">Sobra</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.plan}>
                <td>{planLabel(p.plan, null)}</td>
                <td className="admin-num">{p.count}</td>
                <td className="admin-num admin-nowrap">
                  {p.average == null ? '—' : formatBrl(p.average)}
                  {p.average != null && !measured ? <div className="admin-muted">sem infra</div> : null}
                  {p.incomplete > 0 ? (
                    <div className="admin-muted">
                      {p.incomplete} {p.incomplete === 1 ? 'incompleta fica' : 'incompletas ficam'} de fora
                    </div>
                  ) : null}
                </td>
                <td className="admin-num admin-nowrap">{p.premise == null ? '—' : formatBrl(p.premise)}</td>
                <td className="admin-num admin-nowrap">
                  {comparable && p.average != null && p.premise != null ? (
                    <span className={`admin-cost-diff ${diffTone(p.average - p.premise)}`}>{formatBrlDiff(p.average - p.premise)}</span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="admin-num admin-nowrap">
                  {p.marginShare == null ? '—' : `${Math.round(p.marginShare * 100).toLocaleString('pt-BR')} %`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-muted">
        A premissa é o custo de uma clínica do plano no piloto, no estudo de preços; muda-se em Preços e câmbio. Clínicas
        de teste ficam fora das médias.{' '}
        {open
          ? 'A diferença aparece quando o mês fechar.'
          : measured
            ? 'Diferença positiva: custou mais do que o estudo previa.'
            : 'A diferença aparece depois de lançar a fatura da Cloudflare.'}{' '}
        O WhatsApp é pago pela clínica na conta do número e não entra no custo nem na premissa.
      </p>
    </section>
  )
}

function diffTone(v: number): string {
  const r = Math.round(v * 100) / 100
  return r > 0 ? 'admin-cost-diff--over' : r < 0 ? 'admin-cost-diff--under' : ''
}

/** Clínicas de teste (DEC-269): o que gastam, à parte; a infra delas é custo da plataforma. */
function TestClinics({ rows, names, measured }: { rows: CostRow[]; names: Map<string, string>; measured: boolean }) {
  return (
    <section className="admin-card" aria-labelledby="adm-custos-teste">
      <h2 id="adm-custos-teste" className="admin-card-title">
        Clínicas de teste
      </h2>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Clínica</th>
              <th scope="col" className="admin-num">IA</th>
              <th scope="col" className="admin-num">Infra</th>
              <th scope="col" className="admin-num">Gente</th>
              <th scope="col" className="admin-num">Custo</th>
              <th scope="col" className="admin-num">Chamadas</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const href = clinicaHref(r.tenantId, 'custos')
              return (
                <tr key={r.tenantId}>
                  <td>
                    <a
                      href={href}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                        e.preventDefault()
                        navigateAdmin(href)
                      }}
                    >
                      {names.get(r.tenantId) ?? r.tenantId}
                    </a>
                  </td>
                  <td className="admin-num admin-nowrap">{formatBrl(r.ai?.brl ?? 0)}</td>
                  <td className="admin-num admin-nowrap">
                    {measured ? 'da plataforma' : <NotMeasured />}
                    <div className="admin-muted">{messagesLabel(r.messages)}</div>
                  </td>
                  <td className="admin-num admin-nowrap">
                    <PeopleValue people={r.people} />
                  </td>
                  <td className="admin-num admin-nowrap">
                    <strong>{formatBrl(r.total)}</strong>
                    <div className="admin-muted">{r.complete ? 'sem infra' : 'incompleto: falta valor'}</div>
                  </td>
                  <td className="admin-num">{(r.ai?.calls ?? 0).toLocaleString('pt-BR')}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="admin-muted">
        Ficam fora das mensalidades, do custo, da sobra e dos cartões acima. A parte delas na fatura da Cloudflare
        conta-se pelas mensagens e soma-se ao custo fixo da plataforma. A marca muda-se na aba Custos de cada clínica.
      </p>
    </section>
  )
}

function messagesLabel(n: number): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? 'mensagem' : 'mensagens'}`
}

/** Mensalidade da clínica e o plano por baixo; «sem plano» quando não há plano pago em vigor. */
function FeeValue({ row }: { row: ReturnType<typeof costRows>[number] }) {
  if (!row.revenue) return <span className="admin-muted">sem plano</span>
  return (
    <>
      {row.revenue.feeBrl == null ? <MissingValue /> : formatBrl(row.revenue.feeBrl)}
      <div className="admin-muted">{planLabel(row.revenue.plan, row.revenue.cycle)}</div>
    </>
  )
}
