import { useId, useState } from 'react'
import { adminErrorMessage, type TenantTime, type TimeEntry, type TimeKind } from '../api'
import { useAdminApi } from '../useAdminApi'
import { CostDialog } from './RateDialogs'
import { formatBrl, formatDay, formatMinutes, monthName, stepOn } from './costFormat'
import { DateTimeInput } from '../../ui/DateTimeInput'

const NOTE_MAX = 120

export const TIME_KIND_LABEL: Record<TimeKind, string> = {
  onboarding: 'Onboarding',
  support_chat: 'Suporte por chat',
}

/**
 * PA-24 — Lançar tempo (DEC-269, passo 4). Com `entry`, corrige esse lançamento. O custo mostrado
 * é o da hora interna em vigor no dia escolhido; o onboarding diz em quantos meses se reparte.
 */
export function LancarTempoDialog({
  tenantId,
  clinicName,
  time,
  entry,
  onClose,
  onSaved,
}: {
  tenantId: string
  clinicName: string
  time: TenantTime
  entry?: TimeEntry
  onClose: () => void
  /** Recebe o dia gravado: a aba passa ao mês dele. */
  onSaved: (day: string) => void
}) {
  const api = useAdminApi()
  const id = useId()
  const [day, setDay] = useState(entry?.day ?? time.today)
  const [minutesText, setMinutesText] = useState(entry ? String(entry.minutes) : '')
  const [kind, setKind] = useState<TimeKind>(entry?.kind ?? 'support_chat')
  const [note, setNote] = useState(entry?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const minutes = /^\d+$/.test(minutesText.trim()) ? Number(minutesText.trim()) : null
  const dayError =
    !/^\d{4}-\d{2}-\d{2}$/.test(day)
      ? 'Escolha um dia.'
      : day > time.today
        ? 'O dia não pode ser futuro.'
        : day < time.createdDay
          ? `A clínica foi criada em ${formatDay(time.createdDay)}.`
          : null
  const minutesError = minutes == null || minutes < 1 || minutes > 600 ? 'Escreva minutos inteiros, de 1 a 600.' : null
  const noteError = note.trim().length > NOTE_MAX ? `A nota tem no máximo ${NOTE_MAX} caracteres.` : null

  const hour = dayError ? null : stepOn(time.rates.internalHourBrl, day)
  const months = dayError ? null : stepOn(time.rates.onboardingDilutionMonths, day)
  const cost = hour != null && minutes != null && !minutesError ? (minutes / 60) * hour : null

  const submit = async () => {
    setTouched(true)
    if (dayError || minutesError || noteError || minutes == null) return
    setBusy(true)
    setError(null)
    const input = { day, minutes, kind, note: note.trim() || null }
    try {
      if (entry) await api.updateTimeEntry(tenantId, entry.id, input)
      else await api.createTimeEntry(tenantId, input)
      onSaved(day)
    } catch (err) {
      setError(adminErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <CostDialog
      title={entry ? 'Corrigir tempo' : 'Lançar tempo'}
      sub={`${clinicName} · entra no custo do mês do dia escolhido`}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitLabel={entry ? 'Guardar' : 'Lançar'}
      footnote="Fica na auditoria. Pode corrigir ou apagar depois; o mês, mesmo fechado, é recalculado e a correção também fica registrada."
    >
      <div className="admin-cost-fields">
        <div className="admin-field">
          <label htmlFor={`${id}-day`}>Dia</label>
          <DateTimeInput
            id={`${id}-day`}
            type="date" skin="host"
            value={day}
            min={time.createdDay}
            max={time.today}
            onChange={(e) => setDay(e.target.value)}
            aria-invalid={touched && dayError ? true : undefined}
            disabled={busy}
          />
          {touched && dayError ? (
            <span className="admin-field-error" role="alert">
              {dayError}
            </span>
          ) : null}
        </div>
        <div className="admin-field">
          <label htmlFor={`${id}-min`}>Minutos</label>
          <span className="admin-cost-input">
            <input
              id={`${id}-min`}
              type="text"
              inputMode="numeric"
              value={minutesText}
              onChange={(e) => setMinutesText(e.target.value)}
              aria-invalid={touched && minutesError ? true : undefined}
              disabled={busy}
            />
            <span aria-hidden="true">min</span>
          </span>
          {touched && minutesError ? (
            <span className="admin-field-error" role="alert">
              {minutesError}
            </span>
          ) : null}
        </div>
      </div>

      <fieldset className="admin-field admin-cost-kind" disabled={busy}>
        <legend>Tipo</legend>
        <div className="admin-cost-kind-options">
          {(Object.keys(TIME_KIND_LABEL) as TimeKind[]).map((k) => (
            <label key={k} className="admin-cost-kind-option">
              <input type="radio" name={`${id}-kind`} value={k} checked={kind === k} onChange={() => setKind(k)} />
              {TIME_KIND_LABEL[k]}
            </label>
          ))}
        </div>
        <span className="admin-field-meta admin-cost-hint">A sessão de suporte não se lança: entra sozinha pela duração.</span>
      </fieldset>

      <div className="admin-field">
        <label htmlFor={`${id}-note`}>Nota (opcional)</label>
        <input
          id={`${id}-note`}
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={NOTE_MAX + 20}
          aria-invalid={noteError ? true : undefined}
          aria-describedby={`${id}-note-hint`}
          disabled={busy}
        />
        <span id={`${id}-note-hint`} className="admin-field-meta admin-cost-hint">
          Sem nome nem dados de clientes da clínica. {note.trim().length}/{NOTE_MAX}
        </span>
        {noteError ? (
          <span className="admin-field-error" role="alert">
            {noteError}
          </span>
        ) : null}
      </div>

      <div className="admin-card admin-cost-preview" aria-live="polite">
        <span className="admin-muted">Custo do lançamento</span>
        {hour == null ? (
          <span>
            <span className="admin-cost-missing">sem valor</span>
            <span className="admin-muted"> · falta a hora interna na tabela para {dayError ? 'este dia' : formatDay(day)}</span>
          </span>
        ) : (
          <span>
            <b>{cost == null ? '—' : formatBrl(cost)}</b>
            <span className="admin-muted"> a {formatBrl(hour)} por hora</span>
          </span>
        )}
        {kind === 'onboarding' ? (
          <span className="admin-muted">
            {months == null
              ? 'Falta a diluição do onboarding na tabela: até definir, fica fora do custo.'
              : `Diluído em ${months} ${months === 1 ? 'mês' : 'meses'} a partir de ${dayError ? 'este mês' : monthName(day.slice(0, 7))}${cost != null ? `: ${formatBrl(cost / months)} por mês` : ''}.`}
          </span>
        ) : null}
      </div>
    </CostDialog>
  )
}

/** Apagar um lançamento: deixa de contar no mês dele, e fica na auditoria. */
export function ApagarTempoDialog({
  tenantId,
  entry,
  onClose,
  onSaved,
}: {
  tenantId: string
  entry: TimeEntry
  onClose: () => void
  onSaved: () => void
}) {
  const api = useAdminApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.deleteTimeEntry(tenantId, entry.id)
      onSaved()
    } catch (err) {
      setError(adminErrorMessage(err))
      setBusy(false)
    }
  }
  return (
    <CostDialog
      title="Apagar este lançamento?"
      sub={`${TIME_KIND_LABEL[entry.kind]} · ${formatMinutes(entry.minutes)} em ${formatDay(entry.day)}`}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitLabel="Apagar"
      destructive
      footnote="Deixa de contar no custo desse mês, mesmo fechado. O apagamento fica na auditoria."
    />
  )
}
