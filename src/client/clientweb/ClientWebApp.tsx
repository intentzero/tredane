import { BirthdayHomeCard, SeusDados, shouldAskBirthday } from './SeusDados'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Clock, Link2, Lock, MapPin, RotateCcw, Send, UserRound } from 'lucide-react'
import './clientweb.css'
import {
  exchangeLink,
  fetchCatalog,
  fetchState,
  withdrawRequest,
  type Catalog,
  type ClientWebAppointment,
  type ClientWebRequest,
  type ClientWebState,
  type LinkPurpose,
} from './api'
import { PixDeadline, useExpired } from './PixDeadline'
import { CancelFlow, RescheduleFlow } from './ManageFlow'
import { BookFlow } from './BookFlow'
import { DirectionsLink } from './DirectionsLink'
import { AppointmentDetails, CalendarButton } from './Details'
import { clientWebTokenFromPath } from './routes'
import { formatPrice } from './booking-model'
import { formatAppointmentWhen, formatDurationMinutes } from './format'
import { civilDateOf, ClinicMark, DateTile, Waiting } from './parts'
import { formatClockTime } from './PixDeadline'
import { Boneco } from '../ui/Boneco'
import { useStepEntry, type StepRank } from '../ui/stepMotion'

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
      /** DEC-322 (1): «Repetir» abre já em «Quando prefere?» com a profissional da última vez. */
      repeat?: boolean
    }
  | { kind: 'reschedule'; state: ClientWebState; appointment: ClientWebAppointment; catalog: Catalog }
  | { kind: 'cancel'; state: ClientWebState; appointment: ClientWebAppointment }
  | { kind: 'details'; state: ClientWebState; appointment: ClientWebAppointment }
  /** DEC-349: «Seus dados». */
  | { kind: 'dados'; state: ClientWebState }
  | { kind: 'unavailable' }
  | { kind: 'error' }

/** DEC-324: profundidade de cada vista da página (o início, o horário, os fluxos). */
const VIEW_RANK: StepRank = { ready: 0, details: 1, dados: 1, booking: 1, reschedule: 2, cancel: 2 }

export function ClientWebApp() {
  const [view, setView] = useState<View>({ kind: 'loading' })
  // DEC-324: a vista mais funda entra pela direita e a volta pela esquerda; o «A abrir…» não conta.
  const lastKind = useRef<View['kind']>('loading')
  if (view.kind !== 'loading') lastKind.current = view.kind
  const entry = useStepEntry(lastKind.current, VIEW_RANK)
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

  // DEC-340: o acento e o nome da clínica valem só nesta página. A casca do link já pôs o acento no
  // <html> antes da primeira pintura; aqui segue o estado lido (recarregar `/c` não traz o token).
  const brandState = 'state' in view ? view.state : null
  const accent = brandState?.clinicAccent
  const clinicName = brandState?.clinicName
  // No mesmo commit que a página (efeito de layout): o <html> e o título nunca ficam um passo atrás
  // do que já se vê. Com `useEffect` o React adia a escrita para depois da pintura quando o estado
  // chega fora de um evento, e uma folha aberta nesse intervalo pintava-se com o acento errado.
  useLayoutEffect(() => {
    if (clinicName) document.title = clinicName
  }, [clinicName])
  // As folhas (React Aria) abrem fora de `.cw-root`, no <body>: o acento vai também para o <html>.
  useLayoutEffect(() => {
    if (accent) document.documentElement.setAttribute('data-accent', accent)
  }, [accent])

  return (
    <div className="cw-root" data-accent={accent}>
      {/* O carregamento fica dentro da vista anterior: voltar a ler a agenda não repete a entrada. */}
      <div key={lastKind.current} className="cw-view" data-step-entry={entry ?? undefined}>
        {view.kind === 'loading' && (
          <Waiting>Abrindo a sua agenda…</Waiting>
        )}
        {view.kind === 'ready' && (
          <Home
            state={view.state}
            onBook={(preset) =>
              setView({
                kind: 'booking',
                state: view.state,
                serviceId: preset?.serviceId ?? null,
                audienceLine: preset?.line ?? (preset?.repeat ? view.state.suggestedLine ?? null : null),
                variantIds: preset?.zoneIds ?? [],
                preferredDate: null,
                dayPart: null,
                repeat: preset?.repeat ?? false,
              })
            }
            onWithdraw={async (r) => {
              const res = await withdrawRequest(r.id)
              if (res === 'unauthorized') return sessionLost()
              void refresh()
            }}
            onCancel={(appointment) => setView({ kind: 'cancel', state: view.state, appointment })}
            onReschedule={(appointment) => void openReschedule(view.state, appointment)}
            onDetails={(appointment) => setView({ kind: 'details', state: view.state, appointment })}
            onDados={() => setView({ kind: 'dados', state: view.state })}
          />
        )}
        {view.kind === 'dados' && <SeusDados onBack={() => void refresh()} onSessionLost={sessionLost} />}
        {view.kind === 'details' && (
          <AppointmentDetails
            appointment={view.appointment}
            clinicName={view.state.clinicName}
            timezone={view.state.timezone}
            locationUrl={view.state.locationUrl}
            address={view.state.address ?? null}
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
            place={{ clinicName: view.state.clinicName, locationUrl: view.state.locationUrl, address: view.state.address ?? null }}
          />
        )}
        {view.kind === 'cancel' && (
          <CancelFlow
            appointment={view.appointment}
            timezone={view.state.timezone}
            onExit={() => void refresh()}
            onSessionLost={sessionLost}
            onReschedule={() => void openReschedule(view.state, view.appointment)}
            onBookAnother={() =>
              setView({
                kind: 'booking',
                state: view.state,
                serviceId: null,
                audienceLine: null,
                variantIds: [],
                preferredDate: null,
                dayPart: null,
                repeat: false,
              })
            }
            place={{ clinicName: view.state.clinicName, locationUrl: view.state.locationUrl, address: view.state.address ?? null }}
          />
        )}
        {view.kind === 'booking' && (
          <BookFlow
            clinicName={view.state.clinicName}
            clinicLogoUrl={view.state.clinicLogoUrl}
            timezone={view.state.timezone}
            lastVisit={view.state.lastVisit ?? null}
            repeat={view.repeat ?? false}
            locationUrl={view.state.locationUrl ?? null}
            address={view.state.address ?? null}
            initialServiceId={view.serviceId}
            initialAudienceLine={view.audienceLine}
            suggestedLine={view.state.suggestedLine ?? null}
            birthdayKnown={view.state.birthdayKnown !== false}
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
    </div>
  )
}

function Header({ name, logoUrl, onDados }: { name: string; logoUrl?: string | null; onDados?: () => void }) {
  return (
    <header className="cw-header">
      <ClinicMark name={name} logoUrl={logoUrl} />
      <span className="cw-header-name">{name}</span>
      {/* DEC-349: «Seus dados» sempre à vista no topo do Início. */}
      {onDados ? (
        <button type="button" className="cw-btn cw-btn-secondary cw-dados-open" onClick={onDados}>
          <UserRound aria-hidden="true" className="cw-i cw-i-sm" />
          Seus dados
        </button>
      ) : null}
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

type BookPreset = { serviceId: string; zoneIds?: string[]; line?: import('./api').Line | null; repeat?: boolean }

/** «hoje», «amanhã», «em 3 dias» no fuso da clínica (C-37). */
export function relativeDay(startsAt: number, timezone: string, now = Date.now()): string {
  const day = (ms: number) => {
    const [y, m, d] = civilDateOf(ms, timezone).split('-').map(Number)
    return Date.UTC(y!, (m ?? 1) - 1, d ?? 1) / 86_400_000
  }
  const diff = Math.round(day(startsAt) - day(now))
  if (diff <= 0) return 'hoje'
  if (diff === 1) return 'amanhã'
  return `em ${diff} dias`
}

function Home({
  state,
  onBook,
  onWithdraw,
  onReschedule,
  onCancel,
  onDetails,
  onDados,
}: {
  state: ClientWebState
  onDados: () => void
  onBook: (preset?: BookPreset) => void
  onWithdraw: (r: ClientWebRequest) => Promise<void>
  onReschedule: (a: ClientWebAppointment) => void
  onCancel: (a: ClientWebAppointment) => void
  onDetails: (a: ClientWebAppointment) => void
}) {
  const bookRequests = (state.requests ?? []).filter((r) => r.kind === 'book')
  const signals = state.pendingSignals ?? []
  const hasAppointments = state.appointments.length > 0
  const later = state.appointments.slice(1)
  const hasItems = hasAppointments || bookRequests.length > 0 || signals.length > 0
  return (
    <>
      <Header name={state.clinicName} logoUrl={state.clinicLogoUrl} onDados={onDados} />
      <main className="cw-main">
        <div className="cw-intro">
          <h1 className="cw-title">{state.firstName ? `Olá, ${state.firstName}` : 'Olá'}</h1>
          <p className="cw-muted">
            {state.appointments.length === 1
              ? 'Você tem 1 horário marcado.'
              : state.appointments.length > 1
                ? `Você tem ${state.appointments.length} horários marcados.`
                : hasItems
                  ? 'Suas próximas marcações'
                  : 'Você não tem marcações futuras.'}
          </p>
        </div>
        {hasItems && later.length > 0 && <h2 className="cw-section-h">Próximo</h2>}
        {hasItems && (
          <ul className="cw-list" aria-label="Marcações futuras">
            {signals.map((p) => (
              <SignalCard key={p.id} signal={p} timezone={state.timezone} onBook={() => onBook()} />
            ))}
            {bookRequests.map((r) => (
              <RequestCard key={r.id} request={r} timezone={state.timezone} onBook={onBook} onWithdraw={onWithdraw} />
            ))}
            {state.appointments.slice(0, 1).map((a, i) => (
              <li key={a.id} className={`cw-card cw-rise${i === 0 ? ' cw-card--next' : ''}`}>
                <div className="cw-card-top">
                  <DateTile date={civilDateOf(a.startsAt, state.timezone)} />
                  <div className="cw-card-info">
                    <span className="cw-card-timerow">
                      <span className="cw-card-time">{formatClockTime(a.startsAt, state.timezone)}</span>
                      {i === 0 && <span className="cw-pill-care">{relativeDay(a.startsAt, state.timezone)}</span>}
                    </span>
                    <span className="cw-card-title">{a.serviceName}</span>
                    <span className="cw-muted">
                      <span className="cw-sr-only">{formatAppointmentWhen(a.startsAt, state.timezone)} · </span>
                      {[
                        a.comboName?.trim() || (a.zoneNames.length > 0 ? a.zoneNames.join(', ') : ''),
                        formatDurationMinutes(a.startsAt, a.endsAt),
                        a.professionalName ? `com ${a.professionalName}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                </div>
                {a.cancelRequested ? (
                  <p className="cw-card-strip cw-card-strip--wait">
                    <Send aria-hidden="true" className="cw-i cw-i-sm" />
                    Cancelamento pedido
                  </p>
                ) : (
                  // C-37: o estado em palavras, numa faixa verde.
                  <p className="cw-card-strip">
                    <Check aria-hidden="true" className="cw-i cw-i-sm" />
                    {a.hasPaidSignal
                      ? 'Confirmado · sinal pago'
                      : a.priceCents != null
                        ? `Confirmado · ${formatPrice(a.priceCents)}, pago na clínica`
                        : 'Confirmado'}
                  </p>
                )}
                {a.cancelRequested && (
                  <p className="cw-card-note">A equipe responde no WhatsApp. Até lá, a marcação continua.</p>
                )}
                <div className="cw-card-links cw-card-links--pair">
                  <DirectionsLink url={state.locationUrl} />
                  <CalendarButton appointment={a} clinicName={state.clinicName} locationUrl={state.locationUrl} address={state.address ?? null} />
                </div>
                <hr className="cw-divider" />
                <div className="cw-card-actions cw-card-actions--end">
                  <button type="button" className="cw-btn cw-btn-secondary" aria-label={`Remarcar ${a.serviceName}`} onClick={() => onReschedule(a)}>
                    Remarcar
                  </button>
                  {!a.cancelRequested && (
                    <button
                      type="button"
                      className="cw-btn cw-btn-text cw-btn-warn"
                      aria-label={`${a.hasPaidSignal ? 'Pedir cancelamento de' : 'Cancelar'} ${a.serviceName}`}
                      onClick={() => onCancel(a)}
                    >
                      {a.hasPaidSignal ? 'Pedir cancelamento' : 'Cancelar'}
                    </button>
                  )}
                </div>
                <button type="button" className="cw-btn cw-btn-text cw-card-details" aria-label={`Detalhes de ${a.serviceName}`} onClick={() => onDetails(a)}>
                  Detalhes
                </button>
              </li>
            ))}
          </ul>
        )}
        {later.length > 0 && (
          <section aria-labelledby="cw-later-h" className="cw-later">
            <h2 id="cw-later-h" className="cw-section-h">
              Depois
            </h2>
            <ul className="cw-list">
              {later.map((a) => (
                <li key={a.id}>
                  <button type="button" className="cw-later-row" aria-label={`Detalhes de ${a.serviceName}`} onClick={() => onDetails(a)}>
                    <DateTile date={civilDateOf(a.startsAt, state.timezone)} outline />
                    <span className="cw-later-row-info">
                      <span className="cw-card-title">
                        {formatClockTime(a.startsAt, state.timezone)} · {a.serviceName}
                      </span>
                      <span className="cw-muted">
                        {[appointmentCardDetail(a), formatDurationMinutes(a.startsAt, a.endsAt)].filter(Boolean).join(' · ')}
                      </span>
                      {a.cancelRequested ? (
                        <span className="cw-later-row-note">Cancelamento pedido</span>
                      ) : (
                        a.hasPaidSignal && <span className="cw-later-row-ok">Sinal pago</span>
                      )}
                    </span>
                    <ChevronRight aria-hidden="true" className="cw-i" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!hasItems && <EmptyHome state={state} onBook={onBook} />}
        {/* DEC-349 (C-56): por baixo das marcações, enquanto não há data e não foi recusado vezes demais. */}
        {shouldAskBirthday(state.birthdayKnown) && <BirthdayHomeCard onOpen={onDados} />}
        {hasItems && <AddressLine address={state.address ?? null} url={state.locationUrl ?? null} />}
        {hasItems && (
          <div className="cw-figure-end">
            <Boneco gesto="acenar" size={96} halo />
          </div>
        )}
      </main>
      {(
        <footer className="cw-bar cw-bar-col">
          <button type="button" className="cw-btn cw-btn-primary" onClick={() => onBook()}>
            {hasItems ? 'Agendar novo horário' : state.lastVisit ? 'Ver todos os serviços' : 'Agendar novo horário'}
          </button>
          <SafeNote />
        </footer>
      )}
    </>
  )
}

/** DEC-323 (4): morada lida do link do mapa; sem ela fica só «Como chegar». */
function AddressLine({ address, url }: { address: string | null; url: string | null }) {
  if (!address) return null
  return (
    <section className="cw-address" aria-label="Endereço">
      <MapPin aria-hidden="true" className="cw-i" />
      <span className="cw-address-text">{address}</span>
      <DirectionsLink quiet url={url} />
    </section>
  )
}

/** DEC-323 (1): Pix do sinal à espera, com a hora-limite; quando passa, diz que o horário ficou livre. */
function SignalCard({
  signal,
  timezone,
  onBook,
}: {
  signal: import('./api').ClientWebPendingSignal
  timezone: string
  onBook: () => void
}) {
  const expired = useExpired(signal.expiresAt)
  return (
    <li className="cw-card cw-card--wait cw-rise">
      <div className="cw-card-top">
        <DateTile date={civilDateOf(signal.startsAt, timezone)} />
        <div className="cw-card-info">
          <span className="cw-chip cw-chip-wait">
            <Clock aria-hidden="true" className="cw-i cw-i-sm" />
            {expired ? 'Prazo do sinal passou' : 'Falta só o sinal'}
          </span>
          <span className="cw-card-title">{signal.serviceName}</span>
          <span className="cw-muted">
            {formatAppointmentWhen(signal.startsAt, timezone)} · {formatDurationMinutes(signal.startsAt, signal.endsAt)}
          </span>
          <span className="cw-card-detail">
            Sinal <span className="cw-card-price">{formatPrice(signal.amountCents)}</span>
            {signal.professionalName ? ` · com ${signal.professionalName}` : ''}
          </span>
        </div>
      </div>
      <PixDeadline expiresAt={signal.expiresAt} timezone={timezone} onPickAnother={onBook} />
    </li>
  )
}

/** DEC-323 (3), M7: pedido à equipe guardado; mudar abre o fluxo com o pedido, desistir fecha-o. */
function RequestCard({
  request: r,
  timezone,
  onBook,
  onWithdraw,
}: {
  request: ClientWebRequest
  timezone: string
  onBook: (preset?: BookPreset) => void
  onWithdraw: (r: ClientWebRequest) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  return (
    <li className="cw-card cw-card--wait cw-rise">
      <div className="cw-card-top">
        <DateTile date={civilDateOf(r.startsAt, timezone)} />
        <div className="cw-card-info">
          <span className="cw-chip cw-chip-wait">
            <Send aria-hidden="true" className="cw-i cw-i-sm" />
            Pedido à equipe
          </span>
          <span className="cw-card-title">{r.serviceName}</span>
          <span className="cw-muted">
            {formatAppointmentWhen(r.startsAt, timezone)} · {formatDurationMinutes(r.startsAt, r.endsAt)}
          </span>
          {(r.zoneNames.length > 0 || r.professionalName) && (
            <span className="cw-card-detail">
              {r.zoneNames.join(', ')}
              {r.zoneNames.length > 0 && r.professionalName ? ' · ' : ''}
              {r.professionalName ? `com ${r.professionalName}` : ''}
            </span>
          )}
        </div>
      </div>
      <p className="cw-card-note">A equipe responde no WhatsApp para combinar o sinal. Nada foi marcado ainda.</p>
      <div className="cw-card-actions">
        <button
          type="button"
          className="cw-btn cw-btn-secondary"
          disabled={busy}
          aria-label={`Mudar o pedido de ${r.serviceName}`}
          onClick={() => onBook({ serviceId: r.serviceId, zoneIds: r.zoneIds, line: r.line })}
        >
          Mudar o pedido
        </button>
        <button
          type="button"
          className="cw-btn cw-btn-secondary cw-btn-warn"
          disabled={busy}
          aria-label={`Desistir do pedido de ${r.serviceName}`}
          onClick={() => {
            setBusy(true)
            void onWithdraw(r).finally(() => setBusy(false))
          }}
        >
          {busy ? 'Desistindo…' : 'Desistir'}
        </button>
      </div>
    </li>
  )
}

/** DEC-322 (1), C-48: Início sem horários — «Repetir», os serviços mais marcados e a morada. */
function EmptyHome({ state, onBook }: { state: ClientWebState; onBook: (preset?: BookPreset) => void }) {
  const last = state.lastVisit ?? null
  const popularIds = state.popularServiceIds ?? []
  const popularKey = popularIds.join(',')
  const [names, setNames] = useState<Map<string, { name: string; meta: string }> | null>(null)
  useEffect(() => {
    if (!popularKey) return
    let cancelled = false
    void fetchCatalog().then((c) => {
      if (cancelled || c === 'unauthorized' || c === 'error') return
      setNames(
        new Map(
          c.services.map((s) => {
            const from = s.zones.length > 0 ? Math.min(...s.zones.map((z) => z.priceCents ?? Infinity)) : null
            const meta =
              s.zones.length > 0
                ? `${s.variantKindPlural ?? 'Opções'} à escolha${from != null && Number.isFinite(from) ? ` · desde ${formatPrice(from)}` : ''}`
                : `${s.durationMinutes} min · ${formatPrice(s.priceCents)}`
            return [s.id, { name: s.name, meta }]
          }),
        ),
      )
    })
    return () => {
      cancelled = true
    }
  }, [popularKey])
  // Só serviços que ainda se marcam por aqui (os que o catálogo da página serve).
  const popular = names ? popularIds.filter((id) => names.has(id) && id !== last?.serviceId) : []
  return (
    <div className="cw-empty-home">
      {last && (
        <section className="cw-last cw-rise" aria-label="Da última vez">
          <span className="cw-last-icon" aria-hidden="true">
            <RotateCcw className="cw-i" />
          </span>
          <span className="cw-last-info">
            <span className="cw-muted">Da última vez</span>
            <span className="cw-card-title">{last.serviceName}</span>
            <span className="cw-muted">
              com {last.professionalName}
              {last.priceCents != null ? ` · ${formatPrice(last.priceCents)}` : ''}
            </span>
          </span>
          <button
            type="button"
            className="cw-btn cw-btn-primary cw-last-btn"
            onClick={() => onBook({ serviceId: last.serviceId, zoneIds: last.zoneIds, repeat: true })}
          >
            Repetir
          </button>
        </section>
      )}
      {!last && (
        <div className="cw-empty-hero">
          <Boneco gesto="acenar" size={96} halo className="cw-figure" />
          <div className="cw-empty-copy">
            <p className="cw-empty-lead">Agende o próximo horário</p>
            <p className="cw-empty-hint">Escolha o serviço e confirme na própria página.</p>
          </div>
        </div>
      )}
      {popular.length > 0 && (
        <section aria-labelledby="cw-popular-title">
          <h2 id="cw-popular-title" className="cw-group-title">Mais marcados aqui</h2>
          <ul className="cw-rows cw-rows--list">
            {popular.map((id) => (
              <li key={id}>
                <button type="button" className="cw-row" onClick={() => onBook({ serviceId: id })}>
                  <span className="cw-row-main">
                    <span className="cw-row-title">{names?.get(id)?.name}</span>
                    <span className="cw-muted">{names?.get(id)?.meta}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="cw-i cw-chevron" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <AddressLine address={state.address ?? null} url={state.locationUrl ?? null} />
    </div>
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
