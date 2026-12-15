import { useState, type ReactNode } from 'react'
import { ArrowRight, Check, ChevronLeft } from 'lucide-react'
import type { BonecoGesto } from '../ui/Boneco'
import {
  askTeam,
  cancelAppointment,
  fetchReschedulePick,
  fetchRescheduleSlots,
  rescheduleSlot,
  type Catalog,
  type ClientWebAppointment,
  type Slot,
} from './api'
import { civilDayLabel } from './booking-model'
import { FeedbackCard } from './FeedbackCard'
import { ResultLayout } from './ResultLayout'
import { formatAppointmentWhen, formatDurationMinutes } from './format'
import { TimeStep } from './TimeStep'
import { CalendarButton } from './Details'
import { DirectionsLink } from './DirectionsLink'
import { civilDateOf, DateTile } from './parts'
import { formatClockTime } from './PixDeadline'

type Common = {
  appointment: ClientWebAppointment
  timezone: string
  onExit: () => void
  onSessionLost: () => void
  /** Nome, link do mapa e morada da clínica: «Como chegar», «Pôr no calendário» e o cabeçalho. */
  place?: { clinicName: string; locationUrl: string | null | undefined; address?: string | null }
}

/** C-44 a C-47: a marcação num cartão (selo do dia, hora · serviço, linha de baixo). */
function AppointmentRow({
  a,
  timezone,
  sub,
  extra,
  filled = false,
}: {
  a: Pick<ClientWebAppointment, 'startsAt' | 'serviceName'>
  timezone: string
  sub: string
  extra?: ReactNode
  filled?: boolean
}) {
  return (
    <div className={`cw-appt${filled ? ' cw-appt--filled' : ''}`}>
      <DateTile date={civilDateOf(a.startsAt, timezone)} outline={!filled} />
      <span className="cw-appt-main">
        <span className="cw-appt-title">
          {formatClockTime(a.startsAt, timezone)}
          {filled ? '' : ` · ${a.serviceName}`}
        </span>
        <span className="cw-appt-sub">{sub}</span>
        {extra}
      </span>
    </div>
  )
}

/** Visto de «Horário mudado» e «Horário cancelado». Enfeite. */
function DoneIcon() {
  return (
    <span className="cw-result-icon" aria-hidden="true">
      <Check className="cw-i" />
    </span>
  )
}

const withWho = (name: string | null | undefined) => (name ? ` · com ${name}` : '')

function StepHeader({ title, caption, onBack }: { title: string; caption: string; onBack: () => void }) {
  return (
    <header className="cw-stepbar">
      <div className="cw-step-header">
        <button type="button" className="cw-icon-btn" onClick={onBack} aria-label="Voltar">
          <ChevronLeft aria-hidden="true" className="cw-i" />
        </button>
      </div>
      <div className="cw-step-title">
        <span className="cw-clinic">{caption}</span>
        <h1 className="cw-title">{title}</h1>
      </div>
    </header>
  )
}

function ResultScreen({
  title,
  body,
  tone,
  onExit,
  children,
  gesto,
}: {
  title: string
  body: string
  tone: 'ok' | 'warn'
  onExit: () => void
  /** Gesto do boneco quando o padrão do tom não serve (p. ex. cancelar não é festa). */
  gesto?: BonecoGesto
  /** A pergunta «Foi fácil?»: chega depois e fica abaixo do botão (ver ResultLayout). */
  children?: ReactNode
}) {
  return (
    <ResultLayout tone={tone} title={title} onExit={onExit} after={children} gesto={gesto}>
      <p className="cw-body">{body}</p>
    </ResultLayout>
  )
}

/**
 * Remarcar (C-07; DEC-232, C-19): mesmo serviço e zonas, outra hora; sem sinal novo. DEC-218: reabre com a
 * profissional anterior. Num só passo: tocar numa hora marca-a, e o botão diz a hora nova por extenso.
 */
export function RescheduleFlow({ appointment, timezone, onExit, onSessionLost, catalog, place }: Common & { catalog: Catalog }) {
  const [slot, setSlot] = useState<Slot | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<'booked' | 'paused' | 'error' | null>(null)
  const [bookedProfessionalName, setBookedProfessionalName] = useState<string | null>(null)
  const [booked, setBooked] = useState<{ startsAt: number; endsAt: number } | null>(null)
  const matchedService = catalog.services.find((s) => s.id === appointment.serviceId)
  const professionals = matchedService?.professionals ?? []
  // Preferência pré-escolhida = profissional da marcação (RR-4), se ainda estiver no catálogo.
  const priorStillListed = professionals.some((p) => p.id === appointment.professionalId)
  const [preferredProfessionalId, setPreferredProfessionalId] = useState<string | null>(
    priorStillListed ? appointment.professionalId : null,
  )
  const preferredName =
    preferredProfessionalId == null
      ? null
      : professionals.find((p) => p.id === preferredProfessionalId)?.name ?? appointment.professionalName

  const currentWhen = formatAppointmentWhen(appointment.startsAt, timezone)
  /** «qua 25/11 · 14:15» → «qua 25/11, 14:15» para «Manter …». */
  const currentWhenShort = currentWhen.replace(' · ', ', ')
  const newLabel = slot ? civilDayLabel(slot.date) : null
  const newWhen = slot && newLabel ? `${newLabel.weekday} ${newLabel.dayMonth}, ${slot.time}` : null

  async function confirm() {
    if (!slot || sending) return
    setSending(true)
    const res = await rescheduleSlot({
      appointmentId: appointment.id,
      slotId: slot.id,
      professionalId: preferredProfessionalId,
    })
    if (res === 'unauthorized') return onSessionLost()
    if (res === 'error') return setOutcome('error')
    if (res.status === 'booked') {
      setBookedProfessionalName(res.appointment.professionalName ?? preferredName)
      setBooked({ startsAt: res.appointment.startsAt, endsAt: res.appointment.endsAt })
      return setOutcome('booked')
    }
    if (res.status === 'paused') return setOutcome('paused')
    if (res.status === 'slot_taken') {
      setNotice('Esse horário acabou de ser ocupado. Escolha outro.')
      setSlot(null)
      setSending(false)
      return
    }
    setOutcome('error')
  }

  if (outcome === 'booked') {
    // C-44: o horário novo num cartão, com o de antes por baixo.
    const moved = { ...appointment, ...(booked ?? {}), professionalName: bookedProfessionalName ?? appointment.professionalName }
    return (
      <ResultLayout
        card
        tone="ok"
        icon={<DoneIcon />}
        title="Horário mudado"
        onExit={onExit}
        exitLabel="Ver minha agenda"
        after={<FeedbackCard purpose="reschedule" appointmentId={appointment.id} serviceId={appointment.serviceId} />}
      >
        <p className="cw-body cw-muted">Enviamos a confirmação no WhatsApp.</p>
        <AppointmentRow
          filled
          a={moved}
          timezone={timezone}
          sub={`${appointment.serviceName}${withWho(moved.professionalName)}`}
          extra={<span className="cw-appt-sub">antes: {currentWhenShort}</span>}
        />
        {place && (
          <div className="cw-card-links cw-card-links--pair">
            <DirectionsLink url={place.locationUrl} />
            <CalendarButton appointment={moved} clinicName={place.clinicName} locationUrl={place.locationUrl} address={place.address ?? null} />
          </div>
        )}
      </ResultLayout>
    )
  }
  if (outcome === 'paused') {
    return <ResultScreen tone="warn" gesto="acolher" title="A equipe atende por aqui" body="Neste momento a remarcação automática está em pausa. Fale com a equipe no WhatsApp." onExit={onExit} />
  }
  if (outcome === 'error') {
    return <ResultScreen tone="warn" title="Não foi possível remarcar" body="Nada foi alterado. Tente outra vez ou fale com a equipe no WhatsApp." onExit={onExit} />
  }

  return (
    <>
      <StepHeader
        title="Mudar para quando?"
        caption={`${appointment.serviceName} · ${formatDurationMinutes(appointment.startsAt, appointment.endsAt)}${withWho(appointment.professionalName)}`}
        onBack={onExit}
      />
      <TimeStep
        catalog={catalog}
        subtitle=""
        confirmHint={`Mesmo serviço, sem custo para mudar${appointment.hasPaidSignal ? '; o sinal continua valendo' : ''}.${preferredName ? ` Continua com ${preferredName}.` : ''}`}
        selectedSlotId={slot?.id ?? null}
        lead={
          <>
            <section className="cw-fromto cw-margin cw-rise" aria-label="Hora atual e nova">
              <div className="cw-fromto-col">
                <span className="cw-caption">Atual</span>
                <span className="cw-fromto-old">{currentWhen}</span>
              </div>
              <ArrowRight aria-hidden="true" className="cw-i cw-fromto-arrow" />
              <div className="cw-fromto-col">
                <span className="cw-caption cw-fromto-new-label">Nova</span>
                <span className="cw-fromto-new" aria-live="polite">{newWhen ?? 'Escolha abaixo'}</span>
              </div>
            </section>
          </>
        }
        depsKey={`resched:${appointment.id}:${preferredProfessionalId ?? 'any'}`}
        pick={(q) =>
          fetchReschedulePick({
            appointmentId: appointment.id,
            ...q,
            professionalId: preferredProfessionalId,
          })
        }
        loadDays={(from, to) =>
          fetchRescheduleSlots({
            appointmentId: appointment.id,
            from,
            to,
            daysOnly: true,
            professionalId: preferredProfessionalId,
          })
        }
        notice={notice}
        onSessionLost={onSessionLost}
        professionals={professionals}
        preferredProfessionalId={preferredProfessionalId}
        onPreferredProfessionalChange={(id) => {
          setPreferredProfessionalId(id)
          setSlot(null)
          setNotice(null)
        }}
        onPick={(s) => {
          if (sending) return
          setNotice(null)
          setSlot(s)
        }}
      />
      <footer className="cw-bar cw-bar-col">
        {slot && newWhen && (
          <button type="button" className="cw-btn cw-btn-primary" disabled={sending} onClick={() => void confirm()}>
            {sending ? 'A remarcar…' : `Remarcar para ${newWhen}`}
          </button>
        )}
        <button type="button" className="cw-btn cw-btn-text" disabled={sending} onClick={onExit}>
          Manter {currentWhenShort}
        </button>
      </footer>
    </>
  )
}

/**
 * Cancelar (C-08): sem sinal cancela. Com sinal pago pede à equipe (DEC-232, C-20): oferece primeiro remarcar,
 * que mantém o sinal, e explica o que acontece; nunca afirma perda nem devolução do sinal.
 */
export function CancelFlow({
  appointment,
  timezone,
  onExit,
  onSessionLost,
  onReschedule,
  onBookAnother,
  place,
}: Common & { onReschedule?: () => void; onBookAnother?: () => void }) {
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<'cancelled' | 'asked' | 'after_hours' | 'not_found' | 'error' | null>(null)
  const duration = formatDurationMinutes(appointment.startsAt, appointment.endsAt)

  async function cancel() {
    if (sending) return
    setSending(true)
    const res = await cancelAppointment({ appointmentId: appointment.id })
    if (res === 'unauthorized') return onSessionLost()
    if (res === 'error') return setOutcome('error')
    if (res.status === 'cancelled') return setOutcome('cancelled')
    if (res.status === 'not_found') return setOutcome('not_found')
    // Chegou-se aqui com sinal pago: passa a pedir à equipe.
    setSending(false)
    setOutcome(null)
  }

  async function ask() {
    if (sending) return
    setSending(true)
    // DEC-323 (2)/(3): o pedido leva a marcação; fica guardado e aparece no Início e no painel.
    const res = await askTeam(appointment.id)
    if (res === 'unauthorized') return onSessionLost()
    setOutcome(res === 'asked' ? 'asked' : res === 'after_hours' ? 'after_hours' : 'error')
  }

  if (outcome === 'cancelled') {
    // C-47: o que foi cancelado num cartão; marcar outro é o passo seguinte.
    return (
      <ResultLayout
        card
        tone="ok"
        icon={<DoneIcon />}
        title="Horário cancelado"
        onExit={onExit}
        after={<FeedbackCard purpose="cancel" appointmentId={appointment.id} serviceId={appointment.serviceId} />}
        bar={
          <>
            {onBookAnother && (
              <button type="button" className="cw-btn cw-btn-primary" onClick={onBookAnother}>
                Agendar outro horário
              </button>
            )}
            <button type="button" className={`cw-btn ${onBookAnother ? 'cw-btn-text' : 'cw-btn-secondary'}`} onClick={onExit}>
              Ver minha agenda
            </button>
          </>
        }
      >
        <p className="cw-body cw-muted">Enviamos a confirmação no WhatsApp. Quando quiser, é só marcar de novo.</p>
        <AppointmentRow a={appointment} timezone={timezone} sub={appointment.professionalName ? `com ${appointment.professionalName}` : duration} />
      </ResultLayout>
    )
  }
  if (outcome === 'asked' || outcome === 'after_hours') {
    // DEC-323 (2), C-53: fim do pedido de cancelamento; a marcação continua até a equipe cancelar.
    return (
      <ResultLayout card tone="ok" title="Pedido enviado" onExit={onExit} exitLabel="Ver minha agenda">
        <p className="cw-body cw-muted">
          {outcome === 'after_hours'
            ? 'A equipe está fora do horário. Quando voltar, responde no WhatsApp e diz o que acontece com o sinal.'
            : 'A equipe responde no WhatsApp e diz o que acontece com o sinal, pela política da clínica.'}
        </p>
        <AppointmentRow a={appointment} timezone={timezone} sub={`${duration}${withWho(appointment.professionalName)}`} />
        <ol className="cw-track cw-track--plain" aria-label="Andamento">
          <li className="is-done"><strong>Pedido de cancelamento enviado</strong></li>
          <li className="is-now is-wait"><strong>A equipe responde no WhatsApp</strong></li>
          <li><strong>Horário cancelado</strong></li>
        </ol>
        <p className="cw-appt-sub">Até lá, a marcação continua.</p>
      </ResultLayout>
    )
  }
  if (outcome === 'not_found') {
    return <ResultScreen tone="warn" title="Esta marcação já não existe" body="Ela pode já ter sido cancelada ou realizada." onExit={onExit} />
  }
  if (outcome === 'error') {
    return <ResultScreen tone="warn" title="Não foi possível concluir" body="Nada foi alterado. Tente outra vez ou fale com a equipe no WhatsApp." onExit={onExit} />
  }

  const paid = appointment.hasPaidSignal
  const offer = onReschedule && (
    <section className="cw-offer" aria-labelledby="cw-offer-title">
      <h2 id="cw-offer-title" className="cw-offer-title">Prefere mudar o dia?</h2>
      <p className="cw-offer-body">
        {paid ? 'Remarcar é na hora, aqui mesmo, e o sinal continua valendo.' : 'Dá para escolher outra hora aqui mesmo, sem custo.'}
      </p>
      <button type="button" className="cw-btn cw-btn-primary" disabled={sending} onClick={onReschedule}>
        Remarcar em vez de cancelar
      </button>
    </section>
  )
  return (
    <>
      <StepHeader title={paid ? 'Pedir cancelamento' : 'Cancelar este horário?'} caption={place?.clinicName ?? 'Cancelar'} onBack={onExit} />
      <main className="cw-main">
        <AppointmentRow
          a={appointment}
          timezone={timezone}
          sub={`${appointment.zoneNames.length > 0 ? `${appointment.zoneNames.join(', ')} · ` : ''}${duration}${paid ? '' : withWho(appointment.professionalName)}`}
          extra={paid ? <span className="cw-appt-paid">Sinal pago</span> : undefined}
        />
        {paid ? (
          <>
            {offer}
            <section className="cw-steps-card" aria-labelledby="cw-steps-title">
              <h2 id="cw-steps-title" className="cw-card-title">Como funciona com sinal pago</h2>
              <ol className="cw-steps-list">
                <li><strong>Você pede aqui</strong><span>A equipe recebe o pedido na hora.</span></li>
                <li><strong>A equipe responde no WhatsApp</strong><span>Ela diz o que acontece com o sinal, pela política da clínica.</span></li>
                <li><strong>Até lá, a marcação continua</strong><span>O horário só é liberado quando a equipe cancelar.</span></li>
              </ol>
            </section>
          </>
        ) : (
          <>
            <section className="cw-checks-card" aria-labelledby="cw-checks-title">
              <h2 id="cw-checks-title" className="cw-card-title">O que acontece</h2>
              <ul className="cw-checks">
                <li><Check aria-hidden="true" className="cw-i cw-i-sm" />Não tem custo: este horário não tem sinal.</li>
                <li><Check aria-hidden="true" className="cw-i cw-i-sm" />O horário fica livre para outra pessoa.</li>
                <li><Check aria-hidden="true" className="cw-i cw-i-sm" />Você recebe a confirmação no WhatsApp.</li>
              </ul>
            </section>
            {offer}
          </>
        )}
      </main>
      <footer className="cw-bar cw-bar-col">
        {paid ? (
          <button type="button" className="cw-btn cw-btn-secondary" disabled={sending} onClick={() => void ask()}>
            {sending ? 'A enviar…' : 'Pedir cancelamento à equipe'}
          </button>
        ) : (
          <button type="button" className="cw-btn cw-btn-secondary cw-btn-warn" disabled={sending} onClick={() => void cancel()}>
            {sending ? 'A cancelar…' : 'Cancelar horário'}
          </button>
        )}
        <button type="button" className="cw-btn cw-btn-text" disabled={sending} onClick={onExit}>
          {paid ? 'Manter marcação' : 'Manter horário'}
        </button>
      </footer>
    </>
  )
}
