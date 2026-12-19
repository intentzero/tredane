import { useEffect, useState } from 'react'
import { PanelApiError, type ClinicClientFeedback, type PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { getClinicTimezone } from '../../clinicTimezone'
import { formatShortDate, relativeDayWord } from '../../format/dates'
import { midSentence } from '../../../ui/midSentence'
import { EmptyState } from '../../states/StatusScreens'
import { Banner } from '../../states/Banner'

const CHOICE_LABEL = { easy: 'Fácil', medium: 'Mais ou menos', hard: 'Difícil' } as const
const PURPOSE_LABEL = { book: 'Marcar', reschedule: 'Remarcar', cancel: 'Cancelar' } as const

/** «hoje», «ontem» ou «qua. 16/12», no fuso da clínica. */
function whenLabel(ms: number, nowMs: number): string {
  const timeZone = getClinicTimezone()
  const word = relativeDayWord(ms, timeZone, nowMs)
  return word ? midSentence(word) : formatShortDate(ms, timeZone, nowMs)
}

/** Resumo de uma linha para o índice do Assistente (DEC-252(9)). */
export function clientFeedbackSummary(v: ClinicClientFeedback): string {
  if (!v.enabled) return 'Pergunta desligada'
  if (v.total < v.minForRate) return `Ainda poucas respostas (${v.total})`
  const pct = Math.round((v.counts.easy / v.total) * 100)
  return `${pct} % acharam fácil · ${v.total} respostas em ${v.periodDays} dias`
}

export function useClientFeedback(tenantId: string, api: PanelApi, generation: number, active = true) {
  const [value, setValue] = useState<ClinicClientFeedback | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!active) return
    let cancelled = false
    void api
      .getClientFeedback(tenantId, { generation, expectGeneration: () => generation })
      .then((v) => {
        if (!cancelled) setValue(v)
      })
      .catch((err) => {
        if (cancelled || (err instanceof PanelApiError && err.message === 'stale_tenant_response')) return
        setError(friendlyError(err, 'Não foi possível carregar as avaliações.'))
      })
    return () => {
      cancelled = true
    }
  }, [tenantId, generation, api, active])
  return { value, setValue, error, setError }
}

/**
 * DEC-252 (M-107, M-108): o interruptor «Perguntar depois de marcar», os números dos últimos 30 dias
 * (percentagem só com 5 respostas ou mais) e os comentários guardados. Sem nome nem telefone.
 */
export function ClientFeedbackScreen({
  tenantId,
  api,
  generation,
  nowMs = Date.now(),
}: {
  tenantId: string
  api: PanelApi
  generation: number
  nowMs?: number
}) {
  const { value, setValue, error, setError } = useClientFeedback(tenantId, api, generation)
  const [busy, setBusy] = useState(false)

  async function toggle(enabled: boolean) {
    if (!value) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.patchClientFeedback(tenantId, { enabled }, { generation, expectGeneration: () => generation })
      setValue({ ...value, enabled: r.enabled })
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, 'Não foi possível salvar. Tente de novo.'))
    } finally {
      setBusy(false)
    }
  }

  if (!value) {
    return error ? (
      <Banner tone="error" plain>
        {error}
      </Banner>
    ) : null
  }

  const enough = value.total >= value.minForRate
  const pct = enough ? Math.round((value.counts.easy / value.total) * 100) : null

  return (
    <div className="clinic-stack">
      <section className="panel-card" aria-labelledby="client-feedback-switch-t">
        <label className="panel-switch-row">
          <span>
            <span id="client-feedback-switch-t" className="panel-switch-label">
              Perguntar depois de marcar
            </span>
            <span className="panel-muted-sm">
              Na agenda online, depois de marcar, remarcar ou cancelar. No máximo uma vez a cada 30 dias por
              cliente.
            </span>
          </span>
          <input
            type="checkbox"
            className="panel-checkbox"
            checked={value.enabled}
            disabled={busy}
            onChange={(e) => void toggle(e.target.checked)}
            aria-label="Perguntar depois de marcar"
          />
        </label>
        {error ? (
          <Banner tone="error" plain>
            {error}
          </Banner>
        ) : null}
      </section>

      <section className="panel-card" aria-labelledby="client-feedback-stats-t">
        <h2 id="client-feedback-stats-t" className="panel-title-md">
          Últimos {value.periodDays} dias · {value.total} {value.total === 1 ? 'resposta' : 'respostas'}
        </h2>
        {pct != null ? (
          <p className="cf-rate">
            <strong>{pct} %</strong> <span>acharam fácil</span>
          </p>
        ) : (
          <p className="panel-muted-sm">
            Ainda poucas respostas ({value.total}). A porcentagem aparece a partir de {value.minForRate}.
          </p>
        )}
        <dl className="cf-counts">
          {(['easy', 'medium', 'hard'] as const).map((k) => (
            <div key={k}>
              <dt>{CHOICE_LABEL[k]}</dt>
              <dd>{value.counts[k]}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="panel-card" aria-labelledby="client-feedback-comments-t">
        <h2 id="client-feedback-comments-t" className="panel-title-md">
          Comentários
        </h2>
        {value.comments.length === 0 ? (
          <EmptyState compact description="Ainda não há comentários." />
        ) : (
          <ul className="cf-comments">
            {value.comments.map((c) => (
              <li key={c.id}>
                <span className="cf-comment-meta">
                  <strong>{CHOICE_LABEL[c.choice]}</strong>
                  <span>
                    {PURPOSE_LABEL[c.purpose]}
                    {c.serviceName ? ` · ${c.serviceName}` : ''} · {whenLabel(c.commentedAt, nowMs)}
                  </span>
                </span>
                <q>{c.comment}</q>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="panel-muted-sm">
        Os comentários somem 90 dias depois; a resposta continua contando. Nome e telefone do cliente não aparecem
        aqui.
      </p>
    </div>
  )
}
