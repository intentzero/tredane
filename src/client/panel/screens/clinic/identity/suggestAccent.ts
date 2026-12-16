/**
 * DEC-340 (3): ao enviar o logotipo, a tela **sugere** o acento mais perto da cor dominante; quem
 * escolhe é a responsável. O cálculo é **Proposto** (detalhe de implementação): ignora pixels
 * transparentes, quase brancos, quase pretos e cinzentos; agrupa o resto por matiz (pesado pela
 * saturação), toma a matiz do grupo maior e escolhe o acento de matiz mais próxima.
 */
import { CLINIC_ACCENTS, type ClinicAccent } from '../../../../../clinic-brand/accents'

/** `base` claro de cada acento (tokens.json `accents`), só para medir a matiz. */
const ACCENT_BASE: Record<ClinicAccent, string> = {
  violeta: '#5C32C9',
  indigo: '#2F4FC0',
  petroleo: '#0E6B6D',
  ameixa: '#8A2F78',
}

function hsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h: number
  if (max === rn) h = ((gn - bn) / d) % 6
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return { h: (h * 60 + 360) % 360, s, l }
}

function hexHue(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return hsl((n >> 16) & 255, (n >> 8) & 255, n & 255).h
}

const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/** Matiz dominante de pixels RGBA (`ImageData.data`); `null` sem cor (logotipo cinzento ou vazio). */
export function dominantHue(rgba: ArrayLike<number>): number | null {
  const BINS = 24
  const weight = new Array<number>(BINS).fill(0)
  const sumSin = new Array<number>(BINS).fill(0)
  const sumCos = new Array<number>(BINS).fill(0)
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 128) continue
    const { h, s, l } = hsl(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0)
    if (s < 0.2 || l > 0.92 || l < 0.08) continue
    const bin = Math.floor(h / (360 / BINS)) % BINS
    weight[bin] = (weight[bin] ?? 0) + s
    sumSin[bin] = (sumSin[bin] ?? 0) + s * Math.sin((h * Math.PI) / 180)
    sumCos[bin] = (sumCos[bin] ?? 0) + s * Math.cos((h * Math.PI) / 180)
  }
  let best = -1
  for (let b = 0; b < BINS; b++) if ((weight[b] ?? 0) > 0 && (best < 0 || weight[b]! > weight[best]!)) best = b
  if (best < 0) return null
  return ((Math.atan2(sumSin[best]!, sumCos[best]!) * 180) / Math.PI + 360) % 360
}

/** O acento de matiz mais próxima; `null` sem cor dominante (não há sugestão). */
export function nearestAccent(hue: number | null): ClinicAccent | null {
  if (hue === null) return null
  let best: ClinicAccent = CLINIC_ACCENTS[0]
  for (const a of CLINIC_ACCENTS) {
    if (hueDistance(hue, hexHue(ACCENT_BASE[a])) < hueDistance(hue, hexHue(ACCENT_BASE[best]))) best = a
  }
  return best
}

/** Lê uma imagem (ficheiro escolhido ou o logotipo guardado) num canvas pequeno e sugere o acento. */
export async function suggestAccentFromImage(src: Blob | string): Promise<ClinicAccent | null> {
  try {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src)
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const size = 48
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, size, size)
    if (typeof src !== 'string') URL.revokeObjectURL(url)
    return nearestAccent(dominantHue(ctx.getImageData(0, 0, size, size).data))
  } catch {
    return null
  }
}
