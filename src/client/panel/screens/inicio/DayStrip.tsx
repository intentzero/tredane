/**
 * O dia à vista (DEC-326 (2)): anel «feitos/total», frase, faixa do expediente com um ponto por
 * marcação e o «agora», e a próxima cliente. No celular é o cartão «Seu dia» (no lugar de «Hoje na
 * agenda»), com a forma do canvas «Início animado com o boneco» (DEC-331).
 */
import type { AgendaAppointmentItem } from '../../api'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { CountUp } from './homeMotion'
import { formatClock } from './inicioModel'
import { daySentence, hourLabel, type DayProgress } from './dayProgress'

const R = 28
const C = 2 * Math.PI * R

export function DayRing({ done, total }: { done: number; total: number }) {
  const share = total > 0 ? done / total : 0
  return (
    <span className="inicio-day-ring">
      <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true" className="inicio-ring">
        <circle className="inicio-ring-track" cx="34" cy="34" r={R} />
        {done > 0 ? (
          <circle
            className="inicio-ring-value"
            cx="34"
            cy="34"
            r={R}
            strokeDasharray={`${C * share} ${C}`}
            transform="rotate(-90 34 34)"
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
  // Como no canvas: «8h · 12h · agora 15:18 · 20h», por ordem da hora; o meio-dia só entra
  // quando cai dentro do expediente e longe do «agora».
  const noon = (() => {
    const [h, m] = formatClock(progress.opensAt, timezone).split(':').map(Number)
    const at = progress.opensAt + ((12 - h!) * 60 - m!) * 60_000
    const inside = h! < 11 && at < progress.closesAt - 3_600_000
    return inside && Math.abs(at - now) > 90 * 60_000 ? at : null
  })()
  const marks: Array<{ at: number; label: string; now?: boolean }> = [
    { at: progress.opensAt, label: hourLabel(formatClock(progress.opensAt, timezone)) },
    ...(noon !== null ? [{ at: noon, label: '12h' }] : []),
    ...(progress.nowAt !== null ? [{ at: now, label: `agora ${formatClock(now, timezone)}`, now: true }] : []),
    { at: progress.closesAt, label: hourLabel(formatClock(progress.closesAt, timezone)) },
  ].sort((x, y) => x.at - y.at)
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
        {marks.map((m) => (
          <span key={m.label} className={m.now ? 'inicio-day-scale-now' : undefined}>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  )
}

/** «Vem» quando a cliente confirmou a presença; «sem confirmar» quando foi perguntada e não disse. */
function presenceTag(a: AgendaAppointmentItem): { label: string; tone: 'ok' | 'wait' } | null {
  if (a.presence?.state === 'confirmed') return { label: 'Vem', tone: 'ok' }
  if (a.presence?.state === 'asked' || a.presence?.state === 'no_reply') return { label: 'sem confirmar', tone: 'wait' }
  return null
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
  const tag = presenceTag(a)
  const minutes = Math.round((a.endsAt - a.startsAt) / 60_000)
  const detail = [a.serviceName, `${minutes} min`, a.professionalName, a.roomResourceName]
    .filter(Boolean)
    .join(' · ')
  const inMin = Math.round((a.startsAt - now) / 60_000)
  return (
    <a
      className="inicio-day-next"
      href={panelHref(route)}
      onClick={(e) => {
        e.preventDefault()
        navigatePanel(route)
      }}
    >
      <span className="inicio-day-next-when">
        {inMin > 0 ? (
          <>
            <span className="inicio-day-next-em">em</span>
            <span className="inicio-day-next-min">{inMin >= 60 ? `${Math.floor(inMin / 60)}h` : `${inMin}′`}</span>
          </>
        ) : (
          <span className="inicio-day-next-em">agora</span>
        )}
      </span>
      <span className="inicio-day-next-text">
        <strong>
          {formatClock(a.startsAt, timezone)} · {a.contactLabel ?? 'Cliente'}
        </strong>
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
  free = null,
  titleId,
  showNext = true,
}: {
  progress: DayProgress
  tenantId: string
  today: string
  timezone: string
  now: number
  /** DEC-331: «2 horários livres à tarde», a verde, por baixo da frase. */
  free?: string | null
  /** O título do cartão («Seu dia») fica ao lado do anel, como no canvas. */
  titleId?: string
  showNext?: boolean
}) {
  const closes = formatClock(progress.closesAt, timezone)
  return (
    <div className="inicio-day">
      <div className="inicio-day-head">
        <DayRing done={progress.done} total={progress.total} />
        <div className="inicio-day-head-text">
          {titleId ? (
            <h2 id={titleId} className="inicio-day-title">
              Seu dia
            </h2>
          ) : null}
          <p className="inicio-day-sentence">{daySentence(progress, closes, now)}</p>
          {free ? <p className="inicio-day-free">{free}</p> : null}
        </div>
      </div>
      <DayTimeline progress={progress} timezone={timezone} now={now} />
      {showNext && progress.next ? (
        <NextRow a={progress.next} tenantId={tenantId} today={today} timezone={timezone} now={now} />
      ) : null}
    </div>
  )
}
