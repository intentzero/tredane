import { useEffect, useRef, type RefObject } from 'react'

/**
 * DEC-372 (2) (Paulo, 18/12/2026): com o Agendar ao lado (desktop), a agenda vai até ao dia e à
 * hora escolhidos e, depois de confirmar, troca o tracejado pelo bloco da marcação e destaca-o
 * uma vez. Fica fora das grades: procura o tracejado (`.agenda-ghost`) e o bloco pela marca
 * `data-appointment-id`, que cada grade põe no bloco de uma marcação.
 */

const REDUCED = '(prefers-reduced-motion: reduce)'

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED).matches
}

/** O bloco da marcação `id` dentro de `root` (o id é comparado como texto, sem seletor montado). */
export function findAppointmentBlock(root: HTMLElement, id: string): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>('[data-appointment-id]')) {
    if (el.getAttribute('data-appointment-id') === id) return el
  }
  return null
}

/**
 * Leva o tracejado à vista quando muda o horário escolhido (uma vez por horário; tenta de novo
 * quando a agenda volta a pintar, porque o dia novo pode ainda não estar à vista).
 */
export function useFollowGhost(root: RefObject<HTMLElement | null>, ghostKey: string | null, paint: unknown): void {
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (!ghostKey || done.current === ghostKey) return
    const el = root.current?.querySelector<HTMLElement>('.agenda-ghost')
    if (!el) return
    done.current = ghostKey
    el.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [root, ghostKey, paint])
}

/**
 * Destaca uma vez a marcação acabada de fazer, quando ela chega à agenda: marca o bloco com
 * `data-just-booked` (o anel do CSS) e tira a marca ao fim da animação. Se a grade voltar a
 * pintar o bloco noutro nó antes do fim (recarga da Semana), a marca passa para o nó novo.
 * Com «reduzir movimento» não há animação (o CSS desliga-a) e não se marca nada.
 */
export function useHighlightBooked(
  root: RefObject<HTMLElement | null>,
  bookedId: string | null,
  arrived: boolean,
): void {
  const state = useRef<{ id: string; el: HTMLElement | null; ended: boolean } | null>(null)
  useEffect(() => {
    if (!bookedId || !arrived || !root.current) return
    const cur = state.current?.id === bookedId ? state.current : null
    if (cur?.ended) return
    if (cur?.el?.isConnected && cur.el.hasAttribute('data-just-booked')) return
    const el = findAppointmentBlock(root.current, bookedId)
    if (!el) return
    const first = !cur
    const next = { id: bookedId, el, ended: false }
    state.current = next
    if (first) el.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
    if (reducedMotion()) {
      next.ended = true
      return
    }
    el.setAttribute('data-just-booked', '')
    const clear = () => {
      next.ended = true
      el.removeAttribute('data-just-booked')
    }
    el.addEventListener('animationend', clear, { once: true })
    // Se a animação não correr (aba escondida), a marca sai na mesma.
    window.setTimeout(clear, 2000)
    // Sem dependências: corre a cada pintura, para seguir o bloco se a grade o repintar.
  })
}
