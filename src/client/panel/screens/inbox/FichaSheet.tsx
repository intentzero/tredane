/**
 * DEC-358 — folha da ficha do contato. A ficha só mostra valores e linhas que abrem;
 * a edição e a explicação de cada assunto vivem numa folha destas, que sobe e desce
 * pelo movimento de folha da DEC-356 (`.panel-sheet` e o `data-exiting` do React Aria).
 */
import { X } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'

export function FichaSheet({
  isOpen,
  onClose,
  title,
  subtitle,
  isDismissable = true,
  children,
}: {
  isOpen: boolean
  onClose: () => void
  title: string
  subtitle?: string
  /** Falso enquanto grava, para não fechar a meio. */
  isDismissable?: boolean
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      isDismissable={isDismissable}
      className="panel-overlay panel-overlay--modal"
    >
      <Modal>
        <Dialog className="panel-sheet ic-photo-sheet ic-ficha-sheet" aria-labelledby={titleId}>
          <span className="panel-sheet-handle" aria-hidden="true" />
          <div className="ic-ficha-sheet-head">
            <div className="ic-ficha-sheet-titles">
              <Heading slot="title" id={titleId} className="panel-title">
                {title}
              </Heading>
              {subtitle ? <p className="ic-ficha-sheet-sub">{subtitle}</p> : null}
            </div>
            <Button className="panel-icon-btn" aria-label="Fechar" isDisabled={!isDismissable} onPress={onClose}>
              <X aria-hidden size={22} strokeWidth={2} />
            </Button>
          </div>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

/** Linha da ficha: rótulo à esquerda, valor à direita; abre a folha do assunto. */
export function FichaRow({
  label,
  value,
  emphasis = false,
  onPress,
}: {
  label: string
  value: string
  /** Valor em violeta quando é um convite («Adicionar», «Escolher»). */
  emphasis?: boolean
  onPress?: () => void
}) {
  const body = (
    <>
      <span className="ic-row-label">{label}</span>
      <span className={emphasis ? 'ic-row-value ic-row-value--invite' : 'ic-row-value'}>{value}</span>
    </>
  )
  if (!onPress) return <div className="ic-row ic-row--static">{body}</div>
  return (
    <Button className="ic-row" onPress={onPress}>
      {body}
      <svg
        className="ic-row-chevron"
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m9 18 6-6-6-6" />
      </svg>
    </Button>
  )
}
