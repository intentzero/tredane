import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, Switch } from 'react-aria-components'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { useClinicHeadingState } from './ClinicPageHeader'

type Props = {
  /** «2 profissionais ativas». */
  count: string
  /** Desktop: a mesma contagem, curta, ao lado do título («2 ativas»). */
  state: string
  /** «Mostrar inativos» / «Mostrar inativas». */
  switchLabel: string
  showInactive: boolean
  onShowInactive: (value: boolean) => void
  addLabel: string
  onAdd: () => void
  /** Busca da lista; no desktop fica na linha da ação, por cima da lista. */
  search?: ReactNode
}

/**
 * Cabeçalho comum de Profissionais, Salas e Serviços: contagem, chave e ação principal.
 * Desktop (DEC-372 (3), quadro 5): a contagem curta sobe para o lado do título; a busca da
 * lista, a chave e a ação ficam por cima da lista, e o cabeçalho do shell fica com uma só busca.
 */
export function ClinicListHeader({
  count,
  state,
  switchLabel,
  showInactive,
  onShowInactive,
  addLabel,
  onAdd,
  search,
}: Props) {
  const wide = useMediaQuery(MEDIA.desktop)
  useClinicHeadingState(wide ? state : null)
  const toggle = (
    <Switch className="clinic-switch" isSelected={showInactive} onChange={onShowInactive}>
      <span className="clinic-switch-track" aria-hidden>
        <span className="clinic-switch-thumb" />
      </span>
      {switchLabel}
    </Switch>
  )
  const add = (
    <Button className="panel-btn panel-btn-primary clinic-list-add" onPress={onAdd}>
      <Plus size={18} strokeWidth={2.2} aria-hidden />
      {addLabel}
    </Button>
  )
  if (wide) {
    return (
      <div className="clinic-list-header clinic-list-header--desk">
        {search ? <div className="clinic-list-search">{search}</div> : null}
        {toggle}
        {add}
      </div>
    )
  }
  return (
    <div className="clinic-list-header">
      <div className="clinic-list-meta">
        <p className="clinic-list-count">{count}</p>
        {toggle}
      </div>
      {add}
    </div>
  )
}
