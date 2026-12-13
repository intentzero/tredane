import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Clock, Search } from 'lucide-react'
import { FeedbackCard } from './FeedbackCard'
import { ResultLayout } from './ResultLayout'
import {
  bookSlot,
  fetchCatalog,
  fetchPick,
  fetchSlots,
  type Catalog,
  type CatalogCombo,
  type CatalogService,
  type Line,
  type Slot,
} from './api'
import {
  catalogNeedsLine,
  civilDayLabel,
  combosForLine,
  formatPrice,
  resolveBookingPreset,
  resolveSchedulePreset,
  serviceNeedsLine,
  servicesForLine,
  visitTotals,
  whenFromPreset,
  zonesForLine,
} from './booking-model'
import { TimeStep } from './TimeStep'
import { DirectionsLink } from './DirectionsLink'
import { Highlight } from './Highlight'
import { searchCatalog, filterCombos, filterZones } from './search-model'
import { DateTile, Waiting } from './parts'
import { Boneco } from '../ui/Boneco'

type Step = 'line' | 'service' | 'zones' | 'time' | 'review' | 'done'
type Outcome = 'booked' | 'pix_signal' | 'signal_team' | 'signal_team_after_hours' | 'paused' | 'error'

type Props = {
  clinicName: string
  /** DEC-211: link do Google Business para «Como chegar». */
  locationUrl?: string | null
  /** Serviço reconhecido no chat (DEC-202): a página abre nele, se estiver ativo. */
  initialServiceId?: string | null
  /** Linha já dita no chat (DEC-200(3) Proposto). */
  initialAudienceLine?: Line | null
  /** DEC-281: sexo da ficha ou das marcações anteriores; só ponto de partida. */
  suggestedLine?: Line | null
  /** Zonas já ditas no chat. */
  initialVariantIds?: string[]
  initialPreferredDate?: string | null
  initialDayPart?: 'manha' | 'tarde' | 'noite' | null
  onExit: () => void
  onSessionLost: () => void
}

export function BookFlow({
  clinicName,
  locationUrl = null,
  initialServiceId = null,
  initialAudienceLine = null,
  suggestedLine = null,
  initialVariantIds = [],
  initialPreferredDate = null,
  initialDayPart = null,
  onExit,
  onSessionLost,
}: Props) {
  const [catalog, setCatalog] = useState<Catalog | 'loading' | 'error'>('loading')
  const [line, setLine] = useState<Line | null>(null)
  const [step, setStep] = useState<Step>('service')
  const [service, setService] = useState<CatalogService | null>(null)
  const [zoneIds, setZoneIds] = useState<string[]>([])
  const [slot, setSlot] = useState<Slot | null>(null)
  const [slotNotice, setSlotNotice] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [bookedProfessionalName, setBookedProfessionalName] = useState<string | null>(null)
  const [bookedAppointmentId, setBookedAppointmentId] = useState<string | null>(null)
  /** null = Sem preferência (DEC-218). */
  const [preferredProfessionalId, setPreferredProfessionalId] = useState<string | null>(null)
  /** DEC-227: conveniência pedida no chat (data e período); null = a primeira com vaga. */
  const [initialWhen, setInitialWhen] = useState<import('./api').PickWhen | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchCatalog().then((res) => {
      if (cancelled) return
      if (res === 'unauthorized') return onSessionLost()
      if (res === 'error') return setCatalog('error')
      setCatalog(res)
      const schedule = resolveSchedulePreset(res, {
        preferredDate: initialPreferredDate,
        dayPart: initialDayPart,
      })
      setInitialWhen(whenFromPreset(schedule, res.today))
      const preset = resolveBookingPreset(res, {
        serviceId: initialServiceId,
        audienceLine: initialAudienceLine,
        variantIds: initialVariantIds,
      })
      const svc = preset.service
      if (svc) {
        const readyZones =
          svc.zones.length > 0 &&
          preset.variantIds.length > 0 &&
          (svc.variantSelection !== 'uma' || preset.variantIds.length === 1)
        if (svc.audience === 'qualquer' && svc.zones.every((z) => z.audience === 'ambos') && !preset.line) {
          setService(svc)
          if (svc.zones.length === 0) setStep('time')
          else if (readyZones) {
            setZoneIds(preset.variantIds)
            setStep('time')
          } else setStep('zones')
          return
        }
        if (preset.line && serviceNeedsLine(svc)) {
          setLine(preset.line)
          setService(svc)
          if (svc.zones.length === 0) setStep('time')
          else if (readyZones) {
            setZoneIds(preset.variantIds)
            setStep('time')
          } else {
            if (preset.variantIds.length > 0) setZoneIds(preset.variantIds)
            setStep('zones')
          }
          return
        }
        if (svc.audience === 'qualquer' && svc.zones.every((z) => z.audience === 'ambos')) {
          setService(svc)
          setStep(svc.zones.length > 0 ? 'zones' : 'time')
          return
        }
      }
      // DEC-281: com sugestão, a lista já abre nesse sexo e «Trocar» fica à vista.
      if (catalogNeedsLine(res) && suggestedLine) {
        setLine(suggestedLine)
        setStep('service')
        return
      }
      setStep(catalogNeedsLine(res) ? 'line' : 'service')
    })
    return () => {
      cancelled = true
    }
  }, [
    onSessionLost,
    initialServiceId,
    initialAudienceLine,
    suggestedLine,
    initialVariantIds,
    initialPreferredDate,
    initialDayPart,
  ])

  if (catalog === 'loading') {
    return <Waiting>A carregar os serviços…</Waiting>
  }
  if (catalog === 'error') {
    return (
      <main className="cw-main cw-center">
        <Boneco gesto="encolher" size={108} halo="var(--color-warning-tint)" />
        <h1 className="cw-title">Não foi possível carregar os serviços</h1>
        <p className="cw-body">Verifique a ligação e tente outra vez.</p>
        <button type="button" className="cw-btn cw-btn-secondary" onClick={onExit}>
          Voltar
        </button>
      </main>
    )
  }

  const needsLine = catalogNeedsLine(catalog)
  const hasZones = (service?.zones.length ?? 0) > 0
  const totalSteps = hasZones ? 4 : 3
  const position = step === 'service' || step === 'line' ? 1 : step === 'zones' ? 2 : step === 'time' ? (hasZones ? 3 : 2) : totalSteps

  function chooseService(s: CatalogService, preselectZoneIds?: string[]) {
    setService(s)
    setZoneIds(preselectZoneIds?.length ? [...new Set(preselectZoneIds)] : [])
    setSlot(null)
    setSlotNotice(null)
    setPreferredProfessionalId(null)
    setBookedProfessionalName(null)
    setStep(s.zones.length > 0 ? 'zones' : 'time')
  }

  function back() {
    if (step === 'line' || (step === 'service' && !needsLine)) return onExit()
    if (step === 'service') return setStep('line')
    if (step === 'zones') return setStep('service')
    if (step === 'time') return setStep(hasZones ? 'zones' : 'service')
    if (step === 'review') return setStep('time')
  }

  if (step === 'done' && outcome) {
    return (
      <Done
        outcome={outcome}
        slot={slot}
        professionalName={bookedProfessionalName}
        locationUrl={locationUrl}
        onExit={onExit}
        serviceId={service?.id ?? null}
        appointmentId={bookedAppointmentId}
      />
    )
  }

  const titles: Record<Exclude<Step, 'done'>, string> = {
    line: 'Para quem é?',
    service: 'Qual serviço?',
    zones: service?.variantKindPlural ? `Que ${service.variantKindPlural.toLowerCase()}?` : 'Que opções?',
    time: 'Quando?',
    review: 'Confirme o horário',
  }

  return (
    <>
      <header className="cw-stepbar">
        <div className="cw-step-header">
          <button type="button" className="cw-icon-btn" onClick={back} aria-label="Voltar">
            <ChevronLeft aria-hidden="true" className="cw-i" />
          </button>
          <span className="cw-caption">
            Passo {position} de {totalSteps}
          </span>
        </div>
        <div className="cw-step-title">
          <span className="cw-clinic">{clinicName}</span>
          <h1 className="cw-title">{titles[step as Exclude<Step, 'done'>]}</h1>
        </div>
        <div
          role="progressbar"
          aria-label="Progresso"
          aria-valuemin={1}
          aria-valuemax={totalSteps}
          aria-valuenow={position}
          className="cw-progress"
        >
          {Array.from({ length: totalSteps }, (_, i) => (
            <span key={i} className={`cw-progress-seg${i < position ? ' is-done' : ''}`} />
          ))}
        </div>
      </header>

      {step === 'line' && (
        <main className="cw-main">
          <p className="cw-muted">Serve para mostrar os serviços e opções certos.</p>
          <div className="cw-choice-row">
            {(['feminino', 'masculino'] as const).map((l) => (
              <button
                key={l}
                type="button"
                className="cw-btn cw-btn-secondary"
                onClick={() => {
                  setLine(l)
                  setStep('service')
                }}
              >
                {l === 'feminino' ? 'Feminino' : 'Masculino'}
              </button>
            ))}
          </div>
        </main>
      )}

      {step === 'service' && (
        <ServiceList catalog={catalog} line={line} onPick={chooseService} onChangeLine={needsLine ? () => setStep('line') : null} />
      )}

      {step === 'zones' && service && (
        <ZoneStep
          service={service}
          line={line}
          selected={zoneIds}
          onToggle={(id) =>
            setZoneIds((cur) =>
              service.variantSelection === 'uma' ? [id] : cur.includes(id) ? cur.filter((z) => z !== id) : [...cur, id],
            )
          }
          onToggleCombo={(combo) =>
            setZoneIds((cur) => {
              const allOn = combo.zoneIds.every((id) => cur.includes(id))
              if (allOn) return cur.filter((id) => !combo.zoneIds.includes(id))
              return [...new Set([...cur, ...combo.zoneIds])]
            })
          }
          onNext={() => setStep('time')}
        />
      )}

      {step === 'time' && service && (
        <TimeStep
          catalog={catalog}
          subtitle={`${service.name} · ${visitTotals(service, zoneIds).minutes} min`}
          confirmHint={
            service.signal === 'team'
              ? 'Nada fica marcado por aqui: no fim, você pede à equipe.'
              : 'Nada fica marcado antes de Confirmar.'
          }
          depsKey={`${service.id}:${zoneIds.join(',')}:${preferredProfessionalId ?? 'any'}`}
          initialWhen={initialWhen}
          pick={(q) =>
            fetchPick({
              serviceId: service.id,
              variantIds: zoneIds,
              ...q,
              professionalId: preferredProfessionalId,
            })
          }
          loadDays={(from, to) =>
            fetchSlots({
              serviceId: service.id,
              variantIds: zoneIds,
              from,
              to,
              daysOnly: true,
              professionalId: preferredProfessionalId,
            })
          }
          notice={slotNotice}
          onSessionLost={onSessionLost}
          professionals={service.professionals ?? []}
          preferredProfessionalId={preferredProfessionalId}
          onPreferredProfessionalChange={(id) => {
            setPreferredProfessionalId(id)
            setSlot(null)
            setSlotNotice(null)
          }}
          onPick={(s) => {
            setSlot(s)
            setSlotNotice(null)
            setStep('review')
          }}
        />
      )}

      {step === 'review' && service && slot && (
        <Review
          service={service}
          zoneIds={zoneIds}
          line={line}
          slot={slot}
          preferredProfessionalId={preferredProfessionalId}
          onChange={() => setStep('service')}
          onSessionLost={onSessionLost}
          onResult={(r, professionalName, appointmentId) => {
            if (r === 'slot_taken') {
              setSlotNotice('Esse horário acabou de ser ocupado. Escolha outro.')
              setSlot(null)
              setStep('time')
              return
            }
            setBookedProfessionalName(professionalName)
            setBookedAppointmentId(appointmentId ?? null)
            setOutcome(r)
            setStep('done')
          }}
        />
      )}
    </>
  )
}

function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="cw-search">
      <Search aria-hidden="true" className="cw-i cw-search-icon" />
      <input
        type="search"
        className="cw-search-input"
        aria-label={label}
        placeholder={label}
        value={value}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

function ServiceList({
  catalog,
  line,
  onPick,
  onChangeLine,
}: {
  catalog: Catalog
  line: Line | null
  onPick: (s: CatalogService, preselectZoneIds?: string[]) => void
  onChangeLine: (() => void) | null
}) {
  const [query, setQuery] = useState('')
  const services = servicesForLine(catalog, line)
  const q = query.trim()
  const result = q ? searchCatalog(catalog, services, line, q) : null
  return (
    <main className="cw-main cw-flush">
      <div className="cw-search-wrap">
        <SearchField label="Procurar serviço ou zona" value={query} onChange={setQuery} />
        {onChangeLine && (
          <div className="cw-line-inline">
            <span>{line === 'feminino' ? 'Feminino' : line === 'masculino' ? 'Masculino' : 'Para quem é?'}</span>
            <button type="button" className="cw-link" onClick={onChangeLine}>
              Trocar
            </button>
            {result && (
              <span role="status" className="cw-results-count">
                {result.count} {result.count === 1 ? 'resultado' : 'resultados'}
              </span>
            )}
          </div>
        )}
        {!onChangeLine && result && (
          <span role="status" className="cw-results-count">
            {result.count} {result.count === 1 ? 'resultado' : 'resultados'}
          </span>
        )}
      </div>
      {result ? (
        result.groups.length === 0 ? (
          <div role="status" className="cw-empty cw-rise">
            <h2 className="cw-title">Nada encontrado para «{q}»</h2>
            <p className="cw-body">Pode ser um serviço que não se marca por aqui. A equipe responde no WhatsApp.</p>
            <button type="button" className="cw-btn cw-btn-secondary" onClick={() => setQuery('')}>
              Ver todos os serviços
            </button>
          </div>
        ) : (
          <nav aria-label="Resultados" className="cw-rows">
            {result.groups.map((g) => (
              <section key={g.service.id} aria-label={g.service.name}>
                <h2 className="cw-group-title">{g.service.name}</h2>
                {g.serviceMatched && (
                  <button type="button" className="cw-row" onClick={() => onPick(g.service)}>
                    <span className="cw-row-main">
                      <span className="cw-row-title">
                        <Highlight text={g.service.name} query={q} />
                      </span>
                      <span className="cw-muted">
                        {g.service.zones.length > 0
                          ? `${g.service.variantKindPlural ?? 'Opções'} à escolha`
                          : `${g.service.durationMinutes} min · ${formatPrice(g.service.priceCents)}`}
                      </span>
                    </span>
                    <ChevronRight aria-hidden="true" className="cw-i cw-chevron" />
                  </button>
                )}
                {g.combos.map((c) => {
                  const members = g.service.zones.filter((z) => c.zoneIds.includes(z.id))
                  const minutes = members.reduce((n, z) => n + z.durationMinutes, 0)
                  const names = members.map((z) => z.name).join(', ')
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="cw-row"
                      onClick={() => onPick(g.service, c.zoneIds)}
                    >
                      <span className="cw-row-main">
                        <span className="cw-row-title">
                          <Highlight text={c.name} query={q} />
                        </span>
                        <span className="cw-muted">
                          Combo · inclui {names} · {minutes} min · {formatPrice(c.priceCents)}
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="cw-i cw-chevron" />
                    </button>
                  )
                })}
                {g.zones.map((z) => (
                  <button key={z.id} type="button" className="cw-row" onClick={() => onPick(g.service, [z.id])}>
                    <span className="cw-row-main">
                      <span className="cw-row-title">
                        <Highlight text={z.name} query={q} />
                      </span>
                      <span className="cw-muted">
                        {g.service.variantKind ?? 'Zona'} · {z.durationMinutes} min · {formatPrice(z.priceCents)}
                      </span>
                    </span>
                    <ChevronRight aria-hidden="true" className="cw-i cw-chevron" />
                  </button>
                ))}
              </section>
            ))}
            <p className="cw-muted cw-margin cw-pad">Resultados agrupados pelo serviço. Tocar numa zona ou combo abre a escolha de zonas com ela já marcada.</p>
          </nav>
        )
      ) : services.length === 0 ? (
        <p className="cw-note cw-margin">Não há serviços para marcar aqui. Fale com a equipe pelo WhatsApp.</p>
      ) : (
        <ul className="cw-rows" aria-label="Serviços">
          {services.map((s) => {
            const zonesFrom = s.zones.length > 0 ? Math.min(...zonesForLine(s, line).map((z) => z.priceCents ?? Infinity)) : null
            return (
              <li key={s.id}>
                <button type="button" className="cw-row" onClick={() => onPick(s)}>
                  <span className="cw-row-main">
                    <span className="cw-row-title">{s.name}</span>
                    <span className="cw-muted">
                      {s.zones.length > 0
                        ? `${s.variantKindPlural ?? 'Opções'} à escolha${zonesFrom != null && Number.isFinite(zonesFrom) ? ` · desde ${formatPrice(zonesFrom)}` : ''}`
                        : `${s.durationMinutes} min · ${formatPrice(s.priceCents)}`}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="cw-i cw-chevron" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}

function ZoneStep({
  service,
  line,
  selected,
  onToggle,
  onToggleCombo,
  onNext,
}: {
  service: CatalogService
  line: Line | null
  selected: string[]
  onToggle: (id: string) => void
  onToggleCombo: (combo: CatalogCombo) => void
  onNext: () => void
}) {
  const [zoneQuery, setZoneQuery] = useState('')
  const allZones = zonesForLine(service, line)
  const zones = filterZones(allZones, zoneQuery)
  const allCombos = combosForLine(service, line)
  const combos = filterCombos(allCombos, allZones, zoneQuery)
  const totals = visitTotals(service, selected)
  const single = service.variantSelection === 'uma'
  const empty = zones.length === 0 && combos.length === 0
  return (
    <>
      <main className="cw-main cw-flush">
        <p className="cw-muted cw-margin">
          {service.name}.{' '}
          {single
            ? 'Escolha uma.'
            : allCombos.length > 0
              ? 'Escolha um combo ou uma ou mais zonas. O combo aplica-se sozinho quando todas as suas zonas estão marcadas.'
              : 'Escolha uma ou mais. A duração e o preço somam.'}
        </p>
        <div className="cw-search-wrap">
          <SearchField label={`Procurar ${(service.variantKind ?? 'opção').toLowerCase()}`} value={zoneQuery} onChange={setZoneQuery} />
        </div>
        {empty && (
          <p role="status" className="cw-note cw-margin">
            Nada encontrado para «{zoneQuery.trim()}».
          </p>
        )}
        {combos.length > 0 && (
          <fieldset className="cw-fieldset">
            <legend className="cw-group-title">Combos</legend>
            {combos.map((c) => {
              const members = allZones.filter((z) => c.zoneIds.includes(z.id))
              const minutes = members.reduce((n, z) => n + z.durationMinutes, 0)
              const listCents = members.every((z) => z.priceCents != null)
                ? members.reduce((n, z) => n + (z.priceCents ?? 0), 0)
                : null
              const save = listCents != null ? listCents - c.priceCents : null
              const on = c.zoneIds.every((id) => selected.includes(id))
              return (
                <label key={c.id} className={`cw-check-row${on ? ' is-on' : ''}`}>
                  <input
                    type="checkbox"
                    name="combo"
                    checked={on}
                    aria-label={`Combo ${c.name}`}
                    onChange={() => onToggleCombo(c)}
                  />
                  <span className="cw-row-main" aria-hidden="true">
                    <span className="cw-row-title">
                      <Highlight text={c.name} query={zoneQuery} />
                    </span>
                    <span className="cw-muted">
                      Inclui {members.map((z) => z.name).join(', ')} · {minutes} min
                      {save != null && save > 0 ? ` · economia ${formatPrice(save)}` : ''}
                    </span>
                  </span>
                  <span className="cw-muted" aria-hidden="true">
                    {formatPrice(c.priceCents)}
                  </span>
                </label>
              )
            })}
          </fieldset>
        )}
        <fieldset className="cw-fieldset">
          <legend className={combos.length > 0 ? 'cw-group-title' : 'cw-sr'}>
            {service.variantKindPlural ?? 'Opções'}
          </legend>
          {zones.map((z) => (
            <label key={z.id} className={`cw-check-row${selected.includes(z.id) ? ' is-on' : ''}`}>
              <input
                type={single ? 'radio' : 'checkbox'}
                name="zona"
                checked={selected.includes(z.id)}
                aria-label={z.name}
                onChange={() => onToggle(z.id)}
              />
              <span className="cw-row-title" aria-hidden="true">
                <Highlight text={z.name} query={zoneQuery} />
              </span>
              <span className="cw-muted" aria-hidden="true">
                {z.durationMinutes} min · {formatPrice(z.priceCents)}
              </span>
            </label>
          ))}
        </fieldset>
      </main>
      <footer className="cw-bar">
        <div role="status" className="cw-bar-sum">
          <span className="cw-muted">
            {selected.length} {selected.length === 1 ? 'opção' : 'opções'} · {totals.minutes} min
            {totals.combo ? ` · combo ${totals.combo.name}` : ''}
          </span>
          <strong>{formatPrice(totals.priceCents)}</strong>
          {totals.combo ? (
            <span className="cw-muted">economia {formatPrice(totals.combo.discountCents)}</span>
          ) : null}
        </div>
        <button type="button" className="cw-btn cw-btn-primary" disabled={selected.length === 0} onClick={onNext}>
          Ver horários
        </button>
      </footer>
    </>
  )
}

function Review({
  service,
  zoneIds,
  line,
  slot,
  preferredProfessionalId,
  onChange,
  onResult,
  onSessionLost,
}: {
  service: CatalogService
  zoneIds: string[]
  line: Line | null
  slot: Slot
  preferredProfessionalId: string | null
  onChange: () => void
  onResult: (r: Outcome | 'slot_taken', professionalName: string | null, appointmentId?: string | null) => void
  onSessionLost: () => void
}) {
  const [sending, setSending] = useState(false)
  const totals = visitTotals(service, zoneIds)
  const zones = service.zones.filter((z) => zoneIds.includes(z.id))
  const label = civilDayLabel(slot.date)
  const preferredName =
    preferredProfessionalId == null
      ? null
      : (service.professionals ?? []).find((p) => p.id === preferredProfessionalId)?.name ?? null

  async function confirm() {
    if (sending) return
    setSending(true)
    const res = await bookSlot({
      serviceId: service.id,
      variantIds: zoneIds,
      line,
      slotId: slot.id,
      professionalId: preferredProfessionalId,
    })
    if (res === 'unauthorized') return onSessionLost()
    if (res === 'error') {
      setSending(false)
      return onResult('error', null)
    }
    if (res.status === 'booked') {
      return onResult('booked', res.appointment.professionalName ?? preferredName, res.appointment.id)
    }
    if (res.status === 'pix_signal') return onResult('pix_signal', preferredName)
    if (res.status === 'signal_team') {
      return onResult(res.team === 'after_hours' ? 'signal_team_after_hours' : 'signal_team', null)
    }
    if (res.status === 'slot_taken') return onResult('slot_taken', null)
    if (res.status === 'paused') return onResult('paused', null)
    return onResult('error', null)
  }

  return (
    <>
      <main className="cw-main">
        <p className="cw-note">Esta página não pede pagamento nem senha.</p>
        <dl className="cw-dl cw-rise">
          {/* Cabeça do resumo: enfeite; a data, a hora e a duração estão nas linhas abaixo. */}
          <div className="cw-dl-head" aria-hidden="true">
            <DateTile date={slot.date} />
            <span className="cw-dl-head-main">
              <span className="cw-big">{slot.time}</span>
              <span className="cw-muted">{totals.minutes} min</span>
            </span>
          </div>
          <div><dt>Serviço</dt><dd>{service.name}</dd></div>
          {zones.length > 0 && (
            <div><dt>{service.variantKindPlural ?? 'Opções'}</dt><dd>{zones.map((z) => z.name).join(', ')}</dd></div>
          )}
          <div>
            <dt>Com</dt>
            <dd>{preferredName ?? 'Sem preferência'}</dd>
          </div>
          <div><dt>Quando</dt><dd>{label.weekday} {label.dayMonth}, {slot.time}</dd></div>
          <div><dt>Duração</dt><dd>{totals.minutes} min</dd></div>
          <div>
            <dt>Preço</dt>
            <dd>
              {formatPrice(totals.priceCents)}
              {totals.combo
                ? ` (combo ${totals.combo.name}, economia de ${formatPrice(totals.combo.discountCents)})`
                : ''}
            </dd>
          </div>
        </dl>
        {preferredProfessionalId == null && (service.professionals?.length ?? 0) > 1 && (
          <p className="cw-note" role="note">
            A clínica escolhe quem atende entre quem estiver livre neste horário (rodízio). O nome aparece no recibo do WhatsApp.
          </p>
        )}
        <p className="cw-notice" role="note">
          {service.signal === 'team'
            ? 'Este serviço pede um sinal e a equipe combina o pagamento com você. Nada é marcado por aqui: ao pedir, a equipe confirma o horário no WhatsApp.'
            : service.signal === 'pix'
              ? 'Este serviço pede um sinal. O Pix chega no WhatsApp e o horário só fica reservado depois do pagamento.'
              : 'Esta proposta vale por 30 min.'}
        </p>
        {service.signal !== 'team' && (
          <p className="cw-caption">Ao confirmar, você marca este horário. Isto não é consentimento para outros usos dos seus dados.</p>
        )}
      </main>
      <footer className="cw-bar cw-bar-col">
        <button type="button" className="cw-btn cw-btn-primary" disabled={sending} onClick={() => void confirm()}>
          {service.signal === 'team'
            ? sending ? 'A pedir…' : 'Pedir à equipe'
            : sending ? 'A confirmar…' : 'Confirmar'}
        </button>
        <button type="button" className="cw-btn cw-btn-text" disabled={sending} onClick={onChange}>
          Alterar
        </button>
      </footer>
    </>
  )
}

function Done({
  outcome,
  slot,
  professionalName,
  locationUrl,
  onExit,
  serviceId,
  appointmentId,
}: {
  outcome: Outcome
  slot: Slot | null
  professionalName: string | null
  locationUrl: string | null
  onExit: () => void
  serviceId: string | null
  appointmentId: string | null
}) {
  const label = slot ? civilDayLabel(slot.date) : null
  const copy: Record<Outcome, { title: string; body: string; tone: 'ok' | 'warn' }> = {
    booked: {
      title: 'Horário marcado',
      body: 'Enviamos um recibo no seu WhatsApp. Se não foi você quem marcou, toque em «Falar com a equipe» na mensagem.',
      tone: 'ok',
    },
    pix_signal: {
      title: 'Falta só o sinal',
      body: 'Enviamos o Pix do sinal no seu WhatsApp. O horário só fica reservado depois do pagamento.',
      tone: 'ok',
    },
    signal_team: {
      title: 'A equipe foi avisada',
      body: 'Este serviço pede um sinal. A equipe responde no seu WhatsApp para combinar o pagamento e confirmar o horário. Nada foi marcado ainda.',
      tone: 'ok',
    },
    signal_team_after_hours: {
      title: 'Pedido recebido',
      body: 'A equipe está fora do horário. Enviamos no seu WhatsApp quando ela volta; o horário só fica marcado depois de combinar o sinal.',
      tone: 'ok',
    },
    paused: {
      title: 'A equipe atende por aqui',
      body: 'Neste momento a marcação automática está em pausa. Fale com a equipe no WhatsApp para marcar.',
      tone: 'warn',
    },
    error: {
      title: 'Não foi possível confirmar',
      body: 'Nada foi marcado. Tente outra vez ou fale com a equipe no WhatsApp.',
      tone: 'warn',
    },
  }
  const c = copy[outcome]
  return (
    <ResultLayout
      tone={c.tone}
      title={c.title}
      onExit={onExit}
      // «Falta só o sinal» ainda não é festa: relógio em âmbar no lugar do boneco.
      figure={
        outcome === 'pix_signal' ? (
          <span className="cw-icon cw-icon-wait" aria-hidden="true">
            <Clock className="cw-i cw-i-lg" />
          </span>
        ) : undefined
      }
      gesto={outcome === 'paused' || outcome === 'signal_team' || outcome === 'signal_team_after_hours' ? 'acolher' : undefined}
      after={
        (outcome === 'booked' || outcome === 'pix_signal') && (
          <FeedbackCard purpose="book" appointmentId={appointmentId} serviceId={serviceId} />
        )
      }
    >
      {label && slot && (outcome === 'booked' || outcome === 'pix_signal') && (
        <p className="cw-result-when">
          {label.weekday} {label.dayMonth}, {slot.time}
          {professionalName ? ` · com ${professionalName}` : ''}
        </p>
      )}
      <p className="cw-body">{c.body}</p>
      {outcome === 'pix_signal' && (
        // DEC-232 (C-18): o andamento até ficar reservado. A hora-limite do Pix ainda não chega à página (Em aberto).
        <ol className="cw-track" aria-label="Andamento">
          <li className="is-done"><strong>Horário escolhido</strong></li>
          <li className="is-now"><strong>Pagar o sinal</strong><span>Pix no seu WhatsApp</span></li>
          <li><strong>Horário reservado</strong><span>A confirmação chega no WhatsApp</span></li>
        </ol>
      )}
      {outcome === 'booked' && <DirectionsLink url={locationUrl} />}
    </ResultLayout>
  )
}
