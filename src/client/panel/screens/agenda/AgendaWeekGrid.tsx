import { isAgendarGhost } from './agendarGhost'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { arrivedLabel, attendancePending } from './AttendanceBar'
import { durationLabel, type AgendaProfessional } from './AgendaDayList'
import { layoutDay, minutesOfDay } from './dayGrid'
import { buildLane, buildRoomLane, laneTicks, type LaneRange } from './lanes'
import { LaneTrack } from './LaneTrack'
import { itemsOfRow, type LineRow } from './lineRows'
import { PROFESSIONAL_TONES, TEAM_GUTTER_MAX_DESKTOP, TEAM_GUTTER_MAX_TABLET, shortName, teamGutterWidth } from './dayList'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { formatDayLabel, formatLongDate } from './format'
import { freeMsOfDay, isClosedDay } from './freeSlots'
import { PresenceDot, presenceMark } from './presence'
import { toneClass } from './tones'
import { NewPill, useAgendaNewIds } from './Novelties'
import { WEEK_GRID_RULER, hoursUnderNowPill } from './nowPill'
import { WeekEmptyMotif } from './EmptyDay'
import { weekMotifTop } from './emptyDayMotif'
import { clockTime } from '../../format/dates'

/** Mais alta que a grade do dia (64): na semana a coluna é estreita e o bloco leva nome e estado. */
export const WEEK_HOUR_HEIGHT = 72
/**
 * DEC-265: a hora encolhe até este mínimo para o expediente caber na altura da janela,
 * sem rolar na vertical; abaixo disto a página rola como antes. Paulo, 15/12/2026: de 44 para
 * 38 px, para o iPad em paisagem (820 px) caber sem rolar; um bloco de 30 min fica com 19 px.
 */
const MIN_WEEK_HOUR_HEIGHT = 38
/** Folga entre a grade (com o que tem por baixo das horas) e o fundo da área que rola. */
const FIT_BOTTOM = 4
/** O «+ Marcar» ao passar o rato salta de meia em meia hora. */
const SNAP_MIN = 30
/** Largura da coluna das horas (igual a `--agenda-gutter` da grade). */
const GUTTER = 56
/** DEC-316: no celular a coluna das horas é mais estreita e a hora tem altura fixa. */
const COMPACT_GUTTER = 40
/**
 * DEC-333: largura mínima da coluna das horas para a pílula de «agora» caber inteira, em qualquer hora:
 * «16:01» em legenda (12 px) com algarismos tabulares mede até ~2,6 em, mais 4 px de cada lado dentro
 * da pílula e 2 px de folga até às bordas da coluna. `nowPill.test.ts` confere-a contra o token.
 */
export const NOW_PILL_GUTTER = 44
const COMPACT_HOUR_HEIGHT = 42
/** DEC-329: no celular a hora cresce até encher o espaço por cima da barra de baixo, até este máximo. */
const COMPACT_MAX_HOUR_HEIGHT = 72
/** DEC-329: folga por baixo da grade do celular (borda e um respiro antes da barra de baixo). */
const COMPACT_FIT_BOTTOM = 4
/** DEC-261: a pessoa já rolou a semana neste aparelho; as pistas de entrada deixam de aparecer. */
export const WEEK_SCROLL_SEEN_KEY = 'tredane.agenda.weekScrolled'

const cssPx = (v: string) => parseFloat(v) || 0

/**
 * DEC-265 / DEC-329: o que fica entre o fundo de `from` e o fundo do conteúdo de `area`.
 * Conta margens, paddings e bordas dos invólucros e o que vem a seguir na mesma coluna. Só
 * mede caixas que não dependem da altura da grade, por isso a conta não se mede a si mesma.
 */
function tailBelow(from: HTMLElement, area: HTMLElement): number {
  let tail = 0
  for (let node: HTMLElement | null = from; node && node !== area; node = node.parentElement) {
    const cs = getComputedStyle(node)
    if (node !== from) tail += cssPx(cs.paddingBottom) + cssPx(cs.borderBottomWidth)
    tail += cssPx(cs.marginBottom)
    const parent = node.parentElement
    if (!parent) continue
    const ps = getComputedStyle(parent)
    // Só o que vem por baixo conta: numa linha (flex em linha, grelha) o irmão fica ao lado.
    const column = ps.display === 'block' || (ps.display.includes('flex') && ps.flexDirection.startsWith('column'))
    if (!column) continue
    for (let sib = node.nextElementSibling as HTMLElement | null; sib; sib = sib.nextElementSibling as HTMLElement | null) {
      const ss = getComputedStyle(sib)
      if (ss.display === 'none' || ss.position === 'absolute' || ss.position === 'fixed') continue
      tail += sib.getBoundingClientRect().height + cssPx(ss.marginTop) + cssPx(ss.marginBottom) + cssPx(ps.rowGap)
    }
  }
  return tail
}

function readSeen(): boolean {
  try {
    return localStorage.getItem(WEEK_SCROLL_SEEN_KEY) === '1'
  } catch {
    return true
  }
}

/**
 * DEC-329: nesta visita alguém já levou a Semana a outro dia ou mexeu nela; a espreitadela de
 * entrada não volta a sair, nem quando a grade monta de novo (o dia escolhido ainda a carregar).
 * Na sessão e não no aparelho: escolher um dia na régua não ensina a rolar, a pista pode vir noutra visita.
 */
const WEEK_PEEK_OFF_KEY = 'tredane.agenda.weekPeekOff'

function readPeekOff(): boolean {
  try {
    return sessionStorage.getItem(WEEK_PEEK_OFF_KEY) === '1'
  } catch {
    return false
  }
}

function writePeekOff() {
  try {
    sessionStorage.setItem(WEEK_PEEK_OFF_KEY, '1')
  } catch {
    /* sem armazenamento: só a grade montada fica a saber */
  }
}

/** «4 chegaram · 1 não veio» de um dia que já passou. */
export function attendanceSummary(items: readonly AgendaAppointmentItem[]): string {
  const arrived = items.filter((a) => a.attendance === 'arrived').length
  const noShow = items.filter((a) => a.attendance === 'no_show').length
  const parts: string[] = []
  if (arrived > 0) parts.push(`${arrived} ${arrived === 1 ? 'chegou' : 'chegaram'}`)
  if (noShow > 0) parts.push(`${noShow} não ${noShow === 1 ? 'veio' : 'vieram'}`)
  return parts.join(' · ')
}

type Props = {
  /** Dias desenhados, em sequência. Com `onAnchorChange`, é a faixa que rola (DEC-261). */
  weekDays: string[]
  today: string
  timezone: string
  now: number
  /** Marcações não canceladas por dia, já com os filtros. */
  byDay: ReadonlyMap<string, AgendaAppointmentItem[]>
  availability: AgendaProfessionalAvailability[] | undefined
  professionals: AgendaProfessional[]
  /** Profissionais escolhidas; vazio = todas. */
  selected: readonly string[]
  range: LaneRange
  onOpen: (id: string) => void
  onOpenDay: (day: string) => void
  /** Ausente na vista só de leitura: a grade não oferece «+ Marcar». */
  onScheduleAt?: (day: string, time: string) => void
  /** DEC-249: tom de cada bloco (sala ou profissional); sem isto, o da profissional. */
  toneOfItem?: (item: AgendaAppointmentItem) => number | null
  /** DEC-261: primeiro dia à vista; mudar por fora (Hoje, setas, mês pequeno) leva a grade até ele. */
  anchor?: string
  /** DEC-261: a rolagem da pessoa mudou o primeiro dia à vista. */
  onAnchorChange?: (day: string) => void
  /**
   * DEC-329: quantos dias cabem à vista (a régua dos dias mostra essa janela). Só chega depois de
   * a grade ter largura; sem layout (testes) nunca é chamado.
   */
  onVisibleCount?: (count: number) => void
  /**
   * DEC-262: vista «Todas» — uma linha por profissional e, em cada dia, a barra do expediente
   * dela; sem isto, a grade de horas (uma profissional, ou a clínica só com uma).
   */
  team?: boolean
  /** DEC-264: as linhas (profissionais, ou a profissional e as salas); sem isto, as profissionais à vista. */
  lineRows?: LineRow[]
  /** DEC-262/264: tocar no nome de uma linha mostra só essa profissional ou essa sala. */
  onPickRow?: (row: LineRow) => void
  /** DEC-262: tocar na barra de um dia abre o Dia dessa profissional. */
  onOpenProDay?: (day: string, professionalId: string) => void
  /** DEC-270: «Ver por · Salas»: abre o dia só com essa sala (`null` = «Sem sala»). */
  onOpenRoomDay?: (day: string, roomId: string | null) => void
  /**
   * DEC-316/329: celular — três dias enchem a largura, a hora cresce até a grade encher a altura
   * (42 a 72 px) e a coluna das horas tem 40 px; a régua dos dias fica no cabeçalho da Agenda.
   */
  compact?: boolean
}

const monthOf = (day: string) => day.slice(0, 7)
function monthName(day: string, style: 'long' | 'short'): string {
  return new Intl.DateTimeFormat('pt-BR', { month: style, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`)).replace('.', '')
}

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

type Band = { top: number; height: number; label: string }

/**
 * DEC-250 — semana em grade (tablet e desktop; revê `desktop/AgendaSemana`): uma coluna por dia,
 * cabeçalho do dia com marcações e tempo livre, passado em cinza e dia fechado numa coluna estreita.
 * DEC-262: com mais de uma profissional à vista, uma linha por profissional com a barra do
 * expediente de cada dia («Todas»); com uma, a grade de horas com os blocos dela. Fora do
 * expediente e bloqueios em cinza liso com rótulo, sem hachura. O cliente só desenha o que a API devolve.
 */
export function AgendaWeekGrid({
  weekDays,
  today,
  timezone,
  now,
  byDay,
  availability,
  professionals,
  selected,
  range,
  onOpen,
  onOpenDay,
  onScheduleAt,
  toneOfItem,
  anchor,
  onAnchorChange,
  onVisibleCount,
  team = false,
  lineRows,
  onPickRow,
  onOpenProDay,
  onOpenRoomDay,
  compact = false,
}: Props) {
  // DEC-262/270: em linhas a primeira coluna leva o nome de cada linha (profissional ou sala).
  const rowLabels = lineRows
    ? lineRows.map((r) => (r.kind === 'room' ? r.name : shortName(r.name)))
    : (selected.length > 0 ? professionals.filter((p) => selected.includes(p.id)) : professionals).map((p) => shortName(p.name))
  // No tablet a grade é estreita: a coluna dos nomes para nos 160 px para caberem pelo menos dois dias.
  const desktop = useMediaQuery('(min-width: 1280px)')
  // DEC-333: fora das linhas, a coluna das horas nunca é mais estreita que a pílula de «agora».
  const gutter = team
    ? teamGutterWidth(rowLabels, desktop ? TEAM_GUTTER_MAX_DESKTOP : TEAM_GUTTER_MAX_TABLET)
    : Math.max(compact ? COMPACT_GUTTER : GUTTER, NOW_PILL_GUTTER)
  const [ghost, setGhost] = useState<{ day: string; min: number } | null>(null)
  const scrolling = !!onAnchorChange
  const scrollRef = useRef<HTMLDivElement>(null)
  /** Último primeiro-dia que a grade viu ou levou ao pai: só um `anchor` diferente vem de fora. */
  const reported = useRef<string | null>(null)
  const anchorOffset = useRef<number | null>(null)
  /**
   * Última posição da rolagem que a grade conhece: a que ela própria pôs ou a que um evento de
   * rolagem lhe mostrou. Quando entram dias à esquerda o navegador pode já ter mexido na rolagem
   * antes de a grade compensar (o snap volta a encaixar a coluna, o scroll anchoring segura-a);
   * compensar a partir desta posição, e não da atual, dá o mesmo resultado com e sem esse ajuste.
   */
  const lastLeft = useRef(0)
  /**
   * Até quando uma rolagem conta como da pessoa: só depois de roda, toque, ponteiro ou tecla na
   * grade. A posição que muda por si (blocos novos à esquerda, corte no fim da faixa, encaixe)
   * nunca escolhe o primeiro dia.
   */
  const personUntil = useRef(0)
  /** O primeiro dia escolhido não está onde devia (faltavam dias à direita): volta a pô-lo quando chegarem. */
  const misplaced = useRef(false)
  const programmatic = useRef(0)
  const frame = useRef(0)
  const settle = useRef(0)
  const visibleCount = useRef(0)
  const [seen, setSeen] = useState(readSeen)
  /**
   * A pista de entrada só corre numa grade parada: depois de a pessoa mexer ou de alguém a levar a
   * outro dia (régua, Hoje, mês pequeno), a espreitadela já não sai nem volta. A meio de uma rolagem
   * animada, o `scrollBy` dela cortava-a e a grade recuava antes de chegar ao dia escolhido.
   */
  const peekOff = useRef(readPeekOff())
  const stopPeek = () => {
    if (peekOff.current) return
    peekOff.current = true
    writePeekOff()
  }
  /** O dia com que a grade montou: qualquer outro `anchor` é navegação, carregado ou não. */
  const mountAnchor = useRef(anchor)

  const headEl = (day: string) => scrollRef.current?.querySelector<HTMLElement>(`[data-wday="${day}"]`) ?? null
  const scrollToDay = (day: string, smooth: boolean) => {
    const el = scrollRef.current
    const h = headEl(day)
    if (!el || !h) return false
    // Ainda não há dias que cheguem depois dele: espera pelo bloco seguinte em vez de parar antes.
    if (h.offsetLeft - gutter > el.scrollWidth - el.clientWidth + 1) {
      // Não se mexe até os dias chegarem (DEC-261); fica marcado para voltar a tentar.
      misplaced.current = true
      return false
    }
    misplaced.current = false
    // Durante a animação os dias do meio não contam; no fim (`scrollend`, ou o prazo) lê-se onde ficou.
    programmatic.current = Date.now() + (smooth ? 1500 : 100)
    window.clearTimeout(settle.current)
    settle.current = window.setTimeout(() => finishRef.current(), smooth ? 1550 : 150)
    reported.current = day
    anchorOffset.current = h.offsetLeft
    lastLeft.current = h.offsetLeft - gutter
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (typeof el.scrollTo === 'function') el.scrollTo({ left: h.offsetLeft - gutter, behavior: smooth && !reduce ? 'smooth' : 'auto' })
    else el.scrollLeft = h.offsetLeft - gutter
    return true
  }

  /** `byPerson`: veio de um evento de rolagem fora das rolagens da própria grade. */
  const readScroll = (byPerson = false) => {
    const el = scrollRef.current
    if (!el) return
    lastLeft.current = el.scrollLeft
    const x = el.scrollLeft + gutter
    const end = el.scrollLeft + el.clientWidth
    let first: string | null = null
    let count = 0
    for (const h of el.querySelectorAll<HTMLElement>('[data-wday]')) {
      const mid = h.offsetLeft + h.offsetWidth / 2
      if (mid > x && first == null) first = h.dataset.wday ?? null
      if (mid > x && mid < end && h.offsetWidth > 0) count += 1
    }
    // DEC-329: a régua dos dias acompanha quantos dias cabem (3 no celular, 7 no desktop, menos no tablet).
    if (count > 0 && count !== visibleCount.current) {
      visibleCount.current = count
      onVisibleCount?.(count)
    }
    if (first && first !== reported.current && byPerson) {
      reported.current = first
      anchorOffset.current = headEl(first)?.offsetLeft ?? null
      onAnchorChange?.(first)
    }
    if (byPerson && !seen) {
      setSeen(true)
      try {
        localStorage.setItem(WEEK_SCROLL_SEEN_KEY, '1')
      } catch {
        /* sem armazenamento: as pistas voltam na próxima visita */
      }
    }
  }
  const finishProgrammatic = () => {
    window.clearTimeout(settle.current)
    if (!programmatic.current) return
    programmatic.current = 0
    readScroll()
  }
  const finishRef = useRef(finishProgrammatic)
  finishRef.current = finishProgrammatic
  const markPerson = () => {
    stopPeek()
    personUntil.current = Date.now() + 1500
    misplaced.current = false
  }
  // Se a rolagem é da pessoa decide-se no próprio evento, não quando o quadro corre.
  const personScrolled = useRef(false)
  const onScroll = () => {
    const el = scrollRef.current
    // Rolar as horas (a grade rola por dentro quando não cabe) não muda o dia à vista.
    if (el && el.scrollLeft === lastLeft.current && el.scrollTop > 0) return
    if (el) lastLeft.current = el.scrollLeft
    if (Date.now() < personUntil.current) {
      personScrolled.current = true
      // A rolagem dela continua (inércia do trackpad ou do toque): a janela acompanha.
      personUntil.current = Date.now() + 600
    }
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const byPerson = personScrolled.current
      personScrolled.current = false
      readScroll(byPerson)
    })
  }
  useEffect(() => {
    const el = scrollRef.current
    // Onde o navegador avisa o fim da rolagem, não se espera pelo prazo.
    const onEnd = () => {
      if (programmatic.current) finishRef.current()
    }
    el?.addEventListener('scrollend', onEnd)
    return () => {
      el?.removeEventListener('scrollend', onEnd)
      cancelAnimationFrame(frame.current)
      window.clearTimeout(settle.current)
    }
  }, [])

  /*
   * A largura da grade mudou (janela, painel do Agendar ao lado, mês pequeno): as colunas mudam de
   * largura e a mesma posição em px já é outro dia. Visto em produção a 15/12/2026: com 24 à
   * esquerda, alargar a grade mostrava 29 e voltar à largura mostrava 21, com o título ainda em
   * 24–30. O primeiro dia à vista volta ao sítio, sem animação (ou continua a animação que ia a ele).
   */
  const scrollToDayRef = useRef(scrollToDay)
  scrollToDayRef.current = scrollToDay
  useEffect(() => {
    const el = scrollRef.current
    if (!scrolling || !el || typeof ResizeObserver !== 'function') return
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth
      if (w === width) return
      width = w
      const day = reported.current
      if (day) scrollToDayRef.current(day, Date.now() < programmatic.current)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [scrolling])

  // Dias entraram ou saíram à esquerda (blocos novos, blocos largados): o primeiro dia à vista não salta.
  useLayoutEffect(() => {
    const el = scrollRef.current
    const day = reported.current
    if (!scrolling || !el || !day) return
    const h = headEl(day)
    if (!h) return
    if (anchorOffset.current != null && h.offsetLeft !== anchorOffset.current) {
      if (Date.now() < programmatic.current) {
        // A meio de uma rolagem animada para este dia: segue para o sítio novo dele, sem a cortar.
        if (typeof el.scrollTo === 'function') el.scrollTo({ left: h.offsetLeft - gutter, behavior: 'smooth' })
        else el.scrollLeft = h.offsetLeft - gutter
      } else {
        programmatic.current = Date.now() + 100
        // O dia fica onde estava à vista antes de os dias mudarem, ajuste o navegador ou não.
        const want = h.offsetLeft - (anchorOffset.current - lastLeft.current)
        el.scrollLeft = want
        // Sem dias que cheguem à direita o navegador corta a rolagem: o dia volta ao sítio quando chegarem.
        if (want > el.scrollWidth - el.clientWidth + 1) misplaced.current = true
      }
    }
    anchorOffset.current = h.offsetLeft
    lastLeft.current = el.scrollLeft
  })

  // O primeiro dia mudou por fora (Hoje, setas, mês pequeno): a grade vai até ele.
  const firstDay = weekDays[0]
  const lastDay = weekDays[weekDays.length - 1]
  useEffect(() => {
    if (!scrolling || !anchor || (anchor === reported.current && !misplaced.current)) return
    // Na primeira vez e ao repor um dia que ficou fora do sítio, vai direto, sem animação.
    const jump = reported.current == null || anchor === reported.current
    if (scrollToDay(anchor, !jump)) readScroll()
  }, [anchor, firstDay, lastDay, scrolling])

  // Levada a outro dia (régua, Hoje, mês pequeno): conta mesmo que o dia ainda não esteja na grade.
  useEffect(() => {
    if (anchor !== mountAnchor.current) stopPeek()
  }, [anchor])

  // Pista de entrada, uma vez por aparelho: a grade espreita o dia seguinte e volta.
  useEffect(() => {
    if (!scrolling || seen) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let back = 0
    const go = window.setTimeout(() => {
      const el = scrollRef.current
      if (!el || peekOff.current) return
      programmatic.current = Date.now() + 1400
      if (typeof el.scrollBy === 'function') el.scrollBy({ left: 56, behavior: 'smooth' })
      back = window.setTimeout(() => {
        const day = reported.current
        if (day && !peekOff.current) scrollToDay(day, true)
      }, 550)
    }, 900)
    return () => {
      window.clearTimeout(go)
      window.clearTimeout(back)
    }
  }, [scrolling])
  const newIds = useAgendaNewIds()
  const { startHour, endHour } = range
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)

  // DEC-265: o expediente inteiro cabe na altura da janela; a hora encolhe até ao mínimo.
  const bodyRef = useRef<HTMLDivElement>(null)
  const [hourH, setHourH] = useState(compact ? COMPACT_HOUR_HEIGHT : WEEK_HOUR_HEIGHT)
  // DEC-329: no celular a hora também se ajusta, mas para encher o espaço até à barra de baixo
  // (o fundo da área que rola), de 42 até 72 px.
  /*
   * A conta mede sempre o fundo da área que rola (`.panel-scroll`, sem o padding) e não a janela, e
   * faz-se como se a área não estivesse rolada. Corre em cada render: o que entra por cima da grade
   * (resumo, régua, cabeçalho em duas linhas) muda o espaço sem mudar o tamanho da janela. Visto no
   * iPad a 15/12/2026: a grade passava 150 px do fundo da área, a página rolava, o cabeçalho saía
   * e ficava uma faixa vazia por baixo.
   */
  /*
   * Quando nem com a hora no mínimo o expediente cabe (iPad em paisagem no Safari com a barra de
   * abas, 15/12/2026: a página rolava 80 px e o resumo saía), a página não rola: a grade fica com a
   * altura que sobra e as horas rolam dentro dela, com o cabeçalho dos dias fixo (Paulo, 15/12/2026).
   * Só no tablet e no desktop; no celular quem rola continua a ser a área.
   */
  const [clipH, setClipH] = useState<number | null>(null)
  const fit = () => {
    if (team) return
    const el = bodyRef.current
    const sc = scrollRef.current
    if (!el || !sc) return
    const r = el.getBoundingClientRect()
    // Sem layout (testes): fica como está.
    if (r.height === 0) return
    const sr = sc.getBoundingClientRect()
    // Mede-se contra o <main> do painel, o que tem a altura da janela. A área da agenda pode ter
    // a altura do próprio conteúdo (tablet: quem rola é o <main>); medi-la era medir a grade.
    const area = el.closest<HTMLElement>('.panel-shell-main')
    const ar = area?.getBoundingClientRect()
    const from = el.closest<HTMLElement>('.agenda-wgrid-strip') ?? sc
    const fr = from.getBoundingClientRect()
    // A conta faz-se como se nada estivesse rolado. Mede-se a caixa que rola (a grade), e não o
    // corpo das horas: a altura dela não depende de a grade estar cortada ou não.
    let scrolled = 0
    for (let node = sc.parentElement; node; node = node.parentElement) {
      scrolled += node.scrollTop
      if (node === area) break
    }
    const top = sr.top + scrolled
    let bottom = window.innerHeight
    let below = Math.max(0, fr.bottom - sr.bottom) + cssPx(getComputedStyle(from).marginBottom)
    if (area && ar && ar.height > 0) {
      const as = getComputedStyle(area)
      bottom = ar.bottom - cssPx(as.borderBottomWidth) - cssPx(as.paddingBottom)
      below = Math.max(0, fr.bottom - sr.bottom) + tailBelow(from, area)
    }
    // Altura máxima da caixa que rola e, dentro dela, o que não são horas: o cabeçalho dos dias e a
    // borda de cima; a barra de rolagem e a borda de baixo.
    const boxAvail = bottom - top - below - (compact ? COMPACT_FIT_BOTTOM : FIT_BOTTOM)
    const headPart = r.top - sr.top + sc.scrollTop
    const footPart = Math.max(0, sr.height - sc.clientHeight - cssPx(getComputedStyle(sc).borderTopWidth))
    const avail = boxAvail - headPart - footPart
    // Desktop: a hora pode ter décimas, para a grade chegar ao fundo sem a sobra do arredondamento
    // (até uma hora de px). Celular: inteira, para as linhas das horas caírem em pixels certos.
    const fitted = compact ? Math.floor(avail / hours.length) : Math.floor((avail / hours.length) * 100) / 100
    const h = compact
      ? Math.max(COMPACT_HOUR_HEIGHT, Math.min(COMPACT_MAX_HOUR_HEIGHT, fitted))
      : Math.max(MIN_WEEK_HOUR_HEIGHT, fitted)
    // Tolerância de meio px: com a hora fracionada, a medida muda a cada ajuste e sem ela o fit entra em ciclo.
    setHourH((cur) => (compact ? (cur === h ? cur : h) : Math.abs(cur - h) < 0.5 ? cur : h))
    const clip = !compact && fitted < MIN_WEEK_HOUR_HEIGHT ? Math.max(0, Math.floor(boxAvail)) : null
    setClipH((cur) => (cur === clip ? cur : clip))
  }
  const fitRef = useRef(fit)
  fitRef.current = fit
  useLayoutEffect(() => fitRef.current())
  useLayoutEffect(() => {
    if (team) return
    const run = () => fitRef.current()
    window.addEventListener('resize', run)
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(run) : null
    ro?.observe(document.body)
    for (const area of [bodyRef.current?.closest('.panel-scroll'), bodyRef.current?.closest('.panel-shell-main')]) {
      if (area) ro?.observe(area)
    }
    return () => {
      window.removeEventListener('resize', run)
      ro?.disconnect()
    }
  }, [team])

  const height = hours.length * hourH
  const px = (min: number) => ((min - startHour * 60) / 60) * hourH
  const clamp = (min: number) => Math.min(endHour * 60, Math.max(startHour * 60, min))
  const toneOf = (id: string) => Math.max(0, professionals.findIndex((p) => p.id === id)) % PROFESSIONAL_TONES
  const pros = (availability ?? []).filter((p) => selected.length === 0 || selected.includes(p.professionalId))
  const nowMin = minutesOfDay(now, timezone)

  const closed = (day: string) => (byDay.get(day)?.length ?? 0) === 0 && isClosedDay(availability, day, selected) === true

  /**
   * Hachura do dia: fora do expediente de todas as escolhidas e bloqueios da clínica.
   * DEC-260: só do que ainda vem — o passado fica liso e, hoje, a hachura começa em «agora».
   */
  const bandsOf = (day: string): Band[] => {
    if (day < today) return []
    const from = day === today ? px(clamp(nowMin)) : 0
    return rawBandsOf(day)
      .map((b) => {
        const top = Math.max(b.top, from)
        return { ...b, top, height: b.top + b.height - top }
      })
      .filter((b) => b.height > 0)
  }

  const rawBandsOf = (day: string): Band[] => {
    const days = pros.map((p) => p.days.find((d) => d.date === day)).filter((d) => d != null)
    if (days.length === 0) return []
    const open = days
      .flatMap((d) => (d.openMinutes > 0 ? d.windows : []))
      .map((w) => {
        const a = minutesOfDay(w.startsAt, timezone)
        let b = minutesOfDay(w.endsAt, timezone)
        if (b <= a) b = 24 * 60
        return [clamp(a), clamp(b)] as const
      })
      .sort((x, y) => x[0] - y[0])
    const out: Band[] = []
    let cursor = startHour * 60
    for (const [a, b] of open) {
      if (a > cursor) out.push({ top: px(cursor), height: px(a) - px(cursor), label: cursor === startHour * 60 ? '' : 'Fora do expediente' })
      cursor = Math.max(cursor, b)
    }
    if (cursor < endHour * 60) {
      out.push({
        top: px(cursor),
        height: px(endHour * 60) - px(cursor),
        label: open.length === 0 ? 'Fechado' : `Fecha às ${hhmm(cursor)}`,
      })
    }
    const seen = new Set<string>()
    for (const d of days) {
      for (const b of d.blocks) {
        if (b.scope !== 'clinic' || seen.has(b.id)) continue
        seen.add(b.id)
        const a = clamp(minutesOfDay(b.startsAt, timezone))
        let e = minutesOfDay(b.endsAt, timezone)
        if (e <= minutesOfDay(b.startsAt, timezone)) e = 24 * 60
        e = clamp(e)
        if (e > a) out.push({ top: px(a), height: px(e) - px(a), label: 'Bloqueado' })
      }
    }
    return out
  }

  /** Quem está livre nesse início (até 2 nomes), para o «+ Marcar». */
  const freeNames = (day: string, min: number): string => {
    const names: string[] = []
    for (const p of pros) {
      const free = p.days.find((d) => d.date === day)?.free ?? []
      if (free.some((f) => minutesOfDay(f.startsAt, timezone) <= min && (minutesOfDay(f.endsAt, timezone) || 24 * 60) > min)) {
        names.push(shortName(p.professionalName))
      }
    }
    if (names.length === 0) return ''
    if (names.length > 2) return `${names.length} livres`
    return `${names.join(' e ')} ${names.length === 1 ? 'livre' : 'livres'}`
  }

  const minAt = (e: MouseEvent<HTMLDivElement>) => {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top
    const raw = startHour * 60 + (y / hourH) * 60
    return Math.min(endHour * 60 - SNAP_MIN, Math.max(startHour * 60, Math.floor(raw / SNAP_MIN) * SNAP_MIN))
  }
  const canSchedule = (day: string, min: number) =>
    !!onScheduleAt && (day > today || (day === today && min + SNAP_MIN > nowMin))

  const template = `var(--agenda-gutter) ${weekDays.map((d) => (closed(d) ? '44px' : scrolling ? 'var(--wgrid-col)' : 'minmax(0, 1fr)')).join(' ')}`
  const showNow = weekDays.includes(today) && nowMin >= startHour * 60 && nowMin <= endHour * 60
  const underNow = hoursUnderNowPill(hours, showNow ? nowMin : null, { ...WEEK_GRID_RULER, pxPerMin: hourH / 60 })

  // DEC-265: o mês vive no cabeçalho — o do primeiro dia à vista no canto das horas e, onde o mês
  // muda, o nome do novo mês no primeiro dia aberto dele. Rola com os dias.
  const firstShown = scrolling && anchor && weekDays.includes(anchor) ? anchor : weekDays[0]!
  const newMonthAt = new Map<string, string>()
  {
    let pending = false
    weekDays.forEach((day, i) => {
      if (i > 0 && monthOf(day) !== monthOf(weekDays[i - 1]!)) pending = true
      if (pending && !closed(day)) {
        newMonthAt.set(day, monthName(day, 'long'))
        pending = false
      }
    })
  }

  const gutterStyle = { ['--agenda-gutter' as string]: `${gutter}px` } as CSSProperties
  const ticks = laneTicks(range)
  const rows: LineRow[] =
    lineRows ??
    (selected.length > 0 ? professionals.filter((p) => selected.includes(p.id)) : professionals).map((p) => ({
      key: p.id,
      name: p.name,
      kind: 'professional' as const,
      id: p.id,
      tone: toneOf(p.id),
    }))
  /** Livre que ainda serve: hoje conta de agora para a frente; no passado não há livre. */
  const freeAhead = (professionalId: string, day: string) => {
    if (day < today) return 0
    const from = day === today ? now : 0
    const free = availability?.find((p) => p.professionalId === professionalId)?.days.find((d) => d.date === day)?.free ?? []
    return free.reduce((sum, f) => sum + Math.max(0, f.endsAt - Math.max(f.startsAt, from)), 0)
  }
  const teamBody = (
    <div className="agenda-wgrid-team" style={{ gridTemplateColumns: template }}>
      {rows.map((row) => {
        const isRoom = row.kind === 'room'
        const tone = toneClass(row.tone)
        return (
        <Fragment key={row.key}>
          <button
            type="button"
            className="agenda-wgrid-team-name"
            aria-label={`Ver só a semana de ${row.name}`}
            onClick={() => onPickRow?.(row)}
          >
            <span className={`agenda-wgrid-team-dot ${tone}`} aria-hidden />
            <span className="agenda-wgrid-team-label" title={row.name}>{isRoom ? row.name : shortName(row.name)}</span>
          </button>
          {weekDays.map((day) => {
            if (closed(day)) return <span key={day} className="agenda-wgrid-team-cell agenda-wgrid-team-cell--closed" aria-hidden />
            const items = itemsOfRow(row, byDay.get(day) ?? [])
            const info = isRoom ? undefined : availability?.find((a) => a.professionalId === row.id)?.days.find((d) => d.date === day)
            const n = items.length
            const count = n === 0 ? 'Nenhum horário' : `${n} ${n === 1 ? 'horário' : 'horários'}`
            const free = isRoom || !row.id ? 0 : freeAhead(row.id, day)
            // Numa sala o livre é o da profissional (fica na linha dela); a sala diz os horários.
            const text =
              day < today || (isRoom && !(info && info.openMinutes <= 0 && n === 0))
                ? count
                : info && info.openMinutes <= 0 && n === 0
                  ? 'Folga'
                  : free > 0
                    ? `${durationLabel(free)} livres`
                    : 'Sem livres'
            const lane =
              isRoom || !row.id
                ? buildRoomLane(items, timezone, range, now, day === today)
                : buildLane(row.id, items, availability, day, timezone, range, now, day === today)
            const who = isRoom ? row.name : shortName(row.name)
            return (
              <button
                key={day}
                type="button"
                className={`agenda-wgrid-team-cell ${tone}${day === today ? ' agenda-wgrid-team-cell--today' : ''}${day < today ? ' agenda-wgrid-team-cell--past' : ''}`}
                aria-label={`${row.name}, ${formatLongDate(day, timezone)}: ${count}${day < today || text === count ? '' : `, ${text}`}. Abrir o dia de ${who}`}
                onClick={() => (isRoom ? onOpenRoomDay?.(day, row.id) : row.id ? onOpenProDay?.(day, row.id) : undefined)}
              >
                <LaneTrack lane={lane} ticks={ticks} />
                <span className="agenda-wgrid-team-text">{text}</span>
              </button>
            )
          })}
        </Fragment>
        )
      })}
    </div>
  )

  const grid = (
    <div
      className={`agenda-wgrid-scroll${scrolling ? ' agenda-wgrid-scroll--strip' : ''}${clipH != null ? ' agenda-wgrid-scroll--hours' : ''}`}
      style={clipH != null ? { maxHeight: clipH } : undefined}
      ref={scrollRef}
      onScroll={scrolling ? onScroll : undefined}
      onWheel={scrolling ? markPerson : undefined}
      onPointerDown={scrolling ? markPerson : undefined}
      onTouchStart={scrolling ? markPerson : undefined}
      onKeyDown={scrolling ? markPerson : undefined}
      tabIndex={scrolling ? 0 : undefined}
      role={scrolling ? 'region' : undefined}
      aria-label={scrolling ? 'Semana: role para os lados para ver outros dias' : undefined}
    >
      <div className="agenda-wgrid" style={gutterStyle}>
        <div className="agenda-wgrid-heads" style={{ gridTemplateColumns: template }}>
          <span className="agenda-wgrid-month">
            <span>{monthName(firstShown, team ? 'long' : 'short')}</span>
          </span>
          {weekDays.map((day) => {
            const label = formatDayLabel(day, timezone)
            const items = byDay.get(day) ?? []
            const isToday = day === today
            if (closed(day)) {
              return (
                <span key={day} data-wday={day} className="agenda-wgrid-head agenda-wgrid-head--closed" aria-label={`${formatLongDate(day, timezone)}, fechado`}>
                  {label.weekday}
                </span>
              )
            }
            const free = freeMsOfDay(availability, day, selected)
            const n = items.length
            const line1 = n === 0 ? 'Nenhum horário' : `${n} ${n === 1 ? 'horário' : 'horários'}`
            const line2 = day < today ? attendanceSummary(items) : free > 0 ? `${durationLabel(free)} livres` : 'Sem livres'
            // DEC-265: duas linhas — a data e uma só linha de detalhe. Os horários veem-se na grade;
            // a contagem fica no nome acessível e, num dia passado sem presença marcada, no lugar do detalhe.
            const detail = line2 || line1
            return (
              <button
                key={day}
                type="button"
                data-wday={day}
                className={`agenda-wgrid-head${isToday ? ' agenda-wgrid-head--today' : ''}${day < today ? ' agenda-wgrid-head--past' : ''}`}
                aria-label={`${formatLongDate(day, timezone)}${isToday ? ', hoje' : ''}, ${line1}${line2 ? `, ${line2}` : ''}. Abrir o dia`}
                aria-current={isToday ? 'date' : undefined}
                onClick={() => onOpenDay(day)}
              >
                <span className="agenda-wgrid-head-day">
                  <span className="agenda-wgrid-head-wd">{label.weekday}</span>
                  <span className="agenda-wgrid-head-n">{label.day}</span>
                  {isToday ? <span className="agenda-wgrid-head-today">Hoje</span> : null}
                  {newMonthAt.has(day) ? <span className="agenda-wgrid-head-month">{newMonthAt.get(day)}</span> : null}
                </span>
                <span className="agenda-wgrid-head-free">{detail}</span>
              </button>
            )
          })}
        </div>

        {team ? teamBody : (
        <div ref={bodyRef} className="agenda-wgrid-body" style={{ gridTemplateColumns: template, height, ['--wgrid-hour' as string]: `${hourH}px` }}>
          <div className="agenda-wgrid-gutter" aria-hidden>
            {hours.map((h, i) => (
              <span key={h} className="agenda-wgrid-hour" style={{ top: i * hourH }}>
                {underNow.has(h) ? null : `${String(h).padStart(2, '0')}:00`}
              </span>
            ))}
            {showNow ? (
              <span className="agenda-wgrid-now-pill" style={{ top: px(nowMin) }}>
                {clockTime(now, timezone)}
              </span>
            ) : null}
          </div>
          {weekDays.map((day) => {
            if (closed(day)) {
              return (
                <div key={day} className="agenda-wgrid-col agenda-wgrid-col--closed" aria-hidden>
                  <span>Fechado</span>
                </div>
              )
            }
            const items = byDay.get(day) ?? []
            const placed = layoutDay(items, timezone, startHour, hourH)
            const g = ghost?.day === day ? ghost : null
            return (
              <div
                key={day}
                role="list"
                aria-label={`Horários de ${formatLongDate(day, timezone)}`}
                className={`agenda-wgrid-col${day === today ? ' agenda-wgrid-col--today' : ''}${day < today ? ' agenda-wgrid-col--past' : ''}`}
                onMouseMove={(e) => {
                  if (e.target !== e.currentTarget) return setGhost(null)
                  const min = minAt(e)
                  setGhost(canSchedule(day, min) ? { day, min } : null)
                }}
                onMouseLeave={() => setGhost(null)}
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return
                  const min = minAt(e)
                  if (canSchedule(day, min)) onScheduleAt?.(day, hhmm(min))
                }}
              >
                {day === today && nowMin > startHour * 60 ? (
                  <span className="agenda-wgrid-elapsed" style={{ height: px(clamp(nowMin)) }} aria-hidden />
                ) : null}
                {items.length === 0 && day >= today ? (() => {
                  // DEC-333: dia sem nenhum horário — o boneco da data, fora da linha de «agora».
                  const size = compact ? 40 : 56
                  const top = weekMotifTop(day, height, size, showNow ? px(nowMin) : null, day === today)
                  return top == null ? null : <WeekEmptyMotif day={day} top={top} size={size} />
                })() : null}
                {bandsOf(day).map((b, k) => (
                  <span key={k} className="agenda-wgrid-band" style={{ top: b.top, height: b.height }}>
                    {b.height >= 24 ? b.label : ''}
                  </span>
                ))}
                {showNow ? (
                  // DEC-333: «agora» atravessa a semana — sólido em hoje, tracejado nos outros dias.
                  <span
                    className={`agenda-wgrid-now${day === today ? ' agenda-wgrid-now--today' : ''}`}
                    style={{ top: px(nowMin) }}
                    aria-hidden
                  />
                ) : null}
                {g ? (
                  <span className="agenda-wgrid-ghost" style={{ top: px(g.min), height: hourH - 2 }} aria-hidden>
                    <strong>+ Marcar {hhmm(g.min)}</strong>
                    <span>{freeNames(day, g.min)}</span>
                  </span>
                ) : null}
                {placed.map(({ item, top, height: h, lane, lanes }) => {
                  if (isAgendarGhost(item)) {
                    return (
                      <div
                        key={item.id}
                        role="listitem"
                        className="agenda-ghost"
                        style={{
                          top: top + 2,
                          height: h - 4,
                          left: `calc(${(lane / lanes) * 100}% + 4px)`,
                          width: `calc(${100 / lanes}% - 8px)`,
                        }}
                        aria-label={`Horário escolhido, ainda não marcado: ${clockTime(item.startsAt, timezone)}, ${item.serviceName}, com ${item.professionalName}`}
                      >
                        <strong>{clockTime(item.startsAt, timezone)}</strong>
                        <span>{item.serviceName}</span>
                      </div>
                    )
                  }
                  const pending = attendancePending(item, now)
                  const tag =
                    item.attendance === 'arrived'
                      ? { cls: 'yes', text: arrivedLabel(item) }
                      : item.attendance === 'no_show'
                        ? { cls: 'no', text: 'Não veio' }
                        : pending
                          ? { cls: 'todo', text: 'Marcar presença' }
                          : null
                  const presence =
                    item.status === 'confirmed' && item.attendance == null
                      ? presenceMark(item.presence, { startsAt: item.startsAt, timezone, now })
                      : null
                  const start = clockTime(item.startsAt, timezone)
                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      data-appointment-id={item.id}
                      className="agenda-wblock-wrap"
                      style={{
                        top: top + 2,
                        height: h - 4,
                        left: compact ? `calc(${(lane / lanes) * 100}% + 2px)` : `calc(${(lane / lanes) * 100}% + 4px)`,
                        width: compact ? `calc(${100 / lanes}% - 4px)` : `calc(${100 / lanes}% - 8px)`,
                      }}
                    >
                      <button
                        type="button"
                        className={`agenda-wblock ${toneOfItem ? toneClass(toneOfItem(item)) : `agenda-card--tone-${toneOf(item.professionalId)}`}${item.endsAt <= now ? ' agenda-wblock--past' : ''}`}
                        aria-label={`${start}, ${item.contactLabel ?? 'Sem nome'}, ${item.serviceName}${item.roomResourceName ? `, ${item.roomResourceName}` : ''}, com ${item.professionalName}${tag ? `, ${tag.text}` : ''}${newIds.has(item.id) ? ', novo' : ''}`}
                        onClick={() => onOpen(item.id)}
                      >
                        {/* DEC-316: no celular a coluna tem 104 px; com três ou mais em paralelo o bloco
                            é só a cor de quem atende (o nome fica no rótulo acessível), com dois só o nome. */}
                        {compact && lanes >= 3 ? null : (
                        <span className="agenda-wblock-title">
                          {compact && lanes === 2 ? null : <strong>{start}</strong>}
                          <span>{item.contactLabel ?? 'Sem nome'}</span>
                          <NewPill id={item.id} />
                          {presence ? <PresenceDot mark={presence} /> : null}
                        </span>
                        )}
                        {compact && lanes > 1 ? null : (tag ? h >= 96 : h >= 60) ? (
                          <span className="agenda-wblock-svc" aria-hidden>
                            {item.serviceName}
                          </span>
                        ) : null}
                        {tag && !(compact && lanes > 1) ? <span className={`agenda-wblock-tag agenda-wblock-tag--${tag.cls}`}>{tag.text}</span> : null}
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
        )}
      </div>
    </div>
  )

  if (!scrolling) return grid

  return (
    <div className={`agenda-wgrid-strip${compact ? ' agenda-wgrid-strip--compact' : ''}`} style={gutterStyle}>
      {/* DEC-329: a régua dos dias (no cabeçalho) substitui as setas das bordas e a etiqueta de rolagem. */}
      <div className="agenda-wgrid-frame">{grid}</div>
    </div>
  )
}
