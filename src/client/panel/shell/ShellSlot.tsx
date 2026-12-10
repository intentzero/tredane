import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Espaço livre no cabeçalho do shell, à direita do título (DEC-170).
 * Uma tela pode pôr ali a sua barra de controlos; fora do shell (testes,
 * pré-visualizações) o conteúdo fica no próprio lugar.
 */
const ShellSlotContext = createContext<HTMLElement | null>(null)

export const ShellSlotProvider = ShellSlotContext.Provider

/**
 * Área guardada escondida (`KeptAreas`): só a área visível usa o cabeçalho;
 * as outras deixam a barra no próprio lugar, que o `<Activity>` esconde.
 * A estrutura não muda entre visível e escondida, para não remontar a tela.
 */
export function ShellSlotGate({ open, children }: { open: boolean; children: ReactNode }) {
  const el = useContext(ShellSlotContext)
  return <ShellSlotProvider value={open ? el : null}>{children}</ShellSlotProvider>
}

export function ShellSlot({ children }: { children: ReactNode }) {
  const el = useContext(ShellSlotContext)
  return el ? createPortal(children, el) : <>{children}</>
}
