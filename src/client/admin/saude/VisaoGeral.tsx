import { AlertTriangle, CheckCircle2, CircleAlert, Clock, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { AdminTenantRow, AuditEvent, QualityMetrics } from '../api'
import { AdminLoadError, AdminLoading, PageHeader, Pill } from '../AdminUi'
import {
  ACTION_KIND_LABEL,
  AUDIT_OUTCOME,
  STATE_LABEL,
  auditActionLabel,
  auditPerson,
  buildActionQueue,
  formatRate,
  formatReading,
  tenantDisplayState,
  type ActionItem,
  type ActionKind,
  type TenantDisplayState,
} from '../format'
import { clinicaHref, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import { SupportActions } from '../suporte/SupportActions'
import { useSupport } from '../suporte/useSupport'
import { summaryIsStale, useHealthOverview } from './useHealthOverview'

const go = (href: string) => (e: React.MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  navigateAdmin(href)
}

const ICON: Record<ActionItem['tone'], LucideIcon> = {
  bad: CircleAlert,
  ok: CheckCircle2,
  info: Clock,
  warn: AlertTriangle,
}

const STATES: readonly TenantDisplayState[] = ['active', 'onboarding', 'suspended', 'pending_deletion']

type QueueFilter = 'all' | ActionKind

const QUALITY_HOURS = 168

/** Três números da Qualidade IA na visão geral; o detalhe fica na tela própria. */
function QualityCard({ quality }: { quality: QualityMetrics | 'error' | null }) {
  return (
    <section className="admin-card" aria-labelledby="adm-quality">
      <h2 id="adm-quality" className="admin-card-title">Qualidade IA</h2>
      <span className="admin-muted">Últimos 7 dias · todas as clínicas</span>
      {quality === null ? (
        <p className="admin-muted">Carregando…</p>
      ) : quality === 'error' ? (
        <p className="admin-muted">Não foi possível carregar as métricas.</p>
      ) : (
        <dl className="admin-quality-mini">
          <div>
            <dt>Conversas de marcação</dt>
            <dd>{quality.attendantCalls.episodesTotal}</dd>
          </div>
          <div>
            <dt>Chegaram a horário confirmado</dt>
            <dd>{formatRate(quality.bookingRate.rate)}</dd>
          </div>
          <div>
            <dt>Pediram a equipe</dt>
            <dd>{formatRate(quality.attendantCalls.rate)}</dd>
          </div>
          <div>
            <dt>Falsas confirmações</dt>
            <dd className={quality.falseConfirmations.count > 0 ? 'admin-quality-bad' : undefined}>
              {quality.falseConfirmations.count}
            </dd>
          </div>
        </dl>
      )}
      <a className="admin-card-link" href="/admin/qualidade-ia" onClick={go('/admin/qualidade-ia')}>
        Abrir Qualidade IA
      </a>
    </section>
  )
}

/** Ação principal de cada item: um só botão, que leva ao sítio onde o problema se resolve. */
function ItemAction({ item, onChanged }: { item: ActionItem; onChanged: (message: string) => void }) {
  if (item.support && (item.support.state === 'approved' || item.support.state === 'active')) {
    return <SupportActions item={item.support} onChanged={onChanged} />
  }
  const [href, label] =
    item.kind === 'health'
      ? [clinicaHref(item.tenantId, 'saude'), 'Ver saúde']
      : item.kind === 'support'
        ? ['/admin/suporte', 'Abrir suporte']
        : [clinicaHref(item.tenantId), 'Abrir clínica']
  const cls = item.tone === 'bad' ? 'admin-btn admin-btn--sm admin-btn--danger-fill' : 'admin-btn admin-btn--sm'
  return (
    <a className={cls} href={href} onClick={go(href)} aria-label={`${label} · ${item.tenantName}`}>
      {label}
    </a>
  )
}

/** PA-01 — fila «Precisa de ação», clínicas por estado e atividade recente (revisto 09/12/2026). */
export function VisaoGeral() {
  const api = useAdminApi()
  const { load, reload } = useHealthOverview()
  const { load: support, reload: reloadSupport } = useSupport()
  const [rows, setRows] = useState<AdminTenantRow[] | null>(null)
  const [rowsError, setRowsError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [activity, setActivity] = useState<AuditEvent[] | 'error' | null>(null)
  const [filter, setFilter] = useState<QueueFilter>('all')
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setRowsError(false)
    api
      .listTenants({ signal: controller.signal })
      .then((r) => {
        if (!controller.signal.aborted) setRows(r)
      })
      .catch(() => {
        if (!controller.signal.aborted) setRowsError(true)
      })
    return () => controller.abort()
  }, [api, attempt])

  // Atividade recente da plataforma (#832): últimos eventos de auditoria de todas as clínicas.
  useEffect(() => {
    const controller = new AbortController()
    api
      .listAudit(null, { limit: 5 }, { signal: controller.signal })
      .then((page) => {
        if (!controller.signal.aborted) setActivity(page.events)
      })
      .catch(() => {
        if (!controller.signal.aborted) setActivity('error')
      })
    return () => controller.abort()
  }, [api, attempt])

  // Cartão Qualidade IA (DEC-247): os mesmos números da tela Qualidade IA, 7 dias, lidos do D1
  // (`conversation_quality_episodes`), sem fan-out aos DOs.
  const [quality, setQuality] = useState<QualityMetrics | 'error' | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    api
      .getQualityMetrics({ sinceHours: QUALITY_HOURS }, { signal: controller.signal })
      .then((m) => {
        if (!controller.signal.aborted) setQuality(m)
      })
      .catch(() => {
        if (!controller.signal.aborted) setQuality('error')
      })
    return () => controller.abort()
  }, [api, attempt])

  const queue = useMemo(
    () =>
      load.phase === 'ready' && rows
        ? buildActionQueue(load.overview.clinics, support.phase === 'ready' ? support.items : [], rows)
        : [],
    [load, rows, support],
  )

  if (rowsError || load.phase === 'error') {
    return (
      <AdminLoadError
        what="a visão geral"
        onRetry={() => {
          reload()
          setAttempt((n) => n + 1)
        }}
      />
    )
  }
  if (load.phase === 'loading' || rows === null) return <AdminLoading label="Carregando a visão geral…" />

  const { overview } = load
  const counts = Object.fromEntries(STATES.map((s) => [s, rows.filter((r) => tenantDisplayState(r) === s).length])) as Record<
    TenantDisplayState,
    number
  >
  const kinds: ActionKind[] = ['health', 'support', 'setup']
  const visible = filter === 'all' ? queue : queue.filter((i) => i.kind === filter)
  const reading = overview.summaryAt ? `resumo de saúde das ${formatReading(overview.summaryAt)}` : 'ainda sem leituras de saúde'
  const sub = `${queue.length === 0 ? 'Nada pede ação' : queue.length === 1 ? '1 coisa pede ação' : `${queue.length} coisas pedem ação`} · ${reading}`

  return (
    <>
      <PageHeader
        title="Visão geral"
        sub={sub}
        actions={
          <button
            type="button"
            className="admin-btn"
            onClick={() => {
              reload()
              reloadSupport()
              setAttempt((n) => n + 1)
            }}
          >
            Recarregar
          </button>
        }
      />
      {summaryIsStale(overview) ? (
        <div className="admin-note admin-note--warn" role="status">
          <span>O resumo de saúde está desatualizado: a leitura periódica pode estar parada.</span>
        </div>
      ) : null}
      <div className="admin-overview">
        <section className="admin-card admin-card--flush admin-queue" aria-labelledby="adm-queue">
          <div className="admin-queue-head">
            <h2 id="adm-queue" className="admin-card-title">Precisa de ação</h2>
            <div className="admin-chips" role="group" aria-label="Filtrar a fila">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                Tudo {queue.length}
              </button>
              {kinds.map((k) => (
                <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {ACTION_KIND_LABEL[k]} {queue.filter((i) => i.kind === k).length}
                </button>
              ))}
            </div>
          </div>
          {support.phase === 'error' ? (
            <p className="admin-queue-note admin-muted">Não foi possível carregar o suporte: a fila mostra só a saúde e a configuração.</p>
          ) : null}
          {visible.length === 0 ? (
            <p className="admin-queue-note admin-muted">
              {queue.length === 0
                ? 'Nada pede ação agora: nenhuma clínica ativa com sinais de problema, sem suporte em aberto, todas com owner e com WhatsApp ligado.'
                : 'Nada deste tipo pede ação agora.'}
            </p>
          ) : (
            <ul className="admin-queue-list">
              {visible.map((item) => {
                const Icon = ICON[item.tone]
                const href = clinicaHref(item.tenantId)
                return (
                  <li key={item.key} className={`admin-queue-item admin-queue-item--${item.tone}`}>
                    <span className="admin-queue-icon" aria-hidden="true">
                      <Icon size={20} strokeWidth={2} />
                    </span>
                    <div className="admin-queue-text">
                      <strong>
                        <a href={href} onClick={go(href)}>{item.tenantName}</a> · {item.title}
                      </strong>
                      {item.detail ? <span className="admin-muted">{item.detail}</span> : null}
                    </div>
                    <ItemAction
                      item={item}
                      onChanged={(message) => {
                        setNotice(message)
                        reloadSupport()
                      }}
                    />
                  </li>
                )
              })}
            </ul>
          )}
          {notice ? <p className="admin-queue-note admin-muted" role="status">{notice}</p> : null}
          <a className="admin-queue-foot" href="/admin/saude" onClick={go('/admin/saude')}>
            Ver a saúde de todas as clínicas
          </a>
        </section>

        <div className="admin-overview-side">
          <section className="admin-card" aria-labelledby="adm-states">
            <h2 id="adm-states" className="admin-card-title">Clínicas</h2>
            <span className="admin-muted">{rows.length} no total · escolha um estado para filtrar</span>
            {rows.length > 0 ? (
              <div className="admin-state-bar" aria-hidden="true">
                {STATES.filter((s) => counts[s] > 0).map((s) => (
                  <i key={s} className={`admin-state-dot--${s}`} style={{ flexGrow: counts[s] }} />
                ))}
              </div>
            ) : null}
            <ul className="admin-state-list">
              {STATES.map((s) => {
                const href = `/admin/clinicas?estado=${s}`
                return (
                  <li key={s}>
                    <a href={href} onClick={go(href)}>
                      <i className={`admin-state-dot--${s}`} aria-hidden="true" />
                      <span>{STATE_LABEL[s]}</span>
                      <b>{counts[s]}</b>
                    </a>
                  </li>
                )
              })}
            </ul>
          </section>
          <QualityCard quality={quality} />
        </div>
      </div>

      <section className="admin-card" aria-labelledby="adm-act">
        <h2 id="adm-act" className="admin-card-title">Atividade recente</h2>
        {activity === null ? (
          <p className="admin-muted">Carregando…</p>
        ) : activity === 'error' ? (
          <p className="admin-muted">Não foi possível carregar a atividade.</p>
        ) : activity.length === 0 ? (
          <p className="admin-muted">Ainda não há atividade registrada.</p>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Quando</th>
                  <th scope="col">Clínica</th>
                  <th scope="col">Ator</th>
                  <th scope="col">Ação</th>
                  <th scope="col">Resultado</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((e) => {
                  const outcome = AUDIT_OUTCOME[e.outcome] ?? { label: e.outcome, tone: 'neutral' as const }
                  const href = e.tenantId ? clinicaHref(e.tenantId) : null
                  return (
                    <tr key={e.id}>
                      <td className="admin-nowrap">{formatReading(e.occurredAt)}</td>
                      <td>{href ? <a href={href} onClick={go(href)}>{e.tenantName ?? e.tenantId}</a> : '—'}</td>
                      <td>{auditPerson(e.actor)}</td>
                      <td>{auditActionLabel(e.action)}</td>
                      <td><Pill tone={outcome.tone}>{outcome.label}</Pill></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
