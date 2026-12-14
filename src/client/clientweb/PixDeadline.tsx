/**
 * DEC-320 (1): hora-limite do Pix do sinal. O horário só fica reservado depois do pagamento (DEC-047),
 * por isso a página diz até quando pagar e, quando o prazo passa, troca o aviso pelo que aconteceu
 * («o horário voltou a ficar livre») e oferece escolher outro horário. Lê só o que o servidor mandou
 * (`expiresAt`); não decide nada sobre o horário.
 */
import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'

/** «14:30» no fuso da clínica. */
export function formatClockTime(ms: number, timezone: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(ms)
}

/** true a partir do momento em que o prazo passa; volta a contar sozinho. */
export function useExpired(expiresAt: number | null): boolean {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (expiresAt == null) return
    const left = expiresAt - Date.now()
    if (left <= 0) {
      // O prazo passou sem o temporizador acordar (aba em segundo plano, aparelho a dormir).
      if (now < expiresAt) setNow(Date.now())
      return
    }
    // setTimeout aceita no máximo ~24,8 dias; o prazo do sinal é de minutos ou horas.
    const id = setTimeout(() => setNow(Date.now()), Math.min(left + 250, 2_147_000_000))
    return () => clearTimeout(id)
  }, [expiresAt, now])
  return expiresAt != null && now >= expiresAt
}

export function PixDeadline({
  expiresAt,
  timezone,
  onPickAnother,
}: {
  expiresAt: number
  timezone: string
  /** Sem ele, o aviso de prazo passado não tem botão (p. ex. no cartão do Início, que tem o seu). */
  onPickAnother?: () => void
}) {
  const expired = useExpired(expiresAt)
  if (expired) {
    return (
      <div className="cw-deadline is-expired" role="alert">
        <p className="cw-deadline-text">
          <Clock aria-hidden="true" className="cw-i cw-i-sm" />
          O prazo do sinal passou; o horário voltou a ficar livre.
        </p>
        {onPickAnother && (
          <button type="button" className="cw-btn cw-btn-secondary" onClick={onPickAnother}>
            Escolher outro horário
          </button>
        )}
      </div>
    )
  }
  return (
    <p className="cw-deadline" role="note">
      <Clock aria-hidden="true" className="cw-i cw-i-sm" />
      <span>
        Pague até <strong>{formatClockTime(expiresAt, timezone)}</strong>. Depois disso o horário volta a ficar livre.
      </span>
    </p>
  )
}
