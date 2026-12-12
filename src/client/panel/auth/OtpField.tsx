import { useId, useState } from 'react'

export const OTP_LENGTH = 6

/** Só dígitos, no máximo 6: aceita colar «123 456» ou «123-456». */
export function sanitizeOtp(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, OTP_LENGTH)
}

type OtpFieldProps = {
  value: string
  onChange: (code: string) => void
  label?: string
  isDisabled?: boolean
  isInvalid?: boolean
  /** id do texto de ajuda ou de erro mostrado pelo ecrã. */
  describedBy?: string
  autoFocus?: boolean
  /** Tom das casas: a conferir o código ou já confirmado (DEC-280). */
  tone?: 'checking' | 'ok'
}

/**
 * Código de 6 dígitos (M-09): seis casas desenhadas sobre um único `<input>`.
 * Um só campo mantém colar, `autocomplete="one-time-code"` e leitor de tela;
 * as casas são decorativas (`aria-hidden`).
 */
export function OtpField({
  value,
  onChange,
  label = 'Código de 6 dígitos',
  isDisabled = false,
  isInvalid = false,
  describedBy,
  autoFocus = false,
  tone,
}: OtpFieldProps) {
  const id = useId()
  const [focused, setFocused] = useState(false)
  // A conferir ou confirmado, nenhuma casa pede o próximo dígito.
  const active =
    focused && !isDisabled && !tone ? Math.min(value.length, OTP_LENGTH - 1) : -1

  return (
    <div
      className="panel-otp-field"
      data-invalid={isInvalid || undefined}
      data-disabled={isDisabled || undefined}
      data-tone={tone}
    >
      <label className="panel-otp-label" htmlFor={id}>
        {label}
      </label>
      <div className="panel-otp-cells">
        {Array.from({ length: OTP_LENGTH }, (_, i) => {
          const digit = value[i] ?? ''
          return (
            <span
              key={i}
              className="panel-otp-cell"
              aria-hidden="true"
              data-active={i === active || undefined}
            >
              {digit}
              {i === active && !digit ? <span className="panel-otp-caret" /> : null}
            </span>
          )
        })}
        <input
          id={id}
          className="panel-otp-input"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          autoFocus={autoFocus}
          required
          disabled={isDisabled}
          aria-invalid={isInvalid || undefined}
          aria-describedby={describedBy}
          value={value}
          onChange={(e) => onChange(sanitizeOtp(e.target.value))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      </div>
    </div>
  )
}
