import { useEffect, useState } from 'react'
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
  /** DEC-375 (6): nome e papel ao lado do avatar (só no fundo do menu lateral do desktop). */
  roleLabel?: string
}

/** null = a carregar / indeterminado; true = push entregável; false = não chega aviso. */
type PushActive = boolean | null

/**
 * DEC-248(1): o ponto do avatar mostra se o aviso chega mesmo (servidor com push real,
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
 * Busca e avatar da conta, no cabeçalho e no fundo do menu lateral (CSS esconde uma instância).
 * DEC-338 (5) (Paulo, 15/12/2026, também no desktop): não há sino; «Avisos» está no menu da
 * conta e, com o push desligado neste aparelho, o avatar leva um ponto âmbar. A carregar ou com
 * erro na verificação não há ponto.
 */
export function ShellActions({
  tenantId,
  className,
  accountPlacement,
  showSearch = false,
  isOwner = false,
  roleLabel,
}: Props) {
  const pushActive = useDevicePushActive(tenantId)

  return (
    <div className={className}>
      {showSearch ? <PeopleSearchButton tenantId={tenantId} isOwner={isOwner} /> : null}
      <AccountControl
        placement={accountPlacement}
        onOpenAvisos={() => navigatePanel({ kind: 'area', area: 'avisos', tenantId })}
        avisosOff={pushActive === false}
        roleLabel={roleLabel}
        onOpenClinic={isOwner ? () => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' }) : undefined}
      />
    </div>
  )
}
