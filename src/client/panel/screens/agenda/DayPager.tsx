import { MoveHorizontal } from 'lucide-react'
import { forwardRef, startTransition, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { civilDiff, shiftCivil } from './weekStrip'

/**
 * DEC-316 (revê DEC-314) — no celular, o Dia desliza com a rolagem nativa do navegador.
 *
 * O deslize da DEC-314 seguia o dedo em JavaScript (estado React a cada movimento e uma animação
 * depois de soltar): atrasava e não parecia o resto do telefone. Aqui os dias estão lado a lado
 * num scroller com encaixe (`scroll-snap`), e o navegador faz o gesto inteiro. As setas rolam até
 * ao vizinho do mesmo modo. O servidor continua a decidir tudo; o gesto só muda a data pedida.
 *
 * DEC-328: durante o gesto, `onPeek` diz o dia que ocupa mais de metade do ecrã, para o cabeçalho
 * mudar com o dedo em vez de esperar o encaixe. Só a data (`onChange`) pede dados ao servidor.
 *
 * DEC-330: deslizes rápidos seguidos não travam. Antes, a cada encaixe a data mudava e o scroller
 * era reposto no painel do meio (`scrollLeft`). No iOS um dedo que pousa enquanto a rolagem ainda
 * desacelera não chega à página como toque, por isso a reposição caía a meio do deslize seguinte e
 * cortava-o; e, com só três painéis, o segundo deslize batia no fim. Agora a fila de painéis tem
 * uma âncora própria: a data muda onde o dedo parou, sem mexer na rolagem, e a fila só é reposta
 * em volta da data quando a rolagem chega à ponta ou fica parada um segundo. O scroller também
 * deixou de ter `scroll-behavior: smooth`: no Safari o encaixe passava a ser uma animação de
 * rolagem programada, e um deslize feito durante ela perdia-se.
 */

/** O dispositivo já deslizou entre dias: a pista de entrada não volta. */
export const DAY_SWIPE_SEEN_KEY = 'tredane.agenda.daySwiped'

/** Dias de cada lado da âncora: seis deslizes seguidos antes de a fila precisar de ser reposta. */
export const PAGER_RADIUS = 7
const OFFSETS = Array.from({ length: PAGER_RADIUS * 2 + 1 }, (_, i) => i - PAGER_RADIUS)
/** Rolagem parada este tempo: a fila volta a ficar centrada na data, com folga para os dois lados. */
const RECENTER_IDLE_MS = 1000

function readSeen(): boolean {
  try {
    return localStorage.getItem(DAY_SWIPE_SEEN_KEY) === '1'
  } catch {
    return true
  }
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

export type DayPagerHandle = { go: (delta: 1 | -1) => void }

type Props = {
  date: string
  onChange: (day: string) => void
  /** DEC-328: o dia à vista a meio do gesto (o vizinho passou do meio, ou voltou). */
  onPeek?: (day: string) => void
  renderDay: (day: string) => ReactNode
  /** Rolagem vertical dentro de um painel (o Agendar encolhe). */
  onPanelScroll?: (scrollTop: number) => void
}

export const DayPager = forwardRef<DayPagerHandle, Props>(function DayPager(
  { date, onChange, onPeek, renderDay, onPanelScroll },
  ref,
) {
  const scroller = useRef<HTMLDivElement>(null)
  // A data fora da fila (ou na última folga) repõe a âncora já neste render: nunca há um painel
  // em falta para a data à vista.
  const [anchorState, setAnchor] = useState(date)
  const anchor = Math.abs(civilDiff(anchorState, date)) < PAGER_RADIUS ? anchorState : date
  if (anchor !== anchorState) setAnchor(anchor)
  const days = OFFSETS.map((o) => (o === 0 ? anchor : shiftCivil(anchor, o)))
  const [seen, setSeen] = useState(readSeen)
  const changeRef = useRef(onChange)
  changeRef.current = onChange
  const peekRef = useRef(onPeek)
  peekRef.current = onPeek
  const dateRef = useRef(date)
  dateRef.current = date
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor

  /** Largura de um painel. */
  const stepOf = (el: HTMLElement) => (el.children[PAGER_RADIUS] as HTMLElement | undefined)?.offsetWidth || el.clientWidth

  /** `scrollLeft` que mostra o painel `index` dias depois da âncora. */
  const leftOf = (el: HTMLElement, index: number) => {
    const mid = el.children[PAGER_RADIUS] as HTMLElement | undefined
    if (!mid) return 0
    return mid.offsetLeft - (el.clientWidth - mid.offsetWidth) / 2 + index * stepOf(el)
  }

  /** O painel mais à vista, em dias depois da âncora (dentro da fila). */
  const indexAt = (el: HTMLElement) => {
    const step = stepOf(el)
    if (!step) return 0
    const i = Math.round((el.scrollLeft - leftOf(el, 0)) / step)
    return Math.max(-PAGER_RADIUS, Math.min(PAGER_RADIUS, i))
  }

  // A data ou a âncora mudou: põe à vista o painel da data, se ainda não estiver. Depois de um
  // deslize ele já está: nada se escreve na rolagem e o gesto seguinte não é interrompido.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const want = leftOf(el, civilDiff(anchor, date))
    if (Math.abs(el.scrollLeft - want) < 1) return
    el.scrollLeft = want
  }, [anchor, date])

  // Quando a rolagem para, com o dedo fora do ecrã, o painel à vista passa a ser o dia.
  // Os ouvintes ligam-se no próprio commit (`useLayoutEffect`), não depois dele: o Dia monta no
  // commit em que chegam os dados, e um deslize antes de o React correr os `useEffect` perdia-se.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    let timer: number | undefined
    let idle: number | undefined
    let touching = false
    const settle = () => {
      window.clearTimeout(timer)
      // Com o dedo no ecrã, a data espera o dedo sair.
      if (touching) return
      const day = shiftCivil(anchorRef.current, indexAt(el))
      if (day !== dateRef.current) {
        if (!readSeen()) {
          try {
            localStorage.setItem(DAY_SWIPE_SEEN_KEY, '1')
          } catch {
            /* sem armazenamento: a pista volta na próxima visita */
          }
          setSeen(true)
        }
        // A rolagem já está no sítio: o novo dia pode render-se sem pressa, sem roubar o gesto seguinte.
        startTransition(() => changeRef.current(day))
      }
      // Parado um segundo, a fila volta a centrar-se na data (folga igual para os dois lados).
      window.clearTimeout(idle)
      idle = window.setTimeout(() => {
        if (!touching && anchorRef.current !== dateRef.current) setAnchor(dateRef.current)
      }, RECENTER_IDLE_MS)
    }
    const later = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(settle, 140)
    }
    // DEC-328: a cada passo da rolagem, o dia mais à vista vai para o cabeçalho (só quando muda).
    // Parte da data atual: o painel já está nela, e o recentramento do próprio componente (o
    // `useLayoutEffect` acima) não é um passo do gesto, por isso não anuncia nada ao ligar.
    let shown = dateRef.current
    const peek = () => {
      const day = shiftCivil(anchorRef.current, indexAt(el))
      if (day === shown) return
      shown = day
      peekRef.current?.(day)
    }
    // Onde não há `scrollend` (Safari 18), espera a rolagem parar.
    const native = 'onscrollend' in el
    const onScroll = () => {
      window.clearTimeout(idle)
      peek()
      if (!native) later()
    }
    const onTouchStart = () => {
      touching = true
      window.clearTimeout(timer)
      window.clearTimeout(idle)
    }
    // O dedo saiu: se ainda há impulso, a rolagem continua e o `scrollend`/temporizador decide;
    // se o dedo parou já encaixado, não há mais eventos de rolagem e é isto que fecha o gesto.
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return
      touching = false
      later()
    }
    el.addEventListener('scrollend', settle)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(idle)
      el.removeEventListener('scrollend', settle)
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      go(delta) {
        const el = scroller.current
        if (!el || typeof el.scrollTo !== 'function' || reducedMotion()) {
          changeRef.current(shiftCivil(dateRef.current, delta))
          return
        }
        // A partir de onde está: um clique a meio de um deslize soma, não volta atrás.
        const to = Math.max(-PAGER_RADIUS, Math.min(PAGER_RADIUS, indexAt(el) + delta))
        el.scrollTo({ left: leftOf(el, to), behavior: 'smooth' })
      },
    }),
    [],
  )

  return (
    <div className="agenda-pager-frame">
      <div
        ref={scroller}
        className="agenda-pager"
        onScrollCapture={(e) => {
          const t = e.target as HTMLElement
          if (t !== scroller.current) onPanelScroll?.(t.scrollTop)
        }}
      >
        {days.map((day) => (
          <section
            key={day}
            className={`agenda-pager-panel${day === date && !seen ? ' agenda-pager-panel--nudge' : ''}`}
            aria-hidden={day === date ? undefined : true}
            inert={day === date ? undefined : true}
            data-day={day}
          >
            {/* Sempre 1 px mais alto que o painel: num dia curto o arrastar vertical ainda responde
                (o iOS dá o elástico), em vez de uma área morta por baixo dos horários. */}
            <div className="agenda-pager-fill">{renderDay(day)}</div>
          </section>
        ))}
      </div>
      {!seen ? (
        <span className="agenda-pager-hint" aria-hidden>
          <MoveHorizontal aria-hidden size={18} strokeWidth={2} />
          Deslize para ver outros dias
        </span>
      ) : null}
    </div>
  )
})
