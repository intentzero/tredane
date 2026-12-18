import { ChevronRight, Clock, MoreVertical, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { PanelApiError, type ClinicConfigSnapshot, type PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { navigatePanel } from '../../routes'
import { BlockForm } from './BlockForm'
import { DateHoursForm } from './DateHoursForm'
import { Segmented } from './Segmented'
import { ClinicSheet } from './ClinicSheet'
import {
  changedDays,
  civilOf,
  CLINIC_SCOPE_ID,
  dateShortLabel,
  datedOf,
  describeDateHours,
  describeDay,
  describeWeek,
  formatPeriod,
  fromWeekDraft,
  openNow,
  personColor,
  personMark,
  toWeekDraft,
  windowsOf,
  type WeekDraft,
} from './clinicHours'
import { DayEditor } from './DayEditor'
import { HoursQuickSetup } from './HoursQuickSetup'
import { afterClinicHoursSaved, setupNextLabel, setupTarget } from './setupSteps'
import { coverageNote, hoursCoverage } from './hoursCoverage'
import { HoursWeekTable } from './HoursWeekTable'
import { BLOCK_REASON_LABELS, dayLabel, formatMinutes } from './format'
import { MonthCalendar, type CalendarEntry } from './MonthCalendar'
import { ShellSlot } from '../../shell/ShellSlot'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { UndoToast, useToast } from '../../states/UndoToast'
import { SetupTop } from './SetupTop'
import { Banner } from '../../states/Banner'
import { EmptyState } from '../../states/StatusScreens'

type Props = {
  tenantId: string
  snap: ClinicConfigSnapshot
  api: PanelApi
  generation: number
  onSaved: () => Promise<void>
}

const SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
type Ym = { year: number; month: number }
const shiftMonth = ({ year, month }: Ym, by: number): Ym => {
  const d = new Date(Date.UTC(year, month + by, 1))
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() }
}

/**
 * Horário da clínica (TEL-09; DEC-360): «Toda semana» sem datas, porque vale todas as semanas;
 * feriados e folgas à parte; quem segue este horário ao lado. Sem horário, a primeira vez é um
 * passo só ({@link HoursQuickSetup}). No desktop a semana edita-se na linha e grava pela barra
 * «Salvar horário»; no celular e no tablet cada dia abre numa folha que grava logo, com Desfazer.
 * Profissionais que seguem o da clínica mudam junto.
 */
export function ClinicHoursScreen({ tenantId, snap, api, generation, onSaved }: Props) {
  const saved = useMemo(() => toWeekDraft(windowsOf(snap, CLINIC_SCOPE_ID)), [snap])
  const [draft, setDraft] = useState<WeekDraft>(saved)
  // O que está gravado: o que o servidor diz ou, logo depois de gravar, o que se gravou (o
  // servidor chega a seguir). Quando o servidor muda e não há edição, o rascunho segue-o.
  const [baseline, setBaseline] = useState<WeekDraft>(saved)
  const lastSaved = useRef(saved)
  const savedKey = JSON.stringify(saved)
  useEffect(() => {
    if (changedDays(draft, lastSaved.current).length === 0) setDraft(saved)
    setBaseline(saved)
    lastSaved.current = saved
  }, [savedKey])
  const notice = useToast()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingDay, setEditingDay] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  // DEC-369 (3): «Adicionar» fecha um dia ou dá-lhe um horário diferente.
  const [addMode, setAddMode] = useState<'fechar' | 'horario'>('fechar')
  const [editingDate, setEditingDate] = useState<{ resourceId: string; civilDate: string } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const [showMonth, setShowMonth] = useState(false)
  const fo = { generation, expectGeneration: () => generation }
  const wide = useMediaQuery(MEDIA.desktop)
  const tz = snap.settings.timezone

  const professionals = snap.resources.filter((r) => r.kind === 'professional' && r.active)
  const followers = professionals.filter((p) => p.hoursMode === 'clinic')
  const own = professionals.filter((p) => p.hoursMode !== 'clinic')
  const changed = changedDays(draft, baseline)
  const dirty = changed.length > 0

  // DEC-163 (M-73): sem horário próprio da clínica, dizer o que vale de facto e oferecer
  // copiar o horário mais comum das profissionais. Nada grava até «Salvar horário».
  const noClinicHours = Object.values(baseline).every((d) => (d ?? []).length === 0)
  const ownWeeks = own.map((p) => toWeekDraft(windowsOf(snap, p.id)))
  const commonWeek = (() => {
    const tally = new Map<string, { week: WeekDraft; n: number }>()
    for (const w of ownWeeks) {
      const key = describeWeek(w)
      if (Object.values(w).every((d) => (d ?? []).length === 0)) continue
      const hit = tally.get(key)
      if (hit) hit.n += 1
      else tally.set(key, { week: w, n: 1 })
    }
    let best: { week: WeekDraft; n: number } | null = null
    for (const v of tally.values()) if (!best || v.n > best.n) best = v
    return best
  })()
  const commonPreset = (() => {
    if (!commonWeek) return null
    const key = describeWeek(commonWeek.week)
    const owners = own.filter((p) => describeWeek(toWeekDraft(windowsOf(snap, p.id))) === key)
    const label = owners.length === 1 ? `Igual à ${owners[0]!.name}` : 'Igual ao das profissionais'
    return { week: commonWeek.week, label: `${label} (${key})` }
  })()
  const setup = noClinicHours && !dirty
  // Primeiro horário: «Salvar e continuar» leva ao passo da configuração que falta a seguir.
  const nextLabel = setup ? setupNextLabel(afterClinicHoursSaved(snap), 'horario', snap) : undefined
  const [continueAfterSave, setContinueAfterSave] = useState(false)
  useEffect(() => {
    if (!continueAfterSave || windowsOf(snap, CLINIC_SCOPE_ID).length === 0) return
    setContinueAfterSave(false)
    // Para onde ir decide-o o snapshot que o servidor devolveu, não a previsão do rótulo.
    const step = setupTarget(snap, 'horario')
    if (step) navigatePanel({ kind: 'area', area: 'clinica', tenantId, ...step })
  }, [continueAfterSave, snap, tenantId])

  const now = Date.now()
  const todayIso = civilOf(now, tz)
  const [ym, setYm] = useState<Ym>(() => {
    const [y, m] = todayIso.split('-').map(Number)
    return { year: y!, month: m! - 1 }
  })
  const colorOf = (id: string) =>
    id === CLINIC_SCOPE_ID
      ? '#B42318'
      : personColor(
          Math.max(
            0,
            professionals.findIndex((p) => p.id === id),
          ),
        )
  const nameOf = (id: string) =>
    id === CLINIC_SCOPE_ID ? 'Clínica inteira' : (snap.resources.find((r) => r.id === id)?.name ?? 'Outro')
  const inScope = (id: string) => id === CLINIC_SCOPE_ID || professionals.some((p) => p.id === id)
  const entries: CalendarEntry[] = snap.blocks
    .filter((b) => inScope(b.resourceId))
    .map((b) => ({ id: b.id, startsAt: b.startsAt, endsAt: b.endsAt, color: colorOf(b.resourceId) }))
  const upcoming = snap.blocks
    .filter((b) => inScope(b.resourceId) && b.endsAt >= now)
    .sort((a, b) => a.startsAt - b.startsAt)
    .map((b) => ({ ...b, who: nameOf(b.resourceId), color: colorOf(b.resourceId) }))
  const nextClosure = upcoming.find((b) => b.resourceId === CLINIC_SCOPE_ID)
  const clinicBlocks = snap.blocks.filter((b) => b.resourceId === CLINIC_SCOPE_ID)
  const status = openNow(baseline, now, tz, clinicBlocks, datedOf(snap, CLINIC_SCOPE_ID))
  // DEC-369: datas com horário diferente da clínica e de quem tem horário próprio.
  const dateScopes = [
    { id: CLINIC_SCOPE_ID, label: 'Clínica inteira' },
    ...own.map((p) => ({ id: p.id, label: p.name })),
  ]
  const datedEntries = dateScopes.flatMap((sc) =>
    [...datedOf(snap, sc.id)].map(([civilDate, windows]) => ({
      key: `${sc.id}|${civilDate}`,
      resourceId: sc.id,
      civilDate,
      windows,
      who: nameOf(sc.id),
      color: colorOf(sc.id),
    })),
  )
  type Row =
    | { kind: 'block'; sort: string; block: (typeof upcoming)[number] }
    | { kind: 'date'; sort: string; entry: (typeof datedEntries)[number] }
  const rows: Row[] = [
    ...upcoming.map((b) => ({ kind: 'block' as const, sort: civilOf(b.startsAt, tz), block: b })),
    ...datedEntries.map((e) => ({ kind: 'date' as const, sort: e.civilDate, entry: e })),
  ].sort((a, b) => a.sort.localeCompare(b.sort))
  const editingEntry = editingDate
    ? datedEntries.find((e) => e.resourceId === editingDate.resourceId && e.civilDate === editingDate.civilDate)
    : undefined
  // DEC-163: sem semana da clínica não se diz «Fechada agora»; diz-se quem pode ser marcado.
  const note = coverageNote(hoursCoverage(snap))
  const statusText = note
    ? 'Sem horário da clínica'
    : status.open && status.closesAt != null
      ? `Aberta agora · fecha às ${formatMinutes(status.closesAt)}`
      : 'Fechada agora'

  async function guard(fn: () => Promise<void>, fallback: string) {
    setError(null)
    try {
      await fn()
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, fallback))
    }
  }

  async function saveHours() {
    setSaving(true)
    await guard(async () => {
      await api.setWeeklyWindows(tenantId, CLINIC_SCOPE_ID, fromWeekDraft(draft), fo)
      setBaseline(draft)
      await onSaved()
    }, 'Não foi possível salvar o horário. O que você editou continua aqui.')
    setSaving(false)
  }

  async function saveWeek(week: WeekDraft) {
    setSaving(true)
    // Só segue quando o botão o disse («Salvar e continuar»): uma clínica já pronta só guarda.
    const first = setup && nextLabel !== undefined
    await guard(async () => {
      await api.setWeeklyWindows(tenantId, CLINIC_SCOPE_ID, fromWeekDraft(week), fo)
      setDraft(week)
      setBaseline(week)
      await onSaved()
      if (first) setContinueAfterSave(true)
    }, 'Não foi possível salvar o horário. Tente de novo.')
    setSaving(false)
  }

  /** Folha do dia (celular e tablet): grava logo e oferece Desfazer, que repõe a semana anterior. */
  async function saveDay(day: number, windows: WeekDraft[number], also: number[]) {
    const before = draft
    const next: WeekDraft = { ...draft }
    for (const d of [day, ...also]) next[d] = windows.map((w) => ({ ...w }))
    setSaving(true)
    await guard(async () => {
      await api.setWeeklyWindows(tenantId, CLINIC_SCOPE_ID, fromWeekDraft(next), fo)
      setDraft(next)
      setBaseline(next)
      setEditingDay(null)
      const n = also.length
      const what = `${dayLabel(day).toLowerCase()}${n === 0 ? '' : ` e mais ${n} ${n === 1 ? 'dia' : 'dias'}`}`
      notice.show(`Horário de ${what} salvo`, () => void restoreWeek(before))
      await onSaved()
    }, 'Não foi possível salvar o dia. O que você editou continua aqui.')
    setSaving(false)
  }

  async function restoreWeek(week: WeekDraft) {
    setSaving(true)
    await guard(async () => {
      await api.setWeeklyWindows(tenantId, CLINIC_SCOPE_ID, fromWeekDraft(week), fo)
      setDraft(week)
      setBaseline(week)
      await onSaved()
    }, 'Não foi possível desfazer. Confira o horário e tente de novo.')
    setSaving(false)
  }

  async function followAll() {
    setSaving(true)
    await guard(async () => {
      for (const p of own) {
        await api.upsertResource(
          tenantId,
          { kind: 'professional', name: p.name, active: p.active, hoursMode: 'clinic' },
          { resourceId: p.id, ...fo },
        )
      }
      setConfirmAll(false)
      await onSaved()
    }, 'Não foi possível mudar todas agora. Tente de novo.')
    setSaving(false)
  }

  async function removeClosure(id: string) {
    setSaving(true)
    await guard(async () => {
      await api.deleteBlock(tenantId, id, fo)
      setRemoving(null)
      await onSaved()
    }, 'Não foi possível remover. Tente de novo.')
    setSaving(false)
  }

  const removingBlock = upcoming.find((b) => b.id === removing)
  const changedLabel =
    changed.length === 1
      ? `Horário de ${dayLabel(changed[0]!).toLowerCase()} alterado`
      : `Horário de ${changed.map((d) => SHORT[d]!.toLowerCase()).join(', ')} alterado`

  return (
    <div className="clinic-stack clinic-form hours-screen">
      {/* DEC-175: título e voltar vêm da moldura (cabeçalho de página / cabeçalho único). */}
      {wide ? (
        // DEC-183: no desktop, o estado e o horário em vigor ocupam o cabeçalho.
        <ShellSlot>
          <div className="clinic-bar-ctx">
            <span className="hours-status" data-open={status.open}>
              <Clock aria-hidden size={14} strokeWidth={2.2} />
              {statusText}
            </span>
            {note ? null : <span className="clinic-bar-text">{describeWeek(baseline)}</span>}
          </div>
        </ShellSlot>
      ) : null}
      {wide && !nextClosure ? null : (
        <section className="hours-summary" aria-label="Resumo do horário">
          {wide ? null : (
            <>
              <span className="hours-status" data-open={status.open}>
                <Clock aria-hidden size={14} strokeWidth={2.2} />
                {statusText}
              </span>
              {note ? null : <p className="hours-summary-week">{describeWeek(baseline)}</p>}
            </>
          )}
          {nextClosure ? (
            <p className="hours-summary-closure">
              <strong>Fechada {formatPeriod(nextClosure.startsAt, nextClosure.endsAt, tz)}</strong> ·{' '}
              {BLOCK_REASON_LABELS[nextClosure.reason] ?? nextClosure.reason}
            </p>
          ) : null}
        </section>
      )}

      {setup ? <SetupTop tenantId={tenantId} snap={snap} current="horario" /> : null}
      {setup ? (
        <HoursQuickSetup
          note={note}
          common={commonPreset}
          followers={followers.map((p) => p.name)}
          saving={saving}
          nextLabel={nextLabel}
          onSave={(week) => void saveWeek(week)}
        />
      ) : null}

      <div className="hours-layout">
      {setup ? null : (
        <section className="clinic-section hours-week" aria-labelledby="week-h">
          <div className="hours-section-head">
            <h3 id="week-h" className="panel-legend">
              Toda semana
            </h3>
            <span className="hours-section-note">Vale para todas as semanas</span>
          </div>
          {wide ? (
            <HoursWeekTable value={draft} changed={changed} onChange={setDraft} />
          ) : (
            <ul className="clinic-rows hours-days">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                const list = draft[d] ?? []
                return (
                  <li key={d}>
                    <Button
                      className="clinic-row clinic-row-btn hours-day-btn"
                      aria-label={`${dayLabel(d)}, ${
                        list.length === 0
                          ? 'fechada'
                          : list.map((w) => `${formatMinutes(w.startMinute)} às ${formatMinutes(w.endMinute)}`).join(' e ')
                      }. Editar`}
                      onPress={() => setEditingDay(d)}
                    >
                      <span className="hours-day-name">{SHORT[d]}</span>
                      <span className="hours-day-text" data-closed={list.length === 0}>
                        {describeDay(list)}
                      </span>
                      <ChevronRight aria-hidden size={18} strokeWidth={2} />
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="clinic-footnote">
            Horas de 15 em 15 min, no fuso de {tz === 'America/Sao_Paulo' ? 'Brasília' : tz}. Horários já marcados
            não mudam.
          </p>
        </section>
      )}

      <div className="hours-side">
      <section className="clinic-section" aria-labelledby="off-h">
        <div className="hours-section-head">
          <h3 id="off-h" className="panel-legend">
            Feriados e folgas
          </h3>
          <Button className="panel-btn panel-btn-ghost hours-add" onPress={() => setAdding(true)}>
            <Plus aria-hidden size={16} strokeWidth={2.2} /> Adicionar
          </Button>
        </div>
        <p className="clinic-footnote hours-side-lead">
          Dias em que a clínica fecha, alguém da equipe não atende ou o horário é diferente.
        </p>
        <ul className="clinic-rows">
          {rows.length === 0 ? (
            <EmptyState compact as="li" description="Nada marcado daqui para a frente." />
          ) : null}
          {rows.map((r) =>
            r.kind === 'date' ? (
              <li key={r.entry.key} className="clinic-row">
                <i className="clinic-row-bar" style={{ background: r.entry.color }} />
                <span className="clinic-row-main">
                  <strong>{r.entry.who} · horário diferente</strong>
                  <span>
                    {dateShortLabel(r.entry.civilDate)} · {describeDateHours(r.entry.windows)}
                  </span>
                </span>
                <Button
                  className="clinic-row-x"
                  aria-label={`Editar horário diferente de ${r.entry.who} em ${dateShortLabel(r.entry.civilDate)}`}
                  onPress={() => setEditingDate({ resourceId: r.entry.resourceId, civilDate: r.entry.civilDate })}
                >
                  <MoreVertical aria-hidden size={18} strokeWidth={2} />
                </Button>
              </li>
            ) : (
              <li key={r.block.id} className="clinic-row">
                <i className="clinic-row-bar" style={{ background: r.block.color }} />
                <span className="clinic-row-main">
                  <strong>
                    {r.block.who} · {BLOCK_REASON_LABELS[r.block.reason] ?? r.block.reason}
                  </strong>
                  <span>{formatPeriod(r.block.startsAt, r.block.endsAt, tz)}</span>
                </span>
                <Button
                  className="clinic-row-x"
                  aria-label={`Opções de ${r.block.who}, ${BLOCK_REASON_LABELS[r.block.reason] ?? r.block.reason} de ${formatPeriod(r.block.startsAt, r.block.endsAt, tz)}`}
                  onPress={() => setRemoving(r.block.id)}
                >
                  <MoreVertical aria-hidden size={18} strokeWidth={2} />
                </Button>
              </li>
            ),
          )}
        </ul>
        <Button className="panel-btn panel-btn-ghost hours-month-toggle" onPress={() => setShowMonth(!showMonth)}>
          {showMonth ? 'Esconder o mês' : 'Ver mês inteiro'}
        </Button>
        {showMonth ? (
          <MonthCalendar
            year={ym.year}
            month={ym.month}
            entries={entries}
            timezone={tz}
            todayIso={todayIso}
            onPrev={() => setYm(shiftMonth(ym, -1))}
            onNext={() => setYm(shiftMonth(ym, 1))}
          />
        ) : null}
      </section>

      <section className="clinic-section" aria-labelledby="own-h">
        <h3 id="own-h" className="panel-legend">
          Quem segue este horário
        </h3>
        {followers.length > 0 ? (
          <p className="hours-followers">
            <strong>{followers.map((p) => p.name).join(' e ')}</strong>{' '}
            {followers.length === 1 ? 'atende' : 'atendem'} neste horário e{' '}
            {followers.length === 1 ? 'muda' : 'mudam'} junto com ele.
          </p>
        ) : null}
        {own.length === 0 ? (
          <p className="clinic-footnote">Todas as profissionais seguem o horário da clínica.</p>
        ) : (
          <>
            <ul className="clinic-rows">
              {own.map((p) => (
                <li key={p.id}>
                  <Button
                    className="clinic-row clinic-row-btn"
                    onPress={() =>
                      navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'profissional', entityId: p.id })
                    }
                  >
                    <span className="clinic-row-main">
                      <strong>{p.name} · horário próprio</strong>
                      <span>{describeWeek(toWeekDraft(windowsOf(snap, p.id)))}</span>
                    </span>
                    <ChevronRight aria-hidden size={18} strokeWidth={2} />
                  </Button>
                </li>
              ))}
            </ul>
            {confirmAll ? (
              <Banner
                tone="warn"
                role="alert"
                inline
                action={
                  <>
                    <Button className="panel-btn panel-btn-ghost" onPress={() => setConfirmAll(false)} isDisabled={saving}>
                      Cancelar
                    </Button>
                    <Button className="panel-btn panel-btn-primary" onPress={() => void followAll()} isDisabled={saving}>
                      {saving ? 'Mudando…' : 'Confirmar'}
                    </Button>
                  </>
                }
              >
                <p>
                  {own.length === 1 ? 'Esta profissional passa' : `Estas ${own.length} profissionais passam`} a seguir
                  o horário da clínica. O horário próprio {own.length === 1 ? 'deixa' : 'deixam'} de valer; os
                  horários já marcados continuam.
                </p>
              </Banner>
            ) : noClinicHours ? (
              // Seguir um horário vazio fecharia a agenda de todas: só depois de a clínica ter horário.
              <p className="clinic-footnote">
                «Todas seguem o da clínica» fica disponível quando a clínica tiver horário.
              </p>
            ) : (
              <Button className="panel-btn panel-btn-secondary" onPress={() => setConfirmAll(true)}>
                {own.length === 1 ? 'Passar a seguir o da clínica' : 'Todas seguem o da clínica…'}
              </Button>
            )}
          </>
        )}
      </section>
      </div>
      </div>

      {error ? (
        <p className="clinic-form-error" role="alert">
          {error}
        </p>
      ) : null}

      {dirty ? (
        <>
          <div className="hours-savebar" role="region" aria-label="Alterações no horário">
            <p>
              <strong>{changedLabel}, ainda não salvo.</strong>
              {followers.length > 0 ? ` Muda também a agenda de ${followers.map((p) => p.name).join(' e ')}.` : ''}
            </p>
            <div className="clinic-footer-actions">
              <Button className="panel-btn panel-btn-ghost" isDisabled={saving} onPress={() => setDraft(baseline)}>
                Descartar
              </Button>
              <Button className="panel-btn panel-btn-primary" isDisabled={saving} onPress={() => void saveHours()}>
                {saving ? 'Salvando…' : 'Salvar horário'}
              </Button>
            </div>
          </div>
          <div className="panel-sticky-clearance" aria-hidden="true" />
        </>
      ) : null}

      <ClinicSheet
        isOpen={editingDay !== null}
        onOpenChange={(o) => (o ? undefined : setEditingDay(null))}
        title={editingDay ? dayLabel(editingDay) : ''}
      >
        {editingDay ? (
          <DayEditor
            key={editingDay}
            day={editingDay}
            value={draft[editingDay] ?? []}
            followers={followers.map((p) => p.name)}
            saving={saving}
            onSave={(windows, also) => void saveDay(editingDay, windows, also)}
          />
        ) : null}
      </ClinicSheet>

      <UndoToast toast={notice.toast} onDismiss={notice.dismiss} />

      <ClinicSheet
        isOpen={adding}
        onOpenChange={(o) => {
          setAdding(o)
          if (!o) setAddMode('fechar')
        }}
        title={addMode === 'fechar' ? 'Folga ou fechamento' : 'Horário diferente num dia'}
      >
        <Segmented
          label="O que muda nesse dia"
          role="radio"
          value={addMode}
          options={[
            { id: 'fechar', label: 'Fechar' },
            { id: 'horario', label: 'Horário diferente' },
          ]}
          onChange={setAddMode}
        />
        {addMode === 'horario' ? (
          <DateHoursForm
            tenantId={tenantId}
            api={api}
            generation={generation}
            timezone={tz}
            scopes={dateScopes}
            followers={followers.map((p) => p.name)}
            onCancel={() => setAdding(false)}
            onSaved={async (message) => {
              setAdding(false)
              setAddMode('fechar')
              notice.show(message)
              await onSaved()
            }}
          />
        ) : (
        <BlockForm
          tenantId={tenantId}
          api={api}
          generation={generation}
          timezone={tz}
          scopes={[
            { id: CLINIC_SCOPE_ID, label: 'Clínica inteira', hint: 'Ninguém agenda', color: '#B42318' },
            ...professionals.map((p, i) => ({
              id: p.id,
              label: p.name,
              hint: p.hoursMode === 'clinic' ? 'Segue o horário da clínica' : 'Horário próprio',
              color: personColor(i),
              mark: personMark(i, p.name),
            })),
          ]}
          reasons={['folga', 'ferias', 'feriado', 'manutencao', 'outro']}
          initialReason="feriado"
          saveLabel="Salvar"
          onCancel={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false)
            await onSaved()
          }}
        />
        )}
      </ClinicSheet>

      <ClinicSheet
        isOpen={editingEntry !== undefined}
        onOpenChange={(o) => (o ? undefined : setEditingDate(null))}
        title={editingEntry ? `${editingEntry.who} · ${dateShortLabel(editingEntry.civilDate)}` : ''}
      >
        {editingEntry ? (
          <DateHoursForm
            key={editingEntry.key}
            tenantId={tenantId}
            api={api}
            generation={generation}
            timezone={tz}
            scopes={[{ id: editingEntry.resourceId, label: editingEntry.who }]}
            initial={{ civilDate: editingEntry.civilDate, windows: editingEntry.windows }}
            followers={editingEntry.resourceId === CLINIC_SCOPE_ID ? followers.map((p) => p.name) : []}
            onCancel={() => setEditingDate(null)}
            onSaved={async (message) => {
              setEditingDate(null)
              notice.show(message)
              await onSaved()
            }}
          />
        ) : null}
      </ClinicSheet>

      <ModalOverlay
        isOpen={removingBlock !== undefined}
        onOpenChange={(o) => (o ? undefined : setRemoving(null))}
        isDismissable
        className="panel-overlay panel-choice-overlay"
      >
        <Modal className="panel-choice-modal">
          <Dialog className="panel-sheet panel-choice-sheet" aria-labelledby="rm-title">
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading slot="title" id="rm-title" className="panel-title panel-choice-title">
              Remover {removingBlock ? `${removingBlock.who} · ${BLOCK_REASON_LABELS[removingBlock.reason] ?? removingBlock.reason}` : ''}?
            </Heading>
            <p className="clinic-footnote">
              {removingBlock ? formatPeriod(removingBlock.startsAt, removingBlock.endsAt, tz) : ''}. Os horários nesse
              período voltam a ficar livres para agendar.
            </p>
            <div className="clinic-footer-actions">
              <Button className="panel-btn panel-btn-ghost" onPress={() => setRemoving(null)} isDisabled={saving}>
                Cancelar
              </Button>
              <Button
                className="panel-btn panel-btn-danger"
                isDisabled={saving}
                onPress={() => removing && void removeClosure(removing)}
              >
                {saving ? 'Removendo…' : 'Remover'}
              </Button>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>
    </div>
  )
}
