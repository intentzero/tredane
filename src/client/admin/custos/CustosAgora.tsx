import { CircleAlert, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AiSwitchView, CfUsageMetric, CostsNow } from '../api'
import { AdminLoadError, AdminLoading, PageHeader, Pill } from '../AdminUi'
import { adminHref, clinicaHref, navigateAdmin } from '../routes'
import { useAdminApi } from '../useAdminApi'
import { Stat } from './CostParts'
import { CostDialog } from './RateDialogs'
import { COST_TIME_ZONE, formatUsd } from './costFormat'

/** Mesma forma que `EMAIL_RE` em `src/costs/alert-recipients.ts`; o servidor é quem decide. */
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/
/** Igual a `AI_SWITCH_REASON_MAX` no servidor (`src/ai/switch.ts`). */
const MAX_REASON = 200
/** O cron mede a cada 10 min; a tela relê a cada minuto enquanto está aberta. */
const REFRESH_MS = 60_000
const SPEND_WATCH_ACTOR = 'system:spend-watch'

const TIME = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: COST_TIME_ZONE })
const DAY = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const COMPACT = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
const hhmm = (ms: number) => TIME.format(new Date(ms))

const CF_LABEL: Record<CfUsageMetric, { label: string; unit: string }> = {
  workers_requests: { label: 'Pedidos aos Workers', unit: '' },
  workers_cpu_ms: { label: 'CPU dos Workers', unit: ' ms' },
  do_requests: { label: 'Pedidos aos Durable Objects', unit: '' },
  do_gb_s: { label: 'Duração dos Durable Objects', unit: ' GB-s' },
  d1_rows_read: { label: 'D1: linhas lidas', unit: '' },
  d1_rows_written: { label: 'D1: linhas escritas', unit: '' },
  do_rows_read: { label: 'Durable Objects: linhas lidas', unit: '' },
  do_rows_written: { label: 'Durable Objects: linhas escritas', unit: '' },
}
const qty = (m: CfUsageMetric, n: number) => `${COMPACT.format(n)}${CF_LABEL[m].unit}`

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: CostsNow }
/** `tenantId` nulo = plataforma. */
type Target = { tenantId: string | null; name: string; to: 'on' | 'off' }

/**
 * PA-31 — Custos agora (DEC-285, fase 3; mock aprovado por Paulo a 12/12/2026). Gasto de hoje com o
 * modelo por clínica, interruptor da plataforma e de cada clínica, uso da Cloudflare gravado pelo
 * cron e avisos de hoje. Desligar e religar pedem um motivo e ficam na auditoria.
 */
export function CustosAgora() {
  const api = useAdminApi()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [target, setTarget] = useState<Target | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoad((prev) => (prev.phase === 'ready' ? prev : { phase: 'loading' }))
    api
      .getCostsNow({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setLoad({ phase: 'ready', data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad((prev) => (prev.phase === 'ready' ? prev : { phase: 'error' }))
      })
    return () => controller.abort()
  }, [api, attempt])

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') setAttempt((n) => n + 1)
    }, REFRESH_MS)
    return () => window.clearInterval(id)
  }, [])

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
  const data = load.phase === 'ready' ? load.data : null
  const sub = data
    ? `Hoje, ${DAY.format(new Date(`${data.day}T12:00:00Z`))} · lido a cada 10 minutos · atualizado às ${hhmm(data.generatedAt)} · só quantidades, nenhuma mensagem`
    : 'Gasto de hoje com o modelo e com a Cloudflare'

  return (
    <>
      {back}
      <PageHeader title="Custos agora" sub={sub} />
      {notice ? (
        <p className="admin-muted" role="status">
          {notice}
        </p>
      ) : null}
      {load.phase === 'loading' ? <AdminLoading label="Carregando os custos de hoje…" /> : null}
      {load.phase === 'error' ? <AdminLoadError what="os custos de hoje" onRetry={() => setAttempt((n) => n + 1)} /> : null}
      {data ? <Ready data={data} onSwitch={setTarget} /> : null}
      {data ? <AlertRecipients /> : null}
      {target ? (
        <SwitchDialog
          target={target}
          appliesWithinMs={data?.appliesWithinMs ?? 30_000}
          onClose={() => setTarget(null)}
          onDone={(text) => {
            setTarget(null)
            setNotice(text)
            setAttempt((n) => n + 1)
          }}
        />
      ) : null}
    </>
  )
}

function Ready({ data, onSwitch }: { data: CostsNow; onSwitch: (t: Target) => void }) {
  const { ai, cloudflare: cf, platformSwitch } = data
  const t = ai.thresholds
  const offClinics = ai.clinics.filter((c) => c.switch.level === 'off')
  const cutByWatch = offClinics.filter((c) => c.switch.actorClerkUserId === SPEND_WATCH_ACTOR)
  const platformOn = platformSwitch.level === 'on'
  const cfRows = cf.metrics.filter((m) => m.today != null)
  // O que já foi lido conta, mesmo que o token tenha saído depois: «configurado» só diz se o cron continua a ler.
  const cfRead = cf.readAt != null

  return (
    <>
      <div className="admin-stats">
        <div className="admin-card admin-stat">
          <span>Modelo de IA na plataforma</span>
          <span>
            <Pill tone={platformOn ? 'ok' : 'bad'}>{platformOn ? 'Ligado' : `Desligado · ${switchWhen(platformSwitch)}`}</Pill>
          </span>
          <span>
            {platformOn
              ? offClinics.length === 0
                ? 'Todas as clínicas com o modelo ligado'
                : `${offClinics.length} ${offClinics.length === 1 ? 'clínica desligada' : 'clínicas desligadas'}`
              : (platformSwitch.reason ?? 'Desligado em todas as clínicas')}
          </span>
          <span>
            <button
              type="button"
              className={`admin-btn admin-btn--sm${platformOn ? ' admin-btn--danger' : ''}`}
              onClick={() => onSwitch({ tenantId: null, name: 'todas as clínicas', to: platformOn ? 'off' : 'on' })}
            >
              {platformOn ? 'Desligar em todas…' : 'Religar em todas…'}
            </button>
          </span>
        </div>
        <Stat value={formatUsd(ai.todayUsd)} label={`IA hoje, todas as clínicas · aviso da plataforma a ${formatUsd(t.platformWarnUsd)}`} />
        <Stat
          value={cfRead ? formatUsd(cf.todayOverQuotaUsd) : '—'}
          label={`Cloudflare hoje (dia UTC) acima do incluído · aviso provisório a ${formatUsd(cf.warnUsd)}`}
        />
        <Stat
          value={cfRead ? formatUsd(cf.monthToDateUsd) : '—'}
          label={`Cloudflare no mês, acima do incluído · ${Number(cf.day.slice(8))} dias · estimativa, não é a fatura`}
        />
      </div>

      {cutByWatch.map((c) => (
        <div key={c.tenantId} className="admin-note admin-note--warn" role="note">
          <TriangleAlert aria-hidden="true" size={20} strokeWidth={2} />
          <span className="admin-note-text">
            <strong>{c.name}</strong> foi desligada pelo teto às {switchWhen(c.switch)}
            {c.switch.reason ? `: ${c.switch.reason.replace(/^Teto automático: /, '')}` : ''}. As outras clínicas continuam.
            Religar só depois de ver a causa: a mesma conversa a gerar chamadas, fila a crescer ou reentregas.
          </span>
        </div>
      ))}
      {ai.unpricedModels.length > 0 ? (
        <div className="admin-note admin-note--warn" role="note">
          <CircleAlert aria-hidden="true" size={20} strokeWidth={2} />
          <span className="admin-note-text">
            Sem preço na tabela: {ai.unpricedModels.join(', ')}. O gasto em dólar fica por baixo; o limite por chamadas continua a valer.
          </span>
        </div>
      ) : null}

      <section className="admin-card" aria-labelledby="adm-agora-ia">
        <div className="admin-title-row">
          <h2 id="adm-agora-ia" className="admin-card-title">
            IA por clínica, hoje
          </h2>
          <span className="admin-toolbar-spacer" />
          <span className="admin-muted">Maior gasto primeiro</span>
        </div>
        {ai.clinics.length === 0 ? (
          <p className="admin-muted" role="status">
            Nenhuma clínica usou o modelo hoje.
          </p>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Clínica</th>
                  <th scope="col" className="admin-num">Hoje</th>
                  <th scope="col" className="admin-num">Chamadas em 10 min</th>
                  <th scope="col">Modelo</th>
                  <th scope="col">
                    <span className="admin-visually-hidden">Ação</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ai.clinics.map((c) => {
                  const on = c.switch.level === 'on'
                  const hot = c.calls10m >= t.clinicWarnCalls10m
                  return (
                    <tr key={c.tenantId}>
                      <td>
                        <a
                          href={clinicaHref(c.tenantId)}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                            e.preventDefault()
                            navigateAdmin(clinicaHref(c.tenantId))
                          }}
                        >
                          {c.name}
                        </a>
                        {c.isTest ? <div className="admin-muted">Clínica de teste</div> : null}
                      </td>
                      <td className="admin-num">{formatUsd(c.todayUsd)}</td>
                      <td className="admin-num">{hot ? <strong>{c.calls10m}</strong> : c.calls10m}</td>
                      <td>
                        {on ? (
                          <Pill tone="ok">Ligado</Pill>
                        ) : (
                          <Pill tone="bad">
                            {c.switch.actorClerkUserId === SPEND_WATCH_ACTOR ? 'Desligado pelo teto' : 'Desligado'} · {switchWhen(c.switch)}
                          </Pill>
                        )}
                      </td>
                      <td className="admin-num">
                        <button
                          type="button"
                          className={`admin-btn admin-btn--sm${on ? ' admin-btn--danger' : ''}`}
                          aria-label={`${on ? 'Desligar' : 'Religar'} o modelo em ${c.name}`}
                          onClick={() => onSwitch({ tenantId: c.tenantId, name: c.name, to: on ? 'off' : 'on' })}
                        >
                          {on ? 'Desligar…' : 'Religar…'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <span className="admin-muted">
          Aviso a {formatUsd(t.clinicWarnUsd)} no dia ou {t.clinicWarnCalls10m} chamadas em 10 min; teto a {formatUsd(t.clinicCutUsd)} ou{' '}
          {t.clinicCutCalls10m}, que desliga só essa clínica. Religar e desligar pedem um motivo e ficam na auditoria.
        </span>
      </section>

      <section className="admin-card" aria-labelledby="adm-agora-cf">
        <div className="admin-title-row">
          <h2 id="adm-agora-cf" className="admin-card-title">
            Cloudflare hoje, por contador
          </h2>
          <span className="admin-toolbar-spacer" />
          <span className="admin-muted">
            Conta inteira, staging e produção · dia UTC {utcDay(cf.day)}{cf.readAt != null ? ` · lido às ${hhmm(cf.readAt)}` : ''}
          </span>
        </div>
        {!cf.configured ? (
          <p className="admin-muted" role="status">
            A medição da Cloudflare não corre: falta o token só de leitura (CF_ANALYTICS_TOKEN) no Worker.
            {cfRows.length > 0 ? ' Os números abaixo são da última leitura e não se atualizam.' : ''} Ver o runbook de custos de emergência.
          </p>
        ) : null}
        {cfRows.length === 0 ? (
          cf.configured ? (
            <p className="admin-muted" role="status">
              Ainda não há leitura da Cloudflare hoje. O cron lê a cada 10 minutos.
            </p>
          ) : null
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Contador</th>
                  <th scope="col" className="admin-num">Hoje</th>
                  <th scope="col" className="admin-num">Quota do dia</th>
                  <th scope="col" className="admin-num">Acima do incluído</th>
                </tr>
              </thead>
              <tbody>
                {cfRows.map((m) => (
                  <tr key={m.metric}>
                    <td>{CF_LABEL[m.metric].label}</td>
                    <td className="admin-num">{qty(m.metric, m.today ?? 0)}</td>
                    <td className="admin-num">{qty(m.metric, m.dailyQuota)}</td>
                    <td className="admin-num">{m.overUsd > 0 ? formatUsd(m.overUsd) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cf.unpriced.length > 0 ? (
          <span className="admin-muted">
            Sem preço em Preços e câmbio: {cf.unpriced.map((m) => CF_LABEL[m].label).join(', ')}. O valor acima fica por baixo.
          </span>
        ) : null}
        <span className="admin-muted">
          O dia da Cloudflare é o dia UTC e começa às 21:00 em São Paulo; o gasto de IA conta o dia de São Paulo. Quota do dia = quota mensal do plano ÷ {cf.daysInMonth} dias. Preços públicos em Preços e câmbio. Passar do aviso só avisa: a
          Cloudflare não é cortada pelo Tredane.
        </span>
      </section>

      <section className="admin-card" aria-labelledby="adm-agora-avisos">
        <h2 id="adm-agora-avisos" className="admin-card-title">
          Avisos de hoje
        </h2>
        {data.alerts.length === 0 ? (
          <p className="admin-muted" role="status">
            Nenhum aviso hoje.
          </p>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Hora</th>
                  <th scope="col">Onde</th>
                  <th scope="col">O quê</th>
                  <th scope="col">E-mail</th>
                </tr>
              </thead>
              <tbody>
                {data.alerts.map((a, i) => (
                  <tr key={`${a.occurredAt}-${i}`}>
                    <td>{hhmm(a.occurredAt)}</td>
                    <td>{a.source === 'cloudflare' ? 'Cloudflare' : (a.tenantName ?? (a.tenantId ? a.tenantId : 'Plataforma'))}</td>
                    <td>
                      <Pill tone={a.level === 'cut' ? 'bad' : 'warn'}>{a.level === 'cut' ? 'Teto' : 'Aviso'}</Pill>{' '}
                      {a.reasons.join('; ')}
                      {a.cutApplied ? ' · modelo desligado' : ''}
                    </td>
                    <td>{a.emailed === 'sent' ? 'Enviado' : a.emailed === 'failed' ? 'Falhou' : 'Sem destino'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}

/**
 * Destinatários dos avisos por e-mail (DEC-285, Paulo 13/12/2026; alargada pela DEC-355 a erros do
 * Worker, vigias parados e produção fora do ar): um endereço por linha, até 10.
 * Guardar com a caixa vazia desliga os e-mails; o aviso continua na auditoria e em «Avisos de hoje».
 */
function AlertRecipients() {
  const api = useAdminApi()
  const [saved, setSaved] = useState<string[] | null>(null)
  const [max, setMax] = useState(10)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    api
      .getCostAlertRecipients({ signal: controller.signal })
      .then((r) => {
        if (controller.signal.aborted) return
        setSaved(r.emails)
        setMax(r.max)
        setText(r.emails.join('\n'))
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true)
      })
    return () => controller.abort()
  }, [api])

  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const unique = [...new Set(lines.map((l) => l.toLowerCase()))]
  const dirty = saved != null && unique.join('\n') !== saved.join('\n')
  const badLine = lines.findIndex((l) => l.length > 254 || !EMAIL_RE.test(l))
  const problem =
    badLine >= 0 ? `A linha ${badLine + 1} não parece um e-mail.` : unique.length > max ? `No máximo ${max} endereços.` : null

  const save = () => {
    setBusy(true)
    setError(null)
    setDone(null)
    api
      .setCostAlertRecipients(unique)
      .then((r) => {
        setSaved(r.emails)
        setText(r.emails.join('\n'))
        setBusy(false)
        setDone(r.emails.length === 0 ? 'E-mails desligados: nenhum destinatário.' : `Guardado: ${r.emails.length} destinatário${r.emails.length === 1 ? '' : 's'}.`)
      })
      .catch(() => {
        setBusy(false)
        setError('Não foi possível guardar. Confira os endereços, a internet e tente de novo.')
      })
  }

  return (
    <section className="admin-card" aria-labelledby="adm-agora-dest">
      <h2 id="adm-agora-dest" className="admin-card-title">
        Quem recebe os avisos por e-mail
      </h2>
      {loadFailed ? (
        <p className="admin-field-error" role="alert">
          Não foi possível ler os destinatários. Recarregue a página.
        </p>
      ) : saved == null ? (
        <AdminLoading label="Carregando os destinatários…" />
      ) : (
        <form
          className="admin-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (dirty && !busy && !problem) save()
          }}
        >
          <label className="admin-field">
            Endereços, um por linha (até {max})
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setDone(null)
              }}
              rows={4}
              disabled={busy}
              spellCheck={false}
              autoCapitalize="none"
              aria-describedby="adm-agora-dest-meta"
              aria-invalid={problem ? true : undefined}
            />
            <span id="adm-agora-dest-meta" className="admin-field-meta">
              {unique.length}/{max}
            </span>
            {problem ? (
              <span className="admin-field-error" role="alert">
                {problem}
              </span>
            ) : null}
          </label>
          <span className="admin-muted">
            Recebem os avisos de custo (gasto de IA, teto que desligou uma clínica, Cloudflare) e os de operação: erros do Worker, vigia de erros ou cron parados e produção fora do ar ou de volta. Vazio = sem e-mail; o aviso continua em «Avisos de hoje» e na auditoria. O e-mail leva só valores, nomes de clínica e textos de erro limpos, nunca mensagens.
          </span>
          {error ? (
            <span className="admin-field-error" role="alert">
              {error}
            </span>
          ) : null}
          {done ? (
            <span className="admin-muted" role="status">
              {done}
            </span>
          ) : null}
          <div className="admin-form-actions">
            <button type="submit" className="admin-btn admin-btn--primary" disabled={!dirty || busy || problem != null}>
              {busy ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

/** «2026-12-13» → «13/12». */
function utcDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`
}

function switchWhen(s: AiSwitchView): string {
  return s.updatedAt != null ? hhmm(s.updatedAt) : '—'
}

function SwitchDialog({
  target,
  appliesWithinMs,
  onClose,
  onDone,
}: {
  target: Target
  appliesWithinMs: number
  onClose: () => void
  onDone: (notice: string) => void
}) {
  const api = useAdminApi()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = reason.trim()
  const reasonError =
    trimmed.length === 0 ? 'Escreva o motivo.' : trimmed.length > MAX_REASON ? `No máximo ${MAX_REASON} caracteres.` : null
  const off = target.to === 'off'
  const platform = target.tenantId == null
  const seconds = Math.round(appliesWithinMs / 1000)

  const submit = () => {
    setTouched(true)
    if (reasonError) return
    setBusy(true)
    setError(null)
    api
      .setAiSwitch(target.tenantId, { level: target.to, reason: trimmed })
      .then(() => onDone(`Modelo ${off ? 'desligado' : 'religado'} em ${target.name}. Vale em até ${seconds} segundos.`))
      .catch(() => {
        setBusy(false)
        setError('Não foi possível guardar. Verifique a internet e tente de novo.')
      })
  }

  return (
    <CostDialog
      title={`${off ? 'Desligar' : 'Religar'} o modelo em ${target.name}`}
      sub={
        off
          ? `${platform ? 'Nenhuma clínica' : 'Esta clínica não'} chama o modelo. O cliente continua a receber o que o código responde sozinho e a frase de reserva, e a equipe recebe o alerta. Marcar na página web não muda.`
          : platform
            ? 'As clínicas voltam a chamar o modelo, menos as que estão desligadas uma a uma.'
            : 'Esta clínica volta a chamar o modelo. Se o teto automático a desligou, ele não a volta a desligar até ao fim do dia: só avisa.'
      }
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={off ? 'Desligar' : 'Religar'}
      footnote={`Fica na auditoria com o seu nome e o motivo. Vale em até ${seconds} segundos.`}
      destructive={off}
    >
      <label className="admin-field">
        Motivo (fica na auditoria)
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={MAX_REASON + 50}
          aria-invalid={touched && reasonError ? true : undefined}
          aria-describedby={touched && reasonError ? 'admin-switch-reason-error' : undefined}
          disabled={busy}
        />
        <span className="admin-field-meta">
          {trimmed.length}/{MAX_REASON}
        </span>
        {touched && reasonError ? (
          <span id="admin-switch-reason-error" className="admin-field-error" role="alert">
            {reasonError}
          </span>
        ) : null}
      </label>
    </CostDialog>
  )
}
