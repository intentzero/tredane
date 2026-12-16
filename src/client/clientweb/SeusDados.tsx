/**
 * DEC-349 — «Seus dados» e o aniversário na página da cliente (mocks C-54 a C-57).
 *
 * - A clínica e o contato vêm só da sessão (ADR-0018); nada aqui leva `tenant_id` nem `contact_id`.
 * - A foto: pôr, trocar e remover, sem código. Só a equipe da clínica a vê.
 * - O nome do cadastro e o número ficam com a equipe; a cliente escolhe o nome de tratamento.
 * - Aniversário opcional (ano opcional) e ofertas separadas: dar a data não liga as ofertas.
 * - «Pedir para apagar meus dados» só avisa a equipe; nada se apaga sozinho.
 * - A página nunca mostra o telefone (regra de `first-name.ts`), por isso o WhatsApp não aparece.
 */
import { ArrowLeft, Cake, Camera, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { BirthdayPicker, formatBirthday, type BirthdayValue } from '../ui/BirthdayPicker'
import { PhotoCrop, cropPhoto } from '../ui/PhotoCrop'
import type { CropFrame } from '../ui/photoCropFrame'
import { avatarInitials } from '../ui/avatarInitials'
import {
  fetchMyDetails,
  myPhotoUrl,
  removeMyPhoto,
  requestDataDeletion,
  updateMyDetails,
  uploadMyPhoto,
  type ClientWebDetails,
  type DetailsResult,
} from './api'

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Proposto (DEC-349, Em aberto: 2 ou 3): quantas vezes o cartão do aniversário pode ser recusado. */
export const BIRTHDAY_ASK_MAX = 3
const SKIP_KEY = 'tredane.cw.birthday-skips'

export function birthdaySkips(): number {
  try {
    return Number(window.localStorage.getItem(SKIP_KEY) ?? '0') || 0
  } catch {
    return 0
  }
}

function addBirthdaySkip(): void {
  try {
    window.localStorage.setItem(SKIP_KEY, String(birthdaySkips() + 1))
  } catch {
    // Sem armazenamento (modo privado): o cartão volta na próxima vez, nada se perde.
  }
}

/** O cartão aparece enquanto não há data e não foi recusado vezes demais. */
export function shouldAskBirthday(birthdayKnown: boolean | undefined): boolean {
  return birthdayKnown === false && birthdaySkips() < BIRTHDAY_ASK_MAX
}

export function BirthdaySheet({
  value,
  busy,
  error,
  saveLabel,
  onSave,
  onClose,
}: {
  value: BirthdayValue | null
  busy?: boolean
  error?: string | null
  saveLabel?: string
  onSave: (v: BirthdayValue | null) => void
  onClose: () => void
}) {
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="cw-sheet-backdrop" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="cw-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <span aria-hidden="true" className="cw-sheet-grip" />
        <div className="cw-sheet-head">
          <h2 id={titleId} className="cw-title">
            Seu aniversário
          </h2>
          <button ref={closeRef} type="button" className="cw-icon-btn" aria-label="Fechar" onClick={onClose}>
            <X aria-hidden="true" className="cw-i" />
          </button>
        </div>
        <BirthdayPicker
          value={value}
          currentYear={new Date().getFullYear()}
          busy={busy}
          error={error}
          saveLabel={saveLabel}
          onSave={onSave}
          onCancel={onClose}
        />
      </section>
    </div>
  )
}

/**
 * C-54: depois de marcar, um cartão opcional. A data abre o seletor; a caixa das ofertas vem
 * desmarcada e é separada. «Agora não» conta uma recusa.
 */
export function BirthdayAsk({ onSessionLost }: { onSessionLost: () => void }) {
  const [value, setValue] = useState<BirthdayValue | null>(null)
  const [offers, setOffers] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [state, setState] = useState<'open' | 'saving' | 'saved' | 'hidden'>('open')
  const [error, setError] = useState<string | null>(null)
  const offersId = useId()

  if (state === 'hidden') return null
  if (state === 'saved') {
    return (
      <p className="cw-bday-saved" role="status">
        <Cake aria-hidden="true" className="cw-i cw-i-sm" /> Guardado.
      </p>
    )
  }

  async function save() {
    if (!value) return
    setState('saving')
    setError(null)
    const res = await updateMyDetails(offers ? { birthday: value, offers: true } : { birthday: value })
    if (res === 'unauthorized') return onSessionLost()
    if (typeof res === 'string') {
      setError('Não foi possível guardar agora. Tente de novo.')
      setState('open')
      return
    }
    setState('saved')
  }

  return (
    <section className="cw-card cw-bday-ask" aria-labelledby="cw-bday-ask-h">
      <h2 id="cw-bday-ask-h" className="cw-card-title">
        Quando é o seu aniversário?
      </h2>
      <p className="cw-muted">Opcional. A clínica fica sabendo o dia; o ano só se você quiser.</p>
      <button type="button" className="cw-bday-field" onClick={() => setSheet(true)}>
        <Cake aria-hidden="true" className="cw-i" />
        <span className={value ? '' : 'cw-bday-placeholder'}>{value ? formatBirthday(value) : 'Escolher dia e mês'}</span>
      </button>
      <label className={`cw-check-row${offers ? ' is-on' : ''}`} htmlFor={offersId}>
        <input id={offersId} type="checkbox" checked={offers} onChange={(e) => setOffers(e.target.checked)} />
        <span className="cw-row-title">Quero receber ofertas da clínica pelo WhatsApp</span>
      </label>
      {error ? (
        <p className="cw-bday-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="cw-bday-actions">
        <button
          type="button"
          className="cw-btn cw-btn-text"
          onClick={() => {
            addBirthdaySkip()
            setState('hidden')
          }}
        >
          Agora não
        </button>
        <button
          type="button"
          className="cw-btn cw-btn-primary"
          disabled={!value || state === 'saving'}
          onClick={() => void save()}
        >
          {state === 'saving' ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
      {sheet ? (
        <BirthdaySheet
          value={value}
          saveLabel="Escolher"
          onSave={(v) => {
            setValue(v)
            setSheet(false)
          }}
          onClose={() => setSheet(false)}
        />
      ) : null}
    </section>
  )
}

/** C-56: no Início, por baixo das marcações, enquanto não há data. */
export function BirthdayHomeCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="cw-card cw-bday-home" onClick={onOpen}>
      <Cake aria-hidden="true" className="cw-i" />
      <span className="cw-bday-home-text">
        <span className="cw-card-title">Conte quando é o seu aniversário</span>
        <span className="cw-muted">Opcional, em «Seus dados».</span>
      </span>
    </button>
  )
}

type Status = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; details: ClientWebDetails }

/** C-57: «Seus dados». */
export function SeusDados({ onBack, onSessionLost }: { onBack: () => void; onSessionLost: () => void }) {
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [nameDraft, setNameDraft] = useState('')
  const [busy, setBusy] = useState<null | 'name' | 'photo' | 'birthday' | 'offers' | 'delete'>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [crop, setCrop] = useState<{ file: File; url: string } | null>(null)
  const cropFrame = useRef<CropFrame | null>(null)
  useEffect(() => () => {
    if (crop) URL.revokeObjectURL(crop.url)
  }, [crop])
  const [sheet, setSheet] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteDone, setDeleteDone] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const nameId = useId()

  useEffect(() => {
    let alive = true
    void fetchMyDetails().then((res) => {
      if (!alive) return
      if (res === 'unauthorized') return onSessionLost()
      if (typeof res === 'string') return setStatus({ kind: 'error' })
      setStatus({ kind: 'ready', details: res })
      setNameDraft(res.preferredName ?? '')
      setDeleteDone(res.dataDeletionRequested)
    })
    return () => {
      alive = false
    }
  }, [onSessionLost])

  async function apply(kind: NonNullable<typeof busy>, call: () => Promise<DetailsResult>, ok: string, bad: string) {
    setBusy(kind)
    setError(null)
    setNotice(null)
    const res = await call()
    setBusy(null)
    if (res === 'unauthorized') return onSessionLost()
    if (res === 'invalid') return setError(bad)
    if (res === 'error') return setError('Não foi possível guardar agora. Tente de novo.')
    setStatus({ kind: 'ready', details: res })
    setNotice(ok)
  }

  const header = (
    <header className="cw-header cw-dados-header">
      <button type="button" className="cw-icon-btn" aria-label="Voltar" onClick={onBack}>
        <ArrowLeft aria-hidden="true" className="cw-i" />
      </button>
      <span className="cw-header-name">Seus dados</span>
    </header>
  )

  if (status.kind === 'loading') {
    return (
      <>
        {header}
        <main className="cw-main" aria-busy="true">
          <div className="cw-dados-skeleton" />
        </main>
      </>
    )
  }
  if (status.kind === 'error') {
    return (
      <>
        {header}
        <main className="cw-main">
          <p className="cw-muted" role="alert">
            Não foi possível abrir seus dados agora. Tente de novo daqui a pouco.
          </p>
        </main>
      </>
    )
  }

  const d = status.details
  const shownName = d.preferredName || d.displayName || ''
  return (
    <>
      {header}
      <main className="cw-main cw-dados">
        <section className="cw-dados-photo" aria-labelledby="cw-dados-photo-h">
          <h2 id="cw-dados-photo-h" className="cw-sr-only">
            Foto
          </h2>
          <span className="cw-dados-avatar" aria-hidden={d.photoVersion ? undefined : 'true'}>
            {d.photoVersion ? (
              <img src={myPhotoUrl(d.photoVersion)} alt="Sua foto" />
            ) : (
              <span>{avatarInitials(shownName) || '?'}</span>
            )}
          </span>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED.join(',')}
            hidden
            data-testid="cw-photo-input"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              if (!ACCEPTED.includes(f.type)) return setError('Use uma foto em PNG, JPEG ou WebP.')
              // DEC-349: antes de enviar, a cliente põe o rosto no círculo.
              setError(null)
              setCrop({ file: f, url: URL.createObjectURL(f) })
            }}
          />
          <div className="cw-dados-photo-actions">
            <button type="button" className="cw-btn cw-btn-secondary" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
              <Camera aria-hidden="true" className="cw-i cw-i-sm" /> {d.photoVersion ? 'Trocar foto' : 'Pôr foto'}
            </button>
            {d.photoVersion ? (
              <button
                type="button"
                className="cw-btn cw-btn-text cw-btn-warn"
                disabled={busy !== null}
                onClick={() => void apply('photo', removeMyPhoto, 'Foto removida.', 'Não foi possível remover agora.')}
              >
                Remover
              </button>
            ) : null}
          </div>
          <p className="cw-muted cw-dados-note">Ajuda a equipe a reconhecer você. Só a clínica vê.</p>
        </section>

        <section className="cw-card cw-dados-card" aria-labelledby="cw-dados-name-h">
          <h2 id="cw-dados-name-h" className="cw-card-title">
            Nome
          </h2>
          <p className="cw-dados-readonly">{d.displayName || 'Sem nome no cadastro'}</p>
          <p className="cw-muted cw-dados-note">Para corrigir o nome do cadastro, fale com a clínica no WhatsApp.</p>
          <label className="cw-dados-label" htmlFor={nameId}>
            Como prefere que a equipe chame você?
          </label>
          <div className="cw-dados-name-row">
            <input
              id={nameId}
              className="cw-dados-input"
              value={nameDraft}
              maxLength={40}
              autoComplete="nickname"
              placeholder="Ex.: Mari"
              onChange={(e) => setNameDraft(e.target.value)}
            />
            <button
              type="button"
              className="cw-btn cw-btn-secondary"
              disabled={busy !== null || nameDraft.trim() === (d.preferredName ?? '')}
              onClick={() =>
                void apply(
                  'name',
                  () => updateMyDetails({ preferredName: nameDraft.trim() || null }),
                  'Nome guardado.',
                  'Use até 40 letras.',
                )
              }
            >
              Salvar
            </button>
          </div>
        </section>

        <section className="cw-card cw-dados-card" aria-labelledby="cw-dados-bday-h">
          <h2 id="cw-dados-bday-h" className="cw-card-title">
            Aniversário
          </h2>
          <button type="button" className="cw-bday-field" onClick={() => setSheet(true)}>
            <Cake aria-hidden="true" className="cw-i" />
            <span className={d.birthday ? '' : 'cw-bday-placeholder'}>
              {d.birthday ? formatBirthday(d.birthday) : 'Escolher dia e mês'}
            </span>
          </button>
        </section>

        <section className="cw-card cw-dados-card" aria-labelledby="cw-dados-offers-h">
          <div className="cw-dados-offers">
            <div>
              <h2 id="cw-dados-offers-h" className="cw-card-title">
                Ofertas pelo WhatsApp
              </h2>
              <p className="cw-muted cw-dados-note">
                {d.offers && d.offersAt
                  ? `Ligado desde ${dateFmt.format(new Date(d.offersAt))}. Pode desligar quando quiser.`
                  : 'Só recebe promoções se ligar. Lembretes dos seus horários continuam chegando.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={d.offers}
              aria-labelledby="cw-dados-offers-h"
              className="bday-switch"
              disabled={busy !== null}
              onClick={() =>
                void apply(
                  'offers',
                  () => updateMyDetails({ offers: !d.offers }),
                  d.offers ? 'Ofertas desligadas.' : 'Ofertas ligadas.',
                  'Não foi possível mudar agora.',
                )
              }
            >
              <span className="bday-switch-track" aria-hidden="true">
                <span className="bday-switch-thumb" />
              </span>
            </button>
          </div>
        </section>

        {notice ? (
          <p className="cw-dados-ok" role="status">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className="cw-bday-error" role="alert">
            {error}
          </p>
        ) : null}

        <section className="cw-dados-delete" aria-labelledby="cw-dados-del-h">
          <h2 id="cw-dados-del-h" className="cw-sr-only">
            Apagar dados
          </h2>
          {deleteDone ? (
            <p className="cw-muted" role="status">
              Pedido enviado. A clínica confirma com você no WhatsApp antes de apagar.
            </p>
          ) : confirmDelete ? (
            <div className="cw-card cw-dados-card" role="alertdialog" aria-labelledby="cw-dados-del-q">
              <p id="cw-dados-del-q" className="cw-card-title">
                Pedir para apagar seus dados?
              </p>
              <p className="cw-muted">
                A clínica recebe o pedido e confirma com você antes de apagar. Seus horários marcados continuam até lá.
              </p>
              <div className="cw-bday-actions">
                <button type="button" className="cw-btn cw-btn-text" onClick={() => setConfirmDelete(false)}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="cw-btn cw-btn-primary"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy('delete')
                    const res = await requestDataDeletion()
                    setBusy(null)
                    if (res === 'unauthorized') return onSessionLost()
                    if (res === 'error') return setError('Não foi possível enviar agora. Tente de novo.')
                    setDeleteDone(true)
                    setConfirmDelete(false)
                  }}
                >
                  Enviar pedido
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="cw-btn cw-btn-text cw-btn-warn" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" className="cw-i cw-i-sm" /> Pedir para apagar meus dados
            </button>
          )}
        </section>
      </main>
      {crop ? (
        <PhotoCropSheet
          src={crop.url}
          busy={busy === 'photo'}
          onFrame={(f) => {
            cropFrame.current = f
          }}
          onCancel={() => setCrop(null)}
          onConfirm={async () => {
            const current = crop
            const blob = await cropPhoto(current.file, current.url, cropFrame.current)
            setCrop(null)
            await apply('photo', () => uploadMyPhoto(blob), 'Foto guardada.', 'Não deu para usar esta foto. Tente outra.')
          }}
        />
      ) : null}
      {sheet ? (
        <BirthdaySheet
          value={d.birthday}
          busy={busy === 'birthday'}
          onSave={(v) => {
            setSheet(false)
            void apply('birthday', () => updateMyDetails({ birthday: v }), v ? 'Aniversário guardado.' : 'Aniversário apagado.', 'Data inválida.')
          }}
          onClose={() => setSheet(false)}
        />
      ) : null}
    </>
  )
}

/** DEC-349 (C-57): pôr o rosto no círculo antes de enviar a foto. */
function PhotoCropSheet({
  src,
  busy,
  onFrame,
  onCancel,
  onConfirm,
}: {
  src: string
  busy: boolean
  onFrame: (f: CropFrame | null) => void
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div className="cw-sheet-backdrop" onClick={onCancel}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="cw-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <span aria-hidden="true" className="cw-sheet-grip" />
        <div className="cw-sheet-head">
          <h2 id={titleId} className="cw-title">
            Sua foto
          </h2>
          <button ref={closeRef} type="button" className="cw-icon-btn" aria-label="Fechar" onClick={onCancel}>
            <X aria-hidden="true" className="cw-i" />
          </button>
        </div>
        <PhotoCrop src={src} onFrame={onFrame} />
        <p className="cw-muted cw-dados-note">Só a equipe da clínica vê esta foto.</p>
        <div className="cw-bday-actions">
          <button type="button" className="cw-btn cw-btn-text" disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
          <button type="button" className="cw-btn cw-btn-primary" disabled={busy} onClick={() => void onConfirm()}>
            {busy ? 'Enviando…' : 'Usar foto'}
          </button>
        </div>
      </section>
    </div>
  )
}
