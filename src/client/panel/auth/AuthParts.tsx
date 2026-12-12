/**
 * Peças comuns do Entrar e do Criar conta (M-09, DEC-237 / DEC-282): passo, e-mail com
 * «Trocar», mensagens num só lugar, reenvio que conta o tempo e o aviso do e-mail do convite
 * (DEC-283). As duas telas usam estas peças; não copiar o desenho para uma delas só.
 */
import { CircleAlert, CircleCheck, MailWarning } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import { emailFitsInviteMask } from './invitePreview'

/** Forma mínima de um e-mail antes de chamar o Clerk. */
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Frase única para e-mail incompleto, no Entrar e no Criar conta. */
export const EMAIL_INCOMPLETE =
  'Falta um pedaço do e-mail. Confira se está como no convite, por exemplo nome@clinica.com.br.'

/** Segundos até poder pedir outro código (M-09). */
export const RESEND_WAIT_SECONDS = 30

export function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Barras do passo e «Passo N de 2» (DEC-282). */
export function AuthSteps({ current }: { current: 1 | 2 }) {
  return (
    <p className="panel-auth-steps">
      <span className="panel-auth-steps-bar" data-on aria-hidden="true" />
      <span
        className="panel-auth-steps-bar"
        data-on={current === 2 || undefined}
        aria-hidden="true"
      />
      <span>Passo {current} de 2</span>
    </p>
  )
}

/** «Enviamos 6 dígitos para» + e-mail inteiro + «Trocar». */
export function SentTo({
  email,
  busy,
  onChange,
}: {
  email: string
  busy: boolean
  onChange: () => void
}) {
  return (
    <>
      <p>Enviamos 6 dígitos para</p>
      <p className="panel-auth-sent-to">
        <strong>{email}</strong>
        <Button
          className="panel-link-btn"
          isDisabled={busy}
          aria-label="Trocar e-mail"
          onPress={onChange}
        >
          Trocar
        </Button>
      </p>
    </>
  )
}

export function AuthError({ message, testId }: { message: string; testId: string }) {
  return (
    <p className="panel-auth-error" role="alert" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" />
      <span>{message}</span>
    </p>
  )
}

export function AuthOk({ message }: { message: string }) {
  return (
    <p className="panel-auth-ok">
      <CircleCheck size={18} aria-hidden="true" />
      <span>{message}</span>
    </p>
  )
}

/**
 * Mensagens do passo do código num só lugar (o botão não salta): conferindo, erro,
 * novo código enviado ou a ajuda.
 */
export function CodeMessage({
  id,
  busy,
  error,
  resent,
  errorTestId,
}: {
  id: string
  busy: boolean
  error: string | null
  resent: boolean
  errorTestId: string
}) {
  return (
    <div id={id} className="panel-auth-msg" aria-live="polite">
      {busy ? (
        <p className="panel-auth-hint">Conferindo o código…</p>
      ) : error ? (
        <AuthError message={error} testId={errorTestId} />
      ) : resent ? (
        <AuthOk message="Enviamos um novo código. O anterior deixou de valer." />
      ) : (
        <p className="panel-auth-hint">Digite ou cole. Conferimos sozinhos no sexto dígito.</p>
      )}
    </div>
  )
}

/** Contagem até poder reenviar; `restart` volta aos 30 s. */
export function useResendCountdown(active: boolean): {
  secondsLeft: number
  restart: () => void
} {
  const [secondsLeft, setSecondsLeft] = useState(0)
  useEffect(() => {
    if (!active || secondsLeft <= 0) return
    const timer = window.setTimeout(() => setSecondsLeft((s) => s - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [active, secondsLeft])
  const restart = useCallback(() => setSecondsLeft(RESEND_WAIT_SECONDS), [])
  return { secondsLeft, restart }
}

/** «Não chegou?» + botão que conta o tempo (DEC-282). */
export function ResendArea({
  secondsLeft,
  busy,
  onResend,
  testId,
}: {
  secondsLeft: number
  busy: boolean
  onResend: () => void
  testId: string
}) {
  return (
    <div className="panel-auth-resend-area">
      <p>Não chegou? Veja a caixa de spam.</p>
      <Button
        className="panel-btn-secondary"
        isDisabled={busy || secondsLeft > 0}
        data-testid={testId}
        onPress={onResend}
      >
        {secondsLeft > 0 ? `Reenviar em ${formatClock(secondsLeft)}` : 'Reenviar código'}
      </Button>
    </div>
  )
}

/**
 * Aviso do e-mail do convite (DEC-283, Confirmado). Com convite pendente, o primeiro envio com
 * um e-mail que não cabe na máscara para e avisa; o segundo, com o mesmo e-mail, segue
 * (a pessoa pode querer entrar noutra clínica). Trocar o e-mail apaga o aviso.
 *
 * A resposta vale para a pessoa, não para a tela: quem disse «mesmo assim» no Entrar e
 * segue ao Criar conta com o mesmo e-mail (ou o contrário, DEC-280) não é avisado de novo.
 * `confirmedBefore` é esse e-mail, levado entre as telas por `writeAuthEmailHint`.
 */
export function useInviteEmailGuard(
  mask: string | null,
  confirmedBefore: string | null = null,
): {
  /** `true` se pode seguir; `false` se acabou de avisar. */
  allow: (address: string) => boolean
  /** O e-mail não é o do convite e a pessoa já disse «mesmo assim» para ele. */
  isConfirmedOther: (address: string) => boolean
  warnedFor: string | null
  clear: () => void
} {
  const [warnedFor, setWarnedFor] = useState<string | null>(null)
  const [confirmed] = useState(() => confirmedBefore?.trim().toLowerCase() ?? null)
  const isOther = useCallback(
    (address: string) => Boolean(mask) && !emailFitsInviteMask(address, mask!),
    [mask],
  )
  const isConfirmedOther = useCallback(
    (address: string) => {
      const key = address.trim().toLowerCase()
      return isOther(address) && (warnedFor === key || confirmed === key)
    },
    [isOther, warnedFor, confirmed],
  )
  const allow = useCallback(
    (address: string) => {
      if (!isOther(address) || isConfirmedOther(address)) return true
      setWarnedFor(address.trim().toLowerCase())
      return false
    },
    [isOther, isConfirmedOther],
  )
  const clear = useCallback(() => setWarnedFor(null), [])
  return { allow, isConfirmedOther, warnedFor, clear }
}

/** Debaixo do campo de e-mail: para onde foi o convite, ou o aviso de que não é esse. */
export function InviteEmailNote({
  id,
  mask,
  warned,
}: {
  id: string
  mask: string | null
  warned: boolean
}) {
  if (!mask) return null
  if (warned) {
    return (
      <p id={id} className="panel-auth-warn" role="alert" data-testid="invite-email-warn">
        <MailWarning size={18} aria-hidden="true" />
        <span>
          Este não é o e-mail do convite, enviado para <strong>{mask}</strong>. Com outro e-mail
          você não entra nesta clínica.
        </span>
      </p>
    )
  }
  return (
    <p id={id} className="panel-auth-hint panel-auth-invite" data-testid="invite-email-hint">
      O convite foi enviado para <strong>{mask}</strong>.
    </p>
  )
}
