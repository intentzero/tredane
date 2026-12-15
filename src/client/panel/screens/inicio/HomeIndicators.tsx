/**
 * «Como vai a clínica» (DEC-286): comparências, faltas e faturamento estimado dos últimos sete
 * dias, cada um com a linha das oito semanas e a comparação com a média das quatro anteriores.
 * A ocupação e a assistente entram como cartões prontos (`lead` e `trail`).
 */
import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import type { HomeIndicators as Indicators } from '../../api'
import { formatBrl } from './inicioModel'
import { CountUp } from './homeMotion'
import {
  formatIndicatorValue,
  indicatorDelta,
  revenueIsCharged,
  seriesOf,
  shareOfRecorded,
  shortCivil,
  sparkGeometry,
  type IndicatorDelta,
  type IndicatorKey,
} from './indicatorsModel'

const TITLES: Record<IndicatorKey, string> = {
  arrived: 'Comparências',
  noShows: 'Faltas',
  revenue: 'Faturamento estimado',
}

const DETAIL_TITLES: Record<IndicatorKey, string> = {
  arrived: 'Comparências por semana',
  noShows: 'Faltas por semana',
  revenue: 'Faturamento estimado por semana',
}

function titleOf(ind: Indicators, key: IndicatorKey): string {
  return key === 'revenue' && revenueIsCharged(ind) ? 'Faturamento' : TITLES[key]
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const W = 176
  const H = 40
  const g = sparkGeometry(values, W, H)
  const last = g.points.at(-1)
  return (
    <svg className="inicio-spark" data-kind={g.kind} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {g.area ? <path className="inicio-spark-area" d={g.area} /> : null}
      {/* DEC-318: a linha desenha-se uma vez ao abrir (pathLength só fora do traço «vazio»). */}
      <path className="inicio-spark-line" d={g.line} pathLength={g.kind === 'empty' ? undefined : 1} />
      {last && g.kind !== 'empty' ? <circle className="inicio-spark-dot" cx={last.x} cy={last.y} r={4} /> : null}
    </svg>
  )
}

function DeltaChip({ delta }: { delta: IndicatorDelta }) {
  // Sem histórico não há direção a mostrar: só as palavras.
  const Icon =
    delta.direction === 'up' ? ArrowUp : delta.direction === 'down' ? ArrowDown : delta.direction === 'flat' ? Minus : null
  return (
    <span className="inicio-kpi-chip" data-tone={delta.tone} data-direction={delta.direction}>
      {Icon ? <Icon aria-hidden="true" size={14} strokeWidth={2.5} /> : null}
      {delta.label}
    </span>
  )
}

function subline(ind: Indicators, key: IndicatorKey): string {
  const w = ind.windows.at(-1)!
  if (key === 'revenue') {
    const parts = [`${formatBrl(w.signalsPaidCents ?? 0)} recebidos em sinais`]
    const charged = w.arrivedCharged ?? 0
    if (charged > 0) parts.push(charged === 1 ? '1 com valor cobrado' : `${charged} com valor cobrado`)
    const out = w.arrivedWithoutPrice ?? 0
    if (out > 0) parts.push(out === 1 ? '1 atendimento sem preço ficou de fora' : `${out} atendimentos sem preço ficaram de fora`)
    return parts.join(' · ')
  }
  const share = shareOfRecorded(w, key)
  const parts = [share === null ? 'Nenhuma presença registrada' : `${share}% das presenças registradas`]
  if (w.unrecorded > 0) parts.push(`${w.unrecorded} sem registro`)
  return parts.join(' · ')
}

export function HomeIndicators({
  indicators,
  lead,
  trail,
  noShowsList,
}: {
  /** `null` com servidor antigo: ficam só os cartões prontos. */
  indicators: Indicators | null
  lead?: ReactNode
  trail?: ReactNode
  /** DEC-326 (6)(v): «Quem faltou», por baixo do detalhe das Faltas; só monta quando ele abre. */
  noShowsList?: (startsOn: string) => ReactNode
}) {
  const [open, setOpen] = useState<IndicatorKey | null>(null)
  const panelId = useId()
  const last = indicators?.windows.at(-1)
  const keys: IndicatorKey[] = !indicators || !last
    ? []
    : last.revenueCents === null
      ? ['arrived', 'noShows']
      : ['arrived', 'noShows', 'revenue']

  return (
    <section className="inicio-kpis" aria-labelledby={`${panelId}-t`}>
      <div className="inicio-kpis-head">
        <h2 id={`${panelId}-t`} className="inicio-kpis-title">
          Como vai a clínica
        </h2>
        {keys.length > 0 ? (
          <p className="inicio-kpis-note">Últimos 7 dias, comparados com a média das 4 semanas anteriores</p>
        ) : null}
      </div>
      <div className="inicio-kpis-grid">
        {lead}
        {keys.map((key) => {
          if (!indicators) return null
          const values = seriesOf(indicators, key)
          const current = values.at(-1) ?? 0
          return (
            <button
              key={key}
              type="button"
              className="inicio-figure inicio-kpi"
              data-kpi={key}
              aria-expanded={open === key}
              aria-controls={`${panelId}-d`}
              onClick={() => setOpen(open === key ? null : key)}
            >
              <span className="inicio-figure-title">{titleOf(indicators, key)}</span>
              <CountUp
                className="panel-figure inicio-kpi-value"
                value={current}
                format={(n) => formatIndicatorValue(key, n)}
              />
              <Sparkline values={values} label={`${titleOf(indicators, key)}: tendência de 8 semanas`} />
              <span className="inicio-figure-sub">{subline(indicators, key)}</span>
              <span className="inicio-kpi-foot">
                <DeltaChip delta={indicatorDelta(indicators, key)} />
                <span className="inicio-kpi-span">8 semanas</span>
              </span>
            </button>
          )
        })}
        {trail}
      </div>
      <div id={`${panelId}-d`}>{open && indicators ? (
          <IndicatorDetail
            indicators={indicators}
            which={open}
            extra={open === 'noShows' && noShowsList ? noShowsList(indicators.windows.at(-1)!.startsOn) : null}
          />
        ) : null}</div>
    </section>
  )
}

function IndicatorDetail({
  indicators,
  which,
  extra,
}: {
  indicators: Indicators
  which: IndicatorKey
  extra?: ReactNode
}) {
  const values = seriesOf(indicators, which)
  const total = values.reduce((n, v) => n + v, 0)
  const W = 560
  const H = 120
  const g = sparkGeometry(values, W, H, 14)
  return (
    <div className="inicio-kpi-detail" role="region" aria-label={DETAIL_TITLES[which]}>
      <div className="inicio-kpi-detail-text">
        <h3 className="inicio-kpi-detail-title">{DETAIL_TITLES[which]}</h3>
        <p className="inicio-figure-sub">
          {which === 'revenue'
            ? `${formatBrl(total)} em 8 semanas: o valor cobrado, quando registrado, e senão o preço do cadastro, dos atendimentos com comparência registrada.`
            : which === 'arrived'
              ? `${total} ${total === 1 ? 'comparência registrada' : 'comparências registradas'} em 8 semanas.`
              : `${total} ${total === 1 ? 'falta registrada' : 'faltas registradas'} em 8 semanas.`}
        </p>
      </div>
      <div className="inicio-kpi-detail-plot">
        <svg className="inicio-spark inicio-spark--big" data-kind={g.kind} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {g.area ? <path className="inicio-spark-area" d={g.area} /> : null}
          <path className="inicio-spark-line" d={g.line} />
          {(g.kind === 'empty' ? [] : g.points).map((p, i) => (
            <circle key={i} className="inicio-spark-dot" cx={p.x} cy={p.y} r={4} />
          ))}
        </svg>
        <table className="inicio-kpi-table">
          <caption className="panel-sr-only">{DETAIL_TITLES[which]}, cada semana a contar do dia indicado</caption>
          <thead>
            <tr>
              {indicators.windows.map((w) => (
                <th key={w.startsOn} scope="col">
                  {shortCivil(w.startsOn)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {values.map((v, i) => (
                <td key={indicators.windows[i]!.startsOn}>{formatIndicatorValue(which, v)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {extra}
    </div>
  )
}
