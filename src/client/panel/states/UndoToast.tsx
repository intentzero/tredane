import { useEffect, useRef, useState } from 'react'
import { Button } from 'react-aria-components'

/** Quanto tempo o aviso fica à vista sem ponteiro nem foco nele. */
export const TOAST_MS = 8000

export type ToastState = {
  /** Muda a cada aviso novo, para recomeçar a contagem com o mesmo texto. */
  id: number
  message: string
  /** Só quando a ação se desfaz por inteiro (DEC-272); sem ele, o aviso só informa. */
  onUndo?: () => void
}

/**
 * Aviso com Desfazer (DEC-272): um só desenho em todas as áreas, na camada
 * `--layer-toast`. Some sozinho depois de {@link TOAST_MS}; a contagem para
 * enquanto o ponteiro ou o foco estão nele (WCAG 2.2.1). O texto é lido pelo
 * leitor de tela sem roubar o foco.
 */
export function UndoToast({
  toast,
  onDismiss,
  timeoutMs = TOAST_MS,
}: {
  toast: ToastState | null
  onDismiss: () => void
  timeoutMs?: number
}) {
  const [held, setHeld] = useState(false)
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss

  useEffect(() => {
    if (!toast || held) return
    const t = window.setTimeout(() => dismissRef.current(), timeoutMs)
    return () => window.clearTimeout(t)
  }, [toast, held, timeoutMs])

  useEffect(() => {
    setHeld(false)
  }, [toast?.id])

  if (!toast) return null
  return (
    <div
      className="panel-toast"
      role="status"
      aria-live="polite"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className="panel-toast-text">{toast.message}</span>
      {toast.onUndo ? (
        <Button
          className="panel-toast-action"
          onPress={() => {
            const undo = toast.onUndo
            onDismiss()
            undo?.()
          }}
        >
          Desfazer
        </Button>
      ) : null}
    </div>
  )
}

/** Estado do aviso para uma tela: `show(message, onUndo?)` e `dismiss()`. */
export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null)
  const seq = useRef(0)
  return {
    toast,
    show(message: string, onUndo?: () => void) {
      seq.current += 1
      setToast({ id: seq.current, message, onUndo })
    },
    dismiss() {
      setToast(null)
    },
  }
}
