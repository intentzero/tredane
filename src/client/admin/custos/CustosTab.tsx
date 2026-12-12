import { useEffect, useState } from 'react'
import { EmptyState } from '../../panel/states/StatusScreens'
import type {
  AiCostTenant,
  InfraMonth,
  InfraTenant,
  PeopleCostTenant,
  RevenueTenant,
  SupportSessionTime,
  TenantPlan,
  TenantTime,
  TimeEntry,
} from '../api'
import { AdminLoadError, AdminLoading } from '../AdminUi'
import { CUSTOS_PRECOS_HREF, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import {
  MissingInvoiceNote,
  MissingRatesNote,
  MissingValue,
  MonthSelect,
  NotMeasured,
  OpenMonthNote,
  Stat,
  costMissing,
  costRows,
  infraMeasured,
  remittanceMissing,
  useCostMonth,
} from './CostParts'
import {
  actorLabel,
  formatBrl,
  formatMinutes,
  formatDay,
  formatShortDay,
  formatUsd,
  modelLabel,
  monthName,
  onboardingSentence,
  planLabel,
  supportSentence,
  tokensSentence,
} from './costFormat'
import { MudarPlanoDialog } from './PlanDialog'
import { SixMonths } from './SixMonths'
import { ApagarTempoDialog, LancarTempoDialog, TIME_KIND_LABEL } from './TimeDialogs'

/**
 * PA-23 e PA-30 — aba Custos da clínica (DEC-269, passos 3 a 6): o plano e a mensalidade, os números
 * da clínica linha a linha e o tempo lançado no mês, com «Lançar tempo» (PA-24). A infra entra com a
 * fatura da Cloudflare do mês, repartida pelas mensagens (Q-PA-07); sem ela, a sobra é antes da infra.
 */
export function CustosTab({ tenantId, clinicName, createdAt }: { tenantId: string; clinicName: string; createdAt: number }) {
  const { today, month, setMonth, load, retry } = useCostMonth(tenantId)
  const [timeVersion, setTimeVersion] = useState(0)
  const [planVersion, setPlanVersion] = useState(0)
  const ready = load.phase === 'ready' ? load : null
  const open = ready ? !ready.data.ai.closed : false
  const row = ready ? costRows(ready.data).find((r) => r.tenantId === tenantId) : undefined
  // Só o que falta para esta clínica: outra clínica sem preço não torna esta incompleta.
  const missing = row && !row.complete && ready ? costMissing(ready.data) : []
  // Depois de gravar, a aba mostra o mês do dia lançado: é aí que o lançamento conta.
  const saved = (day?: string) => {
    const target = day?.slice(0, 7)
    if (target && ready && target !== ready.month) setMonth(target)
    else retry()
    setTimeVersion((n) => n + 1)
  }

  return (
    <>
      <div className="admin-toolbar">
        <span className="admin-muted">
          {open ? 'Mês aberto' : 'Mês fechado'} · só quantidades, nenhuma mensagem é lida
        </span>
        <span className="admin-toolbar-spacer" />
        <MonthSelect today={today} month={month} onChange={setMonth} />
      </div>

      <PlanCard
        key={planVersion}
        tenantId={tenantId}
        clinicName={clinicName}
        onSaved={() => {
          setPlanVersion((n) => n + 1)
          retry()
        }}
      />

      {load.phase === 'loading' ? <AdminLoading label="Carregando os custos…" /> : null}
      {load.phase === 'error' ? <AdminLoadError what="os custos" onRetry={retry} /> : null}
      {ready ? (
        <>
          {open ? <OpenMonthNote month={ready.month} readAt={ready.readAt} /> : null}
          {!open && !infraMeasured(ready.data) ? (
            <MissingInvoiceNote month={ready.month} onOpenPrices={() => navigateAdmin(CUSTOS_PRECOS_HREF)} />
          ) : null}
          <MissingRatesNote missing={missing} onOpenPrices={() => navigateAdmin(CUSTOS_PRECOS_HREF)} />
          {row ? (
            <Lines
              ai={row.ai}
              people={row.people}
              revenue={row.revenue}
              infra={row.infra}
              infraMonth={ready.data.infra}
              messages={row.messages}
              remittanceBrl={row.remittanceBrl}
              margin={row.margin}
              total={row.total}
              complete={row.complete}
              open={open}
              noRemittance={remittanceMissing(ready.data)}
              unpriced={new Set(ready.data.ai.missing.flatMap((m) => (m.model ? [m.model] : [])))}
              test={row.test}
            />
          ) : (
            <EmptyState
              title="Ainda não há uso medido neste mês"
              description={`Esta clínica não chamou o modelo, não tem tempo lançado nem plano pago em ${monthName(ready.month)}.`}
            />
          )}
          <SixMonths key={`${timeVersion}-${planVersion}`} tenantId={tenantId} createdAt={createdAt} />
          <TimeSection
            key={`${ready.month}-${timeVersion}`}
            tenantId={tenantId}
            clinicName={clinicName}
            month={ready.month}
            onSaved={saved}
          />
        </>
      ) : null}
    </>
  )
}

/**
 * Marca de clínica de teste (DEC-269): fora dos totais e da sobra da área Custos; a parte dela na
 * fatura da Cloudflare é custo da plataforma. Muda na hora e fica na auditoria.
 */
function TestClinicLine({ tenantId, testClinic, onSaved }: { tenantId: string; testClinic: boolean; onSaved: () => void }) {
  const api = useAdminApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.setTestClinic(tenantId, !testClinic)
      onSaved()
    } catch {
      setError('Não foi possível mudar a marca. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="admin-cost-test">
      <p className={testClinic ? undefined : 'admin-muted'}>
        {testClinic ? (
          <>
            <span className="admin-pill admin-pill--info">
              <i />
              Clínica de teste
            </span>{' '}
            Fica fora dos totais e da sobra; a parte dela na infra é custo da plataforma.
          </>
        ) : (
          'Clínica real: entra nos totais da área Custos.'
        )}
      </p>
      <button type="button" className="admin-btn admin-btn--sm" disabled={busy} onClick={toggle}>
        {testClinic ? 'Tirar a marca de teste' : 'Marcar como clínica de teste'}
      </button>
      {error ? (
        <p className="admin-field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

const NO_SUPPORT: PeopleCostTenant['support'] = { minutes: 0, brl: 0, sessions: 0, sessionMinutes: 0, chatEntries: 0, chatMinutes: 0 }
const NO_ONBOARDING: PeopleCostTenant['onboarding'] = { brl: 0, minutesInMonth: 0, sources: [] }

function Lines({
  ai,
  people,
  revenue,
  infra,
  infraMonth,
  messages,
  remittanceBrl,
  margin,
  total,
  complete,
  open,
  noRemittance,
  unpriced,
  test,
}: {
  ai: AiCostTenant | null
  people: PeopleCostTenant | null
  revenue: RevenueTenant | null
  infra: InfraTenant | null
  infraMonth: InfraMonth
  messages: number
  remittanceBrl: number
  margin: number | null
  total: number
  complete: boolean
  open: boolean
  noRemittance: boolean
  unpriced: ReadonlySet<string>
  /** Clínica de teste: a infra dela é da plataforma e não tem sobra. */
  test: boolean
}) {
  const tokens = (ai?.models ?? []).reduce(
    (acc, m) => ({
      ai_input: acc.ai_input + m.tokens.ai_input,
      ai_output: acc.ai_output + m.tokens.ai_output,
      ai_cache_write: acc.ai_cache_write + m.tokens.ai_cache_write,
      ai_cache_read: acc.ai_cache_read + m.tokens.ai_cache_read,
    }),
    { ai_input: 0, ai_output: 0, ai_cache_write: 0, ai_cache_read: 0 },
  )
  const support = people?.support ?? NO_SUPPORT
  const onboarding = people?.onboarding ?? NO_ONBOARDING
  const peopleMissing = people != null && !people.complete
  const measured = infraMonth.invoice != null
  const costParts = measured && !test ? 'IA, infra, remessa e gente' : 'IA, remessa e gente'

  return (
    <>
      <div className="admin-stats">
        <Stat
          value={revenue?.feeBrl != null ? formatBrl(revenue.feeBrl) : '—'}
          label={
            !revenue
              ? 'Mensalidade: sem plano pago neste mês'
              : revenue.feeBrl == null
                ? `Mensalidade: falta o preço de ${planLabel(revenue.plan, revenue.cycle)}`
                : revenue.invoiceTaxBrl == null
                  ? `${planLabel(revenue.plan, revenue.cycle)} · falta a alíquota do imposto da nota`
                  : `${planLabel(revenue.plan, revenue.cycle)} · imposto da nota ${formatBrl(revenue.invoiceTaxBrl)}`
          }
        />
        <Stat value={formatBrl(total)} label={`Custo ${open ? 'até agora' : 'do mês'}: ${costParts}`} />
        <Stat
          value={margin == null ? '—' : formatBrl(margin)}
          label={
            margin == null
              ? test
                ? 'Sobra: clínica de teste, fora da sobra'
                : revenue
                ? 'Sobra: falta valor na tabela'
                : 'Sobra: sem plano pago'
              : measured
                ? 'Sobra depois da infra'
                : 'Sobra antes da infra'
          }
        />
        <Stat value={formatMinutes(support.minutes + onboarding.minutesInMonth)} label="Tempo de gente lançado neste mês" />
        <Stat value={formatUsd(ai?.usd ?? 0)} label="IA em dólar, antes do câmbio" />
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
                  {ai ? (
                    <>
                      {tokensSentence(tokens)}
                      <div className="admin-muted">
                        {ai.models
                          .map(
                            (m) =>
                              `${modelLabel(m.model)}: ${m.calls.toLocaleString('pt-BR')} ${m.calls === 1 ? 'chamada' : 'chamadas'}, ${unpriced.has(m.model) ? 'sem preço' : formatUsd(m.usd)}`,
                          )
                          .join(' · ')}
                      </div>
                    </>
                  ) : (
                    <span className="admin-muted">Nenhuma chamada ao modelo neste mês</span>
                  )}
                </td>
                <td className="admin-num">{formatBrl(ai?.brl ?? 0)}</td>
              </tr>
              <tr>
                <td>Infra Cloudflare</td>
                <td>
                  {infraSentence(messages, infraMonth)}
                  <div className="admin-muted">
                    {test
                      ? 'Clínica de teste: a parte dela na fatura é custo da plataforma'
                      : measured
                      ? `Fatura de ${formatUsd(infraMonth.invoice!.amountUsd)} menos o mínimo da conta${
                          infraMonth.minimumUsd != null ? ` (${formatUsd(infraMonth.minimumUsd)})` : ''
                        }, repartida pelas mensagens de cada clínica`
                      : open
                        ? 'A fatura lança-se depois de o mês fechar'
                        : 'Falta lançar a fatura da Cloudflare deste mês'}
                  </div>
                </td>
                <td className="admin-num">
                  {measured ? test ? <span className="admin-muted">da plataforma</span> : formatBrl(infra?.brl ?? 0) : <NotMeasured />}
                </td>
              </tr>
              <tr>
                <td>Tributos da remessa</td>
                <td>
                  {test ? 'Sobre a IA' : measured ? 'Sobre a IA e a infra' : 'Sobre a IA; a parte da infra entra com a fatura'}
                </td>
                <td className="admin-num">{noRemittance && (ai || infra) ? <MissingValue /> : formatBrl(remittanceBrl)}</td>
              </tr>
              <tr>
                <td>Suporte</td>
                <td>{supportSentence(support)}</td>
                <td className="admin-num">
                  {peopleMissing && support.minutes > 0 && support.brl === 0 ? <MissingValue /> : formatBrl(support.brl)}
                </td>
              </tr>
              <tr>
                <td>Onboarding</td>
                <td>
                  {onboarding.sources.length > 0 ? (
                    onboardingSentence(onboarding.sources)
                  ) : onboarding.minutesInMonth > 0 ? (
                    `${formatMinutes(onboarding.minutesInMonth)} neste mês, sem diluição na tabela`
                  ) : (
                    <span className="admin-muted">Nada a diluir neste mês</span>
                  )}
                </td>
                <td className="admin-num">
                  {peopleMissing && onboarding.minutesInMonth > 0 && onboarding.brl === 0 ? (
                    <MissingValue />
                  ) : (
                    formatBrl(onboarding.brl)
                  )}
                </td>
              </tr>
              <tr>
                <td>
                  <strong>{open ? 'Custo até agora' : 'Custo do mês'}</strong>
                  <div className="admin-muted">{complete ? (measured ? 'com infra' : 'sem infra') : 'incompleto: falta valor'}</div>
                </td>
                <td />
                <td className="admin-num admin-nowrap">
                  <strong>{formatBrl(total)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="admin-muted">
          A comparação com a premissa do estudo fica para um passo seguinte: precisa da infra de um mês fechado e do
          divisor de volume.
        </p>
      </section>
    </>
  )
}

/** «1 200 mensagens, 30 % das do mês», a quantidade da linha Infra. */
function infraSentence(messages: number, month: InfraMonth): string {
  const n = `${messages.toLocaleString('pt-BR')} ${messages === 1 ? 'mensagem' : 'mensagens'}`
  if (month.messagesTotal <= 0 || messages <= 0) return `${n} neste mês`
  const share = Math.round((messages / month.messagesTotal) * 1000) / 10
  return `${n}, ${share.toLocaleString('pt-BR')} % das do mês`
}

type TimeLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; time: TenantTime }

type DialogState = { kind: 'create' } | { kind: 'edit'; entry: TimeEntry } | { kind: 'delete'; entry: TimeEntry } | null

type TimeRow = { key: string; day: string; entry: TimeEntry | null; session: SupportSessionTime | null }

/** «Tempo lançado em {mês}»: lançamentos à mão e sessões de suporte (automático). */
function TimeSection({
  tenantId,
  clinicName,
  month,
  onSaved,
}: {
  tenantId: string
  clinicName: string
  month: string
  onSaved: (day?: string) => void
}) {
  const api = useAdminApi()
  const [load, setLoad] = useState<TimeLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [dialog, setDialog] = useState<DialogState>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoad({ phase: 'loading' })
    api
      .getTenantTime(tenantId, month, { signal: controller.signal })
      .then((time) => {
        if (!controller.signal.aborted) setLoad({ phase: 'ready', time })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, tenantId, month, attempt])

  const time = load.phase === 'ready' ? load.time : null
  const rows: TimeRow[] = time
    ? [
        ...time.entries.map((e) => ({ key: e.id, day: e.day, entry: e, session: null })),
        ...time.sessions.map((s) => ({ key: s.id, day: s.day, entry: null, session: s })),
      ].sort((a, b) => b.day.localeCompare(a.day))
    : []
  const done = (day?: string) => {
    setDialog(null)
    onSaved(day)
  }

  return (
    <section className="admin-card" aria-labelledby="adm-custos-tempo">
      <div className="admin-cost-section-head">
        <h2 id="adm-custos-tempo" className="admin-card-title">
          Tempo lançado em {monthName(month)}
        </h2>
        <button
          type="button"
          className="admin-btn admin-btn--primary"
          disabled={!time}
          onClick={() => setDialog({ kind: 'create' })}
        >
          Lançar tempo
        </button>
      </div>
      {load.phase === 'loading' ? <AdminLoading label="Carregando o tempo…" /> : null}
      {load.phase === 'error' ? (
        <AdminLoadError what="o tempo lançado" onRetry={() => setAttempt((n) => n + 1)} />
      ) : null}
      {time && rows.length === 0 ? (
        <p className="admin-muted">Nenhum tempo lançado nem sessão de suporte neste mês.</p>
      ) : null}
      {time && rows.length > 0 ? (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Dia</th>
                <th scope="col">Tipo</th>
                <th scope="col" className="admin-num">Tempo</th>
                <th scope="col">Nota</th>
                <th scope="col">Quem</th>
                <th scope="col">
                  <span className="admin-visually-hidden">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <TimeLine key={r.key} row={r} onEdit={(entry) => setDialog({ kind: 'edit', entry })} onDelete={(entry) => setDialog({ kind: 'delete', entry })} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="admin-muted">
        A sessão de suporte entra sozinha pela duração. O onboarding reparte-se pelos meses da diluição. A nota não leva
        nome nem dados de clientes da clínica.
      </p>

      {time && (dialog?.kind === 'create' || dialog?.kind === 'edit') ? (
        <LancarTempoDialog
          tenantId={tenantId}
          clinicName={clinicName}
          time={time}
          entry={dialog.kind === 'edit' ? dialog.entry : undefined}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ApagarTempoDialog tenantId={tenantId} entry={dialog.entry} onClose={() => setDialog(null)} onSaved={() => done()} />
      ) : null}
    </section>
  )
}

function TimeLine({
  row,
  onEdit,
  onDelete,
}: {
  row: TimeRow
  onEdit: (entry: TimeEntry) => void
  onDelete: (entry: TimeEntry) => void
}) {
  const { entry, session } = row
  const what = entry ? `${TIME_KIND_LABEL[entry.kind].toLowerCase()} de ${formatShortDay(entry.day)}` : ''
  return (
    <tr>
      <td className="admin-nowrap">{formatShortDay(row.day)}</td>
      <td>
        {entry ? TIME_KIND_LABEL[entry.kind] : 'Sessão de suporte'}
        {session ? <div className="admin-muted">{session.inProgress ? 'automático · em curso' : 'automático'}</div> : null}
      </td>
      <td className="admin-num admin-nowrap">{formatMinutes(entry?.minutes ?? session?.minutes ?? 0)}</td>
      <td>
        {entry ? (
          (entry.note ?? <span className="admin-muted">—</span>)
        ) : (
          <span className="admin-muted">Aprovada pela responsável</span>
        )}
      </td>
      <td>{actorLabel(entry?.actorClerkUserId ?? session?.actorClerkUserId ?? '')}</td>
      <td className="admin-nowrap">
        {entry ? (
          <>
            <button type="button" className="admin-link-btn" aria-label={`Corrigir ${what}`} onClick={() => onEdit(entry)}>
              Corrigir
            </button>{' '}
            <button type="button" className="admin-link-btn" aria-label={`Apagar ${what}`} onClick={() => onDelete(entry)}>
              Apagar
            </button>
          </>
        ) : null}
      </td>
    </tr>
  )
}

type PlanLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; plan: TenantPlan }

/** Plano da clínica (passo 5): o de hoje, uma mudança marcada para depois e «Mudar plano». */
function PlanCard({ tenantId, clinicName, onSaved }: { tenantId: string; clinicName: string; onSaved: () => void }) {
  const api = useAdminApi()
  const [load, setLoad] = useState<PlanLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoad({ phase: 'loading' })
    api
      .getTenantPlan(tenantId, { signal: controller.signal })
      .then((plan) => {
        if (!controller.signal.aborted) setLoad({ phase: 'ready', plan })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, tenantId, attempt])

  if (load.phase === 'loading') return <AdminLoading label="Carregando o plano…" />
  if (load.phase === 'error') return <AdminLoadError what="o plano" onRetry={() => setAttempt((n) => n + 1)} />
  const { plan } = load
  const current = plan.current
  const next = plan.history.filter((p) => p.validFrom > plan.today).at(-1)

  return (
    <section className="admin-card admin-cost-plan" aria-labelledby="adm-custos-plano">
      <div className="admin-cost-section-head">
        <div>
          <h2 id="adm-custos-plano" className="admin-card-title">
            Plano
          </h2>
          {current ? (
            <p>
              <strong>{planLabel(current.plan, current.cycle)}</strong>
              {current.plan === 'none' ? null : (
                <> · {current.feeBrl == null ? <MissingValue /> : `${formatBrl(current.feeBrl)} por mês`}</>
              )}
              <span className="admin-muted"> · desde {formatDay(current.validFrom)}</span>
            </p>
          ) : (
            <p className="admin-muted">Sem plano no cadastro: a clínica fica fora das mensalidades e da sobra.</p>
          )}
          {next ? (
            <p className="admin-muted">
              Muda para {planLabel(next.plan, next.cycle)} em {formatDay(next.validFrom)}.
            </p>
          ) : null}
          <TestClinicLine
            tenantId={tenantId}
            testClinic={plan.testClinic}
            onSaved={() => {
              setAttempt((n) => n + 1)
              onSaved()
            }}
          />
        </div>
        <button type="button" className="admin-btn" onClick={() => setEditing(true)}>
          {current ? 'Mudar plano' : 'Definir plano'}
        </button>
      </div>
      {editing ? (
        <MudarPlanoDialog
          tenantId={tenantId}
          clinicName={clinicName}
          plan={plan}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            onSaved()
          }}
        />
      ) : null}
    </section>
  )
}
