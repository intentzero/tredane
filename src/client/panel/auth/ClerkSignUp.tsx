import { useAuth, useSignUp } from '@clerk/react'
import { CircleCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Label, TextField } from 'react-aria-components'
import { BrandHorizontal } from '../ui/Brand'
import { AppLoading, AuthAtmosphere } from '../ui/AuthAtmosphere'
import { navigatePanel, type PanelRoute } from '../routes'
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
  readPendingInviteToken,
  takeAuthEmailHintWithConfirmation,
  writeAuthEmailHint,
} from './session'

type Step = 'email' | 'code' | 'done'


/**
 * Parte o nome completo (UX BR: um só campo «Nome») em firstName/lastName do Clerk
 * (DEC-043 identidade mínima; DEC-102 Conta/Equipe). Uma palavra → só firstName.
 */
export function splitPersonName(nome: string): { firstName: string; lastName: string } {
  const parts = nome.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstName: '', lastName: '' }
  if (parts.length === 1) return { firstName: parts[0]!, lastName: '' }
  return { firstName: parts[0]!, lastName: parts.slice(1).join(' ') }
}

/**
 * Cadastro para convidadas sem conta (DEC-021 / JRN-13).
 * Formulário próprio (React Aria) + `useSignUp`, com o mesmo desenho e as mesmas peças do
 * Entrar (`AuthParts`, DEC-282): «Passo 1 de 2», título à esquerda, «Digite o código»,
 * reenvio que conta o tempo e o 6.º dígito confere sozinho (sem botão «Criar conta» no
 * passo do código). Com convite pendente, diz para onde o convite foi enviado (DEC-283).
 * Quem já tem conta usa «Entrar» → `/entrar`.
 *
 * Access mode Open no Dashboard continua obrigatório (TR-523): Restricted
 * falha no `create`/`sendEmailCode` e mostramos erro claro — o produto não
 * contorna Invite-only (convites D1, ADR-0008).
 *
 * Após OTP, `signUp.finalize({ navigate })` corre o callback *antes* da sessão
 * ficar ativa. Navegar já para `/invite/accept` faz o PanelRouter tratar a rota
 * como pendente e voltar a `/cadastro` (bounce). Guardamos o destino e só
 * navegamos quando `isSignedIn` for true.
 */
export function ClerkSignUp() {
  const hasInvite = Boolean(readPendingInviteToken())
  const afterSignUp: PanelRoute = hasInvite
    ? { kind: 'invite-accept' }
    : { kind: 'clinicas' }
  const { isLoaded, isSignedIn } = useAuth()
  const { signUp, errors, fetchStatus } = useSignUp()

  const [step, setStep] = useState<Step>('email')
  const [nome, setNome] = useState('')
  /** E-mail vindo do Entrar (convite sem conta, DEC-280): já está escrito, falta o nome. */
  const [hint] = useState(() => takeAuthEmailHintWithConfirmation())
  const emailHint = hint.email
  const [email, setEmail] = useState(emailHint ?? '')
  const [code, setCode] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  /** «Enviamos um novo código» depois de um reenvio aceite; some ao digitar. */
  const [resent, setResent] = useState(false)
  /** Destino pós-finalize; só aplica depois da sessão Clerk estar ativa. */
  const [pendingRoute, setPendingRoute] = useState<PanelRoute | null>(null)
  /** Evita verificar duas vezes o mesmo código. */
  const verifying = useRef(false)
  const { secondsLeft, restart: restartCountdown } = useResendCountdown(step === 'code')
  const inviteMask = useInviteEmailMask()
  const inviteGuard = useInviteEmailGuard(
    inviteMask,
    hint.otherEmailConfirmed ? hint.email : null,
  )
  const warnedOther =
    inviteGuard.warnedFor !== null && inviteGuard.warnedFor === email.trim().toLowerCase()

  useEffect(() => {
    if (!pendingRoute || !isSignedIn) return
    navigatePanel(pendingRoute, true)
    setPendingRoute(null)
  }, [pendingRoute, isSignedIn])

  const busy = fetchStatus === 'fetching'
  const fieldError =
    step === 'email'
      ? errors.fields.firstName?.message ??
        errors.fields.lastName?.message ??
        errors.fields.emailAddress?.message ??
        null
      : errors.fields.code?.message ?? null
  const globalError = errors.global?.[0] ? formatClerkError(errors.global[0], hasInvite) : null
  const displayError = localError ?? fieldError ?? globalError

  async function sendCode() {
    if (busy) return
    setLocalError(null)
    const { firstName, lastName } = splitPersonName(nome)
    if (nome.trim().length < 2 || !firstName) {
      setLocalError('Informe o seu nome.')
      return
    }
    const address = email.trim()
    if (!EMAIL_SHAPE.test(address)) {
      setLocalError(EMAIL_INCOMPLETE)
      return
    }
    if (!inviteGuard.allow(address)) return
    // DEC-043 / Conta+Equipe: grava firstName/lastName no Clerk no create.
    const created = await signUp.create({
      emailAddress: address,
      firstName,
      ...(lastName ? { lastName } : {}),
    })
    if (created.error) {
      // Convite (DEC-021, DEC-280): o e-mail já tem conta → Entrar com ele preenchido,
      // em vez de pedir outro e-mail.
      if (hasInvite && isExistingIdentifier(created.error)) {
        writeAuthEmailHint(address, {
          otherEmailConfirmed: inviteGuard.isConfirmedOther(address),
        })
        void signUp.reset()
        navigatePanel({ kind: 'entrar' }, true)
        return
      }
      setLocalError(formatClerkError(created.error, hasInvite))
      return
    }
    const sent = await signUp.verifications.sendEmailCode()
    if (sent.error) {
      setLocalError(formatClerkError(sent.error, hasInvite))
      return
    }
    setEmail(address)
    setStep('code')
    setCode('')
    setResent(false)
    restartCountdown()
  }

  async function verifyCode(value: string) {
    if (busy || verifying.current) return
    if (value.length < OTP_LENGTH) {
      setLocalError('Digite os 6 dígitos do código.')
      return
    }
    verifying.current = true
    try {
      setLocalError(null)
      setResent(false)
      const verified = await signUp.verifications.verifyEmailCode({ code: value })
      if (verified.error) {
        setLocalError(formatClerkError(verified.error, hasInvite))
        setCode('')
        return
      }
      // Se o Dashboard exige nome e o create não o fixou, completa antes do finalize.
      if (signUp.status === 'missing_requirements') {
        const { firstName, lastName } = splitPersonName(nome)
        const updated = await signUp.update({
          firstName,
          ...(lastName ? { lastName } : {}),
        })
        if (updated.error) {
          setLocalError(formatClerkError(updated.error, hasInvite))
          return
        }
      }
      if (signUp.status !== 'complete') {
        setLocalError('Não foi possível concluir o cadastro. Confira o código ou peça um novo.')
        setCode('')
        return
      }
      const finalized = await signUp.finalize({
        navigate: ({ decorateUrl }) => {
          const dest = hasInvite ? '/invite/accept' : '/clinicas'
          const url = decorateUrl(dest)
          // Safari ITP: decorateUrl pode devolver URL externa — full navigation.
          if (url.startsWith('http')) {
            window.location.href = url
            return
          }
          // Sessão ainda não está activa neste instante (Clerk Core 3).
          // Adia o SPA navigate até `isSignedIn` (efeito acima).
          setPendingRoute(afterSignUp)
        },
      })
      if (finalized.error) {
        setLocalError(formatClerkError(finalized.error, hasInvite))
        setCode('')
        return
      }
      setStep('done')
    } finally {
      verifying.current = false
    }
  }

  async function resendCode() {
    if (busy) return
    setLocalError(null)
    setResent(false)
    const sent = await signUp.verifications.sendEmailCode()
    if (sent.error) {
      setLocalError(formatClerkError(sent.error, hasInvite))
      return
    }
    setCode('')
    setResent(true)
    restartCountdown()
  }

  function backToEmail() {
    setStep('email')
    setCode('')
    setLocalError(null)
    setResent(false)
    void signUp.reset()
  }

  if (!isLoaded) {
    return <AppLoading label="Preparando cadastro…" />
  }

  return (
    <div className="panel-auth panel-auth--form" lang="pt-BR">
      <AuthAtmosphere />
      <div className="panel-auth-stack">
        <div className="panel-auth-hero">
          <div className="panel-auth-brand">
            <BrandHorizontal height={48} />
          </div>
        </div>

        {step === 'email' ? (
          <form
            className="panel-auth-form panel-auth-card"
            data-testid="signup-email-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              void sendCode()
            }}
          >
            <AuthSteps current={1} />
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Criar conta</h1>
              <p>
                {!hasInvite
                  ? 'Cadastro aberto só com convite da clínica.'
                  : emailHint
                    ? 'Primeira vez por aqui. Informe o seu nome; você entra com um código de 6 dígitos, sem senha.'
                    : 'Informe o seu nome e o e-mail do convite. Você entra com um código de 6 dígitos, sem senha.'}
              </p>
            </div>
            <TextField
              className="panel-field"
              value={nome}
              onChange={(next) => {
                setNome(next)
                setLocalError(null)
              }}
              isRequired
              autoComplete="name"
              isDisabled={busy}
            >
              <Label>Nome</Label>
              <Input className="panel-control" placeholder="Maria Silva" />
            </TextField>
            <TextField
              className="panel-field"
              value={email}
              onChange={(next) => {
                setEmail(next)
                setLocalError(null)
                inviteGuard.clear()
              }}
              type="email"
              isRequired
              autoComplete="email"
              isDisabled={busy}
              isInvalid={Boolean(displayError)}
            >
              <Label>E-mail</Label>
              <Input
                className="panel-control"
                placeholder="nome@clinica.com.br"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="send"
                aria-describedby="signup-email-msg signup-invite-note"
              />
            </TextField>
            <InviteEmailNote id="signup-invite-note" mask={inviteMask} warned={warnedOther} />
            {/* Captcha Clerk (bot protection) — elemento exigido em custom flows. */}
            <div id="clerk-captcha" />
            <div id="signup-email-msg" aria-live="polite">
              {displayError ? <AuthError message={displayError} testId="signup-error" /> : null}
            </div>
            <Button type="submit" className="panel-btn-primary" isDisabled={busy}>
              {busy ? 'Enviando…' : warnedOther ? 'Enviar código mesmo assim' : 'Enviar código'}
            </Button>
          </form>
        ) : null}

        {step === 'code' || step === 'done' ? (
          <form
            className="panel-auth-form panel-auth-card"
            data-testid="signup-code-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (step === 'code') void verifyCode(code)
            }}
          >
            <AuthSteps current={2} />
            {step === 'done' ? (
              <div className="panel-auth-copy" role="status" data-testid="signup-done">
                <h1 className="panel-auth-title panel-auth-title--ok">
                  <CircleCheck size={24} aria-hidden="true" />
                  Conta criada
                </h1>
                <p>{hasInvite ? 'Abrindo a sua clínica…' : 'Abrindo as suas clínicas…'}</p>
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
                setLocalError(null)
                setResent(false)
                if (next.length === OTP_LENGTH) void verifyCode(next)
              }}
              isDisabled={step === 'done'}
              isInvalid={Boolean(displayError) && step === 'code'}
              tone={step === 'done' ? 'ok' : busy ? 'checking' : undefined}
              describedBy="signup-code-msg"
              autoFocus
            />
            {step === 'done' ? null : (
              <CodeMessage
                id="signup-code-msg"
                busy={busy}
                error={displayError}
                resent={resent}
                errorTestId="signup-error"
              />
            )}
            {step === 'code' ? (
              <ResendArea
                secondsLeft={secondsLeft}
                busy={busy}
                testId="signup-resend"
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
                <span className="panel-auth-note-lead">Já tem conta?</span>{' '}
                <a className="panel-auth-inline-link" href="/entrar">
                  Entrar
                </a>{' '}
                com o e-mail do convite.
              </>
            ) : (
              <>
                <span className="panel-auth-note-lead">Sem convite?</span>{' '}
                Peça ao responsável da sua clínica. Cadastro aberto só com convite.
              </>
            )}
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * Mensagens PT-BR estáveis a partir dos códigos do Clerk, lidos também em `errors[]`
 * (`clerkErrorCodes`); Restricted ≠ silêncio.
 */
export function formatClerkError(err: unknown, hasInvite = false): string {
  if (hasClerkCode(err, 'sign_up_mode', 'signups_disabled', 'restricted', 'not_allowed_to_sign_up')) {
    return hasInvite
      ? 'Cadastro indisponível neste momento. Peça à responsável da clínica para liberar o cadastro e abra o link de convite de novo.'
      : 'Cadastro indisponível neste momento. Peça ao responsável da sua clínica um convite.'
  }
  if (isExistingIdentifier(err)) {
    return 'Este e-mail já tem conta. Use Entrar com o e-mail do convite.'
  }
  if (hasClerkCode(err, 'form_code', 'incorrect', 'invalid_code', 'expired')) {
    return 'Código inválido ou expirado. Confira o e-mail ou peça um novo.'
  }
  if (hasClerkCode(err, 'too_many', 'rate_limit')) {
    return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
  }
  if (hasClerkCode(err, 'form_param_format_invalid', 'email_address_invalid')) {
    return 'Falta um pedaço do e-mail. Confira se está como no convite, por exemplo nome@clinica.com.br.'
  }
  // Nunca a frase do Clerk (vem em inglês) nem códigos crus (copy.guard).
  return 'Não foi possível continuar o cadastro. Tente de novo.'
}

/** O e-mail já tem conta no Clerk. */
export function isExistingIdentifier(err: unknown): boolean {
  return hasClerkCode(err, 'identifier_exists', 'email_address_exists')
}
