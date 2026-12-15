import type { ReactNode } from 'react'
import { Dialog, Modal, ModalOverlay } from 'react-aria-components'

/**
 * DEC-250: no celular, o horário abre numa folha por cima do dia (como o painel do desktop,
 * DEC-069), sem trocar de tela. O conteúdo traz o próprio título e o botão de fechar.
 */
export function AgendaSheet({
  isOpen = true,
  label,
  onClose,
  children,
}: {
  /** Fechada, a folha desce antes de desmontar (DEC-324): quem a usa deixa-a montada. */
  isOpen?: boolean
  label: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      className="panel-overlay panel-choice-overlay"
    >
      <Modal className="panel-choice-modal">
        <Dialog className="panel-sheet panel-choice-sheet agenda-sheet" data-size="tall" aria-label={label}>
          <span className="panel-sheet-handle" aria-hidden="true" />
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
