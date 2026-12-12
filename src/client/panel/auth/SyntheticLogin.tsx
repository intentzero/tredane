import { useState } from 'react'
import {
  Button,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  TextField,
} from 'react-aria-components'
import { navigatePanel } from '../routes'
import { readPendingInviteToken, SYNTH_PERSONAS } from './session'
import { useAuthSession } from './AuthContext'
import { BrandHorizontal } from '../ui/Brand'
import { AuthAtmosphere } from '../ui/AuthAtmosphere'
import { OtpField } from './OtpField'

/**
 * Login local quando AUTH_MODE=synthetic.
 * Visual alinhado a M-09; personas fictícias — nunca dados reais.
 * Em AUTH_MODE=clerk o componente Clerk substitui esta tela.
 */
export function SyntheticLogin() {
  const { signInSynthetic } = useAuthSession()
  const [step, setStep] = useState<'email' | 'code' | 'persona'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  function continueFromEmail() {
    if (!email.trim()) return
    setStep('code')
  }

  function continueFromCode() {
    // Em synthetic o código não é verificado — só avança ao seletor de persona.
    if (code.trim().length < 4) return
    setStep('persona')
  }

  function choosePersona(clerkUserId: string) {
    setBusy(true)
    signInSynthetic(clerkUserId)
    navigatePanel(
      readPendingInviteToken() ? { kind: 'invite-accept' } : { kind: 'clinicas' },
      true,
    )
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
            onSubmit={(e) => {
              e.preventDefault()
              continueFromEmail()
            }}
          >
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Entrar</h1>
              <p>
                Use o e-mail do seu convite. Você entra com um código de 6 dígitos, sem senha.
              </p>
              <p className="panel-auth-hint">
                Desenvolvimento local (<code>AUTH_MODE=synthetic</code>): nenhum e-mail é
                enviado.
              </p>
            </div>
            <TextField
              className="panel-field"
              value={email}
              onChange={setEmail}
              type="email"
              isRequired
              autoComplete="username"
            >
              <Label>E-mail</Label>
              <Input
                className="panel-control"
                placeholder="nome@clinica.com.br"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="send"
              />
            </TextField>
            <Button type="submit" className="panel-btn-primary">
              Enviar código
            </Button>
          </form>
        ) : null}

        {step === 'code' ? (
          <form
            className="panel-auth-form panel-auth-card"
            onSubmit={(e) => {
              e.preventDefault()
              continueFromCode()
            }}
          >
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Confira seu e-mail</h1>
              <p>Enviamos um código de 6 dígitos para</p>
              <p className="panel-auth-sent-to">
                <strong>{email.trim()}</strong>
                <Button
                  className="panel-link-btn"
                  aria-label="Trocar e-mail"
                  onPress={() => {
                    setStep('email')
                    setCode('')
                  }}
                >
                  Trocar
                </Button>
              </p>
            </div>
            <OtpField
              value={code}
              onChange={setCode}
              describedBy="synthetic-code-msg"
              autoFocus
            />
            <div id="synthetic-code-msg" className="panel-auth-msg">
              <p className="panel-auth-hint">
                Desenvolvimento local: qualquer código com 4 ou mais dígitos avança para as
                personas sintéticas.
              </p>
            </div>
            <Button type="submit" className="panel-btn-primary">
              Entrar
            </Button>
          </form>
        ) : null}

        {step === 'persona' ? (
          <div className="panel-auth-form panel-auth-card">
            <div className="panel-auth-copy">
              <h1 className="panel-auth-title">Persona de desenvolvimento</h1>
              <p>Escolha um usuário sintético da seed. Login não concede membership.</p>
            </div>
            <ListBox
              aria-label="Personas sintéticas"
              className="panel-persona-list"
              selectionMode="single"
              onAction={(key) => {
                if (busy) return
                choosePersona(String(key))
              }}
            >
              {SYNTH_PERSONAS.map((p) => (
                <ListBoxItem
                  key={p.clerkUserId}
                  id={p.clerkUserId}
                  className="panel-persona-item"
                  textValue={p.label}
                >
                  <span className="panel-persona-label">{p.label}</span>
                  <span className="panel-persona-detail">{p.detail}</span>
                </ListBoxItem>
              ))}
            </ListBox>
          </div>
        ) : null}

        <p className="panel-auth-foot panel-auth-note">
          <span className="panel-auth-note-lead">Sem convite?</span>{' '}
          Peça ao responsável da sua clínica.
        </p>
      </div>
    </div>
  )
}
