/**
 * DEC-340 — logotipo da clínica (direção Confirmada, Paulo 15/12/2026).
 *
 * - Só PNG, JPEG ou WebP, reconhecidos pelos bytes (nunca pelo nome nem pelo Content-Type);
 *   **SVG recusado** (vetor de XSS numa página pública) e qualquer outro formato também.
 * - Recodificado no servidor (binding Images da Cloudflare): o que vai para o R2 é sempre um PNG
 *   novo, sem metadados nem bytes do original, reduzido a `LOGO_MAX_SIDE_PX`.
 * - Guardado em `tenants/<tenantId>/brand/logo/<logoId>.png`; `logoId` é opaco e muda a cada
 *   envio, por isso a rota pública pode ter cache longa e a troca não serve a imagem antiga.
 *
 * Limites **Propostos** (detalhe de implementação na DEC-340): até 2 MB e pelo menos 256 px no lado
 * maior.
 */
import { generateOpaqueToken } from '../db/tokens'

/** Proposto (DEC-340): tamanho máximo do ficheiro enviado. */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024
/** Proposto (DEC-340): o lado maior do original tem de ter pelo menos isto. */
export const LOGO_MIN_SIDE_PX = 256
/** O PNG guardado nunca passa disto no lado maior (cabeçalho, seletor e prévia do link). */
export const LOGO_MAX_SIDE_PX = 512

export type LogoSourceFormat = 'png' | 'jpeg' | 'webp'

export type LogoRejection = 'logo_empty' | 'logo_too_large' | 'logo_format' | 'logo_too_small' | 'logo_unreadable'

/** Reconhece o formato pelos primeiros bytes. Tudo o que não for PNG, JPEG ou WebP é `null`. */
export function sniffLogoFormat(bytes: Uint8Array): LogoSourceFormat | null {
  const at = (i: number) => bytes[i] ?? -1
  if (
    bytes.length >= 8 &&
    at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 &&
    at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a
  ) {
    return 'png'
  }
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'jpeg'
  if (
    bytes.length >= 12 &&
    at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
    at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50
  ) {
    return 'webp'
  }
  return null
}

/** O que o servidor precisa de um recodificador. Em produção é o binding Images; nos testes, um falso. */
export type LogoRecoder = {
  /** Largura e altura do original; `null` se não for uma imagem raster legível. */
  info(bytes: Uint8Array): Promise<{ width: number; height: number } | null>
  /** Recodifica para PNG, reduzido para caber em `maxSide` × `maxSide` (nunca amplia). */
  toPng(bytes: Uint8Array, maxSide: number): Promise<Uint8Array>
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new Blob([bytes as Uint8Array<ArrayBuffer>]).stream() as ReadableStream<Uint8Array>
}

/** Recodificador pelo binding Images (`env.IMAGES`, wrangler.jsonc). */
export function imagesBindingRecoder(images: ImagesBinding): LogoRecoder {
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
    async toPng(bytes, maxSide) {
      const result = await images
        .input(streamOf(bytes))
        .transform({ width: maxSide, height: maxSide, fit: 'scale-down' })
        .output({ format: 'image/png', anim: false })
      return new Uint8Array(await result.response().arrayBuffer())
    },
  }
}

export type PreparedLogo = { png: Uint8Array; width: number; height: number }

/** Valida e recodifica. Devolve o PNG novo ou o motivo da recusa. */
export async function prepareLogo(
  bytes: Uint8Array,
  recoder: LogoRecoder,
): Promise<{ ok: true; logo: PreparedLogo } | { ok: false; reason: LogoRejection }> {
  if (bytes.byteLength === 0) return { ok: false, reason: 'logo_empty' }
  if (bytes.byteLength > LOGO_MAX_BYTES) return { ok: false, reason: 'logo_too_large' }
  if (!sniffLogoFormat(bytes)) return { ok: false, reason: 'logo_format' }
  const info = await recoder.info(bytes)
  if (!info) return { ok: false, reason: 'logo_unreadable' }
  if (Math.max(info.width, info.height) < LOGO_MIN_SIDE_PX) return { ok: false, reason: 'logo_too_small' }
  let png: Uint8Array
  try {
    png = await recoder.toPng(bytes, LOGO_MAX_SIDE_PX)
  } catch {
    return { ok: false, reason: 'logo_unreadable' }
  }
  // O que sai do recodificador tem de ser um PNG; outra coisa nunca chega ao R2.
  if (sniffLogoFormat(png) !== 'png') return { ok: false, reason: 'logo_unreadable' }
  const scale = Math.min(1, LOGO_MAX_SIDE_PX / Math.max(info.width, info.height))
  return {
    ok: true,
    logo: { png, width: Math.round(info.width * scale), height: Math.round(info.height * scale) },
  }
}

const LOGO_ID = /^[A-Za-z0-9_-]{16,64}$/
const TENANT_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/

export function newLogoId(): string {
  return generateOpaqueToken(18)
}

export function isLogoId(value: string): boolean {
  return LOGO_ID.test(value)
}

export function tenantBrandPrefix(tenantId: string): string {
  if (!TENANT_SEGMENT.test(tenantId)) throw new Error('invalid_tenant_id_for_r2_prefix')
  return `tenants/${tenantId}/brand/`
}

export function logoR2Key(tenantId: string, logoId: string): string {
  if (!isLogoId(logoId)) throw new Error('invalid_logo_id_for_r2_key')
  return `${tenantBrandPrefix(tenantId)}logo/${logoId}.png`
}

/** Apaga tudo o que a clínica tem sob `brand/` (purga, REQ-071). Idempotente. */
export async function purgeTenantBrand(bucket: R2Bucket, tenantId: string): Promise<number> {
  let deleted = 0
  let cursor: string | undefined
  let pages = 0
  do {
    const listed = await bucket.list({ prefix: tenantBrandPrefix(tenantId), cursor, limit: 100 })
    pages += 1
    for (const o of listed.objects) {
      await bucket.delete(o.key)
      deleted += 1
    }
    cursor = listed.truncated ? listed.cursor : undefined
  } while (cursor && pages < 50)
  return deleted
}
