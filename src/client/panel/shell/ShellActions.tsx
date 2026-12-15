import { Bell, BellOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import { useAuthSession } from '../auth/AuthContext'
import { AccountControl } from '../auth/ClerkBridge'
import { PUSH_SUBSCRIPTION_CHANGED_EVENT } from '../pwa'
import { getDevicePushState } from '../pushHealth'
import { navigatePanel } from '../routes'
import { PeopleSearchButton } from './PeopleSearch'

type Props = {
  tenantId: string
  /** Classe do contentor (cabeçalho ou rail). */
  className: string
  /** Menu da conta: no rail desktop abre para cima. */
  accountPlacement?: 'bottom end' | 'top' | 'top start' | 'top end'
  /** DEC-271(c): lupa da busca única; a profissional (só Agenda, DEC-204) não a tem. */
  showSearch?: boolean
  /** DEC-271(f): a busca mostra as telas da Clínica só à responsável. */
  isOwner?: boolean
  /**
   * DEC-338 (5): no cabeçalho os Avisos vão para o menu da conta (ponto âmbar no avatar com
   * o push desligado). O menu lateral do desktop mantém o sino (o mesmo lá é Proposto).
   */
  avisosInMenu?: boolean
}

/** null = a carregar / indeterminado; true = push entregável; false = não chega aviso. */
type PushActive = boolean | null

/**
 * DEC-248(1): o sino mostra se o aviso chega mesmo (servidor com push real,
 * permissão, subscrição conhecida pelo servidor), não só se há subscrição local.
 */
function useDevicePushActive(tenantId: string): PushActive {
  const { api } = useAuthSession()
  const [active, setActive] = useState<PushActive>(null)

  useEffect(() => {
    if (!api) return
    let cancelled = false
    const refresh = (force: boolean) => {
      void getDevicePushState(api, tenantId, { force }).then((state) => {
        if (cancelled) return
        setActive(state === 'active' ? true : state === 'error' ? null : false)
      })
    }
    const onChange = () => refresh(true)
    const onFocus = () => refresh(false)
    refresh(false)
    window.addEventListener(PUSH_SUBSCRIPTION_CHANGED_EVENT, onChange)
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener(PUSH_SUBSCRIPTION_CHANGED_EVENT, onChange)
      window.removeEventListener('focus', onFocus)
    }
  }, [api, tenantId])

  return active
}

/**
 * Sino de avisos + avatar da conta.
 * DEC-338 (5): no cabeçalho (abaixo de 1280 px) o sino sai e «Avisos» vai para o menu da
 * conta, com um ponto âmbar no avatar quando o push está desligado neste aparelho.
 * No desktop (≥ 1280 px) o sino continua no fundo do menu lateral
 * (mock ConversasDesktopProposta / DEC-068). CSS esconde uma das duas instâncias.
 *
 * Estado visual do sino (Confirmado Paulo / mock notif-estado-sino):
 * ligado = Bell + success-ink; desligado = BellOff + danger-ink;
 * indeterminado = Bell + text-primary. O clique continua a abrir Avisos.
 */
export function ShellActions({
  tenantId,
  className,
  accountPlacement,
  showSearch = false,
  isOwner = false,
  avisosInMenu = false,
}: Props) {
  const pushActive = useDevicePushActive(tenantId)

  const avisosClass =
    pushActive === true
      ? 'panel-icon-btn panel-icon-btn--avisos-on'
      : pushActive === false
        ? 'panel-icon-btn panel-icon-btn--avisos-off'
        : 'panel-icon-btn'

  const avisosLabel =
    pushActive === true
      ? 'Avisos ligados — abrir Avisos'
      : pushActive === false
        ? 'Avisos desligados — abrir Avisos'
        : 'Avisos no celular'

  return (
    <div className={className}>
      {showSearch ? <PeopleSearchButton tenantId={tenantId} isOwner={isOwner} /> : null}
      {avisosInMenu ? null : (
        <Button
          className={avisosClass}
          aria-label={avisosLabel}
          onPress={() => navigatePanel({ kind: 'area', area: 'avisos', tenantId })}
        >
          {pushActive === false ? (
            <BellOff aria-hidden="true" size={20} strokeWidth={2} />
          ) : (
            <Bell aria-hidden="true" size={20} strokeWidth={2} />
          )}
        </Button>
      )}
      <AccountControl
        placement={accountPlacement}
        onOpenAvisos={
          avisosInMenu ? () => navigatePanel({ kind: 'area', area: 'avisos', tenantId }) : undefined
        }
        avisosOff={avisosInMenu && pushActive === false}
        onOpenClinic={isOwner ? () => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' }) : undefined}
      />
    </div>
  )
}
