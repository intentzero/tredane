import { Check } from 'lucide-react'
import {
  Button,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
} from 'react-aria-components'
import type { OpportunityStage } from '../../api'
import { STAGE_LABELS, STAGE_ORDER } from './format'

type Props = {
  open: boolean
  contactName: string
  currentStage: OpportunityStage
  busy: boolean
  onClose: () => void
  onMove: (toStage: OpportunityStage) => void
}

/**
 * Folha «Mover para…» (M-05 / DEC-048) — alternativa acessível sem arrastar.
 */
export function MoveSheet({
  open,
  contactName,
  currentStage,
  busy,
  onClose,
  onMove,
}: Props) {
  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      className="panel-overlay panel-overlay--modal panel-overlay--nested"
      isDismissable={!busy}
    >
      <Modal>
        <Dialog
          className="panel-sheet acomp-move-sheet"
          style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}
          aria-labelledby="move-sheet-title"
          aria-describedby="move-sheet-desc"
        >
          {({ close }) => (
            <>
              <span className="panel-sheet-handle" aria-hidden="true" />
              <Heading
                slot="title"
                id="move-sheet-title"
                className="panel-title"
                style={{ margin: '8px 0 2px' }}
              >
                Mover {contactName} para…
              </Heading>
              <p
                id="move-sheet-desc"
                className="panel-subtitle"
                style={{ margin: 0 }}
              >
                Etapa atual: {STAGE_LABELS[currentStage]}
              </p>
              <div className="acomp-move-list">
                {STAGE_ORDER.map((stage) => {
                  const current = stage === currentStage
                  return (
                    <Button
                      key={stage}
                      className="acomp-move-option"
                      data-current={current ? 'true' : undefined}
                      data-danger={stage === 'perdido' ? 'true' : undefined}
                      isDisabled={busy || current}
                      onPress={() => {
                        onMove(stage)
                      }}
                    >
                      <span>{STAGE_LABELS[stage]}</span>
                      {current ? (
                        <span className="acomp-move-hint">
                          agora <Check aria-hidden size={18} strokeWidth={2.4} />
                        </span>
                      ) : stage === 'agendado' ? (
                        <span className="acomp-move-hint">pode ficar sem horário</span>
                      ) : null}
                    </Button>
                  )
                })}
              </div>
              <p className="acomp-move-note">Muda na hora. Por alguns segundos aparece «Desfazer».</p>
              <Button
                className="panel-btn-secondary"
                style={{ marginTop: 8 }}
                isDisabled={busy}
                onPress={() => {
                  close()
                  onClose()
                }}
              >
                Cancelar
              </Button>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
