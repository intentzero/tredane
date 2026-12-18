import { CONNECTION_CLASS, CONNECTION_LABEL, useConnectionStatus, useOnline } from '../realtime/connectionStatus'
import type { TenantSummary } from '../api'
import type { PanelArea } from '../routes'
import { ClinicSwitcher } from './ClinicSwitcher'

/** A rede; o estado mostrado é o de `useConnectionStatus`. */
export { useOnline }

type Props = {
  tenantId: string
  name: string
  area: PanelArea
  tenants: TenantSummary[]
  /** `nav`: no menu lateral do desktop (cápsula da clínica e «Ao vivo» na linha do símbolo). */
  variant?: 'inline' | 'nav'
  roleLabel?: string
}

/** Clínica ativa (com a troca) e estado da ligação em tempo real. */
export function ShellIdentity({ tenantId, name, area, tenants, variant, roleLabel }: Props) {
  // Um só estado da ligação para o menu, o cabeçalho e o aviso do Início.
  const status = useConnectionStatus()
  return (
    <div className="panel-shell-clinic">
      <ClinicSwitcher
        tenantId={tenantId}
        name={name}
        area={area}
        tenants={tenants}
        variant={variant}
        roleLabel={roleLabel}
      />
      <span
        className={CONNECTION_CLASS[status]}
        data-status={status}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="panel-live-dot" aria-hidden="true" />
        {/* DEC-162: no celular, online fica só o ponto (o texto continua para leitor de tela). */}
        <span className="panel-live-label">{CONNECTION_LABEL[status]}</span>
      </span>
    </div>
  )
}
