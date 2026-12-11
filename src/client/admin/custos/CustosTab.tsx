import { EmptyState } from '../../panel/states/StatusScreens'
import type { AiCostTenant } from '../api'
import { AdminLoadError, AdminLoading } from '../AdminUi'
import { CUSTOS_PRECOS_HREF, navigateAdmin } from '../routes'
import { MissingRatesNote, MissingValue, MonthSelect, NotMeasured, OpenMonthNote, Stat, remittanceMissing, useAiCost } from './CostParts'
import { formatBrl, formatUsd, modelLabel, monthLabel, tokensSentence } from './costFormat'

/**
 * PA-23 e PA-30 — aba Custos da clínica (DEC-269, passo 3): os números da clínica linha a linha.
 * Só a IA e a remessa são medidas neste corte; as outras linhas dizem «não medido».
 */
export function CustosTab({ tenantId }: { tenantId: string }) {
  const { today, month, setMonth, load, retry } = useAiCost(tenantId)
  const ready = load.phase === 'ready' ? load : null
  const open = ready ? !ready.data.closed : false
  const tenant = ready?.data.tenants.find((t) => t.tenantId === tenantId)
  // Só o que falta para esta clínica: outra clínica sem preço não torna esta incompleta.
  const missing = tenant && !tenant.complete ? (ready?.data.missing ?? []) : []

  return (
    <>
      <div className="admin-toolbar">
        <span className="admin-muted">
          {open ? 'Mês aberto' : 'Mês fechado'} · só quantidades, nenhuma mensagem é lida
        </span>
        <span className="admin-toolbar-spacer" />
        <MonthSelect today={today} month={month} onChange={setMonth} />
      </div>

      {load.phase === 'loading' ? <AdminLoading label="Carregando os custos…" /> : null}
      {load.phase === 'error' ? <AdminLoadError what="os custos" onRetry={retry} /> : null}
      {ready ? (
        <>
          {open ? <OpenMonthNote month={ready.month} readAt={ready.readAt} /> : null}
          <MissingRatesNote missing={missing} onOpenPrices={() => navigateAdmin(CUSTOS_PRECOS_HREF)} />
          {tenant ? (
            <Lines
              tenant={tenant}
              open={open}
              noRemittance={remittanceMissing(ready.data)}
              unpriced={new Set(ready.data.missing.flatMap((m) => (m.model ? [m.model] : [])))}
            />
          ) : (
            <EmptyState
              title="Ainda não há uso medido neste mês"
              description={`Esta clínica não chamou o modelo em ${monthLabel(ready.month).toLowerCase()}.`}
            />
          )}
        </>
      ) : null}
    </>
  )
}

function Lines({
  tenant,
  open,
  noRemittance,
  unpriced,
}: {
  tenant: AiCostTenant
  open: boolean
  noRemittance: boolean
  unpriced: ReadonlySet<string>
}) {
  const total = tenant.brl + tenant.remittanceBrl
  const tokens = tenant.models.reduce(
    (acc, m) => ({
      ai_input: acc.ai_input + m.tokens.ai_input,
      ai_output: acc.ai_output + m.tokens.ai_output,
      ai_cache_write: acc.ai_cache_write + m.tokens.ai_cache_write,
      ai_cache_read: acc.ai_cache_read + m.tokens.ai_cache_read,
    }),
    { ai_input: 0, ai_output: 0, ai_cache_write: 0, ai_cache_read: 0 },
  )
  const perCall = tenant.calls > 0 ? total / tenant.calls : 0

  return (
    <>
      <div className="admin-stats">
        <Stat value="—" label="Mensalidade: o plano ainda não está no cadastro" />
        <Stat value={formatBrl(total)} label={`Custo ${open ? 'até agora' : 'do mês'}, só IA e remessa`} />
        <Stat value="—" label="Sobra: falta a mensalidade" />
        <Stat value={formatBrl(perCall)} label={`Por chamada ao modelo (${tenant.calls.toLocaleString('pt-BR')})`} />
        <Stat value={formatUsd(tenant.usd)} label="IA em dólar, antes do câmbio" />
      </div>

      <section className="admin-card" aria-labelledby="adm-custos-linhas">
        <h2 id="adm-custos-linhas" className="admin-card-title">
          Linha a linha
        </h2>
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Linha</th>
                <th scope="col">Quantidade medida</th>
                <th scope="col" className="admin-num">Medido</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>IA</td>
                <td>
                  {tokensSentence(tokens)}
                  <div className="admin-muted">
                    {tenant.models
                      .map(
                        (m) =>
                          `${modelLabel(m.model)}: ${m.calls.toLocaleString('pt-BR')} ${m.calls === 1 ? 'chamada' : 'chamadas'}, ${unpriced.has(m.model) ? 'sem preço' : formatUsd(m.usd)}`,
                      )
                      .join(' · ')}
                  </div>
                </td>
                <td className="admin-num">{formatBrl(tenant.brl)}</td>
              </tr>
              <tr>
                <td>Infra Cloudflare</td>
                <td className="admin-muted">Rateio da fatura pelos pedidos ao DO, quando a fatura for lançada</td>
                <td className="admin-num">
                  <NotMeasured />
                </td>
              </tr>
              <tr>
                <td>Tributos da remessa</td>
                <td>Sobre a IA; a parte da infra entra com a fatura</td>
                <td className="admin-num">{noRemittance ? <MissingValue /> : formatBrl(tenant.remittanceBrl)}</td>
              </tr>
              <tr>
                <td>Suporte</td>
                <td className="admin-muted">Sessões de suporte e lançamentos à mão, quando o tempo for medido</td>
                <td className="admin-num">
                  <NotMeasured />
                </td>
              </tr>
              <tr>
                <td>Onboarding</td>
                <td className="admin-muted">Lançado à mão e diluído em meses, quando o tempo for medido</td>
                <td className="admin-num">
                  <NotMeasured />
                </td>
              </tr>
              <tr>
                <td>
                  <strong>{open ? 'Custo até agora' : 'Custo do mês'}</strong>
                  <div className="admin-muted">{tenant.complete ? 'sem infra nem gente' : 'incompleto: falta preço'}</div>
                </td>
                <td />
                <td className="admin-num">
                  <strong>{formatBrl(total)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="admin-muted">
          A comparação com a premissa do estudo fica para quando o custo tiver todas as linhas: só com a IA, a diferença
          induziria em erro.
        </p>
      </section>
    </>
  )
}
