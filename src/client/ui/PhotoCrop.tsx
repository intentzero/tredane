/**
 * DEC-349 — recorte da foto do contato (painel e página da cliente).
 *
 * Arrastar (um dedo ou o rato), afastar dois dedos, a roda do rato, a barra de zoom ou as setas
 * do teclado posicionam a foto no círculo. O recorte quadrado faz-se no aparelho, antes do envio;
 * o servidor continua a recodificar e a tirar os metadados, e o recorte ao centro dele já não muda
 * nada num quadrado. Sem canvas (aparelho antigo), envia-se a foto inteira e vale o centro.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'
import './photo-crop.css'
import {
  CROP_MAX_ZOOM,
  cropRectOf,
  displayOf,
  initialFrame,
  panFrame,
  zoomFrame,
  type CropFrame,
} from './photoCropFrame'

export const PHOTO_CROP_VIEW = 240
const OUT_MAX = 1024
const KEY_STEP = 8

type Props = {
  src: string
  /** Avisa o enquadramento atual; `null` enquanto a imagem não carrega. */
  onFrame: (frame: CropFrame | null) => void
  view?: number
}

export function PhotoCrop({ src, onFrame, view = PHOTO_CROP_VIEW }: Props) {
  const [frame, setFrame] = useState<CropFrame | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const zoomId = useId()
  const hintId = useId()

  useEffect(() => {
    setFrame(null)
    onFrame(null)
    // Trocar a imagem recomeça o enquadramento.
  }, [src])

  function update(next: CropFrame) {
    setFrame(next)
    onFrame(next)
  }

  function local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = boxRef.current?.getBoundingClientRect()
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: view / 2, y: view / 2 }
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!frame) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), zoom: frame.zoom }
    }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId)
    if (!frame || !prev) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      const mid = local({ clientX: (a!.x + b!.x) / 2, clientY: (a!.y + b!.y) / 2 })
      update(zoomFrame(frame, pinch.current.zoom * (dist / Math.max(1, pinch.current.dist)), mid.x, mid.y))
      return
    }
    update(panFrame(frame, e.clientX - prev.x, e.clientY - prev.y))
  }

  function onPointerEnd(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }

  function onWheel(e: WheelEvent<HTMLDivElement>) {
    if (!frame) return
    const p = local(e)
    update(zoomFrame(frame, frame.zoom * Math.exp(-e.deltaY * 0.002), p.x, p.y))
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!frame) return
    const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP
    // As setas movem a foto como o dedo: «direita» traz o que está à esquerda.
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    }
    const move = moves[e.key]
    if (move) {
      e.preventDefault()
      update(panFrame(frame, move[0], move[1]))
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      update(zoomFrame(frame, frame.zoom * 1.1))
    } else if (e.key === '-') {
      e.preventDefault()
      update(zoomFrame(frame, frame.zoom / 1.1))
    }
  }

  const shown = frame ? displayOf(frame) : null
  return (
    <div className="photo-crop">
      <div
        ref={boxRef}
        className="photo-crop-box"
        style={{ width: view, height: view }}
        role="group"
        tabIndex={0}
        aria-label="Posição da foto no círculo"
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
      >
        <img
          className="photo-crop-img"
          src={src}
          alt=""
          draggable={false}
          style={
            shown
              ? { width: shown.width, height: shown.height, transform: `translate(${shown.x}px, ${shown.y}px)` }
              : { width: '100%', height: '100%', objectFit: 'cover' }
          }
          onLoad={(e) => {
            const img = e.currentTarget
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              update(initialFrame(view, img.naturalWidth, img.naturalHeight))
            }
          }}
        />
        <span className="photo-crop-ring" aria-hidden="true" />
      </div>
      <p id={hintId} className="photo-crop-hint">
        Arraste para pôr o rosto no círculo.
      </p>
      <label className="photo-crop-zoom" htmlFor={zoomId}>
        <span>Zoom</span>
        <input
          id={zoomId}
          type="range"
          min={1}
          max={CROP_MAX_ZOOM}
          step={0.01}
          value={frame?.zoom ?? 1}
          disabled={!frame}
          onChange={(e) => {
            if (frame) update(zoomFrame(frame, Number(e.target.value)))
          }}
        />
      </label>
    </div>
  )
}

/**
 * Recorta o quadrado escolhido e devolve um JPEG (lado até 1024 px). Sem enquadramento ou sem
 * canvas, devolve o ficheiro original: o servidor recorta ao centro, como antes.
 */
export async function cropPhoto(original: Blob, src: string, frame: CropFrame | null): Promise<Blob> {
  if (!frame) return original
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    const rect = cropRectOf(frame)
    const out = Math.max(1, Math.round(Math.min(OUT_MAX, rect.side)))
    const canvas = document.createElement('canvas')
    canvas.width = out
    canvas.height = out
    const ctx = canvas.getContext('2d')
    if (!ctx) return original
    ctx.drawImage(img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, out, out)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    return blob ?? original
  } catch {
    return original
  }
}
