import { useCallback, useEffect, useState } from 'react'
import { Check, Link2, Lock } from 'lucide-react'
import './clientweb.css'
import { exchangeLink, fetchCatalog, fetchState, type Catalog, type ClientWebAppointment, type ClientWebState, type LinkPurpose } from './api'
import { CancelFlow, RescheduleFlow } from './ManageFlow'
import { BookFlow } from './BookFlow'
import { DirectionsLink } from './DirectionsLink'
import { AppointmentDetails, CalendarButton } from './Details'
import { clientWebTokenFromPath } from './routes'
import { formatPrice } from './booking-model'
import { clinicInitials, formatAppointmentWhen, formatDurationMinutes } from './format'
import { civilDateOf, DateTile, Waiting } from './parts'
import { Boneco } from '../ui/Boneco'

/** Linha 3 do card: zonas ou combo · preço (omitida se não há nenhum). */
export function appointmentCardDetail(a: Pick<ClientWebAppointment, 'zoneNames' | 'comboName' | 'priceCents'>): string | null {
  const label = a.comboName?.trim() || (a.zoneNames.length > 0 ? a.zoneNames.join(', ') : '')
  const price = a.priceCents != null ? formatPrice(a.priceCents) : ''
  if (!label && !price) return null
  if (label && price) return `${label} · ${price}`
  return label || price
}

type View =
  | { kind: 'loading' }
  | { kind: 'ready'; state: ClientWebState }
  | {
      kind: 'booking'
      state: ClientWebState
      serviceId: string | null
      audienceLine: import('./api').Line | null
      variantIds: string[]
      preferredDate: string | null
      dayPart: 'manha' | 'tarde' | 'noite' | null
    }
  | { kind: 'reschedule'; state: ClientWebState; appointment: ClientWebAppointment; catalog: Catalog }
  | { kind: 'cancel'; state: ClientWebState; appointment: ClientWebAppointment }
  | { kind: 'details'; state: ClientWebState; appointment: ClientWebAppointment }
  | { kind: 'unavailable' }
  | { kind: 'error' }

export function ClientWebApp() {
  const [view, setView] = useState<View>({ kind: 'loading' })
  const sessionLost = useCallback(() => setView({ kind: 'unavailable' }), [])
  const refresh = useCallback(async () => {
    setView({ kind: 'loading' })
    const state = await fetchState()
    if (state.kind === 'unauthorized') return setView({ kind: 'unavailable' })
    if (state.kind === 'error') return setView({ kind: 'error' })
    setView({ kind: 'ready', state: state.state })
  }, [])

  const openReschedule = useCallback(
    async (state: ClientWebState, appointment: ClientWebAppointment) => {
      const catalog = await fetchCatalog()
      if (catalog === 'unauthorized') return sessionLost()
      if (catalog === 'error') return setView({ kind: 'error' })
      setView({ kind: 'reschedule', state, appointment, catalog })
    },
    [sessionLost],
  )

  useEffect(() => {
    let cancelled = false
    const token = clientWebTokenFromPath(window.location.pathname)

    async function start() {
      let landing: {
        purpose: LinkPurpose
        appointmentId: string | null
        serviceId: string | null
        audienceLine: import('./api').Line | null
        variantIds: string[]
        preferredDate: string | null
        dayPart: 'manha' | 'tarde' | 'noite' | null
      } | null = null
      if (token) {
        const result = await exchangeLink(token)
        if (cancelled) return
        if (result === 'unavailable') return setView({ kind: 'unavailable' })
        if (result === 'error') return setView({ kind: 'error' })
        landing = {
          purpose: result.purpose,
          appointmentId: result.appointmentId,
          serviceId: result.serviceId,
          audienceLine: result.audienceLine,
          variantIds: result.variantIds,
          preferredDate: result.preferredDate,
          dayPart: result.dayPart,
        }
        // O token sai do endereço: não fica no histórico nem pode ser partilhado a partir da barra.
        window.history.replaceState(null, '', '/c')
      }
      const state = await fetchState()
      if (cancelled) return
      if (state.kind === 'unauthorized') return setView({ kind: 'unavailable' })
      if (state.kind === 'error') return setView({ kind: 'error' })
      // Link de remarcar ou cancelar com uma marcação alvo: abre direto nela (se ainda existir).
      const target =
        landing && landing.appointmentId && (landing.purpose === 'remarcar' || landing.purpose === 'cancelar')
          ? state.state.appointments.find((a) => a.id === landing!.appointmentId)
          : undefined
      if (target && landing?.purpose === 'cancelar') {
        return setView({ kind: 'cancel', state: state.state, appointment: target })
      }
      if (target && landing?.purpose === 'remarcar') {
        const catalog = await fetchCatalog()
        if (cancelled) return
        if (catalog === 'unauthorized') return setView({ kind: 'unavailable' })
        if (catalog !== 'error') return setView({ kind: 'reschedule', state: state.state, appointment: target, catalog })
      }
      // Link de agendar (DEC-202): abre já a escolha de serviço, com o serviço reconhecido no chat.
      if (landing?.purpose === 'agendar') {
        return setView({
          kind: 'booking',
          state: state.state,
          serviceId: landing.serviceId,
          audienceLine: landing.audienceLine,
          variantIds: landing.variantIds,
          preferredDate: landing.preferredDate,
          dayPart: landing.dayPart,
        })
      }
      setView({ kind: 'ready', state: state.state })
    }
    void start()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="cw-root">
      {view.kind === 'loading' && (
        <Waiting>A abrir a sua agenda…</Waiting>
      )}
      {view.kind === 'ready' && (
        <Home
          state={view.state}
          onBook={() =>
            setView({
              kind: 'booking',
              state: view.state,
              serviceId: null,
              audienceLine: null,
              variantIds: [],
              preferredDate: null,
              dayPart: null,
            })
          }
          onCancel={(appointment) => setView({ kind: 'cancel', state: view.state, appointment })}
          onReschedule={(appointment) => void openReschedule(view.state, appointment)}
          onDetails={(appointment) => setView({ kind: 'details', state: view.state, appointment })}
        />
      )}
      {view.kind === 'details' && (
        <AppointmentDetails
          appointment={view.appointment}
          clinicName={view.state.clinicName}
          timezone={view.state.timezone}
          locationUrl={view.state.locationUrl}
          onBack={() => setView({ kind: 'ready', state: view.state })}
          onReschedule={() => void openReschedule(view.state, view.appointment)}
          onCancel={() => setView({ kind: 'cancel', state: view.state, appointment: view.appointment })}
        />
      )}
      {view.kind === 'reschedule' && (
        <RescheduleFlow
          appointment={view.appointment}
          catalog={view.catalog}
          timezone={view.state.timezone}
          onExit={() => void refresh()}
          onSessionLost={sessionLost}
        />
      )}
      {view.kind === 'cancel' && (
        <CancelFlow
          appointment={view.appointment}
          timezone={view.state.timezone}
          onExit={() => void refresh()}
          onSessionLost={sessionLost}
          onReschedule={() => void openReschedule(view.state, view.appointment)}
        />
      )}
      {view.kind === 'booking' && (
        <BookFlow
          clinicName={view.state.clinicName}
          locationUrl={view.state.locationUrl ?? null}
          initialServiceId={view.serviceId}
          initialAudienceLine={view.audienceLine}
          suggestedLine={view.state.suggestedLine ?? null}
          initialVariantIds={view.variantIds}
          initialPreferredDate={view.preferredDate}
          initialDayPart={view.dayPart}
          onExit={() => void refresh()}
          onSessionLost={sessionLost}
        />
      )}
      {view.kind === 'unavailable' && <LinkUnavailable />}
      {view.kind === 'error' && <LoadError />}
    </div>
  )
}

function AppointmentDetail({ a }: { a: ClientWebAppointment }) {
  if (!appointmentCardDetail(a)) return null
  const label = a.comboName?.trim() || (a.zoneNames.length > 0 ? a.zoneNames.join(', ') : '')
  const price = a.priceCents != null ? formatPrice(a.priceCents) : ''
  return (
    <span className="cw-card-detail">
      {label}
      {label && price ? ' · ' : null}
      {price ? <span className="cw-card-price">{price}</span> : null}
    </span>
  )
}

function Header({ name }: { name: string }) {
  return (
    <header className="cw-header">
      <span className="cw-badge" aria-hidden="true">
        {clinicInitials(name)}
      </span>
      <span className="cw-header-name">{name}</span>
    </header>
  )
}

/** A garantia fica ao pé do botão principal, onde o cliente decide. */
function SafeNote() {
  return (
    <p className="cw-safe">
      <Lock aria-hidden="true" className="cw-i cw-i-sm" />
      Esta página não pede pagamento nem senha.
    </p>
  )
}

function Home({
  state,
  onBook,
  onReschedule,
  onCancel,
  onDetails,
}: {
  state: ClientWebState
  onBook: () => void
  onReschedule: (a: ClientWebAppointment) => void
  onCancel: (a: ClientWebAppointment) => void
  onDetails: (a: ClientWebAppointment) => void
}) {
  const hasAppointments = state.appointments.length > 0
  return (
    <>
      <Header name={state.clinicName} />
      <main className="cw-main">
        <div className="cw-intro">
          <h1 className="cw-title">{state.firstName ? `Olá, ${state.firstName}` : 'Olá'}</h1>
          <p className="cw-muted">{hasAppointments ? 'Suas próximas marcações' : 'Você não tem marcações futuras.'}</p>
        </div>
        {hasAppointments ? (
          <ul className="cw-list" aria-label="Marcações futuras">
            {state.appointments.map((a) => (
              <li key={a.id} className="cw-card cw-rise">
                <div className="cw-card-top">
                  <DateTile date={civilDateOf(a.startsAt, state.timezone)} />
                  <div className="cw-card-info">
                    <span className="cw-chip">
                      <Check aria-hidden="true" className="cw-i cw-i-sm" />
                      Confirmada
                    </span>
                    <span className="cw-card-title">{a.serviceName}</span>
                    <span className="cw-muted">
                      {formatAppointmentWhen(a.startsAt, state.timezone)} · {formatDurationMinutes(a.startsAt, a.endsAt)}
                    </span>
                    <AppointmentDetail a={a} />
                  </div>
                </div>
                <div className="cw-card-actions">
                  <button type="button" className="cw-btn cw-btn-secondary" aria-label={`Remarcar ${a.serviceName}`} onClick={() => onReschedule(a)}>
                    Remarcar
                  </button>
                  <button
                    type="button"
                    className={`cw-btn cw-btn-secondary${a.hasPaidSignal ? '' : ' cw-btn-warn'}`}
                    aria-label={`${a.hasPaidSignal ? 'Pedir cancelamento de' : 'Cancelar'} ${a.serviceName}`}
                    onClick={() => onCancel(a)}
                  >
                    {a.hasPaidSignal ? 'Pedir cancelamento' : 'Cancelar'}
                  </button>
                </div>
                <div className="cw-card-links">
                  <CalendarButton quiet appointment={a} clinicName={state.clinicName} locationUrl={state.locationUrl} />
                  <DirectionsLink quiet url={state.locationUrl} />
                  <button type="button" className="cw-btn cw-btn-text" aria-label={`Detalhes de ${a.serviceName}`} onClick={() => onDetails(a)}>
                    Detalhes
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="cw-empty-hero">
            <Boneco gesto="acenar" size={96} halo className="cw-figure" />
            <div className="cw-empty-copy">
              <p className="cw-empty-lead">Agende o próximo horário</p>
              <p className="cw-empty-hint">Escolha o serviço e confirme na própria página.</p>
            </div>
            <button type="button" className="cw-btn cw-btn-primary" onClick={onBook}>
              Agendar novo horário
            </button>
            <SafeNote />
          </div>
        )}
        {hasAppointments && (
          <div className="cw-figure-end">
            <Boneco gesto="acenar" size={96} halo />
          </div>
        )}
      </main>
      {hasAppointments && (
        <footer className="cw-bar cw-bar-col">
          <button type="button" className="cw-btn cw-btn-primary" onClick={onBook}>
            Agendar novo horário
          </button>
          <SafeNote />
        </footer>
      )}
    </>
  )
}

function LinkUnavailable() {
  return (
    <main className="cw-main cw-center">
      <span className="cw-icon cw-icon-calm" aria-hidden="true">
        <Link2 className="cw-i cw-i-lg" />
      </span>
      <h1 className="cw-title">Este link já foi usado</h1>
      <p className="cw-body">
        Por segurança, cada link abre a sua agenda uma vez e por pouco tempo. Peça outro no chat do WhatsApp e ele
        chega na hora.
      </p>
      <p className="cw-reassure">
        <Check aria-hidden="true" className="cw-i" />
        As suas marcações continuam guardadas.
      </p>
      <div className="cw-figure-end">
        <Boneco gesto="encolher" size={92} halo="var(--color-warning-tint)" />
      </div>
    </main>
  )
}

function LoadError() {
  return (
    <main className="cw-main cw-center">
      <Boneco gesto="encolher" size={108} halo="var(--color-warning-tint)" />
      <h1 className="cw-title">Não foi possível abrir a agenda</h1>
      <p className="cw-body">Verifique a ligação e abra o link outra vez. Se continuar, peça outro no chat do WhatsApp.</p>
    </main>
  )
}
