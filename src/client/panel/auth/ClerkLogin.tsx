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
  captureOAuthReturnFromLocation,
  readPendingInviteToken,
  takeAuthEmailHint,
  writeAuthEmailHint,
} from './session'

type Step = 'email' | 'code' | 'done'

/** Segundos até poder pedir outro código (M-09). */
export const RESEND_WAIT_SECONDS = 30

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * Entrar (TEL-08 / M-09, DEC-237): formulário próprio (React Aria) + `useSignIn`,
 * como o cadastro (`ClerkSignUp`). Substitui o `<SignIn />` do Clerk, que não deixava
 * trocar o rótulo «Continuar», agrupar as casas 3 + 3 nem ter um só lugar para as mensagens.
 * Método: e-mail + código (sem senha, sem Organizations, sem MFA no MVP).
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
  const [email, setEmail] = useState(() => takeAuthEmailHint() ?? '')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [expired, setExpired] = useState(false)
  const [resent, setResent] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(0)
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

  useEffect(() => {
    if (step !== 'code' || secondsLeft <= 0) return
    const timer = window.setTimeout(() => setSecondsLeft((s) => s - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [step, secondsLeft])

  async function sendCode() {
    if (busy || !signIn) return
    const address = email.trim()
    if (!EMAIL_SHAPE.test(address)) {
      setError(
        'Falta um pedaço do e-mail. Confira se está como no convite, por exemplo nome@clinica.com.br.',
      )
      return
    }
    setError(null)
    const sent = await signIn.emailCode.sendCode({ emailAddress: address })
    if (sent.error) {
      // Convite (DEC-021, DEC-280): quem abre o link não escolhe entre entrar e criar
      // conta; o e-mail decide. Sem conta, segue ao cadastro com o e-mail preenchido.
      if (hasInvite && isUnknownIdentifier(sent.error)) {
        writeAuthEmailHint(address)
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
    setResent(false)
    setSecondsLeft(RESEND_WAIT_SECONDS)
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
    setResent(true)
    setSecondsLeft(RESEND_WAIT_SECONDS)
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
        const err = verified.error
        setExpired(isExpiredCode(err))
        setError(formatSignInError(err))
        setCode('')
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
    <div className="panel-auth" lang="pt-BR">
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
            <div className="panel-auth-copy">
              <p className="panel-auth-step">Passo 1 de 2</p>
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
                aria-describedby="signin-email-msg"
              />
            </TextField>
            <div id="signin-email-msg" aria-live="polite">
              {error ? (
                <p className="panel-auth-error" role="alert" data-testid="signin-error">
                  {error}
                </p>
              ) : null}
            </div>
            <Button type="submit" className="panel-btn-primary" isDisabled={busy}>
              {busy ? 'Enviando…' : 'Enviar código'}
            </Button>
          </form>
        ) : null}

        {step === 'code' ? (
          <form
            className="panel-auth-form panel-auth-card"
            data-testid="signin-code-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (expired) void resendCode()
              else void verifyCode(code)
            }}
          >
            <div className="panel-auth-copy">
              <p className="panel-auth-step">Passo 2 de 2</p>
              <h1 className="panel-auth-title">Confira seu e-mail</h1>
              <p>Enviamos um código de 6 dígitos para</p>
              <p className="panel-auth-sent-to">
                <strong>{email}</strong>
                <Button
                  className="panel-link-btn"
                  isDisabled={busy}
                  aria-label="Trocar e-mail"
                  onPress={backToEmail}
                >
                  Trocar
                </Button>
              </p>
            </div>
            <OtpField
              value={code}
              onChange={(next) => {
                if (busy) return
                setCode(next)
                if (!expired) setError(null)
                setResent(false)
                if (next.length === OTP_LENGTH && !expired) void verifyCode(next)
              }}
              isInvalid={Boolean(error)}
              describedBy="signin-code-msg"
              autoFocus
            />
            <div id="signin-code-msg" className="panel-auth-msg" aria-live="polite">
              {busy ? (
                <p className="panel-auth-hint">Conferindo o código…</p>
              ) : error ? (
                <p className="panel-auth-error" role="alert" data-testid="signin-error">
                  {error}
                </p>
              ) : resent ? (
                <p className="panel-auth-ok">
                  Enviamos um novo código. O anterior deixou de valer.
                </p>
              ) : (
                <p className="panel-auth-hint">
                  Dá para colar o código. Ele vale por poucos minutos.
                </p>
              )}
            </div>
            <Button type="submit" className="panel-btn-primary" isDisabled={busy}>
              {busy ? 'Conferindo…' : expired ? 'Enviar novo código' : 'Entrar'}
            </Button>
            {expired ? null : secondsLeft > 0 ? (
              <p className="panel-auth-resend" data-testid="signin-resend-wait">
                Não chegou? Veja a caixa de spam. Reenviar código em {formatClock(secondsLeft)}
              </p>
            ) : (
              <p className="panel-auth-resend">
                Não chegou?
                <Button
                  className="panel-link-btn"
                  isDisabled={busy}
                  onPress={() => {
                    void resendCode()
                  }}
                >
                  Reenviar código
                </Button>
              </p>
            )}
          </form>
        ) : null}

        {step === 'done' ? (
          <div className="panel-auth-done panel-auth-card" role="status" data-testid="signin-done">
            <span className="panel-auth-done-mark" aria-hidden="true">
              <CircleCheck size={32} />
            </span>
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Código confirmado</h1>
              <p>Abrindo a sua clínica…</p>
            </div>
          </div>
        ) : null}

        {step === 'done' ? null : (
          <p className="panel-auth-foot panel-auth-note">
            {hasInvite ? (
              <>
                <span className="panel-auth-note-lead">Primeira vez?</span>
                <a className="panel-auth-inline-link" href="/cadastro">
                  Criar conta
                </a>{' '}
                com o e-mail do convite.
              </>
            ) : (
              <>
                <span className="panel-auth-note-lead">Sem convite?</span>
                Peça ao responsável da sua clínica.
              </>
            )}
          </p>
        )}
      </div>
    </div>
  )
}

function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function isExpiredCode(err: unknown): boolean {
  return hasClerkCode(err, 'expired')
}

/** O e-mail não tem conta no Clerk (só se usa para seguir ao cadastro com convite). */
export function isUnknownIdentifier(err: unknown): boolean {
  return hasClerkCode(err, 'identifier_not_found')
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
  if (hasClerkCode(err, 'too_many', 'rate_limit', 'locked')) {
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
