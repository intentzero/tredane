import { MoveHorizontal } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { shiftCivil } from './weekStrip'

/**
 * DEC-316 (revê DEC-314) — no celular, o Dia desliza com a rolagem nativa do navegador.
 *
 * O deslize da DEC-314 seguia o dedo em JavaScript (estado React a cada movimento e uma animação
 * depois de soltar): atrasava e não parecia o resto do telefone. Aqui o dia de antes, o dia e o
 * dia seguinte estão lado a lado num scroller com encaixe (`scroll-snap`), e o navegador faz o
 * gesto inteiro. Quando a rolagem para num vizinho, a data muda e o scroller volta, sem animar,
 * ao painel do meio, que já é esse dia: nada salta. As setas rolam até ao vizinho do mesmo modo.
 * O servidor continua a decidir tudo; o gesto só muda a data pedida.
 *
 * DEC-328: durante o gesto, `onPeek` diz o dia que ocupa mais de metade do ecrã, para o cabeçalho
 * mudar com o dedo em vez de esperar o encaixe. Só a data (`onChange`) pede dados ao servidor.
 */

/** O dispositivo já deslizou entre dias: a pista de entrada não volta. */
export const DAY_SWIPE_SEEN_KEY = 'tredane.agenda.daySwiped'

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
  const days = [shiftCivil(date, -1), date, shiftCivil(date, 1)]
  const [seen, setSeen] = useState(readSeen)
  const changeRef = useRef(onChange)
  changeRef.current = onChange
  const peekRef = useRef(onPeek)
  peekRef.current = onPeek
  const dateRef = useRef(date)
  dateRef.current = date

  const middleLeft = () => {
    const el = scroller.current
    const mid = el?.children[1] as HTMLElement | undefined
    if (!el || !mid) return 0
    return mid.offsetLeft - (el.clientWidth - mid.offsetWidth) / 2
  }

  // A data mudou (gesto, setas, «Hoje», abrir um dia da Semana): o painel do meio já é ela.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    el.style.scrollBehavior = 'auto'
    el.scrollLeft = middleLeft()
    el.style.scrollBehavior = ''
  }, [date])

  // Quando a rolagem para num vizinho, esse vizinho passa a ser o dia.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let timer: number | undefined
    const settle = () => {
      const mid = el.children[1] as HTMLElement | undefined
      if (!mid) return
      const step = mid.offsetWidth || el.clientWidth
      const delta = Math.round((el.scrollLeft - middleLeft()) / step)
      if (delta === 0) return
      if (!readSeen()) {
        try {
          localStorage.setItem(DAY_SWIPE_SEEN_KEY, '1')
        } catch {
          /* sem armazenamento: a pista volta na próxima visita */
        }
        setSeen(true)
      }
      changeRef.current(shiftCivil(dateRef.current, delta > 0 ? 1 : -1))
    }
    const onEnd = () => {
      window.clearTimeout(timer)
      settle()
    }
    // DEC-328: a cada passo da rolagem, o dia mais à vista vai para o cabeçalho (só quando muda).
    let shown = ''
    const peek = () => {
      const mid = el.children[1] as HTMLElement | undefined
      if (!mid) return
      const step = mid.offsetWidth || el.clientWidth
      const delta = Math.round((el.scrollLeft - middleLeft()) / step)
      const day = delta === 0 ? dateRef.current : shiftCivil(dateRef.current, delta > 0 ? 1 : -1)
      if (day === shown) return
      shown = day
      peekRef.current?.(day)
    }
    // Onde não há `scrollend`, espera a rolagem parar.
    const native = 'onscrollend' in el
    const onScroll = () => {
      peek()
      if (native) return
      window.clearTimeout(timer)
      timer = window.setTimeout(settle, 140)
    }
    el.addEventListener('scrollend', onEnd)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.clearTimeout(timer)
      el.removeEventListener('scrollend', onEnd)
      el.removeEventListener('scroll', onScroll)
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
        const mid = el.children[1] as HTMLElement | undefined
        el.scrollTo({ left: middleLeft() + delta * (mid?.offsetWidth ?? el.clientWidth), behavior: 'smooth' })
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
        {days.map((day, i) => (
          <section
            key={day}
            className={`agenda-pager-panel${i === 1 && !seen ? ' agenda-pager-panel--nudge' : ''}`}
            aria-hidden={i === 1 ? undefined : true}
            inert={i === 1 ? undefined : true}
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
