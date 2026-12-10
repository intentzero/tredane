import { useEffect, useState } from 'react'
import { adminErrorMessage, type AdminTenantRow, type ClientFeedbackPage, type ClientFeedbackQuery } from '../api'
import { AdminLoadError, AdminLoading, PageHeader, Pill } from '../AdminUi'
import { formatDate, formatReading } from '../format'
import { useAdminApi } from '../useAdminApi'

const PERIODS = [7, 30, 90] as const
const CHOICE_LABEL = { easy: 'Fácil', medium: 'Mais ou menos', hard: 'Difícil' } as const
const PURPOSE_LABEL = { book: 'Marcar', reschedule: 'Remarcar', cancel: 'Cancelar' } as const
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)} %` : '—')

type State = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: ClientFeedbackPage }

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="admin-card admin-stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  )
}

/**
 * PA-21 — DEC-252(11) / REQ-123: o que as clientes acharam de marcar, remarcar e cancelar na página web,
 * de todas as clínicas. Lê só a cópia central (sem nome nem telefone); abrir e exportar ficam na auditoria.
 */
export function AvaliacoesClientes() {
  const api = useAdminApi()
  const [days, setDays] = useState<7 | 30 | 90>(30)
  const [tenantId, setTenantId] = useState('')
  const [choice, setChoice] = useState<'medium' | 'hard' | undefined>(undefined)
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [clinics, setClinics] = useState<AdminTenantRow[]>([])
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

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

  // A procura espera o operador parar de escrever.
  useEffect(() => {
    const t = setTimeout(() => setSearch(q), 300)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => setPage(1), [days, tenantId, choice, search])

  const query: ClientFeedbackQuery = { days, tenantId: tenantId || undefined, choice, q: search || undefined, page }

  useEffect(() => {
    const controller = new AbortController()
    setState({ phase: 'loading' })
    api
      .getClientFeedback(query, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ phase: 'ready', data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, days, tenantId, choice, search, page, attempt])

  async function exportCsv() {
    setExporting(true)
    setExportError(null)
    try {
      const blob = await api.exportClientFeedbackCsv({ ...query, page: undefined })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `avaliacoes-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setExportError(adminErrorMessage(err))
    } finally {
      setExporting(false)
    }
  }

  const scopeLabel = tenantId ? clinics.find((c) => c.id === tenantId)?.name ?? 'uma clínica' : 'todas as clínicas'

  return (
    <>
      <PageHeader
        title="Avaliações das clientes"
        sub={`«Foi fácil?» na página web · ${scopeLabel} · os comentários somem aos 90 dias`}
        actions={
          <div className="admin-toolbar">
            <label className="admin-field admin-inline-field">
              <span className="admin-visually-hidden">Clínica</span>
              <select aria-label="Clínica" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
                <option value="">Todas as clínicas</option>
                {clinics.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="admin-seg" role="group" aria-label="Período">
              {PERIODS.map((d) => (
                <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
                  {d} dias
                </button>
              ))}
            </div>
          </div>
        }
      />

      {state.phase === 'loading' ? <AdminLoading label="Carregando as avaliações…" /> : null}
      {state.phase === 'error' ? <AdminLoadError what="as avaliações" onRetry={() => setAttempt((n) => n + 1)} /> : null}
      {state.phase === 'ready' ? <Ready data={state.data} /> : null}

      <section className="admin-card" aria-labelledby="adm-fb-comments">
        <h2 id="adm-fb-comments" className="admin-card-title">
          Comentários
        </h2>
        <div className="admin-toolbar">
          <div className="admin-seg" role="group" aria-label="Resposta">
            {(
              [
                [undefined, 'Todas', state.phase === 'ready' ? state.data.commentCounts.all : null],
                ['hard', 'Difícil', state.phase === 'ready' ? state.data.commentCounts.hard : null],
                ['medium', 'Mais ou menos', state.phase === 'ready' ? state.data.commentCounts.medium : null],
              ] as const
            ).map(([value, label, n]) => (
              <button key={label} type="button" aria-pressed={choice === value} onClick={() => setChoice(value)}>
                {label}
                {n != null ? ` (${n})` : ''}
              </button>
            ))}
          </div>
          <label className="admin-search">
            <span className="admin-visually-hidden">Procurar nos comentários</span>
            <input
              type="search"
              placeholder="Procurar nos comentários"
              value={q}
              maxLength={80}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <button type="button" className="admin-btn" disabled={exporting} onClick={() => void exportCsv()}>
            {exporting ? 'A exportar…' : 'Exportar CSV'}
          </button>
        </div>
        {exportError ? (
          <p className="admin-muted" role="alert">
            {exportError}
          </p>
        ) : null}
        {state.phase === 'ready' ? (
          <Comments data={state.data} onPage={setPage} />
        ) : null}
        <p className="admin-muted">
          Sem nome nem telefone da cliente. O texto é o que ela escreveu e pode trazer dados pessoais; abrir esta
          página fica registado na auditoria.
        </p>
      </section>
    </>
  )
}

function Ready({ data }: { data: ClientFeedbackPage }) {
  const s = data.summary
  return (
    <>
      <div className="admin-stats">
        <Stat value={String(s.total)} label={`Respostas em ${s.tenants} ${s.tenants === 1 ? 'clínica' : 'clínicas'}`} />
        <Stat value={pct(s.counts.easy, s.total)} label={`Fácil (${s.counts.easy} de ${s.total})`} />
        <Stat value={pct(s.counts.hard, s.total)} label={`Difícil (${s.counts.hard} de ${s.total})`} />
        <Stat value={String(s.withComment)} label={s.withComment === 1 ? 'Resposta com comentário' : 'Respostas com comentário'} />
        <Stat value={String(s.disabledTenants)} label="Clínicas com a pergunta desligada" />
      </div>
      <div className="admin-grid">
        <section className="admin-card" aria-labelledby="adm-fb-purpose">
          <h2 id="adm-fb-purpose" className="admin-card-title">
            Por propósito
          </h2>
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Propósito</th>
                  <th scope="col" className="admin-num">Respostas</th>
                  <th scope="col" className="admin-num">Fácil</th>
                  <th scope="col" className="admin-num">Mais ou menos</th>
                  <th scope="col" className="admin-num">Difícil</th>
                </tr>
              </thead>
              <tbody>
                {s.byPurpose.map((p) => (
                  <tr key={p.purpose}>
                    <th scope="row">{PURPOSE_LABEL[p.purpose]}</th>
                    <td className="admin-num">{p.total}</td>
                    <td className="admin-num">{pct(p.easy, p.total)}</td>
                    <td className="admin-num">{pct(p.medium, p.total)}</td>
                    <td className="admin-num">{pct(p.hard, p.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="admin-card" aria-labelledby="adm-fb-version">
          <h2 id="adm-fb-version" className="admin-card-title">
            Por versão da página
          </h2>
          {s.byVersion.length === 0 ? (
            <p className="admin-muted">Sem respostas neste período.</p>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">Versão</th>
                    <th scope="col">No ar desde</th>
                    <th scope="col" className="admin-num">Respostas</th>
                    <th scope="col" className="admin-num">Fácil</th>
                  </tr>
                </thead>
                <tbody>
                  {s.byVersion.map((v) => (
                    <tr key={v.version ?? 'sem'}>
                      <th scope="row">{v.version ?? 'sem versão'}</th>
                      <td>{v.versionAt ? formatDate(v.versionAt) : '—'}</td>
                      <td className="admin-num">{v.total}</td>
                      <td className="admin-num">{pct(v.easy, v.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="admin-muted">Uma queda depois de uma versão aponta para a mudança que a causou.</p>
        </section>
      </div>
    </>
  )
}

function Comments({ data, onPage }: { data: ClientFeedbackPage; onPage: (p: number) => void }) {
  if (data.comments.length === 0) return <p className="admin-muted">Sem comentários com estes filtros.</p>
  const from = (data.page - 1) * data.pageSize
  const shown = from + data.comments.length
  return (
    <>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Resposta</th>
              <th scope="col">Comentário</th>
              <th scope="col">Clínica</th>
              <th scope="col">Propósito · serviço</th>
              <th scope="col">Versão</th>
              <th scope="col">Quando</th>
            </tr>
          </thead>
          <tbody>
            {data.comments.map((c) => (
              <tr key={c.id}>
                <td>
                  <Pill tone={c.choice === 'hard' ? 'bad' : 'warn'}>{CHOICE_LABEL[c.choice]}</Pill>
                </td>
                <td>«{c.comment}»</td>
                <td>{c.tenantName ?? c.tenantId}</td>
                <td>
                  {PURPOSE_LABEL[c.purpose]}
                  {c.serviceName ? ` · ${c.serviceName}` : ''}
                </td>
                <td>{c.pageVersion ?? '—'}</td>
                <td>{formatReading(c.commentedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="admin-toolbar">
        <span className="admin-muted admin-toolbar-spacer">
          {from + 1}–{shown} de {data.total} · mais recentes primeiro
        </span>
        <button type="button" className="admin-btn" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
          Anterior
        </button>
        <button type="button" className="admin-btn" disabled={shown >= data.total} onClick={() => onPage(data.page + 1)}>
          Seguinte
        </button>
      </div>
    </>
  )
}
