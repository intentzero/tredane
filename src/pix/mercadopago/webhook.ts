/**
 * Assinatura de webhook do Mercado Pago: cabeçalho `x-signature: ts=…,v1=…`,
 * HMAC-SHA256 (hex) do manifesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 * com o segredo da aplicação do Tredane (um por aplicação, não por clínica).
 */

export type MercadoPagoSignatureParts = { ts: string; v1: string }

export function parseMercadoPagoSignature(
  header: string,
): MercadoPagoSignatureParts | null {
  let ts: string | undefined
  let v1: string | undefined
  for (const part of header.split(',')) {
    const [key, value] = part.split('=', 2).map((s) => s.trim())
    if (key === 'ts') ts = value
    if (key === 'v1') v1 = value
  }
  if (!ts || !v1) return null
  return { ts, v1 }
}

export function mercadoPagoManifest(
  dataId: string,
  requestId: string,
  ts: string,
): string {
  // O Mercado Pago assina o id em minúsculas quando é alfanumérico.
  return `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function verifyMercadoPagoWebhookSignature(input: {
  secret: string
  signatureHeader: string
  requestId: string
  dataId: string
}): Promise<boolean> {
  const parts = parseMercadoPagoSignature(input.signatureHeader)
  if (!parts) return false
  const expected = await hmacHex(
    input.secret,
    mercadoPagoManifest(input.dataId, input.requestId, parts.ts),
  )
  return timingSafeEqualHex(expected, parts.v1.toLowerCase())
}

/** Só para fixtures de teste. */
export async function signMercadoPagoWebhook(input: {
  secret: string
  requestId: string
  dataId: string
  ts: string
}): Promise<string> {
  const v1 = await hmacHex(
    input.secret,
    mercadoPagoManifest(input.dataId, input.requestId, input.ts),
  )
  return `ts=${input.ts},v1=${v1}`
}
