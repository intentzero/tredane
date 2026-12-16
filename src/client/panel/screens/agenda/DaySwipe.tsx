import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { shiftCivil } from './weekStrip'

/**
 * DEC-314 (Paulo, 14/12/2026) — no Dia, rolar para os lados muda de dia, como a Semana rola
 * (DEC-261). Trackpad ou Shift + roda no desktop, deslize do dedo no celular e no tablet.
 *
 * Uma área de dentro que ainda rola para esse lado (a linha do tempo da equipa, a grade com
 * muitas colunas) rola primeiro; só no fim dela o gesto passa ao dia. O dia ao lado aparece
 * numa etiqueta na borda enquanto se arrasta. O servidor continua a decidir tudo: o gesto só
 * muda a data pedida, como as setas ‹ ›.
 */

/** Quanto se rola (px de roda) para mudar de dia. */
export const WHEEL_STEP = 140
/** Parte da largura que o dedo tem de percorrer, ou um gesto rápido. */
const SWIPE_FRACTION = 0.22
const SWIPE_FAST = 0.45 // px/ms
const WHEEL_IDLE_MS = 220

type Props = {
  enabled: boolean
  date: string
  labelOf: (date: string) => string
  onStep: (delta: 1 | -1) => void
  children: ReactNode
}

/** Há um elemento entre `from` e `stop` que ainda rola para esse lado? */
export function innerCanScroll(from: EventTarget | null, stop: Element, dir: 1 | -1): boolean {
  for (let el = from instanceof Element ? from : null; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const overflow = getComputedStyle(el).overflowX
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    if (dir > 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 0) return true
  }
  return false
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

export function DaySwipe({ enabled, date, labelOf, onStep, children }: Props) {
  const root = useRef<HTMLDivElement | null>(null)
  const [offset, setOffset] = useState(0)
  const [animate, setAnimate] = useState(false)
  const stepRef = useRef(onStep)
  stepRef.current = onStep

  // Os ouvintes ligam-se no próprio commit (`useLayoutEffect`), não depois dele: a Agenda monta o
  // Dia no commit em que chegam os dados, e a roda antes de o React correr os `useEffect` não era
  // do dia (o navegador voltava à página anterior).
  useLayoutEffect(() => {
    const el = root.current
    if (!enabled || !el) return
    let acc = 0
    let locked = false
    let idle: number | undefined
    let touch: { x: number; y: number; t: number; mode: 'open' | 'x' | 'off' } | null = null
    let timers: number[] = []

    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms))
    }

    const commit = (delta: 1 | -1) => {
      if (reducedMotion()) {
        setAnimate(false)
        setOffset(0)
        stepRef.current(delta)
        return
      }
      const width = el.clientWidth || 600
      setAnimate(true)
      setOffset(-delta * width * 0.35)
      later(() => {
        stepRef.current(delta)
        setAnimate(false)
        setOffset(delta * 48)
        later(() => {
          setAnimate(true)
          setOffset(0)
        }, 16)
      }, 120)
    }

    const settle = () => {
      setAnimate(true)
      setOffset(0)
    }

    const onWheel = (e: WheelEvent) => {
      // Shift + roda: no Windows e no Linux chega como deltaY.
      const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX
      const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY
      if (Math.abs(dx) <= Math.abs(dy)) return
      const dir: 1 | -1 = dx > 0 ? 1 : -1
      if (innerCanScroll(e.target, el, dir)) return
      // O gesto é do dia: o navegador não volta à página anterior nem rola a janela.
      e.preventDefault()
      window.clearTimeout(idle)
      idle = window.setTimeout(() => {
        locked = false
        acc = 0
        settle()
      }, WHEEL_IDLE_MS)
      // A inércia do trackpad depois de mudar de dia não muda outro.
      if (locked) return
      acc += dx
      if (Math.abs(acc) >= WHEEL_STEP) {
        const delta: 1 | -1 = acc > 0 ? 1 : -1
        locked = true
        acc = 0
        commit(delta)
        return
      }
      setAnimate(false)
      setOffset(-acc * 0.5)
    }

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        touch = null
        return
      }
      const t = e.touches[0]!
      touch = { x: t.clientX, y: t.clientY, t: performance.now(), mode: 'open' }
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!touch || touch.mode === 'off') return
      const t = e.touches[0]!
      const dx = t.clientX - touch.x
      const dy = t.clientY - touch.y
      if (touch.mode === 'open') {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          touch.mode = 'off'
          return
        }
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return
        // O dedo para a esquerda leva ao dia seguinte (o conteúdo «rola» para a direita).
        if (innerCanScroll(e.target, el, dx < 0 ? 1 : -1)) {
          touch.mode = 'off'
          return
        }
        touch.mode = 'x'
      }
      setAnimate(false)
      setOffset(dx)
    }

    const onTouchEnd = (e: TouchEvent) => {
      const cur = touch
      touch = null
      if (!cur || cur.mode !== 'x') return
      const t = e.changedTouches[0]
      const dx = t ? t.clientX - cur.x : 0
      const speed = Math.abs(dx) / Math.max(1, performance.now() - cur.t)
      const width = el.clientWidth || 600
      if (Math.abs(dx) > width * SWIPE_FRACTION || (Math.abs(dx) > 40 && speed > SWIPE_FAST)) {
        commit(dx < 0 ? 1 : -1)
      } else {
        settle()
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', settle, { passive: true })
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', settle)
      window.clearTimeout(idle)
      for (const id of timers) window.clearTimeout(id)
      timers = []
    }
  }, [enabled])

  if (!enabled) return <>{children}</>

  const pull = Math.min(1, Math.abs(offset) / 80)
  const next = offset < 0
  return (
    <div className="agenda-dayswipe" ref={root}>
      <div
        className="agenda-dayswipe-track"
        data-animate={animate ? '' : undefined}
        style={offset !== 0 ? { transform: `translateX(${Math.round(offset)}px)` } : undefined}
      >
        {children}
      </div>
      {offset !== 0 ? (
        <span
          className={`agenda-dayswipe-hint agenda-dayswipe-hint--${next ? 'next' : 'prev'}`}
          style={{ opacity: pull }}
          aria-hidden="true"
        >
          {next ? null : <ChevronLeft size={16} strokeWidth={2} />}
          {labelOf(shiftCivil(date, next ? 1 : -1))}
          {next ? <ChevronRight size={16} strokeWidth={2} /> : null}
        </span>
      ) : null}
    </div>
  )
}
