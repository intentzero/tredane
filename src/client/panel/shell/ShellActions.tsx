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
 * Busca + avatar da conta. No celular e no tablet fica no cabeçalho; no desktop (≥ 1280 px) no
 * fundo do menu lateral (DEC-068). CSS esconde uma das duas instâncias.
 *
 * DEC-338 (5): não há sino. «Avisos» é um item do menu da conta e, quando o push não chega a este
 * aparelho (estado reconciliado da DEC-248(1)), o avatar leva um ponto âmbar. A carregar ou com
 * erro na verificação não há ponto.
 */
export function ShellActions({
  tenantId,
  className,
  accountPlacement,
  showSearch = false,
  isOwner = false,
}: Props) {
  const pushActive = useDevicePushActive(tenantId)

  return (
    <div className={className}>
      {showSearch ? <PeopleSearchButton tenantId={tenantId} isOwner={isOwner} /> : null}
      <AccountControl
        placement={accountPlacement}
        onOpenAvisos={() => navigatePanel({ kind: 'area', area: 'avisos', tenantId })}
        avisosOff={pushActive === false}
        onOpenClinic={isOwner ? () => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' }) : undefined}
      />
    </div>
  )
}
