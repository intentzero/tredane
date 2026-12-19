import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Catalog, CatalogProfessional, EmptyDay, PickPage, PickQuery, PickResult, PickWhen, Slot, SlotsResult } from './api'
import { AskTimeSheet } from './AskTimeSheet'
import { CalendarSheet } from './CalendarSheet'
import { addDays, civilDayLabel, nextFreeWhen, nextToLabel, pickHeading } from './booking-model'
import { avatarInitials } from '../ui/avatarInitials'
import { CalendarDays } from 'lucide-react'
import { spokenClock, type ClockText } from '../panel/format/hour'

function emptyCopy(reason: PickPage['emptyReason']): string {
  if (reason === 'closed') return 'A clínica está fechada neste dia.'
  if (reason === 'ended') return 'A clínica já encerrou hoje.'
  if (reason === 'past') return 'Esse período já passou.'
  return 'Sem horários nesta altura.'
}

type Part = 'manha' | 'tarde' | 'noite'
const PART_LABEL: Record<Part, string> = { manha: 'Manhã', tarde: 'Tarde', noite: 'Noite' }
const partOf = (time: string): Part => (time < '12:00' ? 'manha' : time < '18:00' ? 'tarde' : 'noite')

/** Dias lidos para saber quais estão fechados ou cheios (as cápsulas e o calendário). */
const STRIP_DAYS = 7

function whenKey(w: PickWhen | null): string {
  return w == null ? 'auto' : typeof w === 'string' ? w : `date:${w.date}:${w.dayPart ?? ''}`
}

/**
 * Passo «Quando?» (DEC-227, Proposto): faixa de dias, 3 horas sugeridas pelo servidor (marcações
 * confirmadas atraem as seguintes; hora pedida primeiro) e uma fila curada do dia que se desliza na
 * horizontal. O servidor nunca envia a agenda completa; «Outra hora?» pergunta uma hora pontual.
 */
export function TimeStep({
  catalog,
  subtitle,
  depsKey,
  pick,
  loadDays,
  notice,
  onPick,
  onSessionLost,
  initialWhen = null,
  professionals = [],
  preferredProfessionalId = null,
  onPreferredProfessionalChange,
  selectedSlotId,
  lead = null,
  confirmHint = 'Nada fica marcado antes de Confirmar.',
}: {
  catalog: Catalog
  /** Linha por baixo do título: serviço e duração. */
  subtitle: string
  /** Muda quando o pedido muda (serviço, zonas, marcação, preferência): volta ao início. */
  depsKey: string
  pick: (q: PickQuery) => Promise<PickResult>
  /** Calendário do mês: primeira hora de cada dia do horizonte. */
  loadDays: (from: string, to: string) => Promise<SlotsResult>
  notice: string | null
  onPick: (s: Slot) => void
  onSessionLost: () => void
  /** Conveniência pedida no chat; null = a primeira com vaga. */
  initialWhen?: PickWhen | null
  /** DEC-218: profissionais do serviço; com 0–1 o bloco «Quem prefere?» esconde-se. */
  professionals?: CatalogProfessional[]
  /** null = Sem preferência. */
  preferredProfessionalId?: string | null
  onPreferredProfessionalChange?: (id: string | null) => void
  /** DEC-232 (remarcar num passo): definido (mesmo null) = as horas são escolhas marcáveis. */
  selectedSlotId?: string | null
  /** Bloco antes de «Quem prefere?» (p. ex. hora atual e nova ao remarcar). */
  lead?: ReactNode
  /** Frase por baixo das horas: o que acontece no último passo (DEC-287: «Pedir à equipe»). */
  confirmHint?: string
}) {
  const [when, setWhen] = useState<PickWhen | null>(initialWhen)
  const [requestedTime, setRequestedTime] = useState<ClockText | null>(null)
  const [page, setPage] = useState<PickPage | 'loading' | 'error'>('loading')
  const [days, setDays] = useState<{ slotDates: Set<string>; empty: EmptyDay[] } | null>(null)
  const [retry, setRetry] = useState(0)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [activePart, setActivePart] = useState<Part | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const pickRef = useRef(pick)
  pickRef.current = pick
  const loadDaysRef = useRef(loadDays)
  loadDaysRef.current = loadDays
  const stableLoadDays = useCallback((from: string, to: string) => loadDaysRef.current(from, to), [])
  const seenDeps = useRef(depsKey)

  // Remarcar num passo: ao escolher, o rodapé cresce (botão «Remarcar para…») e podia tapar a hora
  // escolhida. Traz o botão para a vista acima do rodapé fixo.
  useEffect(() => {
    if (!selectedSlotId) return
    const chosen = document.querySelector<HTMLElement>('.cw-time.is-on')
    if (!chosen || typeof chosen.scrollIntoView !== 'function') return
    const bar = document.querySelector<HTMLElement>('.cw-bar')
    chosen.style.scrollMarginBottom = `${(bar?.offsetHeight ?? 0) + 12}px`
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    chosen.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [selectedSlotId])

  // O pedido mudou (outro serviço, zonas, preferência): recomeça pela primeira conveniência com vaga.
  useEffect(() => {
    if (seenDeps.current === depsKey) return
    seenDeps.current = depsKey
    setWhen(initialWhen)
    setRequestedTime(null)
  }, [depsKey, initialWhen])

  // Faixa de dias: só diz quais dias têm vaga (sem contar quantas).
  useEffect(() => {
    let cancelled = false
    void loadDaysRef.current(catalog.today, addDays(catalog.today, STRIP_DAYS - 1)).then((res) => {
      if (cancelled || res.kind !== 'ok') return
      setDays({ slotDates: new Set(res.slots.map((x) => x.date)), empty: res.emptyDays })
    })
    return () => {
      cancelled = true
    }
  }, [depsKey, catalog.today, retry])

  useEffect(() => {
    let cancelled = false
    setPage('loading')
    void pickRef
      .current({ when: when ?? 'agora', requestedTime })
      .then((res) => {
        if (cancelled) return
        if (res.kind === 'unauthorized') return onSessionLost()
        if (res.kind === 'error') return setPage('error')
        // Sem conveniência pedida e «Agora» vazio: salta para o primeiro dia com vaga.
        if (when == null && res.slots.length === 0 && res.nextAvailable) return setWhen({ date: res.nextAvailable.date })
        setPage(res)
      })
    return () => {
      cancelled = true
    }
    // `when` e a hora pedida são o pedido; `retry` refaz depois de um erro.
  }, [depsKey, whenKey(when), requestedTime, retry, onSessionLost])

  const done = typeof page === 'object' ? page : null
  const shown = done?.slots ?? []
  const rail = done?.rail ?? []
  const firstSuggested = shown[0]?.time ?? null

  // A fila abre já posicionada na primeira hora sugerida.
  useEffect(() => {
    const el = railRef.current
    if (!el || !firstSuggested) return
    const target = el.querySelector<HTMLElement>(`[data-time="${firstSuggested}"]`)
    if (target) el.scrollLeft = Math.max(0, target.offsetLeft - 16)
    setActivePart(partOf(firstSuggested))
  }, [done?.date, firstSuggested, moreOpen])

  function onRailScroll() {
    const el = railRef.current
    if (!el) return
    let cur: Part | null = null
    el.querySelectorAll<HTMLElement>('[data-first]').forEach((n) => {
      if (n.offsetLeft - 16 <= el.scrollLeft + 40) cur = n.dataset.first as Part
    })
    if (cur && cur !== activePart) setActivePart(cur)
  }

  function jumpTo(part: Part) {
    const el = railRef.current
    const target = el?.querySelector<HTMLElement>(`[data-first="${part}"]`)
    if (!el || !target) return
    el.scrollTo?.({ left: Math.max(0, target.offsetLeft - 16), behavior: 'smooth' })
    setActivePart(part)
  }

  const showPref = professionals.length > 1 && onPreferredProfessionalChange
  const selectedDate = done?.date ?? null
  const dateChoice = when != null && typeof when !== 'string' ? when.date : null
  const emptyReasonOf = (d: string) => (days && !days.slotDates.has(d) ? days.empty.find((e) => e.date === d)?.reason ?? null : null)
  const tomorrow = addDays(catalog.today, 1)
  const afterTomorrow = addDays(catalog.today, 2)
  const dayNote = (d: string) => {
    const off = emptyReasonOf(d)
    return off === 'ended' ? 'encerrado' : off === 'closed' ? 'fechado' : off === 'full' ? 'cheio' : null
  }
  const shortDay = (d: string) => {
    const l = civilDayLabel(d)
    return `${l.weekday.charAt(0).toUpperCase()}${l.weekday.slice(1)} ${l.short}`
  }
  // C-40/C-51: conveniências em cápsulas; outro dia fica em «Outra data».
  const chips: { key: string; label: string; date: string; when: PickWhen }[] = [
    { key: 'agora', label: 'Agora', date: catalog.today, when: 'agora' },
    { key: 'amanha', label: 'Amanhã', date: tomorrow, when: { date: tomorrow } },
    { key: 'd2', label: shortDay(afterTomorrow), date: afterTomorrow, when: { date: afterTomorrow } },
  ]
  const outsideChips = selectedDate != null && !chips.some((c) => c.date === selectedDate) ? selectedDate : null
  const railParts = new Set(rail.map((r) => partOf(r.time)))
  const preferredName = professionals.find((p) => p.id === preferredProfessionalId)?.name ?? null
  return (
    <main className="cw-main cw-flush">
      {subtitle && <p className="cw-muted cw-margin">{subtitle}</p>}
      {lead}
      <div className="cw-wchips cw-margin" role="radiogroup" aria-label="Quando prefere?">
        {chips.map((c) => {
          const note = dayNote(c.date)
          const on = selectedDate === c.date
          return (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={note != null || undefined}
              className={`cw-wchip${on ? ' is-on' : ''}${note ? ' is-full' : ''}`}
              onClick={() => {
                if (note) return
                setRequestedTime(null)
                setWhen(c.when)
              }}
            >
              {c.label}
              {note && <span className="cw-wchip-note"> · {note}</span>}
            </button>
          )
        })}
        {outsideChips && (
          <button type="button" role="radio" aria-checked="true" className="cw-wchip is-on" onClick={() => setCalendarOpen(true)}>
            {shortDay(outsideChips)}
          </button>
        )}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={calendarOpen}
          className="cw-wchip cw-wchip-other"
          onClick={() => setCalendarOpen(true)}
        >
          <CalendarDays aria-hidden="true" className="cw-i cw-i-sm" />
          Outra data
        </button>
      </div>
      {showPref && (
        <div className="cw-pref cw-margin">
          <p className="cw-pref-label" id="cw-pref-label">
            Quem prefere?
          </p>
          <div className="cw-pref-chips" role="radiogroup" aria-labelledby="cw-pref-label">
            <button
              type="button"
              role="radio"
              aria-checked={preferredProfessionalId == null}
              className={`cw-pref-chip${preferredProfessionalId == null ? ' is-on' : ''}`}
              onClick={() => onPreferredProfessionalChange(null)}
            >
              Sem preferência
            </button>
            {professionals.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={preferredProfessionalId === p.id}
                className={`cw-pref-chip${preferredProfessionalId === p.id ? ' is-on' : ''}`}
                onClick={() => onPreferredProfessionalChange(p.id)}
              >
                <span className="cw-pref-av" aria-hidden="true">
                  {avatarInitials(p.name) || '?'}
                </span>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {notice && (
        <p role="alert" className="cw-alert cw-margin">
          {notice}
        </p>
      )}
      <section className="cw-slots-card cw-margin" aria-labelledby="cw-pick-title" aria-busy={page === 'loading' || undefined}>
        {done && (
          <div className="cw-slots-head">
            <h2 id="cw-pick-title" className="cw-slots-title">
              {pickHeading(done.date, catalog.today)}
            </h2>
            {selectedSlotId === undefined && shown.length > 0 && <span className="cw-slots-hint">toque para rever</span>}
          </div>
        )}
        {page === 'loading' && (
          <p role="status" className="cw-muted">
            Procurando horários…
          </p>
        )}
        {page === 'error' && (
          <div className="cw-slots-empty">
            <p role="alert" className="cw-alert">
              Não foi possível carregar os horários.
            </p>
            <button type="button" className="cw-btn cw-btn-secondary" onClick={() => setRetry((n) => n + 1)}>
              Tentar outra vez
            </button>
          </div>
        )}
        {done && done.earliestPossible && shown.length > 0 && (
          <p role="status" className="cw-lead-note">
            O mais cedo possível é às {spokenClock(done.earliestPossible)}.
          </p>
        )}
        {done && shown.length > 0 && (
          <div className="cw-times cw-times-pick">
            {shown.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`cw-time${selectedSlotId === s.id ? ' is-on' : ''}`}
                aria-pressed={selectedSlotId !== undefined ? selectedSlotId === s.id : undefined}
                // DEC-336 (B): o nome inteiro («10:45, logo depois da sua Depilação»); à vista só «logo depois».
                aria-label={s.nextTo ? `${s.time}, ${nextToLabel(s.nextTo).short}${nextToLabel(s.nextTo).rest}` : undefined}
                onClick={() => onPick(s)}
              >
                {s.time}
                {s.nextTo ? (
                  <span className="cw-time-sub cw-time-next" aria-hidden="true">
                    {nextToLabel(s.nextTo).short}
                  </span>
                ) : (
                  preferredName && (
                    // O nome já está escolhido em «Quem prefere?»: só aparência, fora do nome do botão.
                    <span className="cw-time-sub" aria-hidden="true">
                      com {preferredName}
                    </span>
                  )
                )}
              </button>
            ))}
          </div>
        )}
        {done && shown.length > 0 && (
          <button
            type="button"
            className="cw-btn cw-btn-text cw-slots-more"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
          >
            {moreOpen ? 'Menos horários' : 'Outros horários'}
          </button>
        )}
        {done && shown.length > 0 && moreOpen && (
          <div className="cw-rail-block">
            <div className="cw-parts" role="group" aria-label="Ir para o período">
              {(['manha', 'tarde', 'noite'] as const).map((part) => (
                <button
                  key={part}
                  type="button"
                  aria-pressed={activePart === part}
                  disabled={!railParts.has(part)}
                  className={`cw-pref-chip${activePart === part ? ' is-on' : ''}`}
                  onClick={() => jumpTo(part)}
                >
                  {PART_LABEL[part]}
                </button>
              ))}
            </div>
            <div className="cw-rail-wrap">
              <div ref={railRef} className="cw-rail" role="group" aria-label="Outros horários" onScroll={onRailScroll}>
                {rail.map((s, i) => {
                  const part = partOf(s.time)
                  const first = i === 0 || partOf(rail[i - 1]!.time) !== part
                  return (
                    <div key={s.id} className="cw-rail-item" data-time={s.time} data-first={first ? part : undefined}>
                      <span className="cw-rail-head">{first ? PART_LABEL[part] : ''}</span>
                      <button
                        type="button"
                        className={`cw-time${selectedSlotId === s.id ? ' is-on' : ''}`}
                        aria-pressed={selectedSlotId !== undefined ? selectedSlotId === s.id : undefined}
                        onClick={() => onPick(s)}
                      >
                        {s.time}
                      </button>
                    </div>
                  )
                })}
                <div className="cw-rail-item cw-rail-ask">
                  <span className="cw-rail-head" />
                  <button type="button" className="cw-time cw-time-ask" aria-haspopup="dialog" onClick={() => setAskOpen(true)}>
                    Outra hora?
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {done && shown.length === 0 && (
          <div className="cw-slots-empty" role="status">
            <p className="cw-empty-pick-title">{emptyCopy(done.emptyReason)}</p>
            {done.nextAvailable && (
              <button type="button" className="cw-btn cw-btn-secondary" onClick={() => onPick(done.nextAvailable!)}>
                Próximo livre: {nextFreeWhen(done.nextAvailable.date, catalog.today)}, {spokenClock(done.nextAvailable.time)}
              </button>
            )}
            <p className="cw-muted">Nenhum serve? Fale com a equipe no WhatsApp.</p>
          </div>
        )}
      </section>
      {done && <p className="cw-muted cw-margin">{confirmHint}</p>}
      {askOpen && selectedDate && (
        <AskTimeSheet
          dayLabel={pickHeading(selectedDate, catalog.today)}
          when={{ date: selectedDate }}
          pick={pick}
          onSessionLost={onSessionLost}
          onClose={() => setAskOpen(false)}
          onChoose={(slot) => {
            setAskOpen(false)
            onPick(slot)
          }}
        />
      )}
      {calendarOpen && (
        <CalendarSheet
          catalog={catalog}
          selected={dateChoice}
          loadDays={stableLoadDays}
          onSessionLost={onSessionLost}
          onClose={() => setCalendarOpen(false)}
          onPick={(date, wish) => {
            setCalendarOpen(false)
            setRequestedTime(wish.requestedTime)
            setWhen({ date, dayPart: wish.dayPart })
          }}
        />
      )}
    </main>
  )
}
