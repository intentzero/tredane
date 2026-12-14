import { CalendarDays, ChevronLeft } from 'lucide-react'
import type { ClientWebAppointment } from './api'
import { formatPrice } from './booking-model'
import { addAppointmentToCalendar } from './calendar'
import { DirectionsLink } from './DirectionsLink'
import { formatAppointmentWhen, formatDurationMinutes } from './format'

/** «Pôr no calendário» (DEC-232, DEC-257): `.ics` ou Google Agenda, conforme o aparelho. */
export function CalendarButton({
  appointment,
  clinicName,
  locationUrl,
  address = null,
  quiet = false,
}: {
  appointment: ClientWebAppointment
  clinicName: string
  locationUrl: string | null | undefined
  /** DEC-323 (4): morada lida do link do mapa; entra no local do evento. */
  address?: string | null
  /** Só aparência: ligação discreta em vez de botão com contorno. */
  quiet?: boolean
}) {
  return (
    <button
      type="button"
      className={`cw-btn ${quiet ? 'cw-btn-text' : 'cw-btn-secondary'}`}
      aria-label={`Pôr no calendário: ${appointment.serviceName}`}
      onClick={() => addAppointmentToCalendar(appointment, clinicName, { url: locationUrl, address })}
    >
      <CalendarDays aria-hidden="true" className="cw-i" />
      Pôr no calendário
    </button>
  )
}

/**
 * Detalhes da marcação (DEC-232, C-21): o que o cliente marcou, por quanto e onde.
 * O valor do sinal e o que falta pagar não chegam à página; só se diz que o sinal está pago.
 */
export function AppointmentDetails({
  appointment: a,
  clinicName,
  timezone,
  locationUrl,
  address = null,
  onBack,
  onReschedule,
  onCancel,
}: {
  appointment: ClientWebAppointment
  clinicName: string
  timezone: string
  locationUrl: string | null | undefined
  address?: string | null
  onBack: () => void
  onReschedule: () => void
  onCancel: () => void
}) {
  const options = a.comboName?.trim() || (a.zoneNames.length > 0 ? a.zoneNames.join(', ') : null)
  return (
    <>
      <header className="cw-stepbar">
        <div className="cw-step-header">
          <button type="button" className="cw-icon-btn" onClick={onBack} aria-label="Voltar">
            <ChevronLeft aria-hidden="true" className="cw-i" />
          </button>
        </div>
        <div className="cw-step-title">
          <span className="cw-clinic">{clinicName} · Marcação</span>
          <h1 className="cw-title">{formatAppointmentWhen(a.startsAt, timezone)}</h1>
        </div>
      </header>
      <main className="cw-main">
        <dl className="cw-dl cw-rise">
          <div><dt>Serviço</dt><dd>{a.serviceName}</dd></div>
          {options && <div><dt>{a.comboName?.trim() ? 'Combo' : 'Inclui'}</dt><dd>{options}</dd></div>}
          <div><dt>Com</dt><dd>{a.professionalName}</dd></div>
          <div><dt>Duração</dt><dd>{formatDurationMinutes(a.startsAt, a.endsAt)}</dd></div>
          {a.priceCents != null && <div><dt>Preço</dt><dd>{formatPrice(a.priceCents)}</dd></div>}
          {a.hasPaidSignal && <div><dt>Sinal</dt><dd>Pago</dd></div>}
        </dl>
        <section className="cw-card" aria-labelledby="cw-local-title">
          <h2 id="cw-local-title" className="cw-card-title">{clinicName}</h2>
          {address && <p className="cw-muted">{address}</p>}
          <div className="cw-card-actions">
            <DirectionsLink url={locationUrl} />
            <CalendarButton appointment={a} clinicName={clinicName} locationUrl={locationUrl} address={address} />
          </div>
        </section>
        <p className="cw-caption">«Pôr no calendário» guarda um evento no seu celular com a data, a hora e a clínica.</p>
      </main>
      <footer className="cw-bar cw-bar-pair">
        <button type="button" className="cw-btn cw-btn-secondary" aria-label={`Remarcar ${a.serviceName}`} onClick={onReschedule}>
          Remarcar
        </button>
        <button
          type="button"
          className={`cw-btn cw-btn-secondary${a.hasPaidSignal ? '' : ' cw-btn-warn'}`}
          aria-label={`${a.hasPaidSignal ? 'Pedir cancelamento de' : 'Cancelar'} ${a.serviceName}`}
          onClick={onCancel}
        >
          {a.hasPaidSignal ? 'Pedir cancelamento' : 'Cancelar'}
        </button>
      </footer>
    </>
  )
}
