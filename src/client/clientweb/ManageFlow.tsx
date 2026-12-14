import { useState, type ReactNode } from 'react'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import { Boneco, type BonecoGesto } from '../ui/Boneco'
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

type Common = {
  appointment: ClientWebAppointment
  timezone: string
  onExit: () => void
  onSessionLost: () => void
}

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
export function RescheduleFlow({ appointment, timezone, onExit, onSessionLost, catalog }: Common & { catalog: Catalog }) {
  const [slot, setSlot] = useState<Slot | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<'booked' | 'paused' | 'error' | null>(null)
  const [bookedProfessionalName, setBookedProfessionalName] = useState<string | null>(null)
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
    const l = slot ? civilDayLabel(slot.date) : null
    const withWho = bookedProfessionalName ? ` com ${bookedProfessionalName}` : ''
    return (
      <ResultScreen
        tone="ok"
        title="Marcação remarcada"
        body={`${l && slot ? `${l.weekday} ${l.dayMonth}, ${slot.time}${withWho}. ` : ''}Enviamos um recibo no seu WhatsApp. Se não foi você quem remarcou, toque em «Falar com a equipe» na mensagem.`}
        onExit={onExit}
      >
        <FeedbackCard purpose="reschedule" appointmentId={appointment.id} serviceId={appointment.serviceId} />
      </ResultScreen>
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
      <StepHeader title="Nova data e hora" caption="Remarcar" onBack={onExit} />
      <TimeStep
        catalog={catalog}
        subtitle={`${appointment.serviceName} · ${formatDurationMinutes(appointment.startsAt, appointment.endsAt)}`}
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
            <p className="cw-note cw-margin">Remarcar não gera novo sinal. O serviço e as zonas ficam iguais.</p>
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
export function CancelFlow({ appointment, timezone, onExit, onSessionLost, onReschedule }: Common & { onReschedule?: () => void }) {
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<'cancelled' | 'asked' | 'after_hours' | 'not_found' | 'error' | null>(null)
  const when = formatAppointmentWhen(appointment.startsAt, timezone)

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
    // DEC-320 (2)/(3): o pedido leva a marcação; fica guardado e aparece no Início e no painel.
    const res = await askTeam(appointment.id)
    if (res === 'unauthorized') return onSessionLost()
    setOutcome(res === 'asked' ? 'asked' : res === 'after_hours' ? 'after_hours' : 'error')
  }

  if (outcome === 'cancelled') {
    return (
      <ResultScreen
        tone="ok"
        gesto="acolher"
        title="Marcação cancelada"
        body="Enviamos um recibo no seu WhatsApp. Se não foi você quem cancelou, toque em «Falar com a equipe» na mensagem."
        onExit={onExit}
      >
        <FeedbackCard purpose="cancel" appointmentId={appointment.id} serviceId={appointment.serviceId} />
      </ResultScreen>
    )
  }
  if (outcome === 'asked' || outcome === 'after_hours') {
    // DEC-320 (2), C-53: fim do pedido de cancelamento; a marcação continua até a equipe cancelar.
    return (
      <ResultLayout tone="ok" gesto="acolher" title="Pedido enviado" onExit={onExit}>
        <p className="cw-result-when">
          {appointment.serviceName} · {when}
        </p>
        <ol className="cw-track" aria-label="Andamento">
          <li className="is-done"><strong>Pedido de cancelamento enviado</strong></li>
          <li className="is-now">
            <strong>A equipe responde no WhatsApp</strong>
            <span>
              {outcome === 'after_hours'
                ? 'Está fora do horário; responde quando voltar e diz o que acontece com o sinal.'
                : 'Ela diz o que acontece com o sinal, pela política da clínica.'}
            </span>
          </li>
          <li><strong>Até lá, a marcação continua</strong><span>O horário só fica livre quando a equipe cancelar.</span></li>
        </ol>
      </ResultLayout>
    )
  }
  if (outcome === 'not_found') {
    return <ResultScreen tone="warn" title="Esta marcação já não existe" body="Ela pode já ter sido cancelada ou realizada." onExit={onExit} />
  }
  if (outcome === 'error') {
    return <ResultScreen tone="warn" title="Não foi possível concluir" body="Nada foi alterado. Tente outra vez ou fale com a equipe no WhatsApp." onExit={onExit} />
  }

  return (
    <>
      <StepHeader title={appointment.hasPaidSignal ? 'Pedir cancelamento' : 'Cancelar marcação?'} caption="Cancelar" onBack={onExit} />
      <main className="cw-main">
        <dl className="cw-dl cw-rise">
          <div><dt>Marcação</dt><dd>{appointment.serviceName}</dd></div>
          <div><dt>Quando</dt><dd>{when}</dd></div>
          {appointment.hasPaidSignal && <div><dt>Sinal</dt><dd>Pago</dd></div>}
        </dl>
        {appointment.hasPaidSignal ? (
          <>
            {onReschedule && (
              <section className="cw-offer" aria-labelledby="cw-offer-title">
                <h2 id="cw-offer-title" className="cw-offer-title">Prefere mudar o dia?</h2>
                <p className="cw-offer-body">Remarcar é na hora, aqui mesmo, e o sinal continua a valer.</p>
                <button type="button" className="cw-btn cw-btn-primary" disabled={sending} onClick={onReschedule}>
                  Remarcar em vez de cancelar
                </button>
              </section>
            )}
            <section className="cw-steps" aria-labelledby="cw-steps-title">
              <h2 id="cw-steps-title" className="cw-steps-title">Esta marcação tem sinal pago</h2>
              <ol className="cw-steps-list">
                <li><strong>Você pede aqui</strong><span>A equipe recebe o pedido na hora.</span></li>
                <li><strong>A equipe responde no WhatsApp</strong><span>Ela diz o que acontece com o sinal, pela política da clínica.</span></li>
                <li><strong>Até lá, a marcação continua</strong><span>O horário só é libertado quando a equipe cancelar.</span></li>
              </ol>
            </section>
          </>
        ) : (
          <>
            <p className="cw-note">Depois de cancelar, o horário fica livre para outras pessoas.</p>
            <div className="cw-figure-end">
              <Boneco gesto="abracar" size={88} halo="var(--color-care-tint)" />
            </div>
          </>
        )}
      </main>
      {appointment.hasPaidSignal ? (
        <footer className="cw-bar cw-bar-col">
          <button type="button" className="cw-btn cw-btn-secondary" disabled={sending} onClick={() => void ask()}>
            {sending ? 'A enviar…' : 'Pedir cancelamento à equipe'}
          </button>
          <button type="button" className="cw-btn cw-btn-text" disabled={sending} onClick={onExit}>
            Manter marcação
          </button>
        </footer>
      ) : (
        // Ficar com o horário é a ação principal; cancelar vem a seguir, com contorno de aviso.
        <footer className="cw-bar cw-bar-col">
          <button type="button" className="cw-btn cw-btn-primary" disabled={sending} onClick={onExit}>
            Manter marcação
          </button>
          <button type="button" className="cw-btn cw-btn-danger" disabled={sending} onClick={() => void cancel()}>
            {sending ? 'A cancelar…' : 'Cancelar marcação'}
          </button>
        </footer>
      )}
    </>
  )
}
