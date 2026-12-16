/**
 * DEC-349 — foto do contato no painel. O ficheiro só sai pela rota autenticada, por isso o
 * `<img>` mostra um object URL do Blob. O id muda a cada envio: a cache é por id e nunca
 * serve a foto antiga. Sem foto (ou enquanto carrega, ou se falhar), as iniciais de sempre.
 */
import { useEffect, useState } from 'react'
import type { PanelApi } from '../api'
import { AvatarMark } from './AvatarMark'

const urls = new Map<string, Promise<string | null>>()

/** Só para testes. */
export function resetContactPhotoCache(): void {
  urls.clear()
}

function photoUrl(
  api: Pick<PanelApi, 'fetchContactPhoto'>,
  tenantId: string,
  contactId: string,
  photoId: string,
): Promise<string | null> {
  const key = `${tenantId}/${contactId}/${photoId}`
  let p = urls.get(key)
  if (!p) {
    p = api
      .fetchContactPhoto(tenantId, contactId, photoId)
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => {
        // Falhou: tenta de novo da próxima vez, mostra as iniciais agora.
        urls.delete(key)
        return null
      })
    urls.set(key, p)
  }
  return p
}

export function useContactPhotoUrl(
  api: Pick<PanelApi, 'fetchContactPhoto'> | null | undefined,
  tenantId: string,
  contactId: string,
  photoId: string | null | undefined,
): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if (!api || !photoId) return
    let alive = true
    void photoUrl(api, tenantId, contactId, photoId).then((u) => {
      if (alive) setUrl(u)
    })
    return () => {
      alive = false
    }
  }, [api, tenantId, contactId, photoId])
  return url
}

/** Conteúdo do avatar: a foto, se houver, senão as iniciais (`AvatarMark`). */
export function ContactAvatarMark({
  api,
  tenantId,
  contactId,
  photoId,
  label,
}: {
  api?: Pick<PanelApi, 'fetchContactPhoto'> | null
  tenantId: string
  contactId: string
  photoId?: string | null
  label: string | null | undefined
}) {
  const url = useContactPhotoUrl(api, tenantId, contactId, photoId)
  if (url) return <img className="contact-photo" src={url} alt="" draggable={false} />
  return <AvatarMark label={label} />
}
