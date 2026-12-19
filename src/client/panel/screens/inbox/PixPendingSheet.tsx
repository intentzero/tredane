import { Clock } from 'lucide-react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import type { PixChargeDetail } from '../../api'
import { getClinicTimezone } from '../../clinicTimezone'
import { formatMoney } from '../../format/money'
import { useChannelName } from '../../tenant/TenantContext'
import { Banner } from '../../states/Banner'
import { spokenTime } from '../../format/dates'

export function formatPixAmount(cents: number): string {
  return formatMoney(cents)
}

/** «12h10» no fuso da clínica (DEC-008), nunca em UTC; vai sempre numa frase («vence às 12h10»). */
export function formatPixDeadline(expiresAt: number | null): string | null {
  if (expiresAt == null) return null
  return spokenTime(expiresAt, getClinicTimezone())
}

type BarProps = { charge: PixChargeDetail; onDetails: () => void }

/** Faixa compacta abaixo da faixa de contexto (DEC-065): um aviso só, com «Detalhes». */
export function PixPendingBar({ charge, onDetails }: BarProps) {
  const deadline = formatPixDeadline(charge.expiresAt)
  return (
    <div className="inbox-pix-bar" role="status">
      <Clock aria-hidden size={20} strokeWidth={2} />
      <span className="inbox-pix-bar-text">
        <strong>{deadline ? `Aguardando Pix · vence às ${deadline}` : 'Aguardando Pix'}</strong>
        <span>Horário ainda não reservado</span>
      </span>
      <Button className="inbox-pix-bar-link" onPress={onDetails}>
        Detalhes
      </Button>
    </div>
  )
}

type SheetProps = {
  charge: PixChargeDetail | null
  busy: boolean
  onClose: () => void
  onCopy: (charge: PixChargeDetail) => void
  onCancel: (charge: PixChargeDetail) => void
}

/** Folha com o estado da cobrança e as ações que já existem (copiar Pix, cancelar). */
export function PixPendingSheet({ charge, busy, onClose, onCopy, onCancel }: SheetProps) {
  const channel = useChannelName()
  const deadline = charge ? formatPixDeadline(charge.expiresAt) : null
  return (
    <ModalOverlay
      isOpen={charge != null}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      className="panel-overlay panel-overlay--modal"
      isDismissable
    >
      <Modal>
        <Dialog
          className="panel-sheet"
          style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}
          aria-labelledby="pix-pending-title"
        >
          <span className="panel-sheet-handle" aria-hidden="true" />
          {charge ? (
            <>
              <div className="pix-sheet-head">
                <Heading slot="title" id="pix-pending-title" className="pix-sheet-amount">
                  {formatPixAmount(charge.amountCents)}
                </Heading>
                <span className="pix-sheet-pill">Aguardando pagamento</span>
              </div>
              {deadline ? (
                <p className="pix-sheet-row">
                  <span>Pix vence</span>
                  <strong>às {deadline}</strong>
                </p>
              ) : null}
              <Banner tone="warn" plain>
                O horário <strong>ainda não está reservado</strong>. Se estiver livre quando o Pix
                cair, confirmamos sozinhos.
              </Banner>
              {charge.whatsappSendError ? (
                <Banner tone="error" inline role="alert">
                  <p>
                    Não foi possível enviar a cobrança pelo {channel}. Copie o Pix e envie na conversa.
                  </p>
                </Banner>
              ) : null}
              {charge.pixCopyPaste ? (
                <Button className="panel-btn-secondary" onPress={() => onCopy(charge)}>
                  Copiar Pix
                </Button>
              ) : null}
              <Button
                className="panel-btn-secondary pix-sheet-cancel"
                isDisabled={busy}
                onPress={() => {
                  onClose()
                  onCancel(charge)
                }}
              >
                Cancelar cobrança
              </Button>
            </>
          ) : null}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
