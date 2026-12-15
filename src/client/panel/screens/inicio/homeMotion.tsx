/**
 * Movimento do Início (DEC-318): números que contam até ao valor, o momento «Tudo em dia»,
 * as linhas da fila que saem com um visto e, no desktop, o aceno à chegada e a entrada do que
 * muda (a frase do dia, a pré-visualização). Tudo para com «reduzir movimento» e fica parado
 * onde não há `matchMedia` (jsdom): o valor final aparece logo.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'

/** Duração da contagem; curta para não atrasar a leitura. */
export const COUNT_MS = 700
/** O festejo do boneco dura um ciclo do gesto «festejar» (boneco.css, 6,1 s). */
export const CELEBRATE_MS = 6100

/** Só anima quem não pediu para reduzir movimento; sem `matchMedia`, não anima. */
export function motionAllowed(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  )
}

/** Curva de saída: rápida no começo, assenta no valor. */
export function easeOut(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return 1 - (1 - c) ** 3
}

/** O valor à vista a meio da contagem de `from` para `to`, sempre inteiro. */
export function countFrame(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * easeOut(t))
}

/**
 * DEC-326 (1): a entrada animada (números que contam do zero, o anel que enche, as linhas que se
 * desenham) só corre na primeira abertura do Início em cada dia. Fora dela os números aparecem
 * já feitos; uma mudança durante a sessão continua a contar do antigo para o novo.
 */
export const HomeIntroContext = createContext(true)

/** Onde o aparelho guarda o dia da última entrada animada: por clínica e por pessoa. */
export function homeIntroKey(tenantId: string, viewerId: string | null): string {
  return `tredane:inicio:entrada:${tenantId}:${viewerId ?? 'anon'}`
}

function readIntroDay(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * Verdadeiro se esta é a primeira abertura do Início hoje (`today`, dia civil da clínica).
 * Decide uma vez ao montar e guarda o dia; nada vai à API. Sem `localStorage` (modo privado),
 * conta sempre, como antes.
 */
export function useDailyIntro(tenantId: string, viewerId: string | null, today: string): boolean {
  const key = homeIntroKey(tenantId, viewerId)
  const [intro] = useState(() => readIntroDay(key) !== today)
  useEffect(() => {
    try {
      window.localStorage.setItem(key, today)
    } catch {
      // Sem armazenamento: a próxima abertura volta a contar.
    }
  }, [key, today])
  return intro
}

/**
 * Um número que conta: na primeira abertura do dia, de 0 até ao valor; depois, do valor anterior
 * ao novo (a fila que desce de 3 para 2).
 */
export function CountUp({
  value,
  format = String,
  className,
}: {
  value: number
  format?: (n: number) => string
  className?: string
}) {
  const intro = useContext(HomeIntroContext)
  const [shown, setShown] = useState(() => (intro && motionAllowed() ? 0 : value))
  const shownRef = useRef(shown)
  shownRef.current = shown

  useEffect(() => {
    const from = shownRef.current
    if (from === value || !motionAllowed()) {
      setShown(value)
      return
    }
    let raf = 0
    let start: number | null = null
    const step = (ts: number) => {
      if (start === null) start = ts
      const t = (ts - start) / COUNT_MS
      setShown(countFrame(from, value, t))
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])

  // Um só texto: a contagem dura menos de um segundo e acaba no valor certo.
  return (
    <span className={className} data-counting={shown !== value ? 'true' : undefined}>
      {format(shown)}
    </span>
  )
}

/**
 * Verdadeiro durante um festejo quando a fila passa de alguém a ninguém nesta sessão.
 * Abrir o Início já sem pendências não festeja: só a passagem conta.
 */
export function useJustCleared(total: number | null): boolean {
  const prev = useRef<number | null>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const before = prev.current
    prev.current = total
    if (total === null) return
    if (before !== null && before > 0 && total === 0) {
      setOn(true)
      const t = setTimeout(() => setOn(false), CELEBRATE_MS)
      return () => clearTimeout(t)
    }
    if (total > 0) setOn(false)
  }, [total])
  return on
}

/** Quanto tempo uma linha que saiu fica à vista, com o visto, antes de fechar. */
export const LEAVE_MS = 560

/**
 * As linhas que saíram da fila desde a última vez, para mostrar a saída com um visto.
 * Devolve-as por pouco tempo; com «reduzir movimento» não devolve nenhuma.
 */
export function useLeaving<T extends { key: string }>(rows: T[]): T[] {
  const last = useRef<T[]>(rows)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const [leaving, setLeaving] = useState<T[]>([])
  const keys = rows.map((r) => r.key).join('|')
  useEffect(() => {
    const present = new Set(rows.map((r) => r.key))
    const gone = last.current.filter((r) => !present.has(r.key))
    last.current = rows
    // Quem voltou à fila deixa de sair; quem acabou de sair entra na saída.
    const withGone = motionAllowed() ? gone : []
    setLeaving((cur) => {
      const kept = cur.filter((r) => !present.has(r.key) && !withGone.some((g) => g.key === r.key))
      return kept.length === cur.length && withGone.length === 0 ? cur : [...kept, ...withGone]
    })
    if (withGone.length === 0) return
    // Cada saída tem o seu relógio: uma mudança seguinte da fila não a deixa presa.
    timers.current.push(
      setTimeout(() => {
        setLeaving((cur) => cur.filter((r) => !withGone.some((g) => g.key === r.key)))
      }, LEAVE_MS),
    )
    // `keys` resume `rows`: só reage quando a lista muda.
  }, [keys])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  return leaving
}

/** Confetes de uma vez, por cima do cartão «Tudo em dia»; só ilustram. */
export function Confetti() {
  return (
    <span className="inicio-confetti" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  )
}

/** O aceno à chegada dura um ciclo do gesto «acenar» (boneco.generated.ts, 7,9 s). */
export const WAVE_MS = 7900

/**
 * Verdadeiro durante o primeiro aceno depois de o Início montar; depois o boneco volta ao
 * gesto do dia. Com «reduzir movimento» não acena (o gesto ficaria parado de qualquer modo).
 */
export function useArrivalWave(): boolean {
  const [on, setOn] = useState(motionAllowed)
  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => setOn(false), WAVE_MS)
    return () => clearTimeout(t)
    // Só ao montar: voltar à aba não remonta o Início e não acena outra vez.
  }, [])
  return on
}

/**
 * Quantas vezes `value` mudou depois de pronto. `null` quer dizer «ainda a carregar»: o primeiro
 * valor que chega não conta, e voltar a `null` não apaga o último. Serve para dar entrada só ao
 * que muda, nunca ao que aparece com a tela (sem cascata, DEC-315).
 */
export function useChangeCount(value: string | null): number {
  // Guardar o valor anterior no estado e acertá-lo durante a pintura (padrão do React).
  const [seen, setSeen] = useState<{ value: string | null; count: number }>({ value, count: 0 })
  if (value !== null && seen.value !== value) {
    const next = { value, count: seen.value === null ? seen.count : seen.count + 1 }
    setSeen(next)
    return next.count
  }
  return seen.count
}
