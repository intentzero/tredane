import { forwardRef, useEffect, useRef, type ReactNode, type RefObject } from 'react'

/**
 * Detalhe no desktop (DEC-372 (3), quadro 5): dois modos só, com o mesmo teclado.
 *
 * - **Coluna ao lado** quando a lista continua útil (Conversas, Clientes): a coluna faz parte da
 *   grade da tela e chama `useDetailDismiss`.
 * - **Gaveta** quando o detalhe é passageiro (Acompanhar, edição na Clínica): `DetailDrawer`,
 *   à direita, por cima da área, sem véu.
 *
 * Nos dois: ao abrir o foco entra no detalhe; Esc fecha; ao fechar o foco volta a quem o abriu
 * (a linha ou o cartão), se ainda estiver na página. Com dois detalhes abertos (uma gaveta
 * por cima de uma coluna), Esc fecha só o de cima. Uma folha modal do React Aria por cima
 * trata o seu Esc primeiro (o evento chega aqui já com `defaultPrevented`).
 */

type Entry = { close: () => void; el: () => HTMLElement | null }
/** Detalhes abertos, do mais antigo ao mais recente. */
const open: Entry[] = []

/** O de cima: o mais recente entre os que não têm outro detalhe aberto dentro de si. */
function top(): Entry | undefined {
  const leaves = open.filter((a) => {
    const el = a.el()
    return !open.some((b) => b !== a && el && b.el() && el.contains(b.el()))
  })
  return leaves[leaves.length - 1]
}

export function useDetailDismiss(
  ref: RefObject<HTMLElement | null>,
  {
    isOpen,
    onClose,
    returnFocus,
  }: {
    isOpen: boolean
    /** Fecha o detalhe (volta à lista). */
    onClose: () => void
    /** Para onde volta o foco; por defeito, o que tinha o foco ao abrir. */
    returnFocus?: RefObject<HTMLElement | null>
  },
) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  // Quem tinha o foco ao abrir lê-se no render: os efeitos dos filhos (um campo com foco
  // automático) correm antes dos deste hook e já o teriam levado para dentro do detalhe.
  const opener = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  if (isOpen && !wasOpen.current && typeof document !== 'undefined') {
    opener.current = document.activeElement as HTMLElement | null
  }
  wasOpen.current = isOpen

  useEffect(() => {
    if (!isOpen) return
    const from = returnFocus?.current ?? opener.current
    // Quem abriu fica dentro do detalhe (ex.: trocar de linha com a coluna aberta): não volta lá.
    const back = from && from !== document.body && !ref.current?.contains(from) ? from : null
    // Um campo do detalhe que já pediu o foco fica com ele.
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true })
    const entry: Entry = { close: () => closeRef.current(), el: () => ref.current }
    open.push(entry)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (top() !== entry) return
      e.preventDefault()
      entry.close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const i = open.indexOf(entry)
      if (i >= 0) open.splice(i, 1)
      const target = returnFocus?.current ?? back
      // Só devolve o foco se ele ficou perdido (no corpo ou dentro do detalhe que saiu).
      const active = document.activeElement
      const lost = !active || active === document.body || !active.isConnected || ref.current?.contains(active)
      if (target && target.isConnected && lost) target.focus({ preventScroll: true })
    }
    // `returnFocus` é um ref estável; reabrir é o que conta.
  }, [isOpen, ref])
}

type DrawerProps = {
  /** Nome do detalhe para leitores de ecrã («Contato em andamento», «Serviço»). */
  label: string
  onClose: () => void
  returnFocus?: RefObject<HTMLElement | null>
  className?: string
  id?: string
  children: ReactNode
}

/**
 * Gaveta do desktop: 380 px à direita, por cima da área e sem véu (`.detail-drawer`).
 * `role="dialog"` sem `aria-modal`: a lista por trás continua a ler-se e a tocar-se.
 */
export const DetailDrawer = forwardRef<HTMLElement, DrawerProps>(function DetailDrawer(
  { label, onClose, returnFocus, className, id, children },
  forwarded,
) {
  const ref = useRef<HTMLElement | null>(null)
  useDetailDismiss(ref, { isOpen: true, onClose, returnFocus })
  return (
    <aside
      ref={(el) => {
        ref.current = el
        if (typeof forwarded === 'function') forwarded(el)
        else if (forwarded) forwarded.current = el
      }}
      id={id}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={`detail-drawer${className ? ` ${className}` : ''}`}
    >
      {children}
    </aside>
  )
})
