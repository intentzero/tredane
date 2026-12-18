import { ChevronRight } from 'lucide-react'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { Button } from 'react-aria-components'
import { navigatePanel } from '../../routes'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { ShellSlot } from '../../shell/ShellSlot'

type Props = {
  tenantId: string
  title: string
  description?: string
  /** Ação principal da tela; no desktop fica junto do conteúdo, não no cabeçalho (DEC-372 (3)). */
  action?: ReactNode
  /** Estado curto ao lado do título no desktop («9 ativos»). */
  state?: string | null
  /**
   * Desktop: degrau do caminho entre «Clínica» e o título («Clínica › Assistente › Proteções»).
   * No celular o cabeçalho único já tem o voltar (DEC-163).
   */
  back?: { label: string; onPress: () => void }
}

/** Uma lista da tela (`ClinicListHeader`) põe a contagem ao lado do título do desktop. */
const HeadingStateContext = createContext<((state: string | null) => void) | null>(null)

export const ClinicHeadingStateProvider = HeadingStateContext.Provider

export function useClinicHeadingState(state: string | null) {
  const set = useContext(HeadingStateContext)
  useEffect(() => {
    if (!set) return
    set(state)
    return () => set(null)
  }, [set, state])
}

/**
 * Cabeçalho de página da Clínica (DEC-175): título, uma frase e, se houver, a ação principal.
 * No celular o título já está no cabeçalho único (DEC-163); aqui fica só a frase.
 * No desktop (DEC-372 (3), quadro 5) o nome da sub-tela é o título do cabeçalho do shell, em
 * Fraunces, com «Clínica ›» por cima como caminho de volta e o estado curto ao lado; «Clínica»
 * deixa de ser o título. A ação principal desce para junto do conteúdo.
 */
export function ClinicPageHeader({ tenantId, title, description, action, state, back }: Props) {
  const wide = useMediaQuery(MEDIA.desktop)
  if (wide) {
    return (
      <>
        <ShellSlot>
          <div className="clinic-bar-heading">
            <nav className="clinic-bar-crumbs" aria-label="Caminho">
              <Button
                className="clinic-bar-crumb"
                onPress={() => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' })}
              >
                Clínica
              </Button>
              <ChevronRight aria-hidden size={14} strokeWidth={2} />
              {back ? (
                <>
                  <Button className="clinic-bar-crumb" onPress={back.onPress}>
                    {back.label}
                  </Button>
                  <ChevronRight aria-hidden size={14} strokeWidth={2} />
                </>
              ) : null}
            </nav>
            <div className="clinic-bar-titlerow">
              <h1 className="panel-title-lg clinic-bar-title">{title}</h1>
              {state ? <span className="clinic-bar-state">{state}</span> : null}
            </div>
          </div>
        </ShellSlot>
        {description || action ? (
          <div className="clinic-page-lead">
            {description ? <p className="clinic-page-desc">{description}</p> : null}
            {action ? <div className="clinic-page-lead-action">{action}</div> : null}
          </div>
        ) : null}
      </>
    )
  }
  return (
    <header className="clinic-page-header">
      <div className="clinic-page-header-copy">
        <h1 className="clinic-page-title">{title}</h1>
        {description ? <p className="clinic-page-desc">{description}</p> : null}
      </div>
      {action ? <div className="clinic-page-header-action">{action}</div> : null}
    </header>
  )
}
