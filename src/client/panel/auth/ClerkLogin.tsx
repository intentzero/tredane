import { useAuth, useSignIn } from '@clerk/react'
import { CircleCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Label, TextField } from 'react-aria-components'
import { BrandHorizontal } from '../ui/Brand'
import { AppLoading, AuthAtmosphere } from '../ui/AuthAtmosphere'
import { navigatePanel } from '../routes'
import { OTP_LENGTH, OtpField } from './OtpField'
import { hasClerkCode } from './clerkErrors'
import {
  AuthError,
  AuthSteps,
  EMAIL_INCOMPLETE,
  EMAIL_SHAPE,
  CodeMessage,
  InviteEmailNote,
  ResendArea,
  SentTo,
  useInviteEmailGuard,
  useResendCountdown,
} from './AuthParts'
import { useInviteEmailMask } from './invitePreview'
import {
  captureOAuthReturnFromLocation,
  readPendingInviteToken,
  takeAuthEmailHintWithConfirmation,
  writeAuthEmailHint,
} from './session'

type Step = 'email' | 'code' | 'done'

export { RESEND_WAIT_SECONDS } from './AuthParts'


/**
 * Entrar (TEL-08 / M-09, DEC-237): formulário próprio (React Aria) + `useSignIn`,
 * como o cadastro (`ClerkSignUp`). Substitui o `<SignIn />` do Clerk, que não deixava
 * trocar o rótulo «Continuar», agrupar as casas 3 + 3 nem ter um só lugar para as mensagens.
 * DEC-282: o passo do código não tem botão «Entrar» (o 6.º dígito confere sozinho); o
 * primário só aparece para pedir novo código, o reenvio é um botão que conta o tempo e
 * «Código confirmado» fica no mesmo cartão.
 * Método: e-mail + código (sem senha, sem Organizations, sem MFA no MVP).
 *
 * Com convite pendente, o passo do e-mail diz para onde o convite foi enviado (mascarado) e
 * avisa uma vez antes de pedir o código com outro e-mail (DEC-283, Confirmado).
 *
 * Destino depois de entrar: aceite do convite pendente (DEC-021) > retorno do OAuth MCP
 * (`/entrar?return_to=/authorize?…`) > `/clinicas`.
 *
 * `signIn.finalize({ navigate })` corre o callback *antes* de a sessão ficar ativa
 * (Clerk Core 3). Guardamos o destino e só navegamos quando `isSignedIn` for true —
 * senão o PanelRouter devolve a pessoa ao `/entrar`.
 */
export function ClerkLogin() {
  const hasInvite = Boolean(readPendingInviteToken())
  const [oauthReturn] = useState(() => captureOAuthReturnFromLocation())
  const { isLoaded, isSignedIn } = useAuth()
  const { signIn, fetchStatus } = useSignIn()

  const [step, setStep] = useState<Step>('email')
  /** E-mail vindo do Criar conta (DEC-280) e o «mesmo assim» já dado lá (DEC-283). */
  const [hint] = useState(() => takeAuthEmailHintWithConfirmation())
  const [email, setEmail] = useState(hint.email ?? '')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [expired, setExpired] = useState(false)
  /** Muitas tentativas: as casas param até chegar um código novo. */
  const [locked, setLocked] = useState(false)
  const [resent, setResent] = useState(false)
  const { secondsLeft, restart: restartCountdown } = useResendCountdown(step === 'code')
  const inviteMask = useInviteEmailMask()
  const inviteGuard = useInviteEmailGuard(
    inviteMask,
    hint.otherEmailConfirmed ? hint.email : null,
  )
  const warnedOther = inviteGuard.warnedFor !== null && inviteGuard.warnedFor === email.trim().toLowerCase()
  /** Destino pós-finalize; só aplica depois de a sessão Clerk estar ativa. */
  const [pendingDest, setPendingDest] = useState<string | null>(null)
  /** Evita verificar duas vezes o mesmo código (auto-envio no 6.º dígito + botão). */
  const verifying = useRef(false)

  const busy = fetchStatus === 'fetching'
  const afterLogin = hasInvite ? '/invite/accept' : (oauthReturn ?? '/clinicas')

  useEffect(() => {
    if (!pendingDest || !isSignedIn) return
    if (pendingDest === '/invite/accept') navigatePanel({ kind: 'invite-accept' }, true)
    else if (pendingDest === '/clinicas') navigatePanel({ kind: 'clinicas' }, true)
    // `/authorize?…` é rota do Worker (consentimento OAuth), não do painel.
    else window.location.assign(pendingDest)
    setPendingDest(null)
  }, [pendingDest, isSignedIn])

  /** Erro vindo do Clerk no passo do código: frase, e se o código expirou ou travou. */
  function showCodeError(err: unknown) {
    setExpired(isExpiredCode(err))
    setLocked(isLockedOut(err))
    setError(formatSignInError(err))
    setCode('')
  }

  async function sendCode() {
    if (busy || !signIn) return
    const address = email.trim()
    if (!EMAIL_SHAPE.test(address)) {
      setError(EMAIL_INCOMPLETE)
      return
    }
    setError(null)
    if (!inviteGuard.allow(address)) return
    const sent = await signIn.emailCode.sendCode({ emailAddress: address })
    if (sent.error) {
      // Convite (DEC-021, DEC-280): quem abre o link não escolhe entre entrar e criar
      // conta; o e-mail decide. Sem conta, segue ao cadastro com o e-mail preenchido.
      if (hasInvite && isUnknownIdentifier(sent.error)) {
        writeAuthEmailHint(address, {
          otherEmailConfirmed: inviteGuard.isConfirmedOther(address),
        })
        void signIn.reset()
        navigatePanel({ kind: 'cadastro' }, true)
        return
      }
      setError(formatSignInError(sent.error))
      return
    }
    setEmail(address)
    setCode('')
    setExpired(false)
    setLocked(false)
    setResent(false)
    restartCountdown()
    setStep('code')
  }

  async function resendCode() {
    if (busy || !signIn) return
    setError(null)
    setResent(false)
    const sent = await signIn.emailCode.sendCode()
    if (sent.error) {
      setError(formatSignInError(sent.error))
      return
    }
    setCode('')
    setExpired(false)
    setLocked(false)
    setResent(true)
    restartCountdown()
  }

  async function verifyCode(value: string) {
    if (!signIn || verifying.current) return
    if (value.length < OTP_LENGTH) {
      setError('Digite os 6 dígitos do código.')
      return
    }
    verifying.current = true
    try {
      setError(null)
      setResent(false)
      const verified = await signIn.emailCode.verifyCode({ code: value })
      if (verified.error) {
        showCodeError(verified.error)
        return
      }
      if (signIn.status !== 'complete') {
        // MFA e confiança do aparelho não fazem parte do MVP: não avançar em silêncio.
        setError('Não foi possível concluir a entrada. Peça um novo código e tente de novo.')
        setCode('')
        return
      }
      const finalized = await signIn.finalize({
        navigate: ({ decorateUrl }) => {
          const url = decorateUrl(afterLogin)
          // Safari ITP: decorateUrl pode devolver URL externa — navegação completa.
          if (url.startsWith('http')) {
            window.location.href = url
            return
          }
          setPendingDest(afterLogin)
        },
      })
      if (finalized.error) {
        setError(formatSignInError(finalized.error))
        setCode('')
        return
      }
      setStep('done')
    } finally {
      verifying.current = false
    }
  }

  function backToEmail() {
    setStep('email')
    setCode('')
    setError(null)
    setExpired(false)
    setLocked(false)
    setResent(false)
    void signIn?.reset()
  }

  const brand = (
    <div className="panel-auth-hero">
      <div className="panel-auth-brand">
        <BrandHorizontal height={48} />
      </div>
    </div>
  )

  if (!isLoaded || !signIn) {
    return (
      <AppLoading label="Preparando a entrada…" />
    )
  }

  return (
    <div className="panel-auth panel-auth--form" lang="pt-BR">
      <AuthAtmosphere />
      <div className="panel-auth-stack">
        {brand}

        {step === 'email' ? (
          <form
            className="panel-auth-form panel-auth-card"
            data-testid="signin-email-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              void sendCode()
            }}
          >
            <AuthSteps current={1} />
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Entrar</h1>
              <p>
                Use o e-mail do seu convite. Você entra com um código de 6 dígitos, sem senha.
              </p>
            </div>
            <TextField
              className="panel-field"
              value={email}
              onChange={(next) => {
                setEmail(next)
                setError(null)
                inviteGuard.clear()
              }}
              type="email"
              autoComplete="username"
              isDisabled={busy}
              isInvalid={Boolean(error)}
            >
              <Label>E-mail</Label>
              <Input
                className="panel-control"
                placeholder="nome@clinica.com.br"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="send"
                aria-describedby="signin-email-msg signin-invite-note"
              />
            </TextField>
            <InviteEmailNote id="signin-invite-note" mask={inviteMask} warned={warnedOther} />
            <div id="signin-email-msg" aria-live="polite">
              {error ? <AuthError message={error} testId="signin-error" /> : null}
            </div>
            <Button type="submit" className="panel-btn-primary" isDisabled={busy}>
              {busy ? 'Enviando…' : warnedOther ? 'Enviar código mesmo assim' : 'Enviar código'}
            </Button>
          </form>
        ) : null}

        {step === 'code' || step === 'done' ? (
          <form
            className="panel-auth-form panel-auth-card"
            data-testid="signin-code-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (step === 'done' || locked) return
              if (expired) void resendCode()
              else void verifyCode(code)
            }}
          >
            <AuthSteps current={2} />
            {step === 'done' ? (
              <div className="panel-auth-copy" role="status" data-testid="signin-done">
                <h1 className="panel-auth-title panel-auth-title--ok">
                  <CircleCheck size={24} aria-hidden="true" />
                  Código confirmado
                </h1>
                <p>Abrindo a sua clínica…</p>
              </div>
            ) : (
              <div className="panel-auth-copy">
                <h1 className="panel-auth-title">Digite o código</h1>
                <SentTo email={email} busy={busy} onChange={backToEmail} />
              </div>
            )}
            <OtpField
              value={code}
              onChange={(next) => {
                if (busy) return
                setCode(next)
                if (!expired) setError(null)
                setResent(false)
                if (next.length === OTP_LENGTH && !expired) void verifyCode(next)
              }}
              isInvalid={Boolean(error) && step === 'code' && !locked}
              isDisabled={locked || step === 'done'}
              tone={step === 'done' ? 'ok' : busy ? 'checking' : undefined}
              describedBy="signin-code-msg"
              autoFocus
            />
            {step === 'done' ? null : (
              <CodeMessage
                id="signin-code-msg"
                busy={busy}
                error={error}
                resent={resent}
                errorTestId="signin-error"
              />
            )}
            {step === 'code' && expired ? (
              <Button type="submit" className="panel-btn-primary" isDisabled={busy}>
                {busy ? 'Enviando…' : 'Enviar novo código'}
              </Button>
            ) : null}
            {step === 'code' && !expired ? (
              <ResendArea
                secondsLeft={secondsLeft}
                busy={busy}
                testId="signin-resend"
                onResend={() => {
                  void resendCode()
                }}
              />
            ) : null}
          </form>
        ) : null}

        {step === 'done' ? null : (
          <p className="panel-auth-foot panel-auth-note">
            {hasInvite ? (
              <>
                <span className="panel-auth-note-lead">Primeira vez?</span>{' '}
                <a className="panel-auth-inline-link" href="/cadastro">
                  Criar conta
                </a>{' '}
                com o e-mail do convite.
              </>
            ) : (
              <>
                <span className="panel-auth-note-lead">Sem convite?</span>{' '}
                Peça ao responsável da sua clínica.
              </>
            )}
          </p>
        )}
      </div>
    </div>
  )
}

function isExpiredCode(err: unknown): boolean {
  return hasClerkCode(err, 'expired')
}

/** O e-mail não tem conta no Clerk (só se usa para seguir ao cadastro com convite). */
export function isUnknownIdentifier(err: unknown): boolean {
  return hasClerkCode(err, 'identifier_not_found')
}

function isLockedOut(err: unknown): boolean {
  return hasClerkCode(err, 'too_many', 'rate_limit', 'locked')
}

/**
 * Frases PT-BR estáveis a partir dos códigos do Clerk (DEC-237), lidos também em `errors[]`
 * (`clerkErrorCodes`). O e-mail desconhecido
 * não afirma que a conta não existe (TEL-08); nunca expor códigos crus (copy.guard).
 */
export function formatSignInError(err: unknown): string {
  if (isExpiredCode(err)) return 'Este código expirou. Peça um novo para continuar.'
  if (hasClerkCode(err, 'form_code', 'incorrect', 'invalid_code')) {
    return 'Código incorreto. Confira o e-mail mais recente e digite de novo.'
  }
  if (isLockedOut(err)) {
    return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
  }
  if (hasClerkCode(err, 'form_param_format_invalid')) {
    return 'Falta um pedaço do e-mail. Confira se está como no convite, por exemplo nome@clinica.com.br.'
  }
  if (
    hasClerkCode(
      err,
      'identifier_not_found',
      'not_allowed',
      'strategy_for_user_invalid',
      'invitation',
    )
  ) {
    return 'Não foi possível entrar com este e-mail. Confira se é o do convite ou peça acesso ao responsável da sua clínica.'
  }
  return 'Não foi possível entrar agora. Tente de novo em instantes.'
}
