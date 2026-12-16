/**
 * DEC-349 — foto do contato (uma por contato), só para a equipe reconhecer a cliente.
 *
 * - Só PNG, JPEG ou WebP, reconhecidos pelos bytes; **SVG recusado** (como o logotipo, DEC-340).
 * - Recodificada no servidor (binding Images): sai sempre um JPEG novo, quadrado, sem metadados
 *   (a localização da câmara incluída) e sem bytes do original.
 * - Guardada no R2 **privado** em `tenants/<tenantId>/contact-photos/<contactId>/<photoId>.jpg`;
 *   só sai por rota autenticada do painel (`clinic.inbox.read`) ou pela sessão da página da
 *   própria cliente (ADR-0018). Nunca vai para a IA, nunca por rota pública.
 * - O id é opaco e muda a cada envio: a troca nunca serve a foto antiga por cache.
 *
 * Limites **Propostos** (DEC-349): até 8 MB no envio, pelo menos 96 px no lado menor, 512 px guardados.
 */
import { sniffLogoFormat } from '../clinic-brand/logo'
import { generateOpaqueToken } from '../db/tokens'

export const PHOTO_MAX_BYTES = 8 * 1024 * 1024
export const PHOTO_MIN_SIDE_PX = 96
export const PHOTO_SIDE_PX = 512

export type PhotoRejection = 'photo_empty' | 'photo_too_large' | 'photo_format' | 'photo_too_small' | 'photo_unreadable'

export type PhotoRecoder = {
  info(bytes: Uint8Array): Promise<{ width: number; height: number } | null>
  /** Recorta ao centro em quadrado `side` × `side` (nunca amplia) e devolve JPEG. */
  toSquareJpeg(bytes: Uint8Array, side: number): Promise<Uint8Array>
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new Blob([bytes as Uint8Array<ArrayBuffer>]).stream() as ReadableStream<Uint8Array>
}

export function imagesBindingPhotoRecoder(images: ImagesBinding): PhotoRecoder {
  return {
    async info(bytes) {
      try {
        const info = await images.info(streamOf(bytes))
        if (!('width' in info) || info.format === 'image/svg+xml') return null
        return { width: info.width, height: info.height }
      } catch {
        return null
      }
    },
    async toSquareJpeg(bytes, side) {
      const result = await images
        .input(streamOf(bytes))
        .transform({ width: side, height: side, fit: 'cover', gravity: 'center' })
        .output({ format: 'image/jpeg', quality: 85, anim: false })
      return new Uint8Array(await result.response().arrayBuffer())
    },
  }
}

export async function preparePhoto(
  bytes: Uint8Array,
  recoder: PhotoRecoder,
): Promise<{ ok: true; jpeg: Uint8Array } | { ok: false; reason: PhotoRejection }> {
  if (bytes.byteLength === 0) return { ok: false, reason: 'photo_empty' }
  if (bytes.byteLength > PHOTO_MAX_BYTES) return { ok: false, reason: 'photo_too_large' }
  if (!sniffLogoFormat(bytes)) return { ok: false, reason: 'photo_format' }
  const info = await recoder.info(bytes)
  if (!info) return { ok: false, reason: 'photo_unreadable' }
  if (Math.min(info.width, info.height) < PHOTO_MIN_SIDE_PX) return { ok: false, reason: 'photo_too_small' }
  const side = Math.min(PHOTO_SIDE_PX, info.width, info.height)
  let jpeg: Uint8Array
  try {
    jpeg = await recoder.toSquareJpeg(bytes, side)
  } catch {
    return { ok: false, reason: 'photo_unreadable' }
  }
  // O que sai do recodificador tem de ser um JPEG; outra coisa nunca chega ao R2.
  if (sniffLogoFormat(jpeg) !== 'jpeg') return { ok: false, reason: 'photo_unreadable' }
  return { ok: true, jpeg }
}

export function photoRejectionStatus(reason: PhotoRejection): 413 | 415 | 422 {
  return reason === 'photo_too_large' ? 413 : reason === 'photo_format' ? 415 : 422
}

const PHOTO_ID = /^[A-Za-z0-9_-]{16,64}$/
const SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/

export function newPhotoId(): string {
  return generateOpaqueToken(18)
}

export function isPhotoId(value: unknown): value is string {
  return typeof value === 'string' && PHOTO_ID.test(value)
}

export function tenantContactPhotosPrefix(tenantId: string): string {
  if (!SEGMENT.test(tenantId)) throw new Error('invalid_tenant_id_for_r2_prefix')
  return `tenants/${tenantId}/contact-photos/`
}

export function contactPhotoR2Key(tenantId: string, contactId: string, photoId: string): string {
  if (!SEGMENT.test(contactId)) throw new Error('invalid_contact_id_for_r2_key')
  if (!isPhotoId(photoId)) throw new Error('invalid_photo_id_for_r2_key')
  return `${tenantContactPhotosPrefix(tenantId)}${contactId}/${photoId}.jpg`
}

/** Apaga a foto (troca, remoção, exclusão do contato). Idempotente. */
export async function deleteContactPhoto(
  bucket: R2Bucket,
  tenantId: string,
  contactId: string,
  photoId: string | null | undefined,
): Promise<number> {
  if (!photoId || !isPhotoId(photoId)) return 0
  await bucket.delete(contactPhotoR2Key(tenantId, contactId, photoId))
  return 1
}

/** Apaga todas as fotos da clínica (purga, REQ-071). Idempotente. */
export async function purgeTenantContactPhotos(bucket: R2Bucket, tenantId: string): Promise<number> {
  let deleted = 0
  let cursor: string | undefined
  let pages = 0
  do {
    const listed = await bucket.list({ prefix: tenantContactPhotosPrefix(tenantId), cursor, limit: 100 })
    pages += 1
    for (const o of listed.objects) {
      await bucket.delete(o.key)
      deleted += 1
    }
    cursor = listed.truncated ? listed.cursor : undefined
  } while (cursor && pages < 50)
  return deleted
}

/** Cabeçalhos da imagem servida: privada, nunca em cache partilhada, nunca interpretada como outra coisa. */
export function photoResponseHeaders(): Record<string, string> {
  return {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'private, max-age=86400, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Cross-Origin-Resource-Policy': 'same-origin',
  }
}
