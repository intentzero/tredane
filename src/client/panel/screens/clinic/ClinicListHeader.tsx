import { Plus } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Switch } from 'react-aria-components'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { ShellSlot } from '../../shell/ShellSlot'

type Props = {
  /** «2 profissionais ativas». */
  count: string
  /** «Mostrar inativos» / «Mostrar inativas». */
  switchLabel: string
  showInactive: boolean
  onShowInactive: (value: boolean) => void
  addLabel: string
  onAdd: () => void
  /** Busca no desktop (DEC-183): fica no cabeçalho, entre a contagem e a ação. */
  search?: ReactNode
}

/** Cabeçalho comum de Profissionais, Salas e Serviços: contagem, chave e ação principal. */
export function ClinicListHeader({
  count,
  switchLabel,
  showInactive,
  onShowInactive,
  addLabel,
  onAdd,
  search,
}: Props) {
  const wide = useMediaQuery('(min-width: 1280px)')
  const [headerEl, setHeaderEl] = useState<HTMLDivElement | null>(null)
  const searchFits = useFitsSearch(wide ? headerEl : null)
  const searchInHeader = wide && search && searchFits
  const header = (
    <div ref={setHeaderEl} className="clinic-list-header">
      <div className="clinic-list-meta">
        <p className="clinic-list-count">{count}</p>
        <Switch className="clinic-switch" isSelected={showInactive} onChange={onShowInactive}>
          <span className="clinic-switch-track" aria-hidden>
            <span className="clinic-switch-thumb" />
          </span>
          {switchLabel}
        </Switch>
      </div>
      {searchInHeader ? <div className="clinic-list-search">{search}</div> : null}
      <Button className="panel-btn panel-btn-primary clinic-list-add" onPress={onAdd}>
        <Plus size={18} strokeWidth={2.2} aria-hidden />
        {/* No cabeçalho estreito (1280 px) fica só o «+»; o nome continua a ser o do botão. */}
        <span className="clinic-list-add-label">{addLabel}</span>
      </Button>
    </div>
  )
  // DEC-183: no desktop, contagem, chave e ação sobem para o cabeçalho do shell, ao lado do título.
  if (!wide) return header
  return (
    <>
      <ShellSlot>{header}</ShellSlot>
      {/* Sem lugar para ela no cabeçalho, a busca desce para a linha própria (nunca por cima). */}
      {search && !searchFits ? <div className="clinic-list-search-row">{search}</div> : null}
    </>
  )
}

/**
 * Largura do cabeçalho da lista que leva a busca sem empurrar nada: contagem e chave numa
 * linha (~210 px), a busca com 160 px, «Adicionar …» (~170 px) e os dois espaços.
 * Revisão do desktop (17/12/2026): em 1440 px a busca passava por cima de «9 serviços».
 */
export const SEARCH_IN_HEADER_MIN_PX = 580

/** O cabeçalho (que se estica ao lugar livre, `flex: 1 1 0`) tem lugar para a busca. */
function useFitsSearch(el: HTMLElement | null): boolean {
  const [fits, setFits] = useState(true)
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => setFits(el.getBoundingClientRect().width >= SEARCH_IN_HEADER_MIN_PX)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return fits
}
