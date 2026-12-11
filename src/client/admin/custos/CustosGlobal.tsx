import { useEffect, useMemo, useState } from 'react'
import type { AdminTenantRow } from '../api'
import { AdminLoadError, AdminLoading, PageHeader } from '../AdminUi'
import { CUSTOS_PRECOS_HREF, clinicaHref, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import { EmptyState } from '../../panel/states/StatusScreens'
import {
  MissingRatesNote,
  MissingValue,
  MonthSelect,
  NotMeasured,
  OpenMonthNote,
  PeopleValue,
  Stat,
  costMissing,
  costRows,
  remittanceMissing,
  useCostMonth,
  type CostMonthData,
} from './CostParts'
import { formatBrl, formatMinutes, formatUsd, modelLabel, monthLabel, toCsv } from './costFormat'

/**
 * PA-22 e PA-29 — Custos por clínica (DEC-269, passos 3 e 4). Medidos: IA, remessa e tempo de gente
 * (suporte e onboarding diluído). A infra e a mensalidade aparecem como «não medido» ou ficam de fora,
 * sem zeros inventados. Lê só quantidades do D1 central; nenhuma conversa é lida.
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
        'chamadas',
        'ia_usd',
        'ia_brl',
        'remessa_brl',
        'suporte_min',
        'suporte_brl',
        'onboarding_brl',
        'custo_brl',
        'completo',
      ],
      ...costRows(data).map((r) => [
        names.get(r.tenantId) ?? r.tenantId,
        r.tenantId,
        r.ai?.calls ?? 0,
        r.ai?.usd ?? 0,
        r.ai?.brl ?? 0,
        r.ai?.remittanceBrl ?? 0,
        r.people?.support.minutes ?? 0,
        r.people?.support.brl ?? 0,
        r.people?.onboarding.brl ?? 0,
        r.total,
        r.complete ? 'sim' : 'não',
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
          <MissingRatesNote missing={costMissing(ready.data)} onOpenPrices={openPrices} />
          {costRows(ready.data).length === 0 ? (
            <EmptyState
              title="Ainda não há uso medido neste mês"
              description={`Nenhuma chamada ao modelo nem tempo de gente em ${monthLabel(ready.month).toLowerCase()}.`}
            />
          ) : (
            <Ready data={ready.data} names={names} open={open} />
          )}
        </>
      ) : null}
    </>
  )
}

function Ready({ data, names, open }: { data: CostMonthData; names: Map<string, string>; open: boolean }) {
  const rows = costRows(data)
  const total = rows.reduce((acc, r) => acc + r.total, 0)
  const people = data.people.totals
  const peopleShare = total > 0 ? Math.round((people.brl / total) * 100) : 0
  const tenantsLabel = `${rows.length} ${rows.length === 1 ? 'clínica' : 'clínicas'}`
  const noRemittance = remittanceMissing(data)

  return (
    <>
      <div className="admin-stats">
        <Stat value={formatBrl(total)} label={`Custo ${open ? 'até agora' : 'do mês'}: IA, remessa e gente`} />
        <Stat
          value={formatMinutes(people.supportMinutes + people.onboardingMinutesInMonth)}
          label={`Tempo de gente, ${peopleShare} % do custo`}
        />
        <Stat value={formatUsd(data.ai.totals.usd)} label="IA em dólar, antes do câmbio" />
        <Stat value={data.ai.totals.calls.toLocaleString('pt-BR')} label={`Chamadas ao modelo em ${tenantsLabel}`} />
        <Stat value="—" label="Sobra: falta a mensalidade no cadastro" />
      </div>

      <section className="admin-card" aria-labelledby="adm-custos-clinicas">
        <h2 id="adm-custos-clinicas" className="admin-card-title">
          Clínicas
        </h2>
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Clínica</th>
                <th scope="col" className="admin-num">IA</th>
                <th scope="col" className="admin-num">Infra</th>
                <th scope="col" className="admin-num">Remessa</th>
                <th scope="col" className="admin-num">Gente</th>
                <th scope="col" className="admin-num" aria-sort="descending">
                  Custo ↓
                </th>
                <th scope="col" className="admin-num">Chamadas</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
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
                    <td className="admin-num admin-nowrap">{formatBrl(r.ai?.brl ?? 0)}</td>
                    <td className="admin-num">
                      <NotMeasured />
                    </td>
                    <td className="admin-num admin-nowrap">
                      {noRemittance ? <MissingValue /> : formatBrl(r.ai?.remittanceBrl ?? 0)}
                      <div className="admin-muted">só IA</div>
                    </td>
                    <td className="admin-num admin-nowrap">
                      <PeopleValue people={r.people} />
                      {minutes > 0 ? <div className="admin-muted">{formatMinutes(minutes)}</div> : null}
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
          {tenantsLabel} com uso ou tempo · maior custo primeiro · gente = suporte do mês (sessões e chat) e a parte
          do onboarding diluída neste mês · a mensalidade e a sobra aparecem quando o plano estiver no cadastro da
          clínica (Q-PA-08, em aberto); a infra, com a fatura da Cloudflare.
        </p>
      </section>
    </>
  )
}
