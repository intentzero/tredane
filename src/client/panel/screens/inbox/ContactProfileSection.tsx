import { useState } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import type { ContactProfile } from '../../api'
import { isRoleOnlyDisplayName } from '../../../../clinic/inbox/human-prefix'
import { Badge } from '../../states/Badge'
import { formatMoney } from '../../format/money'
import { profileLabelTone } from './profileLabel'
import { Banner } from '../../states/Banner'

type Sex = 'feminino' | 'masculino'

function times(n: number): string {
  return n === 1 ? '1 vez' : `${n} vezes`
}

/**
 * DEC-281 — histórico do contato na ficha: presença, cancelamentos, remarcações, gasto e
 * procedimentos, lidos das marcações. Só informa a equipe.
 */
export function ContactProfileSection({
  profile,
  heading = 'Histórico',
}: {
  profile: ContactProfile
  /** DEC-358: dentro da folha «Horários e procedimentos» o título é outro. */
  heading?: string
}) {
  return (
    <section className="ic-sec ic-profile" aria-labelledby="ic-perfil">
      <h2 id="ic-perfil" className="ic-h">
        {heading}
      </h2>

      {profile.booked === 0 ? (
        <p className="ic-profile-note">Ainda sem horários marcados.</p>
      ) : (
        <>
          {profile.labels.length > 0 ? (
            <ul className="ic-profile-labels">
              {profile.labels.map((l) => (
                <li key={l.id}>
                  <Badge tone={profileLabelTone(l.id)}>{l.text}</Badge>
                  <span className="ic-profile-reason">{l.reason}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <dl className="ic-profile-facts">
            <div>
              <dt>Compareceu</dt>
              <dd>{times(profile.attended)}</dd>
            </div>
            <div>
              <dt>Faltou</dt>
              <dd>{times(profile.noShows)}</dd>
            </div>
            <div>
              <dt>Cancelou</dt>
              <dd>
                {times(profile.cancelled)}
                {profile.cancelledByClient > 0 ? (
                  <span className="ic-profile-sub"> · {profile.cancelledByClient} pela página</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>Remarcou</dt>
              <dd>
                {times(profile.rescheduled)}
                {profile.rescheduledByClient > 0 ? (
                  <span className="ic-profile-sub"> · {profile.rescheduledByClient} pela página</span>
                ) : null}
              </dd>
            </div>
            {profile.spentCents != null ? (
            <div className="ic-profile-wide">
              <dt>Gasto em procedimentos realizados</dt>
              <dd>
                {formatMoney(profile.spentCents)}
                {(profile.attendedWithoutPrice ?? 0) > 0 ? (
                  <span className="ic-profile-sub">
                    {' '}
                    · {profile.attendedWithoutPrice} sem preço no cadastro
                  </span>
                ) : null}
              </dd>
            </div>
            ) : null}
          </dl>

          {profile.unrecorded > 0 ? (
            <p className="ic-profile-note">
              {profile.unrecorded === 1
                ? '1 horário passado sem registro de presença não entra na conta.'
                : `${profile.unrecorded} horários passados sem registro de presença não entram na conta.`}
            </p>
          ) : null}

          {profile.procedures.length > 0 ? (
            <>
              <h3 className="ic-profile-h3">Procedimentos realizados</h3>
              <ul className="ic-profile-procs">
                {profile.procedures.map((p) => (
                  <li key={p.serviceId}>
                    <span>{p.name}</span>
                    <span className="ic-profile-sub">{times(p.count)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}

    </section>
  )
}


/**
 * DEC-281 — sexo do contato, junto dos dados da ficha. Sugerido pelas marcações da própria
 * pessoa ou escolhido pela equipe; só pré-escolhe «Para quem é?» na marcação seguinte.
 */
export function ContactSexField({
  sex,
  canEdit,
  onSetSex,
  bare = false,
}: {
  sex: ContactProfile['sex']
  /** DEC-358: dentro da folha «Sexo» não há cartão nem título próprio (o da folha basta). */
  bare?: boolean
  /** Contato bloqueado não muda de sexo pela ficha. */
  canEdit: boolean
  onSetSex: (sex: Sex | null) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Registos antigos guardaram o papel («Responsável»); só se mostra um nome de pessoa.
  const who =
    sex.setByDisplayName && !isRoleOnlyDisplayName(sex.setByDisplayName) && sex.setByDisplayName !== 'Equipe'
      ? sex.setByDisplayName
      : null

  async function choose(next: Sex | null) {
    if (busy || next === (sex.source === 'team' ? sex.value : null)) return
    setBusy(true)
    setError(null)
    try {
      await onSetSex(next)
    } catch {
      setError('Não foi possível guardar agora. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={bare ? 'ic-sex ic-sex--bare' : 'ic-card ic-profile ic-sex'} aria-labelledby="ic-perfil-sexo">
      <h2 className={bare ? 'ic-h visually-hidden' : 'ic-h'} id="ic-perfil-sexo">
        Sexo
      </h2>
      <ToggleButtonGroup
        className="panel-segmented"
        aria-labelledby="ic-perfil-sexo"
        selectionMode="single"
        // A sugestão das marcações não se apaga: só se troca. A escolha da equipe pode ser limpa.
        disallowEmptySelection={sex.source !== 'team'}
        isDisabled={!canEdit || busy}
        selectedKeys={sex.value ? [sex.value] : []}
        onSelectionChange={(keys) => {
          const next = [...keys][0]
          void choose(next === 'feminino' || next === 'masculino' ? next : null)
        }}
      >
        <ToggleButton id="feminino" className="panel-segmented-item">
          Feminino
        </ToggleButton>
        <ToggleButton id="masculino" className="panel-segmented-item">
          Masculino
        </ToggleButton>
      </ToggleButtonGroup>
      <p className="ic-profile-note">
        {sex.source === 'bookings'
          ? 'Sugerido pelas marcações anteriores. Para corrigir, escolha o outro.'
          : sex.source === 'team'
            ? `Escolhido${who ? ` por ${who}` : ' pela equipe'}. Toque de novo para limpar.`
            : 'Sem escolha.'}{' '}
        Só pré-escolhe «Para quem é?» na próxima marcação.
      </p>
      {error ? (
        <Banner tone="error" inline>
          <p>{error}</p>
        </Banner>
      ) : null}
    </section>
  )
}
