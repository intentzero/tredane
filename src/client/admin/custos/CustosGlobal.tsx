import { useEffect, useMemo, useState } from 'react'
import type { AdminTenantRow, AiCostMonth } from '../api'
import { AdminLoadError, AdminLoading, PageHeader } from '../AdminUi'
import { CUSTOS_PRECOS_HREF, clinicaHref, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import { EmptyState } from '../../panel/states/StatusScreens'
import { MissingRatesNote, MissingValue, MonthSelect, NotMeasured, OpenMonthNote, Stat, remittanceMissing, useAiCost } from './CostParts'
import { formatBrl, formatUsd, modelLabel, monthLabel, toCsv } from './costFormat'

/**
 * PA-22 e PA-29 — Custos por clínica (DEC-269, passo 3). Neste corte só a IA e a remessa são medidas:
 * a infra, o tempo de gente e a mensalidade aparecem como «não medido» ou ficam de fora, sem zeros
 * inventados. Lê só quantidades do D1 central; nenhuma conversa é lida.
 */
export function CustosGlobal() {
  const api = useAdminApi()
  const { today, month, setMonth, load, retry } = useAiCost()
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

  const exportCsv = (data: AiCostMonth) => {
    const rows: Array<Array<string | number>> = [
      ['clinica', 'tenant_id', 'chamadas', 'ia_usd', 'ia_brl', 'remessa_brl', 'custo_brl', 'completo'],
      ...data.tenants.map((t) => [
        names.get(t.tenantId) ?? t.tenantId,
        t.tenantId,
        t.calls,
        t.usd,
        t.brl,
        t.remittanceBrl,
        Math.round((t.brl + t.remittanceBrl) * 100) / 100,
        t.complete ? 'sim' : 'não',
      ]),
    ]
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `custos-${data.month}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const ready = load.phase === 'ready' ? load : null
  const open = ready ? !ready.data.closed : false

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
              disabled={!ready || ready.data.tenants.length === 0}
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
          <MissingRatesNote missing={ready.data.missing} onOpenPrices={openPrices} />
          {ready.data.tenants.length === 0 ? (
            <EmptyState
              title="Ainda não há uso medido neste mês"
              description={`Nenhuma chamada ao modelo foi registada em ${monthLabel(ready.month).toLowerCase()}.`}
            />
          ) : (
            <Ready data={ready.data} names={names} open={open} />
          )}
        </>
      ) : null}
    </>
  )
}

function Ready({ data, names, open }: { data: AiCostMonth; names: Map<string, string>; open: boolean }) {
  const total = data.totals.brl + data.totals.remittanceBrl
  // Sem mensalidade (Q-PA-08) não há sobra: ordena pelo maior custo, aberto ou fechado.
  const rows = [...data.tenants].sort((a, b) => b.brl + b.remittanceBrl - (a.brl + a.remittanceBrl))
  const tenantsLabel = `${data.tenants.length} ${data.tenants.length === 1 ? 'clínica' : 'clínicas'}`
  const noRemittance = remittanceMissing(data)

  return (
    <>
      <div className="admin-stats">
        <Stat value={formatBrl(total)} label={`Custo ${open ? 'até agora' : 'do mês'}, só IA e remessa`} />
        <Stat value={formatUsd(data.totals.usd)} label="IA em dólar, antes do câmbio" />
        <Stat
          value={noRemittance ? '—' : formatBrl(data.totals.remittanceBrl)}
          label={noRemittance ? 'Remessa: falta o tributo na tabela' : 'Tributos da remessa sobre a IA'}
        />
        <Stat value={data.totals.calls.toLocaleString('pt-BR')} label={`Chamadas ao modelo em ${tenantsLabel}`} />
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
              {rows.map((t) => {
                const name = names.get(t.tenantId) ?? t.tenantId
                const href = clinicaHref(t.tenantId, 'custos')
                return (
                  <tr key={t.tenantId}>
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
                      <div className="admin-muted">{t.models.map((m) => modelLabel(m.model)).join(', ')}</div>
                    </td>
                    <td className="admin-num admin-nowrap">{formatBrl(t.brl)}</td>
                    <td className="admin-num">
                      <NotMeasured />
                    </td>
                    <td className="admin-num admin-nowrap">
                      {noRemittance ? <MissingValue /> : formatBrl(t.remittanceBrl)}
                      <div className="admin-muted">só IA</div>
                    </td>
                    <td className="admin-num">
                      <NotMeasured />
                    </td>
                    <td className="admin-num admin-nowrap">
                      <strong>{formatBrl(t.brl + t.remittanceBrl)}</strong>
                      <div className="admin-muted">{t.complete ? 'sem infra nem gente' : 'incompleto: falta preço'}</div>
                    </td>
                    <td className="admin-num">{t.calls.toLocaleString('pt-BR')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="admin-muted">
          {tenantsLabel} com uso · maior custo primeiro · a mensalidade e a sobra aparecem quando o plano estiver no
          cadastro da clínica (Q-PA-08, em aberto); a infra, com a fatura da Cloudflare; a gente, com o lançamento de
          tempo.
        </p>
      </section>
    </>
  )
}
