/**
 * O dia à vista (DEC-326 (2)): anel «feitos/total», frase, faixa do expediente com um ponto por
 * marcação e o «agora», e a próxima cliente. No celular é o cartão «Seu dia» (no lugar de «Hoje na
 * agenda»); no desktop entra no cartão «O dia até agora».
 */
import type { AgendaAppointmentItem } from '../../api'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { CountUp } from './homeMotion'
import { appointmentTag, formatClock } from './inicioModel'
import { daySentence, type DayProgress } from './dayProgress'

const R = 26
const C = 2 * Math.PI * R

export function DayRing({ done, total }: { done: number; total: number }) {
  const share = total > 0 ? done / total : 0
  return (
    <span className="inicio-day-ring">
      <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" className="inicio-ring">
        <circle className="inicio-ring-track" cx="32" cy="32" r={R} />
        {done > 0 ? (
          <circle
            className="inicio-ring-value"
            cx="32"
            cy="32"
            r={R}
            strokeDasharray={`${C * share} ${C}`}
            transform="rotate(-90 32 32)"
          />
        ) : null}
      </svg>
      <span className="inicio-day-ring-figure" aria-hidden="true">
        <CountUp value={done} />
        <span className="inicio-day-ring-total">/{total}</span>
      </span>
      <span className="visually-hidden">
        {done === 1 ? '1 atendimento feito' : `${done} atendimentos feitos`} de {total}
      </span>
    </span>
  )
}

/**
 * Posição na faixa: as pontas são meio-círculos de 12 px, por isso o expediente começa e acaba
 * a 12 px das bordas e um ponto às 9:00 fica inteiro dentro da faixa.
 */
function along(at: number): string {
  return `calc(12px + (100% - 24px) * ${at.toFixed(4)})`
}

export function DayTimeline({
  progress,
  timezone,
  now,
}: {
  progress: DayProgress
  timezone: string
  now: number
}) {
  const opens = formatClock(progress.opensAt, timezone)
  const closes = formatClock(progress.closesAt, timezone)
  return (
    <div className="inicio-day-line" aria-hidden="true">
      <div className="inicio-day-track">
        {progress.nowAt !== null ? (
          <span className="inicio-day-past" style={{ width: along(progress.nowAt) }} />
        ) : null}
        {progress.dots.map((d) => (
          <span key={d.id} className="inicio-day-dot" data-state={d.state} style={{ left: along(d.at) }} />
        ))}
        {progress.nowAt !== null ? (
          <span className="inicio-day-now" style={{ left: along(progress.nowAt) }} />
        ) : null}
      </div>
      <div className="inicio-day-scale">
        <span>{opens}</span>
        {progress.nowAt !== null ? <span className="inicio-day-scale-now">agora {formatClock(now, timezone)}</span> : null}
        <span>{closes}</span>
      </div>
    </div>
  )
}

function NextRow({
  a,
  tenantId,
  today,
  timezone,
  now,
}: {
  a: AgendaAppointmentItem
  tenantId: string
  today: string
  timezone: string
  now: number
}) {
  const route: PanelRoute = {
    kind: 'area',
    area: 'agenda',
    tenantId,
    section: 'compromisso',
    appointmentId: a.id,
    date: today,
  }
  const tag = appointmentTag(a, now)
  const detail = [a.serviceName, a.professionalName, a.roomResourceName].filter(Boolean).join(' · ')
  return (
    <a
      className="inicio-day-next"
      href={panelHref(route)}
      onClick={(e) => {
        e.preventDefault()
        navigatePanel(route)
      }}
    >
      <span className="inicio-agenda-time">{formatClock(a.startsAt, timezone)}</span>
      <span className="inicio-agenda-text">
        <strong>{a.contactLabel ?? 'Cliente'}</strong>
        <span>{detail}</span>
      </span>
      {tag ? <span className={`inicio-tag inicio-tag--${tag.tone}`}>{tag.label}</span> : null}
    </a>
  )
}

/** O anel, a frase e a faixa; com `showNext`, também a próxima cliente. */
export function DayStrip({
  progress,
  tenantId,
  today,
  timezone,
  now,
  showNext = true,
}: {
  progress: DayProgress
  tenantId: string
  today: string
  timezone: string
  now: number
  showNext?: boolean
}) {
  const closes = formatClock(progress.closesAt, timezone)
  return (
    <div className="inicio-day">
      <div className="inicio-day-head">
        <DayRing done={progress.done} total={progress.total} />
        <p className="inicio-day-sentence">{daySentence(progress, closes, now)}</p>
      </div>
      <DayTimeline progress={progress} timezone={timezone} now={now} />
      {showNext && progress.next ? (
        <NextRow a={progress.next} tenantId={tenantId} today={today} timezone={timezone} now={now} />
      ) : null}
    </div>
  )
}
