import { useEffect, useMemo, useState } from 'react'
import { useAdminApi } from '../useAdminApi'
import type { AdminTenantRow, SupportPerson } from '../api'
import { AdminLoadError, AdminLoading, PageHeader, Pill } from '../AdminUi'
import {
  CHANNEL_LABEL,
  CHANNEL_TONE,
  FILTERS,
  SITUATION_LABEL,
  SITUATION_TONE,
  STATE_LABEL,
  STATE_TONE,
  foldText,
  hasHealthProblem,
  healthReasons,
  formatDate,
  formatAgo,
  formatReading,
  lastActivity,
  ownerSummary,
  ACTIVITY_SOURCE_LABEL,
  tenantDisplayState,
  type StateFilter,
} from '../format'
import { clinicaHref, navigateAdmin } from '../routes'
import { EmptyState } from '../../panel/states/StatusScreens'
import { useHealthOverview } from '../saude/useHealthOverview'
import type { ClinicHealth } from '../api'

/** «Com problemas» junta crítico e atenção das clínicas ativas (PA-02 revisto, 09/12/2026). */
type ListFilter = StateFilter | 'problems'

const LIST_FILTERS: ReadonlyArray<{ id: ListFilter; label: string }> = [
  FILTERS[0]!,
  { id: 'problems', label: 'Com problemas' },
  ...FILTERS.slice(1),
]

/** O filtro vem do endereço (`?estado=`) para os atalhos da visão geral e para partilhar a vista. */
function filterFromUrl(): ListFilter {
  const v = new URLSearchParams(window.location.search).get('estado')
  return LIST_FILTERS.some((f) => f.id === v) ? (v as ListFilter) : 'all'
}

const SEVERITY: Record<string, number> = { critical: 0, attention: 1 }

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; rows: AdminTenantRow[] }

export function ClinicasList() {
  const api = useAdminApi()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilterState] = useState<ListFilter>(filterFromUrl)
  const { load: healthLoad } = useHealthOverview()
  const health = useMemo(() => {
    const m = new Map<string, ClinicHealth>()
    if (healthLoad.phase === 'ready') for (const c of healthLoad.overview.clinics) m.set(c.tenantId, c)
    return m
  }, [healthLoad])
  const setFilter = (f: ListFilter) => {
    setFilterState(f)
    const url = f === 'all' ? '/admin/clinicas' : `/admin/clinicas?estado=${f}`
    window.history.replaceState(window.history.state, '', url)
  }

  useEffect(() => {
    const controller = new AbortController()
    setLoad({ phase: 'loading' })
    api
      .listTenants({ signal: controller.signal })
      .then((rows) => {
        if (!controller.signal.aborted) setLoad({ phase: 'ready', rows })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, attempt])

  // Nome da owner (DEC-247): pedido à parte, com o Clerk em lote. Se falhar, a lista segue sem nomes.
  const [owners, setOwners] = useState<Record<string, SupportPerson[]> | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    api
      .listTenantOwners({ signal: controller.signal })
      .then((o) => {
        if (!controller.signal.aborted) setOwners(o)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [api, attempt])

  const rows = load.phase === 'ready' ? load.rows : []
  const counts = useMemo(() => {
    const c: Record<ListFilter, number> = {
      all: rows.length,
      problems: 0,
      active: 0,
      onboarding: 0,
      suspended: 0,
      pending_deletion: 0,
    }
    for (const r of rows) {
      c[tenantDisplayState(r)] += 1
      if (hasHealthProblem(health.get(r.id))) c.problems += 1
    }
    return c
  }, [rows, health])

  const visible = useMemo(() => {
    const needle = foldText(query)
    const rank = (r: AdminTenantRow) => {
      const h = health.get(r.id)
      return hasHealthProblem(h) ? SEVERITY[h!.situation]! : 2
    }
    return rows
      .filter(
        (r) =>
          (filter === 'all' ||
            (filter === 'problems' ? hasHealthProblem(health.get(r.id)) : tenantDisplayState(r) === filter)) &&
          (!needle || foldText(r.name).includes(needle) || r.id.toLowerCase().includes(needle)),
      )
      // Quem tem problemas primeiro; depois por nome.
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'pt-BR'))
  }, [rows, filter, query, health])

  if (load.phase === 'loading') return <AdminLoading label="Carregando as clínicas…" />
  if (load.phase === 'error') {
    return <AdminLoadError what="as clínicas" onRetry={() => setAttempt((n) => n + 1)} />
  }

  return (
    <>
      <PageHeader
        title="Clínicas"
        sub={`${rows.length} ${rows.length === 1 ? 'clínica' : 'clínicas'}${counts.problems ? ` · ${counts.problems} com problemas de saúde` : ''}`}
        actions={
          <a
            className="admin-btn admin-btn--primary"
            href="/admin/clinicas/nova"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
              e.preventDefault()
              navigateAdmin('/admin/clinicas/nova')
            }}
          >
            Nova clínica
          </a>
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          title="Ainda não há clínicas"
          description="As clínicas criadas pela Platform Admin aparecem aqui."
        />
      ) : (
        <>
          <div className="admin-toolbar">
            <label className="admin-search">
              <span className="admin-visually-hidden">Buscar por nome ou id</span>
              <input
                type="search"
                placeholder="Buscar por nome ou id"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="admin-chips" role="group" aria-label="Estado">
              {LIST_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className={f.id === 'problems' ? 'admin-chip--bad' : undefined}
                >
                  {f.label} {counts[f.id]}
                </button>
              ))}
            </div>
          </div>
          {visible.length === 0 ? (
            <EmptyState
              title="Nenhuma clínica encontrada"
              description="Mude a busca ou o filtro de estado."
            />
          ) : (
            <div className="admin-card admin-card--flush">
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">Clínica</th>
                      <th scope="col">Estado</th>
                      <th scope="col">Saúde</th>
                      <th scope="col">WhatsApp</th>
                      <th scope="col">Última atividade</th>
                      <th scope="col" className="admin-num">Owners</th>
                      <th scope="col" className="admin-num">Membros</th>
                      <th scope="col">Criada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => {
                      const state = tenantDisplayState(r)
                      const href = clinicaHref(r.id)
                      const h = health.get(r.id)
                      const reason = h && hasHealthProblem(h) ? healthReasons(h)[0] : undefined
                      const last = lastActivity(r)
                      const owner = owners ? ownerSummary(owners[r.id]) : null
                      return (
                        <tr key={r.id}>
                          <th scope="row">
                            <a
                              href={href}
                              onClick={(e) => {
                                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                                e.preventDefault()
                                navigateAdmin(href)
                              }}
                            >
                              {r.name}
                            </a>
                            {owner ? <span className="admin-muted admin-block admin-owner-line">{owner}</span> : null}
                          </th>
                          <td><Pill tone={STATE_TONE[state]}>{STATE_LABEL[state]}</Pill></td>
                          <td>
                            {h ? (
                              <>
                                <Pill tone={SITUATION_TONE[h.situation]}>{SITUATION_LABEL[h.situation]}</Pill>
                                {reason ? <span className="admin-muted admin-block">{reason}</span> : null}
                              </>
                            ) : (
                              <span className="admin-muted">—</span>
                            )}
                          </td>
                          <td>
                            <Pill tone={CHANNEL_TONE[r.whatsapp.status]}>
                              {CHANNEL_LABEL[r.whatsapp.status]}
                            </Pill>
                          </td>
                          <td className="admin-nowrap">
                            {last ? (
                              <>
                                <time dateTime={new Date(last.at).toISOString()} title={formatReading(last.at)}>
                                  {formatAgo(last.at)}
                                </time>
                                <span className="admin-muted admin-block">{ACTIVITY_SOURCE_LABEL[last.source]}</span>
                              </>
                            ) : (
                              <span className="admin-muted">Sem atividade</span>
                            )}
                          </td>
                          <td className="admin-num">{r.ownerCount}</td>
                          <td className="admin-num">{r.memberCount}</td>
                          <td>{formatDate(r.createdAt)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </>
  )
}
