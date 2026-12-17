import { useState } from 'react'
import { Button, Input, Label, Radio, RadioGroup, TextField } from 'react-aria-components'

type Who = 'me' | 'others'

type Props = {
  /** Nome que a própria conta tem no cadastro; vazio quando não há nome. */
  myName: string
  saving: boolean
  error: string | null
  /** Nome do passo seguinte, para «A seguir: …»; sem ele o botão só guarda. */
  nextLabel?: string
  /** «Eu atendo»: cria a ficha com este nome, ligada à conta de quem configura. */
  onSaveSelf: (name: string) => void
  /** Outra pessoa: a DEC-204 manda convidá-la primeiro em Equipe. */
  onInvite: () => void
  /** A ficha completa, com serviços e horário próprio. */
  onFullForm: () => void
}

/**
 * Primeira profissional da clínica (proposta do passo «Quem atende», Paulo 17/12/2026): quem
 * configura atende ela própria num toque. Para outra pessoa vale a DEC-204 como está: o convite
 * é feito em Equipe e a ficha liga-se depois de a pessoa aceitar.
 */
export function ProfessionalQuickStart({
  myName,
  saving,
  error,
  nextLabel,
  onSaveSelf,
  onInvite,
  onFullForm,
}: Props) {
  const [who, setWho] = useState<Who>('me')
  const [name, setName] = useState(myName)
  const nameOk = name.trim() !== ''

  return (
    <section className="hours-quick pro-quick" aria-labelledby="pro-quick-t">
      <h2 id="pro-quick-t" className="hours-quick-title">
        Quem atende os clientes?
      </h2>
      <p className="hours-quick-lede">
        Cada pessoa ganha uma linha na agenda e segue o horário da clínica. Dá para mudar por
        pessoa depois.
      </p>

      <RadioGroup
        className="hours-quick-presets"
        aria-label="Quem atende"
        value={who}
        onChange={(v) => setWho(v as Who)}
      >
        <Radio value="me" className="hours-preset">
          <strong>Eu atendo</strong>
          <span>
            {myName.trim()
              ? `Na agenda como ${myName.trim()}, com a sua conta`
              : 'Na agenda com a sua conta'}
          </span>
        </Radio>
        <Radio value="others" className="hours-preset">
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

      <div className="pro-quick-invite">
        <h3 className="pro-quick-invite-title">
          {who === 'me' ? 'Mais alguém atende?' : 'Quem atende?'}
        </h3>
        <p className="hours-quick-lede">
          Convide a pessoa em Equipe. Depois de ela aceitar, abra a ficha dela em «Também executa
          serviços…», no ⋮ do membro.
        </p>
        {who === 'me' ? (
          <Button className="panel-btn panel-btn-secondary pro-quick-invite-btn" onPress={onInvite}>
            Convidar em Equipe
          </Button>
        ) : null}
      </div>

      {error ? (
        <p className="clinic-form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="hours-quick-actions">
        {who === 'me' ? (
          <Button
            className="panel-btn panel-btn-primary"
            isDisabled={saving || !nameOk}
            onPress={() => onSaveSelf(name.trim())}
          >
            {saving ? 'Salvando…' : nextLabel ? 'Salvar e continuar' : 'Salvar'}
          </Button>
        ) : (
          <Button className="panel-btn panel-btn-primary" onPress={onInvite}>
            Convidar em Equipe
          </Button>
        )}
        {who === 'me' && nextLabel ? (
          <span className="hours-quick-next">A seguir: {nextLabel.toLowerCase()}</span>
        ) : null}
        <Button className="panel-link-btn pro-quick-full" onPress={onFullForm}>
          Preencher a ficha completa
        </Button>
      </div>
    </section>
  )
}
