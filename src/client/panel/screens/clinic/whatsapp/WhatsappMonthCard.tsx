/**
 * DEC-332 — cartão «Mensagens em <mês>» na tela do WhatsApp conectado (M-126 a M-128).
 * Só a responsável o vê; a rota recusa os outros papéis. Contagem do Tredane, lida ao abrir a
 * tela; sem valor em reais. O estado «sem cartão» (M-129) entra com o erro 131042 (DEC-332 (viii)).
 */
import { ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { PanelApi, WhatsappMonthUsage } from '../../../api'
import {
  formatCount,
  monthUsageView,
  repliesWord,
  templatesLabel,
  type MonthUsageView,
} from './monthUsageModel'

/** Onde a clínica vê o gasto e o cartão na Meta. */
export const WHATSAPP_MANAGER_URL = 'https://business.facebook.com/wa/manage/'

export function WhatsappMonthCard({
  api,
  tenantId,
  generation,
}: {
  api: PanelApi | null
  tenantId: string
  generation: number
}) {
  const [usage, setUsage] = useState<WhatsappMonthUsage | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!api) return
    let live = true
    setFailed(false)
    api
      .getWhatsappMonthUsage(tenantId, { generation, expectGeneration: () => generation })
      .then((u) => {
        if (live) setUsage(u)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [api, tenantId, generation])

  if (failed && !usage) {
    return (
      <p className="clinic-footnote" role="status">
        Não foi possível carregar as mensagens do mês.
      </p>
    )
  }
  if (!usage) return null
  return <WhatsappMonthCardView view={monthUsageView(usage)} />
}

export function WhatsappMonthCardView({ view }: { view: MonthUsageView }) {
  const v = view
  const blocked = v.state === 'blocked'
  const numberLabel =
    v.above > 0
      ? `${repliesWord(v.replies)} · ${formatCount(v.above)} acima das ${formatCount(v.free)}`
      : blocked && v.remaining === 0
        ? 'respostas sem custo usadas'
        : `${repliesWord(v.replies)} de ${formatCount(v.free)} sem custo`
  const barLabel =
    v.state === 'over'
      ? `${formatCount(v.replies)} respostas, ${formatCount(v.above)} acima das ${formatCount(v.free)}`
      : `${formatCount(v.replies)} de ${formatCount(v.free)}`
  return (
    <section
      aria-labelledby="wa-month"
      className="panel-card clinic-card whatsapp-month-card"
      data-state={v.state}
    >
      <div className="whatsapp-month-head">
        <h2 id="wa-month" className="panel-title-md">
          Mensagens em {v.monthName}
        </h2>
        <span className="whatsapp-month-asof">até hoje</span>
      </div>
      <p className="whatsapp-month-figure">
        <span className="whatsapp-month-number">{formatCount(v.replies)}</span>{' '}
        <span className="whatsapp-month-number-label">{numberLabel}</span>
      </p>
      <div className="whatsapp-month-bar" role="img" aria-label={barLabel}>
        <span className="whatsapp-month-bar-fill" style={{ width: `${v.freePct}%` }} />
      </div>
      {v.state === 'near' ? (
        <p className="whatsapp-month-band" role="status">
          Faltam {formatCount(v.remaining)} {repliesWord(v.remaining)} sem custo este mês. Depois, a Meta
          cobra cada resposta no cartão da clínica.
        </p>
      ) : null}
      {blocked ? (
        <div className="whatsapp-month-band whatsapp-month-band--blocked" role="status">
          <strong>As respostas pararam de chegar às clientes</strong>
          <span>
            A conta da clínica na Meta não tem cartão. Depois das {formatCount(v.free)}, a Meta não
            entrega as respostas deste mês.
            {v.undelivered > 0
              ? ` ${formatCount(v.undelivered)} ${v.undelivered === 1 ? 'resposta não chegou' : 'respostas não chegaram'}; nas Conversas ${v.undelivered === 1 ? 'aparece' : 'aparecem'} como «Não enviada».`
              : null}
          </span>
        </div>
      ) : null}
      {blocked ? (
        <a
          className="panel-btn-primary whatsapp-month-card-cta"
          href={WHATSAPP_MANAGER_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Cadastrar cartão no WhatsApp Manager
          <span className="visually-hidden"> (abre em outra janela)</span>
        </a>
      ) : null}
      {v.state === 'over' ? (
        <p className="whatsapp-month-band" role="status">
          As {formatCount(v.above)} {repliesWord(v.above)} acima das {formatCount(v.free)}{' '}
          {v.above === 1 ? 'é cobrada' : 'são cobradas'} pela Meta no cartão da clínica. O valor está no
          WhatsApp Manager.
        </p>
      ) : null}
      <p className="whatsapp-month-note">
        {v.state === 'calm'
          ? `As primeiras ${formatCount(v.free)} respostas do mês não são cobradas pela Meta. Volta a zero em ${v.resetsOn}.`
          : blocked
            ? `Com o cartão, a entrega volta logo e cada resposta acima das ${formatCount(v.free)} passa a ser cobrada. Volta a zero em ${v.resetsOn}.`
            : `Volta a zero em ${v.resetsOn}.`}
      </p>
      <hr className="whatsapp-month-rule" />
      <div className="whatsapp-month-templates">
        <strong>{templatesLabel(v.templates)}</strong>
        <span>
          {blocked
            ? 'Confirmação de presença e avisos de horário. Sem cartão, também não são entregues.'
            : 'Confirmação de presença e avisos de horário. A Meta cobra cada um.'}
        </span>
      </div>
      {blocked ? null : (
      <a
        className="panel-btn-secondary whatsapp-month-manager"
        href={WHATSAPP_MANAGER_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        Ver gastos no WhatsApp Manager
        <ArrowUpRight aria-hidden size={16} strokeWidth={2} />
        <span className="visually-hidden"> (abre em outra janela)</span>
      </a>
      )}
      <p className="whatsapp-month-source">
        Contagem do Tredane. O valor cobrado e o cartão ficam na conta da clínica na Meta.
      </p>
    </section>
  )
}
