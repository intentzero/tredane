import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Espaço livre no cabeçalho do shell, à direita do título (DEC-170).
 * Uma tela pode pôr ali a sua barra de controlos; fora do shell (testes,
 * pré-visualizações) o conteúdo fica no próprio lugar.
 */
const ShellSlotContext = createContext<HTMLElement | null>(null)

export const ShellSlotProvider = ShellSlotContext.Provider

/**
 * Área guardada (`KeptAreas`): cada área escreve no cabeçalho dentro de uma parte só sua
 * (`.panel-shell-slot-part`), que entra no cabeçalho quando a área aparece e sai no mesmo
 * commit em que ela se esconde (efeito de layout: o `<Activity>` escondido desliga-os já).
 * Antes, a área escondida tirava a barra do cabeçalho num render seu, que o React adia para
 * as áreas escondidas: a barra da Agenda ficava um ou dois quadros por cima do cabeçalho da
 * área nova (cintilar ao passar da Agenda para Clientes, DEC-359). O alvo do portal não muda
 * entre visível e escondida, para não remontar a tela.
 */
export function ShellSlotGate({ open, children }: { open: boolean; children: ReactNode }) {
  const el = useContext(ShellSlotContext)
  const [part] = useState(() => {
    if (typeof document === 'undefined') return null
    const div = document.createElement('div')
    div.className = 'panel-shell-slot-part'
    return div
  })
  useLayoutEffect(() => {
    if (!el || !part || !open) return
    el.appendChild(part)
    return () => {
      part.remove()
    }
  }, [el, part, open])
  return <ShellSlotProvider value={el ? part : null}>{children}</ShellSlotProvider>
}

export function ShellSlot({ children }: { children: ReactNode }) {
  const el = useContext(ShellSlotContext)
  return el ? createPortal(children, el) : <>{children}</>
}
