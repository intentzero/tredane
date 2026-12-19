import { useState } from 'react'
import { Button, Input, Label, Radio, RadioGroup, TextField } from 'react-aria-components'
import { midSentence } from '../../../ui/midSentence'

type Who = 'me' | 'others'

/** Pessoa a convidar a partir da ficha (DEC-371): a linha entra já; ela entra ao aceitar. */
export type QuickInvite = { name: string; email: string }

export type QuickStartSave = {
  /** «Eu atendo»: o nome na agenda da conta de quem configura. */
  self: string | null
  invites: QuickInvite[]
}

type Props = {
  /** Nome que a própria conta tem no cadastro; vazio quando não há nome. */
  myName: string
  /** E-mail de quem configura, para não se convidar a si. */
  myEmail: string
  saving: boolean
  error: string | null
  /** Nome do passo seguinte, para «A seguir: …»; sem ele o botão só guarda. */
  nextLabel?: string
  onSave: (input: QuickStartSave) => void
  /** A ficha completa, com serviços e horário próprio. */
  onFullForm: () => void
}

export function emailLooksValid(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim())
}

/**
 * Primeira profissional da clínica (passo «Quem atende», DEC-363): quem configura atende ela
 * própria num toque e, pela DEC-371, convida aqui quem mais atende, com nome e e-mail. A linha de
 * cada pessoa entra na agenda ao salvar; o convite sai ao mesmo tempo e ela entra ao aceitar.
 */
export function ProfessionalQuickStart({
  myName,
  myEmail,
  saving,
  error,
  nextLabel,
  onSave,
  onFullForm,
}: Props) {
  const [who, setWho] = useState<Who>('me')
  const [name, setName] = useState(myName)
  const [invites, setInvites] = useState<QuickInvite[]>([])
  const [otherName, setOtherName] = useState('')
  const [otherEmail, setOtherEmail] = useState('')
  const [hint, setHint] = useState<string | null>(null)

  /** O que está nos campos e ainda não foi à lista conta ao salvar, se estiver completo. */
  function typedInvite(): { invite: QuickInvite | null; problem: string | null } {
    const n = otherName.trim()
    const e = otherEmail.trim()
    if (!n && !e) return { invite: null, problem: null }
    if (!n) return { invite: null, problem: 'Falta o nome na agenda.' }
    if (!emailLooksValid(e)) {
      return { invite: null, problem: 'Escreva um e-mail válido para o convite.' }
    }
    const lower = e.toLowerCase()
    if (myEmail.trim() && lower === myEmail.trim().toLowerCase()) {
      return { invite: null, problem: 'Este é o seu e-mail. Para atender, escolha «Eu atendo».' }
    }
    if (invites.some((i) => i.email.toLowerCase() === lower)) {
      return { invite: null, problem: 'Este e-mail já está na lista.' }
    }
    return { invite: { name: n, email: e }, problem: null }
  }

  function addToList() {
    const { invite, problem } = typedInvite()
    if (problem || !invite) {
      setHint(problem ?? 'Escreva o nome e o e-mail da pessoa.')
      return
    }
    setInvites((list) => [...list, invite])
    setOtherName('')
    setOtherEmail('')
    setHint(null)
  }

  function submit() {
    const { invite, problem } = typedInvite()
    if (problem) {
      setHint(problem)
      return
    }
    const all = invite ? [...invites, invite] : invites
    if (who === 'others' && all.length === 0) {
      setHint('Escreva o nome e o e-mail de quem atende.')
      return
    }
    setHint(null)
    onSave({ self: who === 'me' ? name.trim() : null, invites: all })
  }

  const nameOk = who === 'others' || name.trim() !== ''

  return (
    <section className="setup-quick" aria-labelledby="pro-quick-t">
      <h2 id="pro-quick-t" className="setup-quick-title">
        Quem atende os clientes?
      </h2>
      <p className="setup-quick-lede">
        Cada pessoa ganha uma linha na agenda e segue o horário da clínica. Dá para mudar por
        pessoa depois.
      </p>

      <RadioGroup
        className="pro-quick-choices"
        aria-label="Quem atende"
        value={who}
        onChange={(v) => setWho(v as Who)}
      >
        <Radio value="me" className="pro-quick-choice">
          <strong>Eu atendo</strong>
          <span>
            {myName.trim()
              ? `Na agenda como ${myName.trim()}, com a sua conta`
              : 'Na agenda com a sua conta'}
          </span>
        </Radio>
        <Radio value="others" className="pro-quick-choice">
          <strong>Só outras pessoas</strong>
          <span>Eu configuro, mas não atendo</span>
        </Radio>
      </RadioGroup>

      {who === 'me' ? (
        <TextField className="clinic-field" isRequired>
          <Label>Nome na agenda</Label>
          <Input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </TextField>
      ) : null}

      <section className="pro-quick-invite" aria-labelledby="pro-invite-t">
        <h3 id="pro-invite-t" className="pro-quick-invite-title">
          {who === 'me' ? 'Mais alguém atende?' : 'Quem atende?'}
        </h3>
        {invites.length > 0 ? (
          <ul className="pro-quick-list" aria-label="Pessoas a convidar">
            {invites.map((i) => (
              <li key={i.email} className="pro-quick-person">
                <span className="pro-quick-person-copy">
                  <strong>{i.name}</strong>
                  <span>{i.email}</span>
                </span>
                <Button
                  className="panel-link-btn"
                  aria-label={`Tirar ${i.name} da lista`}
                  onPress={() => setInvites((list) => list.filter((x) => x.email !== i.email))}
                >
                  Tirar
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <TextField className="clinic-field">
          <Label>Nome da pessoa na agenda</Label>
          <Input
            autoComplete="off"
            placeholder="Ex.: Paula"
            value={otherName}
            onChange={(e) => setOtherName(e.target.value)}
          />
        </TextField>
        <TextField className="clinic-field" type="email">
          <Label>E-mail, para o convite</Label>
          <Input
            autoComplete="off"
            inputMode="email"
            placeholder="nome@clinica.com.br"
            value={otherEmail}
            onChange={(e) => setOtherEmail(e.target.value)}
          />
        </TextField>
        <p className="setup-quick-lede">
          O convite sai ao salvar. A linha já aparece na agenda; a pessoa entra quando aceitar.
        </p>
        {hint ? (
          <p className="clinic-form-error" role="alert">
            {hint}
          </p>
        ) : null}
        <Button className="panel-btn panel-btn-secondary pro-quick-invite-btn" onPress={addToList}>
          Adicionar à lista
        </Button>
      </section>

      {error ? (
        <p className="clinic-form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="setup-quick-actions">
        <Button className="panel-btn panel-btn-primary" isDisabled={saving || !nameOk} onPress={submit}>
          {saving ? 'Salvando…' : nextLabel ? 'Salvar e continuar' : 'Salvar'}
        </Button>
        {nextLabel ? <span className="setup-next">A seguir: {midSentence(nextLabel)}</span> : null}
        <Button className="panel-link-btn setup-quick-full" onPress={onFullForm}>
          Preencher a ficha completa
        </Button>
      </div>
    </section>
  )
}
