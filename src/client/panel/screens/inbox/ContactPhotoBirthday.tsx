/**
 * DEC-349 — foto e aniversário na ficha do contato (mocks M-132 e M-133).
 *
 * - Foto: uma por contato, só para a equipe reconhecer a cliente. Três origens (câmara, galeria,
 *   imagem recebida no chat), sempre com confirmação; antes de enviar, a equipe arrasta e aproxima
 *   a foto no círculo (`PhotoCrop`) e o recorte quadrado faz-se no aparelho; o servidor recodifica. Tocar na foto abre-a em tela cheia
 *   com a origem, Trocar e Remover (Remover pede confirmação).
 * - Aniversário: um só campo que abre o seletor; ao lado, se a cliente aceitou ofertas e quando.
 *   A equipe nunca liga as ofertas por ela.
 */
import { PhotoCrop, cropPhoto } from '../../../ui/PhotoCrop'
import type { CropFrame } from '../../../ui/photoCropFrame'
import { Camera, Images, MessageSquare, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import type { ContactDetails, InboxConversation, PanelApi } from '../../api'
import { ContactAvatarMark, useContactPhotoUrl } from '../../ui/ContactPhoto'
import { BirthdayPicker, formatBirthday, type BirthdayValue } from '../../../ui/BirthdayPicker'
import { avatarTone } from '../../../ui/avatarInitials'
import { firstNameOf, phoneTail } from './contactIdentity'

type PhotoApi = Pick<
  PanelApi,
  | 'fetchContactPhoto'
  | 'uploadContactPhoto'
  | 'removeContactPhoto'
  | 'getInboxConversation'
  | 'fetchAttachmentBlob'
  | 'setContactBirthday'
>

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
const MAX_BYTES = 8 * 1024 * 1024

const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })

function photoErrorText(err: unknown): string {
  const code = (err as { code?: string; error?: string } | null)?.code ?? (err as { error?: string } | null)?.error
  if (code === 'photo_too_small') return 'A foto é pequena demais. Use uma com pelo menos 96 px.'
  if (code === 'photo_format') return 'Use uma foto em PNG, JPEG ou WebP.'
  if (code === 'photo_too_large') return 'A foto passa de 8 MB.'
  return 'Não foi possível guardar a foto agora. Tente de novo.'
}

/** «Tirada pela equipe · Bruna · 12/12/2026». */
export function photoOriginLine(photo: NonNullable<ContactDetails['photo']>): string {
  const what =
    photo.source === 'client' ? 'Enviada pela página' : photo.source === 'chat' ? 'Do chat' : 'Tirada pela equipe'
  const who = photo.source !== 'client' && photo.setByDisplayName ? ` · ${photo.setByDisplayName}` : ''
  return `${what}${who} · ${dateFmt.format(new Date(photo.setAt))}`
}

type Pending = { blob: Blob; url: string; source: 'team' | 'chat' }

/**
 * Peças da ficha: `hero` no lugar do avatar, `photoCard` e `birthdayCard` por baixo dos dados,
 * `dialogs` em qualquer lugar. Um hook porque a ficha arruma as peças em sítios diferentes.
 */
/** DEC-349 (v), Confirmado 16/12/2026: prazo de 15 dias para responder ao pedido de apagar. */
export const DATA_DELETION_DEADLINE_DAYS = 15
const DAY_MS = 86_400_000

/** «Pediu para apagar os dados em 02/12/2026. Prazo: 17/12/2026 (faltam 3 dias).» */
export function deletionRequestText(requestedAt: number, nowMs: number, fmt: (d: Date) => string): string {
  const deadline = requestedAt + DATA_DELETION_DEADLINE_DAYS * DAY_MS
  const left = Math.ceil((deadline - nowMs) / DAY_MS)
  const when =
    left > 1 ? `faltam ${left} dias` : left === 1 ? 'falta 1 dia' : left === 0 ? 'vence hoje' : `passou há ${-left} ${left === -1 ? 'dia' : 'dias'}`
  return `Pediu para apagar os dados em ${fmt(new Date(requestedAt))}. Prazo: ${fmt(new Date(deadline))} (${when}).`
}

export function useContactPhotoBirthday({
  api,
  tenantId,
  contactId,
  label,
  address,
  details,
  conversations,
  canEdit,
  onDetails,
}: {
  api: PhotoApi
  tenantId: string
  contactId: string
  label: string
  address: string
  details: ContactDetails | null | undefined
  conversations: InboxConversation[]
  canEdit: boolean
  onDetails: (details: ContactDetails) => void
}) {
  const photo = details?.photo ?? null
  const photoUrl = useContactPhotoUrl(api, tenantId, contactId, photo?.id)
  const first = firstNameOf(label) ?? 'a cliente'
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  // DEC-349: o enquadramento escolhido no círculo (arrastar, zoom); recorta-se no aparelho.
  const cropFrame = useRef<CropFrame | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)

  // Trocar de contato fecha tudo e solta a pré-visualização.
  useEffect(() => {
    setSourcesOpen(false)
    setChatOpen(false)
    setViewerOpen(false)
    setRemoveOpen(false)
    setPending(null)
    setError(null)
  }, [contactId])
  useEffect(() => () => {
    if (pending) URL.revokeObjectURL(pending.url)
  }, [pending])

  function choose(blob: Blob, source: Pending['source']) {
    setError(null)
    if (!ACCEPTED.includes(blob.type)) {
      setError('Use uma foto em PNG, JPEG ou WebP.')
      return
    }
    if (blob.size > MAX_BYTES) {
      setError('A foto passa de 8 MB.')
      return
    }
    setSourcesOpen(false)
    setChatOpen(false)
    setViewerOpen(false)
    setPending({ blob, url: URL.createObjectURL(blob), source })
  }

  async function confirmUpload() {
    if (!pending) return
    setBusy(true)
    setError(null)
    try {
      const cropped = await cropPhoto(pending.blob, pending.url, cropFrame.current)
      const res = await api.uploadContactPhoto(tenantId, contactId, cropped, pending.source)
      onDetails(res.details)
      setPending(null)
    } catch (err) {
      setError(photoErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmRemove() {
    setBusy(true)
    setError(null)
    try {
      const res = await api.removeContactPhoto(tenantId, contactId)
      onDetails(res.details)
      setRemoveOpen(false)
      setViewerOpen(false)
    } catch {
      setError('Não foi possível remover agora. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  const fileInputs = (
    <>
      <input
        ref={cameraRef}
        type="file"
        accept={ACCEPTED.join(',')}
        capture="environment"
        hidden
        data-testid="contact-photo-camera"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) choose(f, 'team')
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept={ACCEPTED.join(',')}
        hidden
        data-testid="contact-photo-gallery"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) choose(f, 'team')
        }}
      />
    </>
  )

  const sourceButtons = (
    <div className="ic-photo-sources">
      <Button className="panel-chip ic-photo-source" onPress={() => cameraRef.current?.click()}>
        <Camera aria-hidden size={16} /> Tirar foto
      </Button>
      <Button className="panel-chip ic-photo-source" onPress={() => galleryRef.current?.click()}>
        <Images aria-hidden size={16} /> Da galeria
      </Button>
      <Button
        className="panel-chip ic-photo-source"
        onPress={() => {
          setSourcesOpen(false)
          setChatOpen(true)
        }}
      >
        <MessageSquare aria-hidden size={16} /> Do chat
      </Button>
    </div>
  )

  const hero = (
    <>
      {fileInputs}
      <div className="ic-photo-hero">
        {photo && photoUrl ? (
          <Button
            className="ic-avatar ic-avatar--photo"
            aria-label={`Ver a foto de ${label}`}
            onPress={() => setViewerOpen(true)}
          >
            <img className="contact-photo" src={photoUrl} alt="" draggable={false} />
          </Button>
        ) : (
          <span className="ic-avatar panel-avatar-tone" data-tone={avatarTone(contactId)} aria-hidden="true">
            <ContactAvatarMark tenantId={tenantId} contactId={contactId} label={label} />
          </span>
        )}
        {canEdit ? (
          <Button
            className="ic-photo-camera"
            aria-label={photo ? 'Trocar foto' : 'Adicionar foto'}
            onPress={() => setSourcesOpen(true)}
          >
            <Camera aria-hidden size={18} />
          </Button>
        ) : null}
      </div>

      {error && pending === null ? (
        <p className="inbox-notice" role="alert">
          {error}
        </p>
      ) : null}
    </>
  )

  const dialogs = (
    <>
      <ModalOverlay
        isOpen={sourcesOpen}
        onOpenChange={setSourcesOpen}
        isDismissable
        className="panel-overlay panel-overlay--modal"
      >
        <Modal>
          <Dialog className="panel-sheet ic-photo-sheet" aria-labelledby="ic-photo-sources-title">
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading slot="title" id="ic-photo-sources-title" className="panel-title">
              {photo ? 'Trocar foto' : 'Adicionar foto'}
            </Heading>
            {sourceButtons}
            <p className="ic-profile-note">
              Só para a equipe reconhecer {first}. Peça autorização antes de fotografar. Nunca vai para a IA
              nem para a página de outra pessoa.
            </p>
          </Dialog>
        </Modal>
      </ModalOverlay>

      <ChatImagesSheet
        open={chatOpen}
        api={api}
        tenantId={tenantId}
        conversations={conversations}
        onClose={() => setChatOpen(false)}
        onPick={(blob) => choose(blob, 'chat')}
      />

      <ModalOverlay
        isOpen={pending !== null}
        onOpenChange={(o) => {
          if (!o && !busy) setPending(null)
        }}
        isDismissable={!busy}
        className="panel-overlay panel-overlay--modal"
      >
        <Modal>
          <Dialog className="panel-sheet ic-photo-sheet" aria-labelledby="ic-photo-confirm-title">
            <span className="panel-sheet-handle" aria-hidden="true" />
            {pending ? (
              <PhotoCrop
                src={pending.url}
                onFrame={(f) => {
                  cropFrame.current = f
                }}
              />
            ) : null}
            <Heading slot="title" id="ic-photo-confirm-title" className="panel-title ic-photo-confirm-title">
              Usar esta foto para reconhecer {first}?
            </Heading>
            <p className="ic-profile-note ic-photo-confirm-note">Só a equipe da clínica vê esta foto.</p>
            {error ? (
              <p className="inbox-notice" role="alert">
                {error}
              </p>
            ) : null}
            <Button className="panel-btn-primary" isDisabled={busy} onPress={() => void confirmUpload()}>
              {busy ? 'Guardando…' : 'Usar foto'}
            </Button>
            <Button className="panel-btn-secondary" isDisabled={busy} onPress={() => setPending(null)}>
              Cancelar
            </Button>
          </Dialog>
        </Modal>
      </ModalOverlay>

      <ModalOverlay
        isOpen={viewerOpen && photo !== null}
        onOpenChange={setViewerOpen}
        isDismissable
        className="panel-overlay panel-overlay--modal ic-photo-viewer-overlay"
      >
        <Modal className="ic-photo-viewer-modal">
          <Dialog className="ic-photo-viewer" aria-labelledby="ic-photo-viewer-title">
            <div className="ic-photo-viewer-head">
              <div>
                <Heading slot="title" id="ic-photo-viewer-title" className="ic-photo-viewer-name">
                  {label}
                </Heading>
                {phoneTail(address) ? <p className="ic-photo-viewer-tail">{phoneTail(address)}</p> : null}
              </div>
              <Button className="ic-photo-viewer-close" aria-label="Fechar" onPress={() => setViewerOpen(false)}>
                <X aria-hidden size={20} />
              </Button>
            </div>
            <div className="ic-photo-viewer-frame">
              {photoUrl ? <img className="ic-photo-viewer-img" src={photoUrl} alt={`Foto de ${label}`} /> : null}
            </div>
            {photo ? (
              <div className="ic-photo-viewer-meta">
                <p>{photoOriginLine(photo)}</p>
                <p>Só a equipe da clínica vê esta foto.</p>
              </div>
            ) : null}
            {canEdit ? (
              <div className="ic-photo-viewer-actions">
                <Button
                  className="ic-photo-viewer-btn"
                  onPress={() => {
                    setViewerOpen(false)
                    setSourcesOpen(true)
                  }}
                >
                  Trocar
                </Button>
                <Button className="ic-photo-viewer-btn ic-photo-viewer-btn--quiet" onPress={() => setRemoveOpen(true)}>
                  Remover
                </Button>
              </div>
            ) : null}
          </Dialog>
        </Modal>
      </ModalOverlay>

      <ModalOverlay
        isOpen={removeOpen}
        onOpenChange={(o) => {
          if (!o && !busy) setRemoveOpen(false)
        }}
        isDismissable={!busy}
        className="panel-overlay panel-overlay--modal"
      >
        <Modal>
          <Dialog className="panel-sheet ic-photo-sheet" role="alertdialog" aria-labelledby="ic-photo-remove-title">
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading slot="title" id="ic-photo-remove-title" className="panel-title">
              Remover a foto de {first}?
            </Heading>
            <p className="ic-profile-note">A ficha volta às iniciais e a foto é apagada.</p>
            <Button className="panel-btn-danger" isDisabled={busy} onPress={() => void confirmRemove()}>
              {busy ? 'Removendo…' : 'Remover'}
            </Button>
            <Button className="panel-btn-secondary" isDisabled={busy} autoFocus onPress={() => setRemoveOpen(false)}>
              Cancelar
            </Button>
          </Dialog>
        </Modal>
      </ModalOverlay>

    </>
  )

  const photoCard =
    !photo && canEdit ? (
        <section className="ic-card ic-photo-card" aria-labelledby="ic-photo-add">
          <h2 className="ic-h" id="ic-photo-add">
            Adicionar foto
          </h2>
          {sourceButtons}
          <p className="ic-profile-note">
            Só para a equipe reconhecer {first}. Peça autorização antes de fotografar. Nunca vai para a IA nem
            para a página de outra pessoa.
          </p>
        </section>
      ) : null

  const birthdayCard = (
    <BirthdayCard
      api={api}
      tenantId={tenantId}
      contactId={contactId}
      first={first}
      details={details}
      canEdit={canEdit}
      onDetails={onDetails}
    />
  )

  // DEC-354: «Quem é» usa as mesmas origens, os mesmos campos de ficheiro e a mesma tela cheia.
  return {
    hero,
    photoCard,
    birthdayCard,
    dialogs,
    photo,
    photoUrl,
    fileInputs,
    sourceButtons,
    openViewer: () => setViewerOpen(true),
  }
}

/** Imagens recebidas nas conversas do contato (mais recentes primeiro). */
function ChatImagesSheet({
  open,
  api,
  tenantId,
  conversations,
  onClose,
  onPick,
}: {
  open: boolean
  api: PhotoApi
  tenantId: string
  conversations: InboxConversation[]
  onClose: () => void
  onPick: (blob: Blob) => void
}) {
  const [items, setItems] = useState<Array<{ id: string; url: string; blob: Blob }> | null>(null)
  const [failed, setFailed] = useState(false)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    let alive = true
    const made: string[] = []
    setItems(null)
    setFailed(false)
    void (async () => {
      try {
        const recent = [...conversations].sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0)).slice(0, 3)
        const ids: string[] = []
        for (const c of recent) {
          const d = await api.getInboxConversation(tenantId, c.id, { messageLimit: 100 })
          for (const m of [...d.messages].reverse()) {
            if (m.direction !== 'inbound') continue
            for (const a of m.attachments ?? []) {
              if (a.status === 'ready' && a.contentType && ACCEPTED.includes(a.contentType)) ids.push(a.id)
            }
          }
        }
        const out: Array<{ id: string; url: string; blob: Blob }> = []
        for (const id of ids.slice(0, 12)) {
          const blob = await api.fetchAttachmentBlob(tenantId, id)
          const url = URL.createObjectURL(blob)
          made.push(url)
          out.push({ id, url, blob })
        }
        if (alive) setItems(out)
      } catch {
        if (alive) setFailed(true)
      }
    })()
    return () => {
      alive = false
      for (const u of made) URL.revokeObjectURL(u)
    }
  }, [open, api, tenantId, conversations])

  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      isDismissable
      className="panel-overlay panel-overlay--modal"
    >
      <Modal>
        <Dialog className="panel-sheet ic-photo-sheet" aria-labelledby={titleId}>
          <span className="panel-sheet-handle" aria-hidden="true" />
          <Heading slot="title" id={titleId} className="panel-title">
            Escolher do chat
          </Heading>
          {failed ? (
            <p className="inbox-notice" role="alert">
              Não foi possível abrir as imagens agora.
            </p>
          ) : items === null ? (
            <div className="ic-photo-chat-grid" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <span key={i} className="ic-photo-chat-skeleton" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="ic-profile-note">Nenhuma imagem recebida nesta conversa.</p>
          ) : (
            <div className="ic-photo-chat-grid">
              {items.map((it, i) => (
                <Button
                  key={it.id}
                  className="ic-photo-chat-item"
                  aria-label={`Imagem recebida ${i + 1}`}
                  onPress={() => onPick(it.blob)}
                >
                  <img src={it.url} alt="" />
                </Button>
              ))}
            </div>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

function BirthdayCard({
  api,
  tenantId,
  contactId,
  first,
  details,
  canEdit,
  onDetails,
}: {
  api: PhotoApi
  tenantId: string
  contactId: string
  first: string
  details: ContactDetails | null | undefined
  canEdit: boolean
  onDetails: (d: ContactDetails) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const b = details?.birthday ?? null
  const value: BirthdayValue | null = b ? { day: b.day, month: b.month, year: b.year } : null
  const offers = details?.offers ?? null

  async function save(next: BirthdayValue | null) {
    setBusy(true)
    setError(null)
    try {
      const res = await api.setContactBirthday(tenantId, contactId, next)
      onDetails(res.details)
      setOpen(false)
    } catch {
      setError('Não foi possível guardar agora. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="ic-card ic-birthday" aria-labelledby="ic-birthday-title">
      <h2 className="ic-h" id="ic-birthday-title">
        Aniversário
      </h2>
      <Button className="ic-birthday-field" isDisabled={!canEdit} onPress={() => setOpen(true)}>
        <span className={value ? 'ic-birthday-value' : 'ic-birthday-empty'}>
          {value ? formatBirthday(value) : 'Sem data'}
        </span>
        {canEdit ? <span className="ic-birthday-action">{value ? 'Alterar' : 'Adicionar'}</span> : null}
      </Button>
      <p className="ic-birthday-offers">
        {offers?.accepted ? (
          <>
            <span className="ic-birthday-chip ic-birthday-chip--yes">Aceita promoções</span>
            <span className="ic-profile-note"> pela página, {dateFmt.format(new Date(offers.at))}</span>
          </>
        ) : offers ? (
          <span className="ic-birthday-chip">Não quer promoções</span>
        ) : (
          <span className="ic-profile-note">Ainda não respondeu sobre promoções.</span>
        )}
      </p>
      {details?.preferredName ? (
        <p className="ic-profile-note">Nome de tratamento: «{details.preferredName}».</p>
      ) : null}
      {details?.dataDeletionRequestedAt ? (
        <p className="inbox-notice" role="status">
          {deletionRequestText(details.dataDeletionRequestedAt, Date.now(), dateFmt.format.bind(dateFmt))} Confirme
          com {first} antes de excluir o contato.
        </p>
      ) : null}
      <p className="ic-profile-note">
        A equipe vê se {first} aceitou promoções; só a própria pessoa dá ou retira o «sim», pela página.
      </p>

      <ModalOverlay
        isOpen={open}
        onOpenChange={(o) => {
          if (!o && !busy) setOpen(false)
        }}
        isDismissable={!busy}
        className="panel-overlay panel-overlay--modal"
      >
        <Modal>
          <Dialog className="panel-sheet ic-photo-sheet" aria-labelledby="ic-birthday-sheet-title">
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading slot="title" id="ic-birthday-sheet-title" className="panel-title">
              Aniversário de {first}
            </Heading>
            <BirthdayPicker
              value={value}
              currentYear={new Date().getFullYear()}
              busy={busy}
              error={error}
              onSave={(v) => void save(v)}
              onCancel={() => setOpen(false)}
            />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </section>
  )
}
