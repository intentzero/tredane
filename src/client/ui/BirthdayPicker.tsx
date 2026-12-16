/**
 * DEC-349 — seletor de aniversário, igual no painel (ficha) e na página da cliente.
 * Mês numa grade de 12, depois os dias desse mês (sem dia da semana: o aniversário não cai
 * sempre no mesmo), ano opcional e desligado por padrão. Canvas «Foto e aniversário no perfil
 * da cliente», quadro «Seletor de aniversário»; mock C-55.
 */
import { useEffect, useId, useState } from 'react'
import './birthday.css'

export type BirthdayValue = { day: number; month: number; year: number | null }

export const BIRTHDAY_MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const

/** «14 de março» ou «14 de março de 1990». */
export function formatBirthday(v: BirthdayValue | null | undefined): string {
  if (!v) return ''
  const base = `${v.day} de ${BIRTHDAY_MONTHS[v.month - 1] ?? ''}`
  return v.year ? `${base} de ${v.year}` : base
}

/** Dias do mês; sem ano, fevereiro tem 29 (a mesma regra do servidor). */
export function birthdayDaysIn(month: number, year: number | null): number {
  if (month === 2) {
    if (year === null) return 29
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

type Props = {
  value: BirthdayValue | null
  /** Ano corrente (o ano escrito vai de 1900 até ele). */
  currentYear: number
  busy?: boolean
  error?: string | null
  onSave: (value: BirthdayValue | null) => void
  onCancel?: () => void
  /** Texto do botão principal (por padrão «Salvar»). */
  saveLabel?: string
}

export function BirthdayPicker({ value, currentYear, busy = false, error, onSave, onCancel, saveLabel = 'Salvar' }: Props) {
  const [month, setMonth] = useState<number | null>(value?.month ?? null)
  const [day, setDay] = useState<number | null>(value?.day ?? null)
  const [withYear, setWithYear] = useState(value?.year != null)
  const [yearText, setYearText] = useState(value?.year ? String(value.year) : '')
  const [step, setStep] = useState<'month' | 'day'>(value ? 'day' : 'month')
  const yearId = useId()

  const yearNum = /^\d{4}$/.test(yearText) ? Number(yearText) : null
  const yearOk = !withYear || (yearNum !== null && yearNum >= 1900 && yearNum <= currentYear)
  const year = withYear && yearOk ? yearNum : null
  const max = month ? birthdayDaysIn(month, year) : 31

  // Trocar o mês (ou pôr um ano comum) pode deixar o dia fora do mês: tira-o.
  useEffect(() => {
    if (day !== null && day > max) setDay(null)
  }, [day, max])

  const ready = month !== null && day !== null && day <= max && yearOk
  const shown = month !== null ? (day !== null ? formatBirthday({ day, month, year }) : BIRTHDAY_MONTHS[month - 1]) : null

  return (
    <div className="bday">
      <p className="bday-value" aria-live="polite">
        {shown ? <span className="bday-value-text">{shown}</span> : <span className="bday-value-empty">Escolha o mês</span>}
      </p>
      <div className="bday-steps" role="group" aria-label="Passo">
        <button
          type="button"
          className="bday-step"
          aria-pressed={step === 'month'}
          onClick={() => setStep('month')}
        >
          Mês
        </button>
        <button
          type="button"
          className="bday-step"
          aria-pressed={step === 'day'}
          disabled={month === null}
          onClick={() => setStep('day')}
        >
          Dia
        </button>
      </div>

      {step === 'month' ? (
        <div className="bday-grid bday-grid--months" role="group" aria-label="Mês">
          {BIRTHDAY_MONTHS.map((name, i) => (
            <button
              key={name}
              type="button"
              className="bday-cell"
              aria-pressed={month === i + 1}
              aria-label={name}
              onClick={() => {
                setMonth(i + 1)
                setStep('day')
              }}
            >
              {name.slice(0, 3)}
            </button>
          ))}
        </div>
      ) : (
        <div className="bday-grid bday-grid--days" role="group" aria-label={`Dia de ${month ? BIRTHDAY_MONTHS[month - 1] : ''}`}>
          {Array.from({ length: max }, (_, i) => i + 1).map((d) => (
            <button
              key={d}
              type="button"
              className="bday-cell"
              aria-pressed={day === d}
              aria-label={month ? `${d} de ${BIRTHDAY_MONTHS[month - 1]}` : String(d)}
              onClick={() => setDay(d)}
            >
              {d}
            </button>
          ))}
        </div>
      )}

      <div className="bday-year">
        <button
          type="button"
          role="switch"
          aria-checked={withYear}
          className="bday-switch"
          onClick={() => setWithYear((v) => !v)}
        >
          <span className="bday-switch-track" aria-hidden="true">
            <span className="bday-switch-thumb" />
          </span>
          <span>Incluir o ano</span>
        </button>
        {withYear ? (
          <label className="bday-year-field" htmlFor={yearId}>
            <span className="bday-year-label">Ano</span>
            <input
              id={yearId}
              className="bday-year-input"
              inputMode="numeric"
              autoComplete="bday-year"
              maxLength={4}
              placeholder="aaaa"
              value={yearText}
              aria-invalid={yearText.length === 4 && !yearOk}
              onChange={(e) => setYearText(e.target.value.replace(/\D/g, '').slice(0, 4))}
            />
          </label>
        ) : null}
        {withYear && yearText.length === 4 && !yearOk ? (
          <p className="bday-hint" role="alert">
            O ano vai de 1900 a {currentYear}.
          </p>
        ) : null}
      </div>

      {error ? (
        <p className="bday-hint bday-hint--error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="bday-actions">
        {value ? (
          <button type="button" className="bday-btn bday-btn--quiet" disabled={busy} onClick={() => onSave(null)}>
            Limpar
          </button>
        ) : onCancel ? (
          <button type="button" className="bday-btn bday-btn--quiet" disabled={busy} onClick={onCancel}>
            Agora não
          </button>
        ) : null}
        <button
          type="button"
          className="bday-btn bday-btn--primary"
          disabled={!ready || busy}
          onClick={() => {
            if (ready && month !== null && day !== null) onSave({ day, month, year })
          }}
        >
          {busy ? 'Salvando…' : saveLabel}
        </button>
      </div>
    </div>
  )
}
