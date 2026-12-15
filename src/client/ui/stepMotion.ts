/**
 * Movimento dentro de um fluxo e de uma coluna de detalhe (DEC-324). Junta-se à DEC-238:
 * a troca de tela continua em `panel/navTransition.ts`; aqui ficam os dois movimentos que
 * não mudam o endereço.
 *
 * - Passo de um fluxo (Agendar do painel, página da cliente): o passo seguinte entra pela
 *   direita e o anterior pela esquerda (`useStepEntry` + `data-step-entry` no CSS). Só CSS,
 *   sem View Transition, para o toque nunca esperar (a mesma razão da revisão de 14/12/2026
 *   da troca de aba).
 * - Coluna de detalhe no desktop: quando o item escolhido muda, a coluna esmaece e sobe 8 px
 *   (`useDetailEntry`). Anima o contêiner que já existe, sem o remontar, para não perder
 *   estado (rascunho da conversa, rolagem da lista ao lado).
 *
 * Nada anima com «reduzir movimento». Tempos e curva só dos tokens.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'

export type StepEntry = 'forward' | 'back'

/** Profundidade de cada vista no fluxo; a que não está no mapa troca sem movimento. */
export type StepRank = Readonly<Record<string, number>>

/** Direção da entrada de `to` vindo de `from`; `null` sem movimento. */
export function stepEntry(rank: StepRank, from: string | null, to: string): StepEntry | null {
  if (from === null || from === to) return null
  const a = rank[from]
  const b = rank[to]
  if (a === undefined || b === undefined || a === b) return null
  return b > a ? 'forward' : 'back'
}

/**
 * Direção da última troca de vista, estável enquanto a vista não muda. Na primeira
 * renderização é `null`: quem abre o fluxo já tem a sua entrada (tela ou painel).
 * Quem usa põe `key={view}` no elemento que leva `data-step-entry`, para a animação
 * correr a cada passo.
 */
export function useStepEntry(view: string, rank: StepRank): StepEntry | null {
  const ref = useRef<{ view: string; entry: StepEntry | null }>({ view, entry: null })
  if (ref.current.view !== view) {
    ref.current = { view, entry: stepEntry(rank, ref.current.view, view) }
  }
  return ref.current.entry
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_QUERY).matches
}

/** `220ms` ou `0.22s` em milissegundos; o valor de reserva se o token não estiver carregado. */
export function tokenMs(value: string, fallback: number): number {
  const v = value.trim()
  const n = Number.parseFloat(v)
  if (!Number.isFinite(n)) return fallback
  return v.endsWith('ms') ? n : v.endsWith('s') ? n * 1000 : fallback
}

/**
 * Entrada da coluna de detalhe quando `key` muda (não na montagem: a área ou o painel já
 * entram). `null` quer dizer «nada escolhido» e não anima. Com `fromEmpty: false`, sair do
 * vazio também não anima: é o painel que desliza por cima e já tem a sua entrada.
 */
export function useDetailEntry(
  ref: RefObject<HTMLElement | null>,
  key: string | null,
  { fromEmpty = true }: { fromEmpty?: boolean } = {},
): void {
  const last = useRef<string | null | undefined>(undefined)
  useLayoutEffect(() => {
    const previous = last.current
    last.current = key
    const el = ref.current
    if (previous === undefined || key === null || previous === key || !el) return
    if (previous === null && !fromEmpty) return
    if (typeof el.animate !== 'function' || reducedMotion()) return
    const style = getComputedStyle(document.documentElement)
    el.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: tokenMs(style.getPropertyValue('--motion-duration-base'), 220),
        easing: style.getPropertyValue('--motion-easing-standard').trim() || 'ease-out',
      },
    )
  }, [ref, key, fromEmpty])
}
