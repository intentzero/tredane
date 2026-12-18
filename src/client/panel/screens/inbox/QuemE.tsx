/**
 * DEC-354 — «Quem é»: tocar no avatar do cabeçalho da conversa mostra a pessoa sem sair da
 * conversa. Celular e tablet: folha de baixo; desktop (≥ 1024 px): cartão junto do avatar.
 *
 * - Foto grande (tocar amplia para a tela cheia da DEC-349, com Trocar e Remover) ou, sem foto,
 *   as iniciais e as três origens da DEC-349 (Tirar foto, Da galeria, Do chat).
 * - Nome do cadastro, nome de tratamento e final do número; próximo horário, última visita e
 *   aniversário (`quemEFacts`); quem pôs a foto e quando.
 * - Sem dinheiro (5). A vista restrita da profissional não chega aqui: ela só abre a Agenda.
 */
import { useId, type RefObject } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay, Popover } from 'react-aria-components'
import type { ContactDetails, InboxContactDetail, PanelApi } from '../../api'
import { avatarTone } from '../../../ui/avatarInitials'
import { ContactAvatarMark } from '../../ui/ContactPhoto'
import { InlineLoading } from '../../states/InlineLoading'
import { photoOriginLine, useContactPhotoBirthday } from './ContactPhotoBirthday'
import { quemEFacts, quemESubtitle } from './quemEFacts'

export function QuemE({
  api,
  tenantId,
  contactId,
  label,
  address,
  preferredName,
  info,
  timeZone,
  isOpen,
  onOpenChange,
  onOpenRecord,
  onPrepareRecord,
  onDetails,
  desktop,
  triggerRef,
}: {
  api: PanelApi
  tenantId: string
  contactId: string
  label: string
  address: string
  preferredName: string | null
  /** A resposta do contato que a conversa já carrega; `null` enquanto chega. */
  info: InboxContactDetail | null
  timeZone: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  /** O mesmo que tocar no nome (4): abre a ficha. */
  onOpenRecord: () => void
  /** DEC-359 (ii): pede a ficha ao carregar em «Ver ficha», antes de largar. */
  onPrepareRecord?: () => void
  onDetails: (details: ContactDetails) => void
  desktop: boolean
  triggerRef: RefObject<HTMLElement | null>
}) {
  const titleId = useId()
  const canEdit = info ? info.contact.blockedAt == null : false
  const parts = useContactPhotoBirthday({
    api,
    tenantId,
    contactId,
    label,
    address,
    details: info?.details,
    conversations: info?.conversations ?? [],
    canEdit,
    onDetails,
  })
  const { photo, photoUrl } = parts
  const subtitle = quemESubtitle(info?.details?.preferredName ?? preferredName, address)
  const facts = info ? quemEFacts(info, timeZone, Date.now()) : null

  // No desktop o cartão fecha antes da tela cheia; na folha, a tela cheia sobe por cima dela.
  function openPhoto() {
    if (desktop) onOpenChange(false)
    parts.openViewer()
  }

  const body = (
    <>
      {parts.fileInputs}
      <div className="quem-e-top">
        {photo && photoUrl ? (
          <Button className="quem-e-photo" aria-label={`Ampliar a foto de ${label}`} onPress={openPhoto}>
            <img className="contact-photo" src={photoUrl} alt="" draggable={false} />
          </Button>
        ) : (
          <span className="quem-e-photo panel-avatar-tone" data-tone={avatarTone(contactId)} aria-hidden="true">
            <ContactAvatarMark tenantId={tenantId} contactId={contactId} label={label} />
          </span>
        )}
        <div className="quem-e-who">
          <Heading slot="title" id={titleId} className="quem-e-name">
            {label}
          </Heading>
          {subtitle ? <p className="quem-e-sub">{subtitle}</p> : null}
          {desktop && photo ? <p className="quem-e-origin">{photoOriginLine(photo)}</p> : null}
        </div>
      </div>

      {info && !photo && canEdit ? (
        <div className="quem-e-nophoto">
          <p>Ainda sem foto. Uma foto ajuda a equipe a não confundir quem é quem.</p>
          {parts.sourceButtons}
        </div>
      ) : null}

      {facts ? (
        <dl className="quem-e-facts">
          {facts.map((f) => (
            <div key={f.label} className="quem-e-fact">
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <InlineLoading label="Buscando os horários…" />
      )}

      {!desktop && photo ? <p className="quem-e-origin">{photoOriginLine(photo)}</p> : null}

      <div className="quem-e-actions">
        {desktop ? (
          photo && photoUrl ? (
            <Button className="panel-btn-secondary" onPress={openPhoto}>
              Ampliar foto
            </Button>
          ) : null
        ) : (
          <Button className="panel-btn-secondary" onPress={() => onOpenChange(false)}>
            Fechar
          </Button>
        )}
        <Button
          className="panel-btn-primary"
          onPressStart={onPrepareRecord}
          onPress={() => {
            onOpenChange(false)
            onOpenRecord()
          }}
        >
          Ver ficha
        </Button>
      </div>
    </>
  )

  return (
    <>
      {desktop ? (
        <Popover
          triggerRef={triggerRef}
          isOpen={isOpen}
          onOpenChange={onOpenChange}
          placement="bottom start"
          offset={8}
          className="panel-popover quem-e-card"
        >
          <Dialog className="quem-e" aria-labelledby={titleId}>
            {body}
          </Dialog>
        </Popover>
      ) : (
        <ModalOverlay
          isOpen={isOpen}
          onOpenChange={onOpenChange}
          isDismissable
          className="panel-overlay panel-overlay--modal"
        >
          <Modal>
            <Dialog className="panel-sheet quem-e quem-e--sheet" aria-labelledby={titleId}>
              <span className="panel-sheet-handle" aria-hidden="true" />
              {body}
            </Dialog>
          </Modal>
        </ModalOverlay>
      )}
      {parts.dialogs}
    </>
  )
}
