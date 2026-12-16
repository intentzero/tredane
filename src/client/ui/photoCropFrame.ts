/**
 * DEC-349 — recorte da foto do contato: contas puras do enquadramento.
 *
 * A janela é um quadrado de lado `view` (px de ecrã), com o círculo inscrito. A imagem cobre
 * sempre a janela (`zoom` ≥ 1 sobre a escala de cobertura) e nunca deixa canto vazio: o
 * deslocamento `x`, `y` (canto superior esquerdo da imagem na janela) fica preso entre
 * `view − lado mostrado` e 0. O recorte sai em píxeis da imagem original.
 */

export const CROP_MAX_ZOOM = 4

export type CropFrame = {
  /** Lado da janela em px de ecrã. */
  view: number
  /** Tamanho natural da imagem. */
  width: number
  height: number
  zoom: number
  x: number
  y: number
}

export type CropRect = { sx: number; sy: number; side: number }

function scaleOf(f: Pick<CropFrame, 'view' | 'width' | 'height' | 'zoom'>): number {
  return (f.view / Math.min(f.width, f.height)) * f.zoom
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** Prende o deslocamento para a imagem cobrir a janela. */
export function clampFrame(f: CropFrame): CropFrame {
  const zoom = clamp(f.zoom, 1, CROP_MAX_ZOOM)
  const s = scaleOf({ ...f, zoom })
  const dw = f.width * s
  const dh = f.height * s
  return { ...f, zoom, x: clamp(f.x, f.view - dw, 0), y: clamp(f.y, f.view - dh, 0) }
}

/** Enquadramento inicial: sem zoom, imagem ao centro. */
export function initialFrame(view: number, width: number, height: number): CropFrame {
  const s = scaleOf({ view, width, height, zoom: 1 })
  return { view, width, height, zoom: 1, x: (view - width * s) / 2, y: (view - height * s) / 2 }
}

/** Arrasta pelo deslocamento dado (px de ecrã). */
export function panFrame(f: CropFrame, dx: number, dy: number): CropFrame {
  return clampFrame({ ...f, x: f.x + dx, y: f.y + dy })
}

/** Muda o zoom mantendo fixo o ponto da janela em `cx`, `cy` (por defeito, o centro). */
export function zoomFrame(f: CropFrame, zoom: number, cx = f.view / 2, cy = f.view / 2): CropFrame {
  const next = clamp(zoom, 1, CROP_MAX_ZOOM)
  const ratio = scaleOf({ ...f, zoom: next }) / scaleOf(f)
  return clampFrame({ ...f, zoom: next, x: cx - (cx - f.x) * ratio, y: cy - (cy - f.y) * ratio })
}

/** O quadrado da imagem original que a janela mostra. */
export function cropRectOf(f: CropFrame): CropRect {
  const s = scaleOf(f)
  const side = Math.min(f.view / s, f.width, f.height)
  return {
    sx: clamp(-f.x / s, 0, f.width - side),
    sy: clamp(-f.y / s, 0, f.height - side),
    side,
  }
}

/** Lado e posição da imagem mostrada na janela (para o estilo). */
export function displayOf(f: CropFrame): { width: number; height: number; x: number; y: number } {
  const s = scaleOf(f)
  return { width: f.width * s, height: f.height * s, x: f.x, y: f.y }
}
