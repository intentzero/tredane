import { CalendarDays, ChevronLeft, ChevronRight, DoorOpen, ListFilter, Plus, UsersRound } from 'lucide-react'
import { lastAgendaView, rememberAgendaView } from './agendaView'
import { useTabReset } from '../../shell/tabReselect'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Dialog, DialogTrigger, Popover } from 'react-aria-components'
import { Segmented, type SegmentedOption } from '../../ui/Segmented'
import {
  PanelApiError,
  type AgendaAppointmentItem,
  type AgendaViewResponse,
  type AgendaWait,
  type ClinicConfigSnapshot,
  type PanelApi,
  type ScheduleHold,
} from '../../api'
import { AGENDA_DEFAULT_TZ, agendaMonthQuery, agendaOpeningDate, agendaRangeQuery } from '../../areaQueries'
import { errorDetail, friendlyError } from '../../copy/errors'
import { useDetailEntry } from '../../../ui/stepMotion'
import { useOutsideClose } from '../../ui/useOutsideClose'
import { DetailDrawer, useDetailDismiss } from '../../ui/DetailDrawer'
import { MEDIA } from '../../ui/breakpoints'
import { navigatePanel } from '../../routes'
import { ListSkeleton } from '../../states/ListSkeleton'
import { ErrorState } from '../../states/StatusScreens'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { useVisiblePolling } from '../../ui/useVisiblePolling'
import { isScheduleEvent, useInboxRealtime } from '../../realtime/InboxRealtime'
import { ShellSlot } from '../../shell/ShellSlot'
import { useOnline } from '../../shell/ShellIdentity'
import { AgendaContext, AgendaFilters, AgendaNextCard } from './AgendaContext'
import { AgendaDayFoot } from './AgendaDayFoot'
import { AgendaMiniMonth } from './AgendaMiniMonth'
import { AgendaDayTeam } from './AgendaDayTeam'
import { GROUP_BY_PREF, asGroupBy, hourWidthFor, layoutOf, lineRowsOf, readGroupBy, writeGroupBy, type GroupBy, type LineRow } from './lineRows'
import { AgendaDayList, durationLabel } from './AgendaDayList'
import { AgendaNeedsStrip } from './AgendaNeedsStrip'
import { AgendaSheet } from './AgendaSheet'
import { AgendaWeekGrid } from './AgendaWeekGrid'
import { AgendaWeekRuler } from './AgendaWeekRuler'
import { ChargedPrompt } from './ChargedPrompt'
import { useChargePrompt } from './useChargePrompt'
import { arrivedLabel, AttendanceBar, attendanceMarked, attendancePending } from './AttendanceBar'
import { PresenceDot, presenceMark } from './presence'
import { CompromissoScreen } from './CompromissoScreen'
import { AgendarScreen } from './AgendarScreen'
import { ghostItem, isAgendarGhost, type AgendarPick, type AgendarSelection } from './agendarGhost'
import { useFollowGhost, useHighlightBooked } from './agendarFollow'
import { AgendaNewIdsContext, AgendaNoveltiesStrip, NewPill } from './Novelties'
import { markAgendaSeen, useAgendaNovelties } from '../../agendaNovelties'
import { SelfBlockSheet } from './SelfBlockSheet'
import { buildDayEntries, shortName } from './dayList'
import { AgendaWeekSummary } from './AgendaWeekSummary'
import { itemTone, roomTone, toneClass, toneMode, type ToneMode } from './tones'
import type { AgendaRoom } from './AgendaContext'
import { agendaMonthMarks } from './monthMarks'
import { useWeekStrip } from './weekStrip'
import { DaySwipe } from './DaySwipe'
import { clearAgendarContext, setAgendarContext, type AgendarContext } from './agendarContext'
import { AgendaEmptyDay } from './EmptyDay'
import { DayPager, type DayPagerHandle } from './DayPager'
import { dayHeading } from './dayHeading'
import { freeMsOfDay, freeSlotsOfDay, isClosedDay, type FreeSlot } from './freeSlots'
import {
  HOUR_HEIGHT,
  layoutDay,
  minutesOfDay,
  nowOffset,
  visibleHours,
} from './dayGrid'
import {
  civilDateInZone,
  formatDateRange,
  formatDayLabel,
  formatLongDate,
  formatShortDate,
  formatShortDateRange,
  formatSlotTime,
  isCivilDateParam,
  upcomingCivilDates,
} from './format'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  view: 'day' | 'week'
  /** Compromisso aberto no painel por cima (rota `…/agenda/compromisso/:id`, só no desktop). */
  openId?: string
  /** Dia civil AAAA-MM-DD da rota/query — deep link (Acompanhamento / Agendar). */
  focusDate?: string
  /** Responsável: «Permitir os dois» no detalhe (DEC-075 / S5). */
  isOwner?: boolean
  /** DEC-204: vê o dia, sem marcar nem abrir a ficha com telefone. */
  readOnly?: boolean
  /** Coluna da própria profissional, em destaque. */
  highlightProfessionalId?: string | null
  /** DEC-205: pode marcar chegada (equipa ou profissional). */
  canMarkAttendance?: boolean
  /**
   * DEC-320 (4)–(6): rota «Agendar» a partir de 1024 px — o Agendar abre num painel de
   * 456 px à direita e a agenda encolhe ao lado, clicável.
   */
  agendar?: boolean
}

/** A última vista (Dia ou Semana) antes de abrir o Agendar ao lado; a rota do Agendar não a diz. */

const DEFAULT_TZ = AGENDA_DEFAULT_TZ

const VIEW_OPTIONS: ReadonlyArray<SegmentedOption<'day' | 'week'>> = [
  { id: 'day', label: 'Dia' },
  { id: 'week', label: 'Semana' },
]

const GROUP_BY_OPTIONS: ReadonlyArray<SegmentedOption<GroupBy>> = [
  { id: 'professional', label: 'Profissionais', icon: <UsersRound size={16} strokeWidth={2} /> },
  { id: 'room', label: 'Salas', icon: <DoorOpen size={16} strokeWidth={2} /> },
]

function shiftCivil(date: string, delta: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

/** 0 = segunda … 6 = domingo (os pontos da semana no cabeçalho do Dia). */
function weekdayIndex(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return (new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() + 6) % 7
}

function civilDayOf(ms: number, timeZone: string): string {
  return civilDateInZone(ms, timeZone)
}

function detailRoute(tenantId: string, id: string, date?: string, fromWeek?: boolean) {
  return {
    kind: 'area',
    area: 'agenda',
    tenantId,
    section: 'compromisso',
    appointmentId: id,
    ...(isCivilDateParam(date) ? { date } : {}),
    ...(fromWeek ? { fromWeek: true } : {}),
  } as const
}

/**
 * TEL-04 / M-06 / M-13 — visão dia e semana (#36 / REQ-034).
 * A API de semana traz a semana inteira; o dia usa a mesma resposta (e a faixa
 * da semana mostra quais dias têm horário marcado).
 */
export function AgendaDayWeek({
  tenantId,
  api,
  generation,
  view: routeView,
  openId,
  focusDate,
  isOwner = false,
  readOnly = false,
  highlightProfessionalId = null,
  canMarkAttendance = false,
  agendar = false,
}: Props) {
  // DEC-320: com o Agendar ao lado, Dia · Semana troca só a vista (a rota continua no Agendar).
  const [agendarView, setAgendarView] = useState<'day' | 'week'>(lastAgendaView)
  if (!agendar) rememberAgendaView(routeView)
  const view = agendar ? agendarView : routeView
  /** DEC-320 (5): o horário escolhido no painel, tracejado na agenda. */
  const [agendarSel, setAgendarSel] = useState<AgendarSelection | null>(null)
  /** DEC-320 (5): o livre tocado na agenda, que preenche «Quando» no painel. */
  const [agendarPick, setAgendarPick] = useState<AgendarPick | null>(null)
  /** DEC-372 (2): a marcação acabada de fazer no painel, a destacar quando chegar. */
  const [agendarBooked, setAgendarBooked] = useState<string | null>(null)
  const agendarRoot = useRef<HTMLDivElement | null>(null)
  const [blockOpen, setBlockOpen] = useState(false)
  // DEC-327 (5)(c): o campo rápido do valor depois de «Chegou» (só a responsável).
  const charge = useChargePrompt(isOwner)
  const chargePrompt = charge.target
  const [date, setDate] = useState(
    () =>
      (isCivilDateParam(focusDate) ? focusDate : null) ??
      agendaOpeningDate(Date.now()),
  )
  const [data, setData] = useState<AgendaViewResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  // DEC-329: quantos dias da Semana cabem à vista (a grade diz depois de ter largura).
  const [visibleDays, setVisibleDays] = useState<number | null>(null)
  // DEC-316: no celular as setas rolam o deslize nativo até ao dia ao lado.
  const pagerRef = useRef<DayPagerHandle>(null)
  // DEC-328: o dia que o deslize mostra a meio do gesto, ligado à data de onde partiu (outra data
  // = o gesto acabou ou a data mudou por outro caminho, e o cabeçalho volta a seguir a data).
  const [peek, setPeek] = useState<{ from: string; day: string } | null>(null)
  const narrow = useMediaQuery(MEDIA.phone)
  const [config, setConfig] = useState<ClinicConfigSnapshot | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [selectedRooms, setSelectedRooms] = useState<string[]>([])
  // DEC-270: «Ver por» (Profissionais ou Salas), guardado na conta por clínica. O aparelho
  // guarda uma cópia para abrir logo na vista certa; a conta manda.
  const [groupByPref, setGroupByPref] = useState<GroupBy | null>(() => readGroupBy(tenantId))
  const groupByTouched = useRef(false)
  useEffect(() => {
    groupByTouched.current = false
    setGroupByPref(readGroupBy(tenantId))
    let live = true
    // Dentro de uma promessa: qualquer falha (também síncrona) cai no catch e fica a cópia do aparelho.
    Promise.resolve()
      .then(() => api.getMemberPreferences(tenantId))
      .then((prefs) => {
        // Uma escolha feita antes de a resposta chegar ganha.
        if (!live || groupByTouched.current) return
        const value = asGroupBy(prefs[GROUP_BY_PREF])
        if (!value) return
        writeGroupBy(tenantId, value)
        setGroupByPref(value)
      })
      .catch(() => {
        /* sem resposta: fica a cópia do aparelho */
      })
    return () => {
      live = false
    }
  }, [api, tenantId])
  const [visibleMonth, setVisibleMonth] = useState(() => date.slice(0, 7))
  const [monthData, setMonthData] = useState<AgendaViewResponse | null>(null)
  const onViewMonth = useCallback((month: string) => {
    setVisibleMonth((cur) => (cur === month ? cur : month))
  }, [])
  // Desktop (DEC-068): coluna de contexto ao lado da grade.
  const wide = useMediaQuery(MEDIA.desktop)
  const returnFocus = useRef<HTMLElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const panelOpen = wide && openId != null
  // DEC-372 (1): no Dia do desktop o horário abre por baixo da linha do tempo, ao lado de
  // «Precisa de você», e não por cima da agenda; o mês e os filtros saem da coluna.
  const dayWide = wide && routeView === 'day' && !agendar && !readOnly
  // DEC-324: trocar de horário com o painel aberto, o conteúdo esmaece e sobe 8 px.
  useDetailEntry(panelRef, panelOpen ? openId : null, { fromEmpty: false })
  // O campo do valor cobrado (DEC-327 (5)(c)). Com a folha do celular aberta, vai dentro do
  // horário, logo a seguir a «Chegou»: a folha é modal e o que fica fora dela é inerte.
  const chargedPrompt = (inline: boolean) =>
    chargePrompt ? (
        <ChargedPrompt
          key={chargePrompt.appointmentId}
          api={api}
          tenantId={tenantId}
          generation={generation}
          target={chargePrompt}
          inline={inline}
          onClose={charge.close}
          onSaved={(appointmentId, chargedCents) =>
            setData((cur) =>
              cur
                ? {
                    ...cur,
                    appointments: cur.appointments.map((a) => (a.id === appointmentId ? { ...a, chargedCents } : a)),
                  }
                : cur,
            )
          }
        />
    ) : null

  // DEC-250: no celular o horário abre numa folha por cima do dia.
  const sheetOpen = narrow && !readOnly && openId != null
  // DEC-324: o último horário aberto fica na folha enquanto ela desce.
  const lastSheetId = useRef<string | null>(null)
  if (openId != null) lastSheetId.current = openId
  const sheetId = sheetOpen ? openId : lastSheetId.current
  // O horário ao lado da fila não tapa nada: só fecha com × ou Esc (e tocar de novo no bloco).
  useOutsideClose(panelRef, () => closePanel(), panelOpen && !dayWide)

  // DEC-372 (3): o mesmo teclado do detalhe em toda a parte (`ui/DetailDrawer.tsx`). Fora do Dia
  // largo o horário abre na gaveta comum (`DetailDrawer`, mais abaixo); no Dia largo fica por
  // baixo da linha do tempo (DEC-372 (1)) e usa o mesmo hook: Esc fecha, o foco entra ao abrir e
  // volta ao bloco que o abriu.
  useDetailDismiss(panelRef, { isOpen: panelOpen && dayWide, onClose: () => closePanel(), returnFocus })
  // No Dia largo, trocar de horário leva o foco e a vista ao horário aberto.
  useEffect(() => {
    if (!panelOpen || !dayWide) return
    panelRef.current?.focus({ preventScroll: true })
    panelRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [panelOpen, dayWide, openId])

  function closePanel() {
    navigatePanel({
      kind: 'area',
      area: 'agenda',
      tenantId,
      section: view === 'week' ? 'semana' : 'dia',
      date,
    })
    returnFocus.current?.focus?.({ preventScroll: true })
  }

  // Presença otimista: o toque em «Chegou», «Não veio» ou «Desfazer» muda o cartão na hora; a
  // resposta do servidor só acerta a versão. Cada horário guarda o pedido em curso: um `load()`
  // que chegue entretanto não repõe o estado antigo, e só a resposta do último toque conta.
  const pendingAttendance = useRef(new Map<string, { seq: number; attendance: 'arrived' | 'no_show' | null }>())
  const attendanceSeq = useRef(0)

  function patchAttendance(id: string, patch: (a: AgendaAppointmentItem) => AgendaAppointmentItem) {
    setData((cur) => (cur ? { ...cur, appointments: cur.appointments.map((a) => (a.id === id ? patch(a) : a)) } : cur))
  }

  async function setAttendance(id: string, attendance: 'arrived' | 'no_show' | null) {
    const before = data?.appointments.find((a) => a.id === id)
    const seq = ++attendanceSeq.current
    pendingAttendance.current.set(id, { seq, attendance })
    patchAttendance(id, (a) => ({
      ...a,
      attendance,
      // O valor cobrado sai com a presença (DEC-326 (6)(vi)).
      chargedCents: attendance === 'arrived' ? a.chargedCents : null,
    }))
    charge.afterAttendance(id, attendance, before)
    try {
      const result = await api.setAppointmentAttendance(tenantId, id, attendance, {
        generation,
        expectGeneration: () => generation,
      })
      if (pendingAttendance.current.get(id)?.seq !== seq) return
      pendingAttendance.current.delete(id)
      patchAttendance(id, (a) => ({
        ...a,
        attendance: result.attendance,
        version: result.version,
        chargedCents: result.attendance === 'arrived' ? a.chargedCents : null,
      }))
      // DEC-372 (1): «Precisa de você» é do servidor; relê para a fila e o Início ficarem iguais.
      void load()
    } catch {
      if (pendingAttendance.current.get(id)?.seq !== seq) return
      pendingAttendance.current.delete(id)
      // Falhou: volta ao que estava e o próximo load corrige o resto.
      if (before) patchAttendance(id, (a) => ({ ...a, attendance: before.attendance, chargedCents: before.chargedCents }))
      charge.attendanceFailed(id)
      void load()
    }
  }

  // DEC-248(2): novidades deste membro (a profissional em só leitura não as tem).
  const novelties = useAgendaNovelties(api, tenantId, !readOnly)
  const newIds = useMemo(() => new Set(novelties.map((n) => n.appointmentId)), [novelties])
  // «Vi» um horário = abrir o detalhe (CompromissoScreen marca, no celular e no painel lateral).

  function openAppointment(id: string) {
    if (readOnly) return
    if (wide && openId === id) {
      closePanel()
      return
    }
    if ((wide || narrow) && !openId) returnFocus.current = document.activeElement as HTMLElement | null
    navigatePanel(detailRoute(tenantId, id, date, view === 'week'))
  }

  useEffect(() => {
    let cancelled = false
    api
      .getClinicConfig(tenantId, { generation, expectGeneration: () => generation })
      .then((snap) => {
        if (!cancelled) setConfig(snap)
      })
      .catch(() => {
        /* sem cadastro legível: a lista continua, sem filtro por pessoa */
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, generation])

  // DEC-260: entrar na Semana começa sempre hoje; ‹ e › andam 7 dias a partir daí.
  // Acerta-se ainda no render e não num efeito: com o efeito, a Semana chegava a abrir (e a pedir)
  // no dia que o Dia mostrava e só depois deslizava até hoje.
  const [prevView, setPrevView] = useState(view)
  if (prevView !== view) {
    setPrevView(view)
    if (view === 'week' && !isCivilDateParam(focusDate)) {
      const todayNow = upcomingCivilDates(data?.timezone ?? DEFAULT_TZ, Date.now(), 1)[0]!
      if (date !== todayNow) setDate(todayNow)
    }
  }

  // Deep link: query `date=` e/ou compromisso noutro dia ≠ hoje.
  useEffect(() => {
    if (isCivilDateParam(focusDate)) {
      setDate((cur) => (cur === focusDate ? cur : focusDate))
      return
    }
    if (!openId) return
    let cancelled = false
    const local = data?.appointments.find((a) => a.id === openId)
    if (local) {
      const civil = civilDayOf(local.startsAt, data!.timezone)
      setDate((cur) => (cur === civil ? cur : civil))
      return
    }
    void api
      .getAppointment(tenantId, openId, {
        generation,
        expectGeneration: () => generation,
      })
      .then((apt) => {
        if (cancelled) return
        const tz = data?.timezone ?? config?.settings?.timezone ?? DEFAULT_TZ
        const civil = civilDayOf(apt.startsAt, tz)
        setDate((cur) => (cur === civil ? cur : civil))
      })
      .catch(() => {
        /* mantém o dia actual se o compromisso não carregar */
      })
    return () => {
      cancelled = true
    }
  }, [openId, focusDate, data, api, tenantId, generation, config])

  const loadReq = useRef(0)
  const load = useCallback(async () => {
    const req = ++loadReq.current
    setLoading(true)
    setError(null)
    setDetail(null)
    try {
      const res = await api.queryAgenda(
        tenantId,
        // DEC-260 / DEC-316: a faixa do Dia ou da Semana (`areaQueries.ts`).
        agendaRangeQuery(date, view, narrow),
        { generation, expectGeneration: () => generation },
      )
      // DEC-261: ao rolar a semana, só a resposta do último dia pedido conta.
      if (req !== loadReq.current) return
      const pending = pendingAttendance.current
      setData(
        pending.size === 0
          ? res
          : {
              ...res,
              appointments: res.appointments.map((a) => {
                const p = pending.get(a.id)
                return p ? { ...a, attendance: p.attendance } : a
              }),
            },
      )
    } catch (err) {
      if (req !== loadReq.current) return
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, 'Não conseguimos carregar a agenda.'))
      setDetail(errorDetail(err))
      setData(null)
    } finally {
      if (req === loadReq.current) setLoading(false)
    }
  }, [api, tenantId, generation, date, view, narrow])

  const monthReq = useRef(0)
  const loadMonth = useCallback(async () => {
    if (!wide) return
    const req = ++monthReq.current
    try {
      const res = await api.queryAgenda(
        tenantId,
        agendaMonthQuery(visibleMonth),
        { generation, expectGeneration: () => generation },
      )
      if (req === monthReq.current) setMonthData(res)
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      // O mês pequeno fica sem pontos; a grade da semana não depende disto.
    }
  }, [api, tenantId, generation, visibleMonth, wide])

  // DEC-261: na grade da semana o primeiro dia muda a rolar; o pedido espera a rolagem parar.
  // DEC-316: no celular a Semana também é a faixa que rola (três dias à vista).
  const stripOn = view === 'week'
  useEffect(() => {
    if (!stripOn || !data) {
      void load()
      return
    }
    const t = window.setTimeout(() => void load(), 300)
    return () => window.clearTimeout(t)
  }, [load])

  useEffect(() => {
    void loadMonth()
  }, [loadMonth])

  useVisiblePolling(() => {
    setNow(Date.now())
    void load()
    void loadMonth()
  }, 15_000)

  // contact.deleted anonimiza rótulos — refetch imediato (AC-52), sem esperar o poll.
  useInboxRealtime((signals) => {
    const touch = signals.some(
      (s) =>
        s.kind === 'resync' ||
        (s.kind === 'event' && isScheduleEvent(s.event)),
    )
    if (touch) {
      void load()
      void loadMonth()
    }
  })

  const timezone = data?.timezone ?? DEFAULT_TZ
  const today = upcomingCivilDates(timezone, now, 1)[0]!
  // DEC-338 (3): tocar de novo na aba Agenda volta a hoje, na mesma vista.
  useTabReset('agenda', () => {
    if (date === today) return false
    setDate(today)
    return true
  })
  const strip = useWeekStrip({ api, tenantId, generation, enabled: stripOn, anchor: date, today, refreshKey: data })
  const step = view === 'week' ? 7 : 1
  // DEC-320 (5): o horário escolhido no painel fica à vista (o dia dele, ou a semana que o tem).
  const ghostDay = agendar && agendarSel ? civilDayOf(agendarSel.slot.startsAt, timezone) : null
  useEffect(() => {
    if (!ghostDay) return
    setDate((cur) => (view === 'day' ? ghostDay : ghostDay < cur || ghostDay > shiftCivil(cur, 6) ? ghostDay : cur))
  }, [ghostDay, view])
  // DEC-372 (2): a agenda vai até à hora do tracejado; depois de confirmar, o bloco da marcação
  // toma o lugar do tracejado (quando a agenda a traz) e destaca-se uma vez.
  const bookedArrived =
    agendarBooked != null &&
    agendarSel != null &&
    (data?.appointments ?? []).some(
      (a) => a.id === agendarBooked && a.startsAt === agendarSel.slot.startsAt && a.status !== 'cancelled',
    )
  const ghostKey =
    agendar && agendarSel && !bookedArrived ? `${agendarSel.slot.startsAt}:${agendarSel.slot.professionalId}` : null
  useFollowGhost(agendarRoot, ghostKey, data)
  useHighlightBooked(agendarRoot, agendarBooked, bookedArrived)

  // «ao vivo» na legenda do dia no celular (DEC-316 B); antes do retorno cedo (regra dos hooks).
  const online = useOnline()
  // DEC-341: no celular o único «Agendar» é o da barra de baixo; a Agenda diz-lhe o dia à vista,
  // a profissional escolhida (DEC-235 (4)) e se a volta é à Semana — o que o botão da tela levava.
  const barProId = selected.length === 1 ? selected[0] : undefined
  useEffect(() => {
    if (!narrow || readOnly || agendar) return
    const ctx: AgendarContext = {
      tenantId,
      date,
      ...(barProId ? { professionalId: barProId } : {}),
      ...(view === 'week' ? { fromWeek: true as const } : {}),
    }
    setAgendarContext(ctx)
    return () => clearAgendarContext(ctx)
  }, [narrow, readOnly, agendar, tenantId, date, barProId, view])

  if (loading && !data) return <ListSkeleton label="Carregando agenda…" rows={5} />
  if (error && !data) {
    return (
      <ErrorState
        title="Agenda indisponível"
        description={error}
        detail={detail}
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    )
  }

  const ghost = agendar && agendarSel && !bookedArrived ? ghostItem(agendarSel) : null
  const allAppointments = [
    ...(data?.appointments ?? []).filter((a) => a.status !== 'cancelled'),
    ...(ghost ? [ghost] : []),
  ]
  const fromConfig = (config?.resources ?? [])
    .filter((r) => r.kind === 'professional' && r.active)
    .map((r) => ({ id: r.id, name: r.name }))
  const fromAgenda = (data?.availability ?? []).map((a) => ({
    id: a.professionalId,
    name: a.professionalName,
  }))
  const professionals = fromConfig.length > 0 ? fromConfig : fromAgenda
  const rooms = (config?.resources ?? [])
    .filter((r) => r.kind === 'room' && r.active)
    .map((r) => ({ id: r.id, name: r.name }))
  // DEC-249: com uma só profissional ativa, a cor (e no dia a coluna) é da sala.
  const tones = toneMode(professionals, rooms)
  const toneOfItem = (a: AgendaAppointmentItem) => itemTone(tones, professionals, rooms, a)
  const roomCapacity = new Map(
    (config?.resources ?? []).filter((r) => r.kind === 'room').map((r) => [r.id, r.capacity ?? 1] as const),
  )
  const byDay = new Map<string, AgendaAppointmentItem[]>()
  for (const apt of allAppointments) {
    const civil = civilDayOf(apt.startsAt, timezone)
    const list = byDay.get(civil) ?? []
    list.push(apt)
    byDay.set(civil, list)
  }

  // DEC-260/261: a Semana começa no dia escolhido (o primeiro à vista); o Dia mantém segunda a domingo.
  // Na grade que rola o primeiro dia muda antes da resposta; no celular vale o intervalo que o servidor devolveu.
  const weekStart = stripOn ? date : data ? civilDayOf(data.rangeStartsAt, timezone) : date
  const weekDays = Array.from({ length: 7 }, (_, i) => shiftCivil(weekStart, i))
  const subtitle =
    view === 'week'
      ? formatDateRange(weekDays[0]!, weekDays[6]!, timezone)
      : formatLongDate(date, timezone)

  const goSchedule = () => {
    if (readOnly || agendar) return
    navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'agendar', date, fromWeek: view === 'week' || undefined })
  }
  /** DEC-231 (3): «+ Marcar» num livre abre o Agendar com profissional e início. */
  const goScheduleAt = (startsAt: number, professionalId: string) => {
    if (readOnly) return
    if (agendar) {
      setAgendarPick({ date: civilDayOf(startsAt, timezone), time: formatSlotTime(startsAt, timezone), professionalId, nonce: Date.now() })
      return
    }
    navigatePanel({
      kind: 'area',
      area: 'agenda',
      tenantId,
      section: 'agendar',
      date,
      time: formatSlotTime(startsAt, timezone),
      professionalId,
      fromWeek: view === 'week' || undefined,
    })
  }

  /** DEC-250: bloqueios, Pix pendente e fim do expediente na lista do dia (celular). */
  function dayExtras(day: string) {
    const pros = (data?.availability ?? []).filter(
      (p) => selected.length === 0 || selected.includes(p.professionalId),
    )
    const days = pros.map((p) => p.days.find((d) => d.date === day)).filter((d) => d != null)
    // Com uma profissional, os bloqueios dela; em «Todas», só os da clínica inteira.
    const one = selected.length === 1 || professionals.length === 1
    const blocks = days.flatMap((d) => d.blocks.filter((b) => one || b.scope === 'clinic'))
    const ends = days.flatMap((d) => (d.openMinutes > 0 ? d.windows.map((w) => w.endsAt) : []))
    return {
      blocks,
      pendingPix: (data?.pendingPix ?? []).filter(
        (p) =>
          civilDayOf(p.startsAt, timezone) === day
          && (selected.length === 0 || selected.includes(p.professionalId)),
      ),
      closesAt: ends.length > 0 ? Math.max(...ends) : null,
    }
  }
  const passesFilters = (a: AgendaAppointmentItem) =>
    (selected.length === 0 || selected.includes(a.professionalId)) &&
    (selectedRooms.length === 0 || (a.roomResourceId != null && selectedRooms.includes(a.roomResourceId)))
  // DEC-270: no tablet e no desktop, «Ver por» escolhe o tipo de linha — profissionais ou
  // salas, nunca os dois. Com uma só linha à vista, horas na vertical numa coluna larga;
  // com mais, uma linha por profissional ou por sala. O celular não muda (DEC-250).
  const shownPros = selected.length > 0 ? professionals.filter((p) => selected.includes(p.id)) : professionals
  const shownRooms = selectedRooms.length > 0 ? rooms.filter((r) => selectedRooms.includes(r.id)) : rooms
  const wideView = !narrow && !(view === 'day' && readOnly)
  const showGroupBy = wideView && rooms.length > 0
  const groupBy: GroupBy = showGroupBy ? (groupByPref ?? 'professional') : 'professional'
  const layout = layoutOf(groupBy === 'room' ? shownRooms.length : shownPros.length)
  const teamView = wideView && layout === 'lines'
  const dayTeam = view === 'day' && teamView
  const pickRow = (row: LineRow) => {
    if (row.kind === 'professional' && row.id) setSelected([row.id])
    else if (row.kind === 'room' && row.id) setSelectedRooms([row.id])
  }
  const chooseGroupBy = (value: GroupBy) => {
    groupByTouched.current = true
    writeGroupBy(tenantId, value)
    setGroupByPref(value)
    void Promise.resolve()
      .then(() => api.setMemberPreference(tenantId, GROUP_BY_PREF, value))
      .catch(() => {
        /* fica no aparelho; a conta grava na próxima escolha */
      })
  }
  const soloPro = !narrow && professionals.length > 1 && shownPros.length === 1 ? shownPros[0]! : null
  // DEC-249: a próxima marcação de hoje (vista do dia, desktop), com os filtros.
  const nextToday =
    view === 'day' && date === today && !readOnly
      ? ((byDay.get(today) ?? [])
          .filter((a) => a.startsAt > now && passesFilters(a))
          .sort((a, b) => a.startsAt - b.startsAt)[0] ?? null)
      : null
  // DEC-328: a lista do dia no celular mostra só o que ocupa ou tira tempo; sem livres.
  const entriesFor = (day: string) =>
    buildDayEntries(
      (byDay.get(day) ?? []).filter(passesFilters),
      roomCapacity,
      day === today ? now : null,
      narrow && !readOnly ? dayExtras(day) : {},
    )
  const entries = entriesFor(date)
  // DEC-379: o próximo horário depois de um dia vazio, só entre os dias já carregados.
  const nextAfter = (day: string) =>
    allAppointments
      .filter((a) => a.startsAt > now && !isAgendarGhost(a) && passesFilters(a) && civilDayOf(a.startsAt, timezone) > day)
      .sort((a, b) => a.startsAt - b.startsAt)[0] ?? null
  const holdsFor = (day: string): ScheduleHold[] =>
    (data?.holds ?? []).filter((h) => h.status === 'active' && civilDayOf(h.windowStartsAt, timezone) === day)
  const holds = holdsFor(date)
  // DEC-316: o deslize mostra o dia ao lado; só há dados para a semana carregada (segunda a domingo).
  const loadedDays = new Set(
    data ? Array.from({ length: 7 }, (_, i) => shiftCivil(civilDayOf(data.rangeStartsAt, timezone), i)) : [],
  )
  const countOf = (id: string) =>
    (byDay.get(date) ?? []).filter((a) => a.professionalId === id && !isAgendarGhost(a)).length
  const roomCountOf = (id: string) =>
    (byDay.get(date) ?? []).filter((a) => a.roomResourceId === id && !isAgendarGhost(a)).length
  // DEC-372 (1): «Precisa de você» é a lista do servidor, a mesma que o Início conta (Pix,
  // presença perguntada e presença de hoje por marcar), relativa a agora e não ao dia à vista.
  // A presença marcada aqui sai já (cartão otimista); a próxima leitura confirma.
  const waits: AgendaWait[] = readOnly
    ? []
    : (data?.waits ?? []).filter((w) => {
        if (w.kind !== 'attendance') return true
        if (!canMarkAttendance) return false
        const local = data?.appointments.find((a) => a.id === w.appointmentId)
        return !local || (local.status === 'confirmed' && local.attendance == null)
      })
  const openConversation = (conversationId: string) =>
    navigatePanel({ kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId })
  const openDayView = (day: string) => {
    setDate(day)
    navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'dia' })
  }
  // Semana: uma só faixa de horas para todos os dias (marcações e expediente).
  // DEC-261: na grade da semana, marcações e expediente vêm da faixa que rola (blocos de 7 dias).
  const useStrip = stripOn && strip.ready
  const weekAvailability = useStrip ? strip.availability : data?.availability
  const stripByDay = new Map<string, AgendaAppointmentItem[]>()
  if (useStrip) {
    for (const apt of ghost ? [...strip.appointments, ghost] : strip.appointments) {
      if (apt.status === 'cancelled' || !passesFilters(apt)) continue
      const civil = civilDayOf(apt.startsAt, timezone)
      stripByDay.set(civil, [...(stripByDay.get(civil) ?? []), apt])
    }
  }
  const gridDays = useStrip ? strip.days : weekDays
  const weekRange = visibleHours(
    [
      ...(useStrip ? strip.appointments.filter((a) => a.status !== 'cancelled') : allAppointments),
      ...(weekAvailability ?? []).flatMap((p) =>
        p.days.flatMap((d) => (d.openMinutes > 0 ? d.windows.map((w, i) => ({ id: `${p.professionalId}:${d.date}:${i}`, ...w })) : [])),
      ),
    ],
    timezone,
  )
  const weekItems = useStrip
    ? new Map(gridDays.map((d) => [d, stripByDay.get(d) ?? []] as const))
    : new Map(weekDays.map((d) => [d, (byDay.get(d) ?? []).filter(passesFilters)] as const))
  // O horário escolhido no Agendar (tracejado) ainda não é marcação: fica fora do resumo.
  const summaryItems = new Map([...weekItems].map(([d, items]) => [d, items.filter((a) => !isAgendarGhost(a))] as const))
  const lineItems = view === 'day' ? (byDay.get(date) ?? []).filter(passesFilters) : [...weekItems.values()].flat()
  const lineRows = lineRowsOf(groupBy, shownPros, professionals, shownRooms, rooms, lineItems)

  const toggle = (set: (fn: (cur: string[]) => string[]) => void, id: string) =>
    set((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  const filterCount = selected.length + selectedRooms.length
  const monthMarks = agendaMonthMarks(
    monthData?.appointments ?? [],
    monthData?.holds ?? [],
    monthData?.timezone ?? timezone,
    selected,
    selectedRooms,
  )
  // DEC-170: no desktop, navegação, data, Dia/Semana e Agendar vão para o
  // cabeçalho do shell; no celular, uma linha (data + Dia/Semana) e a faixa
  // de dias com setas de semana.
  // DEC-328: durante o deslize, o cabeçalho já mostra o dia que passou do meio do ecrã;
  // a data só muda (e os dados só se pedem) quando o gesto encaixa.
  const headDay = view === 'day' && narrow && peek?.from === date ? peek.day : date
  const onToday = view === 'day' ? headDay === today : weekDays[0] === today
  const offToday = !onToday
  // DEC-316: cabeçalho do celular — o dia (ou os três dias da Semana) é o título.
  const stepDay = (delta: 1 | -1) => {
    if (pagerRef.current) pagerRef.current.go(delta)
    else setDate((d) => shiftCivil(d, delta))
  }
  const mobileHead =
    view === 'week'
      ? {
          title: formatShortDateRange(date, shiftCivil(date, 2), timezone),
          // O título já tem as datas e, fora de hoje, «Hoje» tira largura: a legenda diz os dias da
          // semana («sáb a seg»), que cabem sempre.
          sub:
            date === today
              ? 'De hoje em diante'
              : `${formatShortDate(date, timezone).split(', ')[0]} a ${formatShortDate(shiftCivil(date, 2), timezone).split(', ')[0]}`,
        }
      : dayHeading(headDay, today, timezone)
  // DEC-329: a régua dos dias — 7 no celular (3 à vista), 14 no tablet e no desktop (7 à vista).
  const weekRuler = (
    <AgendaWeekRuler
      first={date}
      visible={visibleDays ?? (narrow ? 3 : 7)}
      length={narrow ? 7 : 14}
      today={today}
      timezone={timezone}
      compact={narrow}
      onPick={(day) => setDate(day)}
    />
  )
  const dayList = (dayEntries: typeof entries, dayHolds: ScheduleHold[]) => (
    <AgendaDayList
      entries={dayEntries}
      holds={dayHolds}
      professionals={professionals}
      timezone={timezone}
      now={now}
      onOpen={(id) => openAppointment(id)}
      onSchedule={readOnly ? undefined : goSchedule}
      onOpenHold={(h) => {
        if (readOnly || !h.conversationId) return
        navigatePanel({ kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId: h.conversationId })
      }}
      canMarkAttendance={canMarkAttendance}
      attendanceForProfessionalId={readOnly ? highlightProfessionalId : null}
      onSetAttendance={(id, attendance) => void setAttendance(id, attendance)}
      onOpenConversation={readOnly ? undefined : openConversation}
    />
  )
  const viewToggle = (
    <Segmented
      aria-label="Visão da agenda"
      options={VIEW_OPTIONS}
      value={view}
      onChange={(next) => {
        if (next !== 'day' && next !== 'week') return
        if (agendar) {
          setAgendarView(next)
          return
        }
        navigatePanel({
          kind: 'area',
          area: 'agenda',
          tenantId,
          section: next === 'day' ? 'dia' : 'semana',
        })
      }}
    />
  )

  // DEC-270: «Ver por», ao lado de Dia/Semana (só tablet e desktop, e só com salas).
  const groupBySwitch = (
    <Segmented
      aria-label="Ver por"
      options={GROUP_BY_OPTIONS}
      value={groupBy}
      onChange={(next) => {
        if (next) chooseGroupBy(next)
      }}
    />
  )

  // DEC-372 (1): por baixo da linha do tempo (ou ao lado da coluna larga de uma profissional),
  // «Precisa de você» e o horário aberto, que já não tapa o dia.
  const dayFoot = dayWide ? (
    <AgendaDayFoot
      timezone={timezone}
      now={now}
      professionals={professionals}
      waits={waits}
      holds={holds}
      onSetAttendance={(id, attendance) => void setAttendance(id, attendance)}
      onOpenConversation={openConversation}
      onOpen={(id) => openAppointment(id)}
      onOpenHold={(h) =>
        navigatePanel({ kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId: h.conversationId })
      }
      detailRef={panelRef}
      detailOpen={panelOpen}
      detail={
        panelOpen ? (
          <CompromissoScreen
            key={openId}
            tenantId={tenantId}
            appointmentId={openId!}
            api={api}
            generation={generation}
            isOwner={isOwner}
            inline
            onClose={closePanel}
            onChanged={() => void load()}
            onSetAttendance={canMarkAttendance ? (id, attendance) => void setAttendance(id, attendance) : undefined}
          />
        ) : nextToday ? (
          <AgendaNextCard
            next={nextToday}
            now={now}
            timezone={timezone}
            api={api}
            tenantId={tenantId}
            onOpen={(id) => openAppointment(id)}
            onOpenConversation={openConversation}
          />
        ) : (
          <p className="agenda-dayfoot-hint">Toque num horário para ver aqui quem vem, o que faz e o que fazer.</p>
        )
      }
    />
  ) : null
  const withFoot = (timeline: ReactNode, shape: 'lines' | 'column') =>
    dayFoot ? (
      <div className={`agenda-daywide agenda-daywide--${shape}`}>
        {timeline}
        {dayFoot}
      </div>
    ) : (
      timeline
    )

  const work = (
    <div className="agenda-day" data-screen={view === 'week' ? 'm13-semana' : 'm06-agenda'}>
      {narrow ? (
        // DEC-316 (opção B do canvas de 14/12): o dia é o título no próprio cabeçalho do painel,
        // sem a palavra «Agenda» (a aba de baixo já a diz) e sem a faixa do chão entre os dois.
        <ShellSlot>
        <div className="agenda-dhead">
          <div className="agenda-dhead-row">
            {/* DEC-316: o dedo desliza; as setas ficam só para leitor de tela e teclado. */}
            <Button
              className="panel-sr-only"
              aria-label={view === 'week' ? '3 dias antes' : 'Dia anterior'}
              onPress={() => (view === 'week' ? setDate((d) => shiftCivil(d, -3)) : stepDay(-1))}
            >
              <ChevronLeft aria-hidden size={22} strokeWidth={2} />
            </Button>
            <div className="agenda-dhead-text" aria-live="polite">
              <h2 className={`agenda-dhead-title${view === 'week' ? ' agenda-dhead-title--range' : ''}`}>{mobileHead.title}</h2>
              <p className="agenda-dhead-sub">
                {mobileHead.sub}
                {online ? (
                  <span className="agenda-dhead-live">
                    {' · '}
                    <span className="agenda-dhead-live-dot" aria-hidden />
                    {/* Fora de hoje o «Hoje» tira largura à legenda: fica o ponto, o texto só para o leitor de tela. */}
                    <span className={offToday ? 'panel-sr-only' : undefined}>ao vivo</span>
                  </span>
                ) : null}
              </p>
            </div>
            <Button
              className="panel-sr-only"
              aria-label={view === 'week' ? '3 dias depois' : 'Dia seguinte'}
              onPress={() => (view === 'week' ? setDate((d) => shiftCivil(d, 3)) : stepDay(1))}
            >
              <ChevronRight aria-hidden size={22} strokeWidth={2} />
            </Button>
            {offToday ? (
              <button
                type="button"
                className="agenda-dhead-hoje"
                aria-label="Voltar a hoje"
                onClick={() => setDate(today)}
              >
                Hoje
              </button>
            ) : null}
            {viewToggle}
          </div>
          {view === 'day' ? (
            <div className="agenda-dhead-dots" aria-hidden>
              {Array.from({ length: 7 }, (_, i) => (
                <span key={i} className={`agenda-dhead-dot${i === weekdayIndex(headDay) ? ' agenda-dhead-dot--on' : ''}`} />
              ))}
            </div>
          ) : (
            // DEC-329: na Semana, a régua dos dias sempre à vista. DEC-341: o «Agendar» é o da barra de baixo.
            <div className="agenda-dhead-week">{weekRuler}</div>
          )}
        </div>
        </ShellSlot>
      ) : (
        <ShellSlot>
          <div className="agenda-bar">
            <div className="agenda-bar-nav" role="group" aria-label="Navegação de data">
              <Button
                className="agenda-bar-btn"
                aria-label={view === 'week' ? '7 dias antes' : 'Dia anterior'}
                onPress={() => setDate((d) => shiftCivil(d, -step))}
              >
                <ChevronLeft aria-hidden size={18} strokeWidth={2} />
              </Button>
              <Button
                className="agenda-bar-btn"
                aria-label={view === 'week' ? '7 dias depois' : 'Próximo dia'}
                onPress={() => setDate((d) => shiftCivil(d, step))}
              >
                <ChevronRight aria-hidden size={18} strokeWidth={2} />
              </Button>
              <Button className="agenda-bar-btn agenda-bar-today" isDisabled={!offToday} onPress={() => setDate(today)}>
                Hoje
              </Button>
            </div>
            {/* Abaixo de 1440 px a barra não tem lugar para a data por extenso: mostra a forma
                curta do celular e o leitor de tela continua a ler a longa. */}
            {dayWide ? (
              // DEC-372 (1): o mês saiu da coluna; abre a partir da data, no próprio cabeçalho.
              <h2 className="agenda-bar-title agenda-bar-title--pick">
                <DialogTrigger>
                  <Button className="agenda-bar-datebtn" aria-label={`${subtitle}. Escolher outro dia`}>
                    <CalendarDays aria-hidden size={18} strokeWidth={2} />
                    <span className="agenda-bar-title-full">{subtitle}</span>
                    <span className="agenda-bar-title-short" aria-hidden="true">
                      {formatShortDate(date, timezone)}
                    </span>
                  </Button>
                  <Popover className="panel-popover agenda-pop" placement="bottom start">
                    <Dialog className="agenda-pop-dialog" aria-label="Escolher dia">
                      {({ close }) => (
                        <AgendaMiniMonth
                          date={date}
                          today={today}
                          timezone={timezone}
                          marks={monthMarks}
                          onViewMonth={onViewMonth}
                          onPick={(day) => {
                            setDate(day)
                            close()
                          }}
                        />
                      )}
                    </Dialog>
                  </Popover>
                </DialogTrigger>
              </h2>
            ) : (
            <h2 className="agenda-bar-title">
              <span className="agenda-bar-title-full">{subtitle}</span>
              <span className="agenda-bar-title-short" aria-hidden="true">
                {view === 'week' ? formatShortDateRange(weekDays[0]!, weekDays[6]!, timezone) : formatShortDate(date, timezone)}
              </span>
            </h2>
            )}
            {onToday ? <span className="agenda-bar-badge">Hoje</span> : null}
            <span className="agenda-bar-spacer" />
            {dayWide && (professionals.length > 1 || rooms.length > 1) ? (
              // DEC-372 (1): os filtros por profissional e sala, que viviam na coluna, ficam aqui.
              <DialogTrigger>
                <Button
                  className={`agenda-bar-btn agenda-bar-filter${filterCount > 0 ? ' is-on' : ''}`}
                  aria-label={filterCount > 0 ? `Filtrar, ${filterCount} ${filterCount === 1 ? 'filtro' : 'filtros'}` : 'Filtrar'}
                >
                  <ListFilter aria-hidden size={18} strokeWidth={2} />
                  <span>Filtrar</span>
                  {filterCount > 0 ? <span className="agenda-bar-filter-count" aria-hidden>{filterCount}</span> : null}
                </Button>
                <Popover className="panel-popover agenda-pop" placement="bottom end">
                  <Dialog className="agenda-pop-dialog agenda-pop-filters" aria-label="Filtrar a agenda">
                    <AgendaFilters
                      professionals={professionals}
                      rooms={rooms}
                      selectedPros={selected}
                      selectedRooms={selectedRooms}
                      countOf={countOf}
                      roomCountOf={roomCountOf}
                      roomTone={tones === 'room' ? (id) => roomTone(rooms, id) : undefined}
                      onTogglePro={(id) => toggle(setSelected, id)}
                      onToggleRoom={(id) => toggle(setSelectedRooms, id)}
                      onClearFilters={() => {
                        setSelected([])
                        setSelectedRooms([])
                      }}
                    />
                  </Dialog>
                </Popover>
              </DialogTrigger>
            ) : null}
            {viewToggle}
            {showGroupBy ? groupBySwitch : null}
            {readOnly && highlightProfessionalId ? (
            <Button
              className="panel-btn-secondary panel-btn-compact agenda-add"
              onPress={() => setBlockOpen(true)}
            >
              Bloquear horário
            </Button>
            ) : null}
            {readOnly ? null : (
            <Button className="panel-btn-primary panel-btn-accent panel-btn-compact agenda-add" onPress={goSchedule}>
              <Plus aria-hidden size={18} strokeWidth={2} />
              Agendar
            </Button>
            )}
          </div>
        </ShellSlot>
      )}

      {wide || narrow ? null : (
        <div className="agenda-weekstrip" role="group" aria-label="Dias da semana">
          {narrow ? (
            <Button
              className="agenda-weekstrip-arrow"
              aria-label="Semana anterior"
              onPress={() => setDate((d) => shiftCivil(d, -7))}
            >
              <ChevronLeft aria-hidden size={18} strokeWidth={2} />
            </Button>
          ) : null}
          <div className="agenda-weekstrip-days">
            {weekDays.map((day) => {
              const weekMaxCount = Math.max(1, ...weekDays.map((d) => byDay.get(d)?.length ?? 0))
              const label = formatDayLabel(day, timezone)
              const count = byDay.get(day)?.length ?? 0
              const selected = view === 'day' && day === date
              return (
                <button
                  key={day}
                  type="button"
                  className={`agenda-weekday${selected ? ' agenda-weekday--on' : ''}${day === today ? ' agenda-weekday--today' : ''}`}
                  aria-pressed={selected}
                  aria-label={`${formatLongDate(day, timezone)}${count > 0 ? `, ${count} ${count === 1 ? 'horário' : 'horários'}` : ''}`}
                  onClick={() => {
                    setDate(day)
                    if (view !== 'day') {
                      navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'dia' })
                    }
                  }}
                >
                  <span className="agenda-weekday-name">{label.weekday}</span>
                  <span className="agenda-weekday-num">{label.day}</span>
                  {/* DEC-315: uma barrinha diz quão cheio está o dia (horários do dia sobre o dia mais cheio da semana). */}
                  <span
                    className={`agenda-weekday-dot${count > 0 ? ' agenda-weekday-dot--on' : ''}`}
                    style={{ '--agenda-day-load': `${Math.round((count / weekMaxCount) * 100)}%` } as CSSProperties}
                    aria-hidden
                  />
                </button>
              )
            })}
          </div>
          {narrow ? (
            <Button
              className="agenda-weekstrip-arrow"
              aria-label="Próxima semana"
              onPress={() => setDate((d) => shiftCivil(d, 7))}
            >
              <ChevronRight aria-hidden size={18} strokeWidth={2} />
            </Button>
          ) : null}
        </div>
      )}

      {dayTeam && !wide && view === 'day' ? (
        <AgendaNeedsStrip
          timezone={timezone}
          now={now}
          professionals={professionals}
          waits={waits}
          onSetAttendance={(id, attendance) => void setAttendance(id, attendance)}
          onOpenConversation={openConversation}
          onOpen={(id) => openAppointment(id)}
        />
      ) : null}

      {soloPro ? (
        <p className="agenda-summary agenda-solo" role="status">
          <span>Só {shortName(soloPro.name)}</span>
          <button type="button" onClick={() => setSelected([])}>
            Ver todas
          </button>
        </p>
      ) : null}

      <div
        className={`panel-scroll agenda-body${narrow ? (view === 'day' ? ' agenda-body--pager' : ' agenda-body--mweek') : ''}`}
      >
        <AgendaNewIdsContext.Provider value={newIds}>
        {readOnly || narrow ? null : (
          <AgendaNoveltiesStrip
            items={novelties}
            timezone={timezone}
            collapsible={narrow}
            onOpen={(item) => {
              // Cancelado não aparece na agenda: só fica visto.
              if (item.kind === 'cancelled') {
                void markAgendaSeen(api, tenantId, { appointmentId: item.appointmentId })
                return
              }
              openAppointment(item.appointmentId)
            }}
            onSeenAll={() => void markAgendaSeen(api, tenantId, { all: true })}
          />
        )}
        <DaySwipe
          enabled={view === 'day' && !narrow}
          date={date}
          labelOf={(day) => formatShortDate(day, timezone)}
          onStep={(delta) => setDate((d) => shiftCivil(d, delta))}
        >
        {view === 'day' && narrow ? (
          <DayPager
            ref={pagerRef}
            date={date}
            onChange={setDate}
            onPeek={(day) => setPeek((cur) => (cur?.from === date && cur.day === day ? cur : { from: date, day }))}
            renderDay={(day) => {
              if (!loadedDays.has(day)) return <ListSkeleton label="Carregando agenda…" rows={4} />
              const dayEntries = entriesFor(day)
              const dayHolds = holdsFor(day)
              if (dayEntries.length === 0 && dayHolds.length === 0) {
                return (
                  <AgendaEmptyDay
                    day={day}
                    today={today}
                    now={now}
                    timezone={timezone}
                    availability={data?.availability}
                    professionalIds={selected}
                    next={nextAfter(day)}
                    onOpenDay={setDate}
                  />
                )
              }
              return dayList(dayEntries, dayHolds)
            }}
          />
        ) : view === 'day' && readOnly ? (
          <AgendaDayList
            entries={entries}
            holds={holds}
            professionals={professionals}
            timezone={timezone}
            now={now}
            onOpen={(id) => openAppointment(id)}
            onSchedule={readOnly ? undefined : goSchedule}
            onOpenHold={(h) => {
              if (readOnly || !h.conversationId) return
              navigatePanel({ kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId: h.conversationId })
            }}
            canMarkAttendance={canMarkAttendance}
            attendanceForProfessionalId={readOnly ? highlightProfessionalId : null}
            onSetAttendance={(id, attendance) => void setAttendance(id, attendance)}
            onOpenConversation={readOnly ? undefined : openConversation}
          />
        ) : dayTeam ? (
          withFoot(
          <AgendaDayTeam
            rows={lineRows}
            toneOfItem={tones === 'room' ? toneOfItem : undefined}
            items={lineItems}
            availability={data?.availability}
            pendingPix={data?.pendingPix}
            date={date}
            timezone={timezone}
            now={now}
            isToday={date === today}
            onOpen={(id) => openAppointment(id)}
            onPickRow={pickRow}
            onScheduleAt={goScheduleAt}
            highlightProfessionalId={highlightProfessionalId}
            fit={dayWide}
          />,
          'lines',
          )
        ) : view === 'day' ? (
          withFoot(
          <DayGrid
            items={(byDay.get(date) ?? []).filter(passesFilters)}
            professionals={shownPros}
            timezone={timezone}
            isToday={date === today}
            now={now}
            onOpen={(id) => openAppointment(id)}
            free={
              readOnly || selectedRooms.length > 0 || groupBy === 'room' ? [] : freeSlotsOfDay(data?.availability, date, selected, data?.pendingPix)
            }
            onScheduleAt={readOnly ? undefined : goScheduleAt}
            highlightProfessionalId={highlightProfessionalId}
            canMarkAttendance={canMarkAttendance}
            attendanceForProfessionalId={readOnly ? highlightProfessionalId : null}
            onSetAttendance={(id, attendance) => void setAttendance(id, attendance)}
            rooms={shownRooms}
            allRooms={rooms}
            mode={groupBy}
            toneOfItem={tones === 'room' ? toneOfItem : undefined}
          />,
          'column',
          )
        ) : (
          <>
            {narrow ? null : (
            <AgendaWeekSummary
              weekDays={weekDays}
              today={today}
              timezone={timezone}
              now={now}
              byDay={summaryItems}
              availability={weekAvailability}
              selected={selected}
              needs={waits.length}
            />
            )}
            <AgendaWeekGrid
              compact={narrow}
              weekDays={gridDays}
              today={today}
              timezone={timezone}
              now={now}
              byDay={weekItems}
              availability={weekAvailability}
              anchor={date}
              onAnchorChange={setDate}
              onVisibleCount={setVisibleDays}
              team={teamView}
              lineRows={lineRows}
              onPickRow={pickRow}
              onOpenProDay={(day, id) => {
                setSelected([id])
                openDayView(day)
              }}
              onOpenRoomDay={(day, id) => {
                setSelectedRooms(id ? [id] : [])
                openDayView(day)
              }}
              professionals={professionals}
              selected={selected}
              range={weekRange}
              onOpen={(id) => openAppointment(id)}
              onOpenDay={openDayView}
              toneOfItem={tones === 'room' ? toneOfItem : undefined}
              onScheduleAt={
                readOnly
                  ? undefined
                  : (day, time) =>
                      agendar
                        ? setAgendarPick({ date: day, time, nonce: Date.now() })
                        : navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'agendar', date: day, time, fromWeek: true })
              }
            />
          </>
        )}
        </DaySwipe>
        </AgendaNewIdsContext.Provider>
      </div>

      {narrow && view === 'day' && readOnly && highlightProfessionalId ? (
        <Button
          className="agenda-fab"
          onPress={() => setBlockOpen(true)}
          aria-label="Bloquear o meu horário"
        >
          Bloquear horário
        </Button>
      ) : null}
      {highlightProfessionalId ? (
        <SelfBlockSheet
          tenantId={tenantId}
          professionalId={highlightProfessionalId}
          api={api}
          generation={generation}
          date={date}
          timezone={timezone}
          isOpen={blockOpen}
          onOpenChange={setBlockOpen}
          onSaved={() => void load()}
        />
      ) : null}
      {narrow && !readOnly && sheetId ? (
        <AgendaSheet isOpen={sheetOpen} label="Marcação" onClose={closePanel}>
          <CompromissoScreen
            key={sheetId}
            tenantId={tenantId}
            appointmentId={sheetId}
            api={api}
            generation={generation}
            isOwner={isOwner}
            onClose={closePanel}
            onChanged={() => void load()}
            onSetAttendance={canMarkAttendance ? (id, attendance) => void setAttendance(id, attendance) : undefined}
            afterAttendance={sheetOpen && chargePrompt?.appointmentId === sheetId ? chargedPrompt(true) : null}
          />
        </AgendaSheet>
      ) : null}
      {chargePrompt && !sheetOpen ? chargedPrompt(false) : null}
    </div>
  )

  if (agendar) {
    // DEC-320 (4): o painel de 456 px à direita; a agenda encolhe e continua clicável.
    return (
      <div className="agenda-with-agendar" ref={agendarRoot}>
        {work}
        <aside className="agenda-agendar-panel" aria-label="Agendar horário">
          <AgendarScreen
            tenantId={tenantId}
            api={api}
            generation={generation}
            panel={{
              onClose: () =>
                navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: view === 'week' ? 'semana' : 'dia', date }),
              onSelection: setAgendarSel,
              pick: agendarPick,
              onBooked: (id) => {
                setAgendarBooked(id)
                void load()
              },
            }}
          />
        </aside>
      </div>
    )
  }

  if (!wide) return work

  // DEC-250: na semana, os três dias com mais tempo livre daqui para a frente.
  const freeDays =
    view === 'week'
      ? weekDays
          .filter((d) => d >= today && isClosedDay(weekAvailability, d, selected) !== true)
          .map((d) => ({ date: d, ms: freeMsOfDay(weekAvailability, d, selected) }))
          .filter((d) => d.ms > 0)
          .sort((a, b) => b.ms - a.ms)
          .slice(0, 3)
          .map((d) => {
            const l = formatDayLabel(d.date, timezone)
            return { date: d.date, label: d.date === today ? 'Hoje' : `${l.weekday} ${l.day}`, free: durationLabel(d.ms) }
          })
      : []

  // DEC-372 (1): no Dia, o dia ocupa a largura; o mês e os filtros vivem no cabeçalho e o
  // horário aberto fica por baixo da linha do tempo (`dayFoot`).
  if (dayWide) return <div className="agenda-wide agenda-wide--day">{work}</div>

  return (
    <div className="agenda-wide">
      <AgendaContext
        date={date}
        today={today}
        timezone={timezone}
        now={now}
        professionals={professionals}
        rooms={rooms}
        selectedPros={selected}
        selectedRooms={selectedRooms}
        countOf={countOf}
        roomCountOf={roomCountOf}
        monthMarks={monthMarks}
        onViewMonth={onViewMonth}
        holds={holds}
        waits={waits}
        onSetAttendance={(id, attendance) => void setAttendance(id, attendance)}
        onOpenConversation={openConversation}
        next={nextToday}
        api={api}
        tenantId={tenantId}
        roomTone={tones === 'room' ? (id) => roomTone(rooms, id) : undefined}
        freeDays={freeDays}
        onPickDate={setDate}
        visibleDays={view === 'week' ? weekDays : undefined}
        onTogglePro={(id) => toggle(setSelected, id)}
        onToggleRoom={(id) => toggle(setSelectedRooms, id)}
        onClearFilters={() => {
          setSelected([])
          setSelectedRooms([])
        }}
        onOpen={(id) => openAppointment(id)}
        onOpenHold={(h) =>
          navigatePanel({ kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId: h.conversationId })
        }
      />
      {work}
      {panelOpen ? (
        <DetailDrawer id="agenda-panel" ref={panelRef} label="Marcação" onClose={closePanel} returnFocus={returnFocus}>
          <CompromissoScreen
            key={openId}
            tenantId={tenantId}
            appointmentId={openId!}
            api={api}
            generation={generation}
            isOwner={isOwner}
            onClose={closePanel}
            onChanged={() => void load()}
            onSetAttendance={canMarkAttendance ? (id, attendance) => void setAttendance(id, attendance) : undefined}
          />
        </DetailDrawer>
      ) : null}
    </div>
  )
}

/** DEC-270: altura de uma marcação curta numa linha (hora, cliente, serviço e sala). */
const LINE_BLOCK_HEIGHT = 28

function DayGrid({
  items,
  professionals,
  timezone,
  isToday,
  now,
  onOpen,
  free = [],
  onScheduleAt,
  highlightProfessionalId,
  canMarkAttendance = false,
  attendanceForProfessionalId = null,
  onSetAttendance,
  rooms = [],
  allRooms = rooms,
  mode = 'professional',
  toneOfItem,
}: {
  items: AgendaAppointmentItem[]
  /** DEC-270: «Ver por · Salas» — uma coluna por sala (as salas à vista). */
  rooms?: AgendaRoom[]
  /** Todas as salas ativas, para a cor da sala não mudar com o filtro. */
  allRooms?: AgendaRoom[]
  mode?: ToneMode
  /** DEC-249: com uma só profissional ativa, a cor do cartão é a da sala. */
  toneOfItem?: (item: AgendaAppointmentItem) => number | null
  /** DEC-235 (2): livres de cada profissional a partir de agora, na coluna dela. */
  free?: FreeSlot[]
  onScheduleAt?: (startsAt: number, professionalId: string) => void
  professionals: { id: string; name: string }[]
  timezone: string
  isToday: boolean
  now: number
  onOpen: (id: string) => void
  highlightProfessionalId?: string | null
  /** DEC-205: owner/atendente no grid largo; profissional só na própria coluna. */
  canMarkAttendance?: boolean
  attendanceForProfessionalId?: string | null
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show' | null) => void
}) {
  const { startHour, endHour } = visibleHours([...items, ...free.map((f) => ({ id: f.key, startsAt: f.startsAt, endsAt: f.endsAt }))], timezone)
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)
  // DEC-270: a hora cresce até a marcação mais curta ter uma linha inteira (28 px).
  const hourHeight = hourWidthFor(items, HOUR_HEIGHT, LINE_BLOCK_HEIGHT, 128)
  const nowRaw = isToday ? nowOffset(now, timezone, startHour, endHour) : null
  const nowTop = nowRaw == null ? null : (nowRaw / HOUR_HEIGHT) * hourHeight

  // DEC-165 (tela 16): uma coluna por profissional, cada uma com a sua cor; dentro da
  // coluna, sobreposições continuam lado a lado. Quem aparece no dia sem estar na lista
  // (ex.: profissional inativada) ganha coluna própria no fim.
  // DEC-249: com uma só profissional, as colunas passam a ser as salas (a sala é partilhada,
  // DEC-075 / DEC-082); quem não tem sala vai para «Sem sala», no fim.
  const byRoom = mode === 'room'
  const NO_ROOM = '__sem-sala'
  const columns: { id: string; name: string }[] = byRoom ? [...rooms] : [...professionals]
  for (const it of items) {
    const id = byRoom ? (it.roomResourceId ?? NO_ROOM) : it.professionalId
    if (!columns.some((c) => c.id === id)) {
      columns.push({
        id,
        name: byRoom ? (it.roomResourceId ? (it.roomResourceName ?? 'Sala') : 'Sem sala') : it.professionalName,
      })
    }
  }
  const nCols = Math.max(1, columns.length)
  const colOf = (it: AgendaAppointmentItem) => (byRoom ? (it.roomResourceId ?? NO_ROOM) : it.professionalId)
  const toneOf = (id: string): number | null => {
    if (byRoom) return roomTone(allRooms, id)
    const i = professionals.findIndex((p) => p.id === id)
    return (i < 0 ? columns.findIndex((c) => c.id === id) : i) % 4
  }
  const placed = columns.flatMap((col, ci) =>
    layoutDay(
      items.filter((it) => colOf(it) === col.id),
      timezone,
      startHour,
      hourHeight,
      LINE_BLOCK_HEIGHT,
    ).map((p) => ({ ...p, col: ci })),
  )
  const freePlaced = free.flatMap((f) => {
    // Por sala, o livre é da profissional e atravessa todas as colunas.
    const col = byRoom ? 0 : columns.findIndex((c) => c.id === f.professionalId)
    const span = byRoom ? nCols : 1
    if (col < 0) return []
    const a = minutesOfDay(f.startsAt, timezone)
    let b = minutesOfDay(f.endsAt, timezone)
    if (b <= a) b = 24 * 60
    const top = ((a - startHour * 60) / 60) * hourHeight
    const height = ((b - a) / 60) * hourHeight
    return [{ slot: f, col, span, top, height }]
  })
  const showAttendanceFor = (item: AgendaAppointmentItem) =>
    canMarkAttendance
    && !!onSetAttendance
    && item.status === 'confirmed'
    && (attendanceForProfessionalId == null
      || item.professionalId === attendanceForProfessionalId)

  // DEC-249: cabeçalhos e grade na mesma superfície, com linha entre colunas.
  return (
    <div className="agenda-grid-frame">
    {nCols > 1 ? (
      <div
        className="agenda-grid-heads"
        style={{ gridTemplateColumns: `repeat(${nCols}, minmax(0, 1fr))` }}
        aria-hidden
      >
        {columns.map((c) => (
          <span
            key={c.id}
            className={`agenda-grid-head ${toneClass(toneOf(c.id))}${c.id === highlightProfessionalId ? ' is-self' : ''}`}
          >
            {byRoom ? (
              <span className="agenda-grid-head-dot" />
            ) : (
            <span className={`agenda-mini agenda-tone-${toneOf(c.id)}`}>
              {c.name
                .split(/\s+/)
                .filter((w) => !/^(dra?\.?|dr\.?)$/i.test(w))
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase() ?? '')
                .join('')}
            </span>
            )}
            {c.name}
            {byRoom ? (
              <span className="agenda-grid-head-count">{items.filter((it) => colOf(it) === c.id).length || '—'}</span>
            ) : null}
          </span>
        ))}
      </div>
    ) : null}
    <div
      className="agenda-grid"
      style={{ height: hours.length * hourHeight }}
      role="list"
      aria-label="Horários do dia"
    >
      {hours.map((h, i) => (
        <div key={h} className="agenda-hour" style={{ top: i * hourHeight }} aria-hidden>
          <span className="agenda-hour-label">{h}:00</span>
        </div>
      ))}
      {Array.from({ length: nCols }, (_, i) => (
        <div
          key={`col-${i}`}
          className="agenda-grid-coldiv"
          style={{ left: `calc(var(--agenda-gutter) + (100% - var(--agenda-gutter)) * ${i / nCols})` }}
          aria-hidden
        />
      ))}
      {nowTop != null ? (
        <div className="agenda-now" style={{ top: nowTop }} aria-hidden>
          <span className="agenda-now-dot" />
        </div>
      ) : null}
      {freePlaced.map(({ slot, col, span: cols, top, height }) => {
        const span = `${formatSlotTime(slot.startsAt, timezone)}–${formatSlotTime(slot.endsAt, timezone)}`
        const dur = durationLabel(slot.endsAt - slot.startsAt)
        const pix =
          slot.pendingPixAt != null ? `Pix pendente às ${formatSlotTime(slot.pendingPixAt, timezone)}` : null
        const style = {
          top: top + 1,
          height: height - 2,
          left: `calc(var(--agenda-gutter) + (100% - var(--agenda-gutter)) * ${col / nCols} + 2px)`,
          width: `calc((100% - var(--agenda-gutter)) * ${cols / nCols} - 6px)`,
        }
        const cls = `agenda-grid-free${height < 32 ? ' agenda-grid-free--short' : ''}`
        return onScheduleAt ? (
          <button
            key={slot.key}
            type="button"
            role="listitem"
            className={cls}
            style={style}
            aria-label={`Livre ${span}, ${dur}, ${slot.professionalName}${pix ? `, ${pix}` : ''}. Marcar nesse horário`}
            onClick={() => onScheduleAt(slot.startsAt, slot.professionalId)}
          >
            <span className="agenda-grid-free-label">
              Livre {span} · {dur}
              {pix ? <span className="agenda-free-pix">{pix}</span> : null}
            </span>
            <strong>+ Marcar</strong>
          </button>
        ) : null
      })}
      {placed.map(({ item, top, height, lane, lanes, col }) => {
        if (isAgendarGhost(item)) {
          return (
            <div
              key={item.id}
              role="listitem"
              className="agenda-ghost"
              style={{
                top,
                height,
                left: `calc(var(--agenda-gutter) + (100% - var(--agenda-gutter)) * ${(col + lane / lanes) / nCols})`,
                width: `calc((100% - var(--agenda-gutter)) * ${1 / lanes / nCols} - 4px)`,
              }}
              aria-label={`Horário escolhido, ainda não marcado: ${formatSlotTime(item.startsAt, timezone)}, ${item.serviceName}, com ${item.professionalName}`}
            >
              <strong>
                {formatSlotTime(item.startsAt, timezone)} {item.contactLabel}
              </strong>
              <span>{item.serviceName}</span>
            </div>
          )
        }
        const attendanceLabel =
          item.attendance === 'arrived'
            ? arrivedLabel(item)
            : item.attendance === 'no_show'
              ? 'Não veio'
              : null
        const mark = showAttendanceFor(item) && (attendancePending(item, now) || attendanceMarked(item))
        const presence =
          item.status === 'confirmed' && item.attendance == null
            ? presenceMark(item.presence, { startsAt: item.startsAt, timezone, now })
            : null
        return (
          <div
            key={item.id}
            role="listitem"
            data-appointment-id={item.id}
            className={`agenda-block-wrap${mark ? ` agenda-block-wrap--attendance agenda-block-wrap--att-${attendanceMarked(item) ? 'done' : 'pending'}${height < 60 ? ' agenda-block-wrap--short' : ''}` : ''}`}
            style={{
              top,
              height,
              left: `calc(var(--agenda-gutter) + (100% - var(--agenda-gutter)) * ${(col + lane / lanes) / nCols})`,
              width: `calc((100% - var(--agenda-gutter)) * ${1 / lanes / nCols} - 4px)`,
            }}
          >
            <button
              type="button"
              className={`agenda-block ${toneClass(toneOfItem && !byRoom ? toneOfItem(item) : toneOf(colOf(item)))}${height < 48 ? ' agenda-block--line' : ''}${item.endsAt <= now ? ' agenda-block--past' : ''}`}
              onClick={() => onOpen(item.id)}
            >
              {/* O bloco começa pelo cliente; serviço e sala na linha de baixo. */}
              <span className="agenda-block-title">
                {formatSlotTime(item.startsAt, timezone)} {item.contactLabel ?? 'Sem nome'}
                <NewPill id={item.id} />
                {attendanceLabel && !mark ? (
                  <span className="agenda-attendance-badge"> · {attendanceLabel}</span>
                ) : null}
                {presence ? <PresenceDot mark={presence} /> : null}
              </span>
              <span className="agenda-block-time">
                {item.serviceName}
                {item.roomResourceName && !byRoom ? ` · ${item.roomResourceName}` : ''}
                <span className="panel-sr-only">
                  {byRoom && item.roomResourceName ? ` · ${item.roomResourceName}` : ''}
                  {' '}
                  até {formatSlotTime(item.endsAt, timezone)} · {item.professionalName}
                </span>
              </span>
            </button>
            {mark && onSetAttendance ? (
              <AttendanceBar item={item} now={now} onSet={onSetAttendance} variant="grid" />
            ) : null}
          </div>
        )
      })}
    </div>
    </div>
  )
}
