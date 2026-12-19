import { variantKindWord } from '../../../../ai/types'
import { variantOptionsLabel, variantKindInSentence } from '../../../../clinic/catalog/variant-kind'
import { CalendarDays, Check, CheckCheck, Clock, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  Heading,
  Input,
  Label,
  Modal,
  ModalOverlay,
  TextArea,
  TextField,
} from 'react-aria-components'
import {
  PanelApiError,
  type AgendaPendingPix,
  type AvailabilityResponse,
  type AvailabilitySlot,
  type ClinicConfigSnapshot,
  type ContactProfile,
  type InboxDirectoryContact,
  type MessagingWindow,
  type PanelApi,
  type PixSnapshot,
} from '../../api'
import { navigatePanel } from '../../routes'
import { useContentEntry, useStepEntry, type StepRank } from '../../../ui/stepMotion'
import { contactLabel, maskPhone } from '../inbox/format'
import { civilParts, formatCivilShortDate, formatDateTime, formatShortDate } from '../../format/dates'
import {
  AnswerChips,
  ClientChip,
  ClienteStep,
  DoneLine,
  EarliestFree,
  ROW_LABEL,
  ServiceStep,
  StepTop,
  type AnswerChip,
  type FichaRowView,
  type ServiceRow,
} from './AgendarSteps'
import type { AgendarPick, AgendarSelection } from './agendarGhost'
import { PanelSelect, type PanelSelectOption } from '../../ui/PanelSelect'
import { priceVisit } from '../../../../clinic/catalog/combo'
import { ReservarBlocoSheet } from '../holds/ReservarBlocoSheet'
import { InboxRealtimeProvider, isScheduleEvent, useInboxRealtime } from '../../realtime/InboxRealtime'
import { ListSkeleton } from '../../states/ListSkeleton'
import { ErrorState } from '../../states/StatusScreens'
import { friendlyError } from '../../copy/errors'
import { useVisiblePolling } from '../../ui/useVisiblePolling'
import {
  changeReasonLabel,
  civilDateInZone,
  formatDayLabel,
  formatSlotTime,
  reasonLabel,
  upcomingCivilDates,
} from './format'
import {
  CALENDAR_HORIZON_DAYS,
  EARLIEST_FREE_HORIZON_DAYS,
  FICHA_ROWS,
  WAIVE_REASONS,
  autoDay,
  defaultConfirmationMessage,
  emptyDayReason,
  emptyDayText,
  minuteOfDayInZone,
  reviewNotice,
  whenLabel,
  defaultNotify,
  formatBrl,
  formatDeadline,
  nearestAlternatives,
  seatsLabel,
  originRoute,
  slotKey,
  splitByPeriod,
  visibleDays,
  fichaRowOf,
  findEarliestFree,
  nextStep,
  rowDone,
  rowEnabled,
  searchServices,
  servicesDoneBefore,
  shortProName,
  timeOptions,
  type AgendarProgress,
  type AgendarStep,
  type FichaRow,
  type ScheduleContext,
} from './agendarModel'
import { pendingPixIn } from './freeSlots'
import './agendar.css'
import { InlineLoading } from '../../states/InlineLoading'
import { useChannelName } from '../../tenant/TenantContext'
import { midSentence } from '../../../ui/midSentence'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  /**
   * DEC-074: no desktop o Agendar abre como painel ao lado da conversa. O contexto vem da
   * conversa aberta (não da URL) e fechar/«Voltar à conversa» só fecha o painel.
   */
  embedded?: {
    conversationId: string
    contactId?: string
    onClose: () => void
    /** DEC-162: folha no celular — última mensagem do cliente sob o cabeçalho. */
    quote?: string | null
    /** DEC-231 (2): «Remarcar por ela» — abre em modo remarcar este compromisso. */
    rescheduleAppointmentId?: string
    /** DEC-345 (C): o que já foi escolhido, para a barra do Agendar recolhido (null: nada). */
    onDraftChange?: (draft: AgendarDraft | null) => void
  }
  /**
   * DEC-320 (4)–(6): no desktop (a partir de 1024 px) o Agendar abre num painel ao lado da
   * agenda, em acordeão. A agenda mostra o horário escolhido tracejado e um livre tocado nela
   * preenche «Quando».
   */
  panel?: {
    onClose: () => void
    onSelection: (selection: AgendarSelection | null) => void
    pick: AgendarPick | null
    /**
     * DEC-372 (2): a marcação foi feita; a agenda troca o tracejado pelo bloco da marcação e
     * destaca-o uma vez.
     */
    onBooked?: (appointmentId: string) => void
  }
}

/** DEC-345 (C): resumo do Agendar recolhido na conversa (celular). */
export type AgendarDraft = { service: string; when: string | null; who: string | null }

type Service = ClinicConfigSnapshot['services'][number]

const ANY = 'any'
/** Motivos que a remarcação oferece; o texto vem de `changeReasonLabel`. */
const RESCHEDULE_REASONS = ['contato_remarcou', 'clinica_cancelou', 'contato_desistiu', 'outro'] as const
const DEFAULT_DEADLINE_SECONDS = 2 * 60 * 60

function readScheduleContext(): ScheduleContext {
  const q = new URLSearchParams(window.location.search)
  return {
    conversationId: q.get('conversationId') || undefined,
    contactId: q.get('contactId') || undefined,
    opportunityId: q.get('opportunityId') || undefined,
    /** Alerta pago sem horário — confirma com sinal já pago (#40). */
    alertId: q.get('alertId') || undefined,
    date: /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') ?? '') ? q.get('date')! : undefined,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(q.get('time') ?? '') ? q.get('time')! : undefined,
    professionalId: q.get('professionalId') || undefined,
    rescheduleAppointmentId: q.get('rescheduleAppointmentId') || undefined,
    fromWeek: q.get('from') === 'semana' || undefined,
  }
}

function signalAmountCents(svc: Service, priceCents: number | null = svc.priceCents): number | null {
  if (!svc.requiresSignal) return null
  if (svc.signalKind === 'fixed' && svc.signalFixedCents != null) return svc.signalFixedCents
  if (svc.signalKind === 'percent' && svc.signalPercent != null && priceCents != null) {
    return Math.trunc((priceCents * svc.signalPercent) / 100)
  }
  return null
}

function variantTitle(svc: Service | undefined, count = 2) {
  return variantKindWord(svc?.variantKind, svc?.variantKindPlural, count)
}

/** Gênero só quando a variante é de uma linha; unissex não tem rótulo. */
function genderLabel(audience: string | undefined): string | null {
  if (audience === 'feminino') return 'Feminino'
  if (audience === 'masculino') return 'Masculino'
  return null
}

type Line = 'feminino' | 'masculino'

/** «Para quem» só existe quando o serviço tem variantes femininas e masculinas em uso (DEC-079). */
function needsLine(svc: Service | undefined): boolean {
  const zones = activeZonesOf(svc)
  return zones.some((z) => z.audience === 'feminino') && zones.some((z) => z.audience === 'masculino')
}

/** Linha implícita nas variantes escolhidas (para a revisão e a remarcação). */
function lineOf(zones: Array<{ audience?: string }>): Line | null {
  if (zones.some((z) => z.audience === 'feminino')) return 'feminino'
  if (zones.some((z) => z.audience === 'masculino')) return 'masculino'
  return null
}

function activeZonesOf(svc: Service | undefined) {
  return (svc?.zones ?? []).filter((z) => z.active).slice().sort((a, b) => a.sortOrder - b.sortOrder)
}

function chosenZones(svc: Service | undefined, ids: string[]) {
  const active = activeZonesOf(svc)
  return active.filter((z) => ids.includes(z.id))
}

/** Zonas visíveis na linha actual (ou todas se «Para quem» não se aplica). */
function visibleZonesOf(svc: Service | undefined, line: Line | null) {
  return activeZonesOf(svc).filter(
    (z) => !needsLine(svc) || line == null || z.audience === 'ambos' || z.audience === line,
  )
}

/**
 * Combos activos cujas zonas estão todas visíveis nesta linha (atalho opção C).
 * O preço continua DEC-080: só aplica se a selecção cobrir o pacote e for mais barato.
 */
function activeCombosForLine(svc: Service | undefined, line: Line | null) {
  const allowed = new Set(visibleZonesOf(svc, line).map((z) => z.id))
  return (svc?.combos ?? [])
    .filter((c) => c.active && c.zoneIds.length >= 2 && c.zoneIds.every((id) => allowed.has(id)))
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
}

/** Marca ou desmarca o conjunto de zonas do combo (mesmo modelo que a página do cliente). */
function toggleComboZoneIds(prev: string[], comboZoneIds: readonly string[]): string[] {
  const allOn = comboZoneIds.every((id) => prev.includes(id))
  if (allOn) return prev.filter((id) => !comboZoneIds.includes(id))
  return [...new Set([...prev, ...comboZoneIds])]
}

function visitQuote(svc: Service | undefined, ids: string[]) {
  const active = activeZonesOf(svc)
  if (active.length === 0) {
    return {
      zoned: false,
      zones: [],
      minutes: svc?.durationMinutes ?? null,
      priceCents: svc?.priceCents ?? null,
      listPriceCents: null,
      combo: null,
    }
  }
  const zones = chosenZones(svc, ids)
  const price = priceVisit(
    zones,
    svc?.combos ?? [],
  )
  return {
    zoned: true,
    zones,
    minutes: zones.reduce((sum, z) => sum + z.durationMinutes, 0) || null,
    priceCents: price.priceCents,
    listPriceCents: price.listPriceCents,
    combo: price.applied,
  }
}

function isConflictError(err: unknown): boolean {
  if (err instanceof PanelApiError) {
    const code = String(err.code)
    return err.status === 409 || code === 'appointment_conflict' || code === 'slot_occupied'
  }
  return false
}

type Contact = { name: string | null; phone: string; id?: string; photoId?: string | null }

type NoticeStatus = 'sent' | 'failed' | 'off' | 'unavailable' | 'proposed' | 'proposal_handoff'

type Success = {
  kind: 'confirmed' | 'waived' | 'paid' | 'signal' | 'proposed' | 'rescheduled'
  appointmentId?: string
  proposalId?: string
  serviceLabel: string
  professionalName: string
  whenLabel: string
  notice: NoticeStatus
  noticeDetail?: string
}


/**
 * TEL-05 / M-04 — Agendar horário pelo painel.
 * DEC-320 (Paulo, 14/12/2026): uma pergunta por tela. No celular, a ficha com quatro linhas
 * (Cliente, Serviço, Quando, Revisar); cada linha abre a sua tela e volta preenchida. No
 * desktop (a partir de 1024 px, `panel`), a mesma ficha em acordeão num painel ao lado da agenda.
 * Confirmação atómica (#35/#36), sinal Pix (#38/#40, DEC-047/049), aviso REQ-033;
 * conflitos continuam decididos no servidor.
 */
export function AgendarScreen(props: Props) {
  // DEC-057 (Confirmado, card t1868s7504): WebSocket invalida a grade; polling fica de reserva.
  // No painel ao lado da agenda a ligação já é a da agenda (um só WebSocket por tela).
  if (props.panel) return <AgendarScreenInner {...props} />
  return (
    <InboxRealtimeProvider
      tenantId={props.tenantId}
      api={props.api}
      generation={props.generation}
      acceptEvent={isScheduleEvent}
    >
      <AgendarScreenInner {...props} />
    </InboxRealtimeProvider>
  )
}

type Screen = AgendarStep

/**
 * DEC-324: profundidade de cada tela do Agendar no celular. Pela DEC-352 não há ficha de
 * entrada: o fluxo abre na primeira pergunta e a ficha preenchida é o «Revisar».
 */
const STEPS_RANK: StepRank = { cliente: 1, servico: 2, zonas: 3, quando: 4, revisar: 5 }
/** DEC-324: no desktop, a ordem das linhas da ficha em acordeão. */
const ACCORDION_RANK: StepRank = { cliente: 0, servico: 1, quando: 2, revisar: 3 }

function AgendarScreenInner({ tenantId, api, generation, embedded, panel }: Props) {
  const ctx = useMemo<ScheduleContext>(
    () =>
      embedded
        ? {
            conversationId: embedded.conversationId,
            contactId: embedded.contactId,
            rescheduleAppointmentId: embedded.rescheduleAppointmentId,
          }
        : readScheduleContext(),
    [embedded?.conversationId, embedded?.contactId, embedded?.rescheduleAppointmentId],
  )
  const accordion = Boolean(panel)
  const fo = useMemo(() => ({ generation, expectGeneration: () => generation }), [generation])
  const [config, setConfig] = useState<ClinicConfigSnapshot | null>(null)
  const [pix, setPix] = useState<PixSnapshot | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  /**
   * DEC-203: só o Agendar da Agenda, sem conversa e sem contactId, pede o cliente.
   * DEC-320 (1): vindo da conversa a cliente vem preenchida, com «Alterar».
   */
  const needsClientPick = !ctx.conversationId && !ctx.contactId
  const [pickedClient, setPickedClient] = useState<InboxDirectoryContact | null>(null)
  /**
   * Trocar a cliente vinda da conversa desliga a conversa: o link e o aviso iriam para
   * outra pessoa. A marcação passa a ser da cliente escolhida, como na Agenda (DEC-203).
   */
  const bookingCtx = useMemo<ScheduleContext>(
    () =>
      pickedClient
        ? { ...ctx, conversationId: undefined, opportunityId: undefined, contactId: pickedClient.id }
        : ctx,
    [ctx, pickedClient],
  )
  /** DEC-180 — isenção durável no Contato (salta o sinal). */
  const [contactSignalWaived, setContactSignalWaived] = useState(false)
  const [window24, setWindow24] = useState<MessagingWindow | null>(null)
  /** «Já fez antes» (DEC-320 (2)): o histórico da ficha do contato (DEC-281), se houver. */
  const [procedures, setProcedures] = useState<ContactProfile['procedures'] | null>(null)
  /** «Por período» = reserva por bloco (antigo «Reservar bloco»); só com conversa. */
  const [periodOpen, setPeriodOpen] = useState(false)
  const [serviceId, setServiceId] = useState('')
  const [zoneIds, setZoneIds] = useState<string[]>([])
  const [line, setLine] = useState<Line | null>(null)
  /**
   * DEC-281 (iii): o sexo da ficha do contato (escolha da equipe ou sugerido pelas marcações).
   * Só pré-escolhe «Para quem»; a equipe troca com um toque.
   */
  const [contactSex, setContactSex] = useState<Line | null>(null)
  /** A linha à vista veio da ficha e ninguém a tocou: pode seguir o contato se ele mudar. */
  const lineFromProfile = useRef(false)
  const [lineUndo, setLineUndo] = useState<{ line: Line; zoneIds: string[]; dropped: string[] } | null>(null)
  /** DEC-320 (1): a profissional é filtro dentro de «Quando» (padrão Qualquer). */
  const [professionalId, setProfessionalId] = useState<string>(ctx.professionalId ?? ANY)
  const [date, setDate] = useState('')
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null)
  const [selected, setSelected] = useState<AvailabilitySlot | null>(null)
  const [conflict, setConflict] = useState<{ message: string; lostStartsAt: number | null } | null>(null)
  const [earliest, setEarliest] = useState<{ date: string; slot: AvailabilitySlot } | null | 'none' | 'searching'>(null)
  const [loadingConfig, setLoadingConfig] = useState(true)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [success, setSuccess] = useState<Success | null>(null)
  const [reschedule, setReschedule] = useState<{ id: string; version: number } | null>(null)
  /** Tela à vista (celular) ou passo aberto (acordeão do desktop). */
  const [screen, setScreen] = useState<Screen>(() => (needsClientPick ? 'cliente' : 'servico'))
  /** DEC-236: Pix pendentes do dia escolhido (só aviso; nada fica reservado). */
  const [pendingPix, setPendingPix] = useState<AgendaPendingPix[]>([])
  /** Horário (slotKey) em que a equipe já tocou «Marcar mesmo assim». */
  const [pixAck, setPixAck] = useState<string | null>(null)
  const conflictRef = useRef<HTMLDivElement | null>(null)
  /**
   * Pedido de marcação desta tela em curso. Enquanto dura, a grade não se recarrega:
   * o horário que a própria tela está a ocupar sairia dos livres e seria lido como
   * «acabou de ficar indisponível», fechando a revisão antes do aviso ao contato.
   * Um conflito verdadeiro chega como erro do pedido (`onConflict`).
   */
  const submittingRef = useRef(false)
  /** Hora (e profissional) de um livre escolhido na Agenda, a pré-escolher quando os horários chegarem. */
  /**
   * Horário a pré-escolher quando a grade chegar. `date` e `filter` dizem a que pedido ele
   * pertence: uma resposta atrasada de outro dia ou de outro filtro não o consome.
   */
  const prefill = useRef<{ time: string; professionalId?: string; date?: string; filter?: string } | null>(
    ctx.time ? { time: ctx.time, professionalId: ctx.professionalId } : null,
  )
  /**
   * DEC-372 (2): a equipe já escolheu o dia (tocou num dia, no mês, num horário, num livre da
   * agenda) ou ele veio com hora marcada (Agenda, remarcar). Até lá o dia segue o primeiro
   * com vagas.
   */
  const dayTouched = useRef(Boolean(ctx.time || ctx.rescheduleAppointmentId))
  /** Depois de marcar, a grade não se recarrega: o horário ocupado não é um conflito. */
  const doneRef = useRef(false)

  const timezone = config?.settings.timezone ?? 'America/Sao_Paulo'
  const allDays = useMemo(
    () => upcomingCivilDates(timezone, Date.now(), CALENDAR_HORIZON_DAYS),
    [timezone],
  )

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoadingConfig(true)
      setError(null)
      try {
        const [snap, pixSnap] = await Promise.all([
          api.getClinicConfig(tenantId, fo),
          api.getPix(tenantId, fo).catch(() => null),
        ])
        if (cancelled) return
        setConfig(snap)
        setPix(pixSnap)
        setDate((prev) => prev || ctx.date || upcomingCivilDates(snap.settings.timezone, Date.now(), 1)[0]!)
      } catch (err) {
        if (cancelled) return
        if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
        setError(friendlyError(err, 'Não conseguimos carregar. Tente de novo.'))
      } finally {
        if (!cancelled) setLoadingConfig(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [api, tenantId, fo])

  useEffect(() => {
    const id = ctx.rescheduleAppointmentId
    if (!id || !config) return
    let cancelled = false
    void api
      .getAppointment(tenantId, id, fo)
      .then((apt) => {
        if (cancelled || apt.status !== 'confirmed') return
        setReschedule({ id: apt.id, version: apt.version })
        setServiceId(apt.serviceId)
        setProfessionalId(apt.professionalId)
        const ids = (apt.zones ?? []).map((z) => z.zoneId).filter((z): z is string => Boolean(z))
        if (ids.length > 0) setZoneIds(ids)
        const svcAtLoad = config.services.find((sv) => sv.id === apt.serviceId)
        setLine(lineOf(activeZonesOf(svcAtLoad).filter((z) => ids.includes(z.id))))
        setDate(civilDateInZone(apt.startsAt, config.settings.timezone))
        // Remarcar: cliente e serviço já respondidos; a pergunta é o novo «Quando».
        setScreen('quando')
      })
      .catch(() => {
        /* o formulário continua utilizável se o compromisso não carregar */
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, fo, config, ctx.rescheduleAppointmentId])

  /** «Já fez antes»: o histórico vem na ficha do contato (DEC-281); sem ele, a secção não aparece. */
  const loadProcedures = useCallback(
    async (contactId: string) => {
      try {
        const det = await api.getInboxContact(tenantId, contactId, fo)
        setProcedures(det?.profile?.procedures ?? null)
        setContactSex(det?.profile?.sex?.value ?? null)
        return det
      } catch {
        setProcedures(null)
        setContactSex(null)
        return null
      }
    },
    [api, tenantId, fo],
  )

  // Contato real (substitui «Contato sintético»).
  useEffect(() => {
    let cancelled = false
    async function loadContact() {
      try {
        if (ctx.conversationId) {
          const conv = await api.getInboxConversation(tenantId, ctx.conversationId, { messageLimit: 1 }, fo)
          if (cancelled) return
          setContact({ name: conv.contact.displayName, phone: maskPhone(conv.contact.waId), id: conv.contact.id, photoId: conv.contact.photoId })
          setContactSignalWaived(conv.contact.signalWaived === true)
          setWindow24(conv.messagingWindow)
          const id = ctx.contactId ?? conv.contact.id
          if (id) void loadProcedures(id)
        } else if (ctx.contactId) {
          const det = await loadProcedures(ctx.contactId)
          if (cancelled || !det) return
          setContact({ name: det.contact.displayName, phone: maskPhone(det.contact.waId), id: det.contact.id, photoId: det.contact.photoId })
          setContactSignalWaived(det.contact.signalWaived === true)
        }
      } catch {
        // Sem contato legível: a ficha mostra só «Para quem é o horário?».
      }
    }
    void loadContact()
    return () => {
      cancelled = true
    }
  }, [api, tenantId, fo, ctx.conversationId, ctx.contactId, loadProcedures])

  const reloadSlots = useCallback(async () => {
    if (!serviceId || !date) return
    if (submittingRef.current || doneRef.current) return
    const svc = config?.services.find((s) => s.id === serviceId)
    const visit = visitQuote(svc, zoneIds)
    if (visit.zoned && visit.zones.length === 0) {
      setAvailability(null)
      setSelected(null)
      return
    }
    setLoadingSlots(true)
    try {
      const res = await api.queryAvailability(
        tenantId,
        {
          serviceId,
          date,
          professionalId: professionalId === ANY ? undefined : professionalId,
          ...(visit.zoned && visit.minutes ? { durationMinutes: visit.minutes } : {}),
        },
        fo,
      )
      setAvailability(res)
      // O horário pedido (Agenda ou livre tocado ao lado) é lido fora do atualizador do estado:
      // no modo estrito o React chama o atualizador duas vezes e a segunda já não o veria.
      const want = prefill.current
      const forThisRequest =
        want != null && (want.date == null || want.date === date) && (want.filter == null || want.filter === professionalId)
      if (want && forThisRequest) {
        // Pré-seleciona se este serviço o oferece.
        const hit = res.slots.find(
          (s) =>
            formatSlotTime(s.startsAt, timezone) === want.time
            && (!want.professionalId || s.professionalId === want.professionalId),
        )
        prefill.current = null
        setSelected(hit ?? null)
        return
      }
      setSelected((prev) => {
        if (!prev) return null
        const still = res.slots.find((s) => slotKey(s) === slotKey(prev))
        if (!still) {
          setConflict({
            message: 'Esse horário acabou de ficar indisponível. Nada foi reservado.',
            lostStartsAt: prev.startsAt,
          })
          return null
        }
        return still
      })
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, 'Não conseguimos ver os horários livres agora.'))
      setAvailability(null)
    } finally {
      setLoadingSlots(false)
    }
  }, [api, tenantId, fo, serviceId, date, professionalId, config, zoneIds, timezone])

  useEffect(() => {
    void reloadSlots()
  }, [reloadSlots])

  // DEC-236: cobranças Pix por pagar com horário no dia, para avisar antes de marcar por cima.
  const reloadPendingPix = useCallback(async () => {
    if (!date) return
    try {
      const res = await api.queryAgenda(tenantId, { date, view: 'day' }, fo)
      setPendingPix(res.pendingPix ?? [])
    } catch {
      // Só um aviso: sem a lista, o Agendar segue como antes (o servidor continua a decidir).
      setPendingPix([])
    }
  }, [api, tenantId, fo, date])

  useEffect(() => {
    void reloadPendingPix()
  }, [reloadPendingPix])

  // DEC-236: o aviso nasce junto ao horário; traz o aviso à vista quando aparece.
  const pixWarnRef = useRef<HTMLDivElement | null>(null)
  const pixWarnKey = useRef<string | null>(null)
  useEffect(() => {
    const key = pixWarnRef.current?.dataset.slot ?? null
    if (key === pixWarnKey.current) return
    pixWarnKey.current = key
    if (!key) return
    pixWarnRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  })

  // DEC-057: evento appointment.*/schedule_hold.* ou (re)ligação → recarrega a grade.
  useInboxRealtime(() => {
    void reloadSlots()
    void reloadPendingPix()
  })

  // Polling de reserva (DEC-057) caso o WebSocket caia.
  useVisiblePolling(() => void reloadSlots(), 15_000)

  useEffect(() => {
    if (conflict) conflictRef.current?.focus()
  }, [conflict])

  const service = config?.services.find((s) => s.id === serviceId)
  const visit = visitQuote(service, zoneIds)
  const zonesReady = visit.zones.length > 0 && (!needsLine(service) || line != null)
  const slotsReady = Boolean(service) && (!visit.zoned || zonesReady)

  /**
   * DEC-281 (iii): «Para quem» abre no sexo da ficha do contato, como na página da cliente.
   * Um só lugar decide a linha inicial, venha o contato antes ou depois do serviço, da conversa,
   * do link com contactId ou da escolha do cliente. Nunca sobrepõe a escolha da equipe nem as
   * variantes já escolhidas (remarcar traz as do horário).
   */
  const lineServiceNeeds = needsLine(service)
  useEffect(() => {
    if (!lineServiceNeeds || zoneIds.length > 0) return
    if (line != null && !lineFromProfile.current) return
    if (line === contactSex) return
    setLine(contactSex)
    lineFromProfile.current = contactSex != null
  }, [contactSex, serviceId, lineServiceNeeds])

  // DEC-320 (3): «Mais cedo livre» — a mesma escolha, de hoje até 14 dias, no cliente.
  useEffect(() => {
    setEarliest(null)
    if (!slotsReady || !serviceId || allDays.length === 0) return
    let cancelled = false
    setEarliest('searching')
    const minutes = visit.zoned ? visit.minutes : null
    void findEarliestFree(
      allDays,
      async (d) =>
        (
          await api.queryAvailability(
            tenantId,
            {
              serviceId,
              date: d,
              professionalId: professionalId === ANY ? undefined : professionalId,
              ...(minutes ? { durationMinutes: minutes } : {}),
            },
            fo,
          )
        ).slots,
      () => cancelled,
    ).then((hit) => {
      if (!cancelled) setEarliest(hit ?? 'none')
    })
    return () => {
      cancelled = true
    }
    // As zonas entram pela duração somada (`visit.minutes`), não pela lista.
  }, [slotsReady, serviceId, visit.minutes, professionalId, allDays, api, tenantId, fo])

  // DEC-372 (2): o primeiro dia com vagas vem escolhido; um dia sem vagas não fica escolhido calado.
  useEffect(() => {
    const next = autoDay({ touched: dayTouched.current, current: date, earliest })
    if (next !== date) {
      setSelected(null)
      setDate(next)
    }
  }, [earliest, date])

  const packageCombos = activeCombosForLine(service, line)
  const amountCents = service ? signalAmountCents(service, visit.zoned ? visit.priceCents : service.priceCents) : null
  const percentBlocked = Boolean(
    visit.zoned &&
      visit.zones.length > 0 &&
      visit.priceCents == null &&
      service?.requiresSignal &&
      service.signalKind === 'percent',
  )
  const paidSignalMode = Boolean(ctx.alertId)
  const globalSignalOn = pix?.signalSettings.enabled !== false
  const requiresSignal =
    !paidSignalMode
    && !contactSignalWaived
    && globalSignalOn
    && Boolean(service?.requiresSignal && amountCents != null)
  // Sem serviço ainda: todas as activas. Com serviço: só as ligadas (lista vazia = ninguém).
  const professionals =
    config?.resources.filter(
      (r) =>
        r.kind === 'professional'
        && r.active
        && (!service || service.professionalIds.includes(r.id)),
    ) ?? []

  const hasClient = needsClientPick ? pickedClient != null : true
  /** Cliente presa ao pedido: remarcar o mesmo compromisso ou confirmar um sinal já pago. */
  const clientLocked = paidSignalMode || Boolean(ctx.rescheduleAppointmentId)
  const progress: AgendarProgress = {
    hasClient,
    hasService: Boolean(service),
    zoned: visit.zoned,
    zonesReady,
    hasSlot: selected != null,
  }
  /** O passo à vista: no «Tudo certo?» sem horário, o primeiro que falta. */
  const step: AgendarStep = screen === 'revisar' && !(selected && service) ? nextStep(progress) : screen
  // DEC-324: o passo seguinte entra pela direita e o anterior pela esquerda; no desktop, a linha aberta.
  const stepEntry = useStepEntry(
    accordion ? fichaRowOf(step) : step,
    accordion ? ACCORDION_RANK : STEPS_RANK,
  )
  // DEC-352: trocar de dia faz os horários subirem; o primeiro dia à vista entra com o passo.
  const daysEntered = useChangedSince(date)
  // DEC-356: o Agendar sobe como folha com «Carregando agenda…»; a primeira pergunta entra quando chega.
  const configEntry = useContentEntry(config !== null)

  // DEC-320 (5): o horário escolhido vai para a agenda ao lado como bloco tracejado.
  const onSelection = panel?.onSelection
  const contactName = contact?.name ?? contact?.phone ?? null
  // Depois de marcar, o tracejado fica até a agenda trazer a marcação; um link ou um Pix não marcam.
  const ghostStays = !success || Boolean(success.appointmentId)
  useEffect(() => {
    if (!onSelection) return
    onSelection(
      selected && service && ghostStays ? { slot: selected, serviceName: service.name, contactLabel: contactName } : null,
    )
  }, [onSelection, selected, service, contactName, ghostStays])
  useEffect(() => () => onSelection?.(null), [onSelection])

  // DEC-320 (5): um livre tocado na agenda ao lado preenche «Quando».
  const pick = panel?.pick
  useEffect(() => {
    if (!pick) return
    dayTouched.current = true
    setConflict(null)
    // O livre tocado é de uma profissional: ela passa a ser o filtro de «Quando», porque com
    // «Qualquer» o servidor oferece uma só profissional por hora e ela pode não ser esta.
    const target =
      pick.professionalId && professionals.some((p) => p.id === pick.professionalId) ? pick.professionalId : ANY
    const proChanges = target !== professionalId && (target !== ANY || Boolean(pick.professionalId))
    if (proChanges) setProfessionalId(target)
    if (!proChanges && pick.date === date && availability?.date === date) {
      // O dia já está à vista: escolhe já o horário tocado, se este serviço o oferece.
      const hit = availability.slots.find(
        (s) =>
          formatSlotTime(s.startsAt, timezone) === pick.time
          && (!pick.professionalId || s.professionalId === pick.professionalId),
      )
      prefill.current = null
      setSelected(hit ?? null)
    } else {
      prefill.current = { time: pick.time, professionalId: pick.professionalId, date: pick.date, filter: target }
      setSelected(null)
      setDate(pick.date)
    }
    if (service) setScreen((cur) => (cur === 'cliente' ? cur : visit.zoned && !zonesReady ? 'zonas' : 'quando'))
    // Só o toque novo conta (nonce); o resto é o estado do momento.
  }, [pick?.nonce])

  // DEC-345 (C): a conversa mostra o rascunho na barra do Agendar recolhido.
  const onDraftChange = embedded?.onDraftChange
  const draftTz = config?.settings.timezone ?? 'America/Sao_Paulo'
  const draftToday = allDays[0]
  useEffect(() => {
    if (!onDraftChange) return
    onDraftChange(
      service
        ? {
            service: service.name,
            when: selected
              ? `${whenDay(date, draftTz, draftToday)}, ${formatSlotTime(selected.startsAt, draftTz)}`
              : null,
            who: selected ? `com ${shortProName(selected.professionalName)}` : null,
          }
        : null,
    )
  }, [onDraftChange, service, selected, date, draftTz, draftToday])

  function back() {
    if (panel) panel.onClose()
    else if (embedded) embedded.onClose()
    else navigatePanel(originRoute(tenantId, ctx))
  }

  /**
   * DEC-352: o passo antes deste, para a seta de voltar; `null` no primeiro, onde o topo fecha.
   * Vinda da conversa a cliente já vem (DEC-320 (1)): o primeiro passo é o serviço, e trocar a
   * cliente por «Alterar» volta ao serviço.
   */
  function previousOf(s: AgendarStep): AgendarStep | null {
    switch (s) {
      case 'revisar':
        return 'quando'
      case 'quando':
        return visit.zoned ? 'zonas' : 'servico'
      case 'zonas':
        return 'servico'
      case 'servico':
        return needsClientPick ? 'cliente' : null
      case 'cliente':
        return needsClientPick ? null : 'servico'
    }
  }

  /** Depois de responder: a próxima pergunta em aberto (tudo respondido leva a «Revisar»). */
  function advance(next: Partial<AgendarProgress> = {}) {
    setScreen(nextStep({ ...progress, ...next }))
  }

  function openRow(row: FichaRow) {
    if (row === 'servico' && service && visit.zoned && !zonesReady) setScreen('zonas')
    else setScreen(row)
  }

  function pickService(id: string) {
    const svc = config?.services.find((s) => s.id === id)
    if (!svc) return
    const zoned = activeZonesOf(svc).length > 0
    if (id === serviceId) {
      // O mesmo serviço: mantém as escolhas e segue (as variantes podem ser revistas).
      setScreen(zoned ? 'zonas' : nextStep({ ...progress, hasService: true }))
      return
    }
    setServiceId(id)
    setZoneIds([])
    setLine(null)
    setLineUndo(null)
    setSelected(null)
    setConflict(null)
    advance({ hasService: true, zoned, zonesReady: false, hasSlot: false })
  }

  function pickClient(c: InboxDirectoryContact) {
    setPickedClient(c)
    setContact({ name: c.displayName, phone: maskPhone(c.waId), id: c.id, photoId: c.photoId })
    setContactSignalWaived(c.signalWaived === true)
    setWindow24(null)
    setProcedures(null)
    setContactSex(null)
    void loadProcedures(c.id)
    advance({ hasClient: true })
  }

  function pickTime(slot: AvailabilitySlot) {
    dayTouched.current = true
    setSelected(slot)
    setConflict(null)
  }

  function toggleZone(z: ReturnType<typeof activeZonesOf>[number]) {
    const opposite = z.audience === 'feminino' ? 'masculino' : z.audience === 'masculino' ? 'feminino' : null
    setZoneIds((prev) => {
      if (prev.includes(z.id)) return prev.filter((id) => id !== z.id)
      const active = activeZonesOf(service)
      const kept = opposite ? prev.filter((id) => active.find((row) => row.id === id)?.audience !== opposite) : prev
      return [...kept, z.id]
    })
    setSelected(null)
    setConflict(null)
  }

  function chooseLine(l: Line) {
    lineFromProfile.current = false
    if (line === l) return
    const active = activeZonesOf(service)
    const dropped = active.filter((z) => zoneIds.includes(z.id) && z.audience !== 'ambos' && z.audience !== l)
    if (line && dropped.length > 0) setLineUndo({ line, zoneIds, dropped: dropped.map((z) => z.name) })
    else setLineUndo(null)
    setZoneIds((prev) => prev.filter((id) => !dropped.some((z) => z.id === id)))
    setLine(l)
    setSelected(null)
    setConflict(null)
  }

  async function onConflict(message: string) {
    submittingRef.current = false
    const lost = selected?.startsAt ?? null
    setSelected(null)
    setConflict({ message, lostStartsAt: lost })
    setScreen('quando')
    await reloadSlots()
  }

  // DEC-236: o horário escolhido cai num Pix pendente de outra conversa, da mesma profissional.
  const pixClash = selected
    ? pendingPixIn(
        pendingPix.filter((p) => !bookingCtx.conversationId || p.conversationId !== bookingCtx.conversationId),
        selected.professionalId,
        selected.startsAt,
        selected.endsAt,
      )
    : null
  const pixBlocking = pixClash != null && selected != null && pixAck !== slotKey(selected)
  const pixBlockingKey = pixBlocking && selected ? slotKey(selected) : null

  if (loadingConfig && !config) return <ListSkeleton label="Carregando agenda…" rows={5} />
  if (error && !config) {
    return <ErrorState title="Agenda indisponível" description={error} actionLabel="Voltar" onAction={back} />
  }
  if (!config) return null

  const quoted = embedded?.quote ? (
    <blockquote className="conversas-agendar-quote">
      <span className="conversas-agendar-quote-label">Última mensagem do cliente</span>
      <span className="conversas-agendar-quote-body">{embedded.quote}</span>
    </blockquote>
  ) : null

  if (success) {
    return (
      <AgendarSuccess
        success={success}
        contact={contact}
        hasConversation={Boolean(bookingCtx.conversationId)}
        onConversation={back}
        onAgenda={() =>
          navigatePanel(
            success.appointmentId
              ? {
                  kind: 'area',
                  area: 'agenda',
                  tenantId,
                  section: 'compromisso',
                  appointmentId: success.appointmentId,
                  date,
                  ...(ctx.fromWeek ? { fromWeek: true } : {}),
                }
              : originRoute(tenantId, { date, fromWeek: ctx.fromWeek }),
          )
        }
      />
    )
  }

  if (!config.readiness.schedulingAllowed) {
    return (
      <div className="agd" data-screen="m04-agendar">
        <StepTop row={null} onBack={back} backLabel="Fechar Agendar" closeIcon />
        <div className="panel-scroll">
          <p className="clinic-banner" role="status">
            A agenda desta clínica ainda não foi configurada. O responsável precisa de serviços,
            profissionais, salas e expediente antes de marcar horários.
          </p>
        </div>
      </div>
    )
  }

  /* ---------- Respostas da ficha ---------- */
  const serviceSummary = service
    ? [
        service.name,
        visit.zoned && visit.zones.length > 0
          ? `${visit.zones.length} ${variantKindInSentence(variantTitle(service, visit.zones.length))}`
          : null,
        visit.minutes ? `${visit.minutes} min` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const zonesNames = visit.zoned && visit.zones.length > 0 ? visit.zones.map((z) => z.name).join(', ') : null
  const priceNow = visit.zoned ? (visit.zones.length > 0 ? visit.priceCents : null) : (service?.priceCents ?? null)
  const whenSummary = selected ? whenLabel(date, allDays[0], timezone, selected.startsAt, selected.endsAt) : null
  const whoSummary = selected
    ? `com ${shortProName(selected.professionalName)}${selected.roomResourceName ? ` · ${selected.roomResourceName}` : ''}`
    : null

  const rowView = (row: FichaRow): FichaRowView => {
    const done = rowDone(row, progress)
    const current = nextStep(progress) === row || (row === 'servico' && nextStep(progress) === 'zonas')
    const value =
      row === 'cliente'
        ? hasClient
          ? (contact?.name || contact?.phone || (pickedClient ? contactLabel(pickedClient) : null))
          : null
        : row === 'servico'
          ? serviceSummary
          : row === 'quando'
            ? whenSummary
            : null
    const detail =
      row === 'servico'
        ? [zonesNames, priceNow != null ? formatBrl(priceNow) : null].filter(Boolean).join(' · ') || null
        : row === 'quando'
          ? whoSummary
          : null
    return {
      row,
      value,
      detail,
      state: done ? 'done' : current ? 'current' : 'future',
      enabled: rowEnabled(row, progress) && !(row === 'cliente' && clientLocked && hasClient),
    }
  }

  /* ---------- Serviço ---------- */
  const serviceRow = (s: Service): ServiceRow => {
    const zones = activeZonesOf(s)
    if (zones.length > 0) {
      const prices = zones.map((z) => z.priceCents).filter((c): c is number => c != null)
      return {
        id: s.id,
        name: s.name,
        meta: (
          <>
            <span>{variantOptionsLabel(s)}</span>
            <span> · escolher a seguir</span>
          </>
        ),
        side: prices.length > 0 ? `desde ${formatBrl(Math.min(...prices))}` : null,
        more: true,
      }
    }
    return {
      id: s.id,
      name: s.name,
      meta: `${s.durationMinutes} min`,
      side: s.priceCents != null ? formatBrl(s.priceCents) : null,
      more: false,
    }
  }
  const allServiceRows = searchServices(config.services, '').map(serviceRow)
  const doneBeforeRows = servicesDoneBefore(config.services, procedures).map(serviceRow)

  /* ---------- Quando ---------- */
  const options = availability && availability.date === date ? timeOptions(availability.slots) : []
  const periods = splitByPeriod(options.map((o) => o.slot), timezone)
  const optionOf = new Map(options.map((o) => [o.startsAt, o] as const))
  const alternatives =
    conflict?.lostStartsAt != null
      ? new Set(nearestAlternatives(options.map((o) => o.slot), conflict.lostStartsAt))
      : new Set<number>()
  const lostLabel = conflict?.lostStartsAt != null ? formatSlotTime(conflict.lostStartsAt, timezone) : null
  const stripDays = visibleDays(allDays, date, 7)
  /** Enquanto se procura o primeiro dia com vagas, o dia aberto ainda pode mudar: sem «vazio». */
  const waitingAutoDay = !dayTouched.current && (earliest === 'searching' || earliest === null)
  const emptyText = emptyDayText(
    emptyDayReason({
      date,
      today: allDays[0],
      nowMinute: minuteOfDayInZone(Date.now(), timezone),
      durationMinutes: visit.minutes ?? service?.durationMinutes ?? 0,
      professionalIds: professionalId === ANY ? (service?.professionalIds ?? []) : [professionalId],
      timeZone: timezone,
      config,
    }),
  )
  const earliestLabel =
    earliest && typeof earliest === 'object'
      ? `${midSentence(whenDay(earliest.date, timezone, allDays[0]))} ${formatSlotTime(earliest.slot.startsAt, timezone)}`
      : null

  const conflictBanner = conflict ? (
    <div className="agd-banner" role="alert" tabIndex={-1} ref={conflictRef}>
      <TriangleAlert aria-hidden size={20} strokeWidth={2} />
      <div>
        <strong>{conflict.message.includes('Nada foi reservado') ? conflict.message : `${conflict.message} Nada foi reservado.`}</strong>
        <span>
          Suas escolhas foram mantidas.
          {alternatives.size > 0 ? ' Os horários livres mais próximos estão destacados.' : ''}
          {lostLabel ? ` ${lostLabel} não está mais livre.` : ''}
        </span>
      </div>
    </div>
  ) : null

  const renderTimes = (list: AvailabilitySlot[], title: string) =>
    list.length === 0 ? null : (
      <div className="agd-period" role="group" aria-label={title}>
        <h3 className="agd-period-title">{title}</h3>
        <div className="agd-time-grid">
          {list.map((slot) => {
            const opt = optionOf.get(slot.startsAt)
            const pressed = selected?.startsAt === slot.startsAt
            const alt = alternatives.has(slot.startsAt)
            const seats = seatsLabel(slot)
            const time = formatSlotTime(slot.startsAt, timezone)
            return (
              <button
                key={slot.startsAt}
                type="button"
                className="agd-time"
                data-alt={alt || undefined}
                aria-pressed={pressed}
                aria-label={`${time}${opt ? `, ${opt.professionalNames.length >= 3 ? `${opt.professionalNames.length} profissionais livres` : `com ${opt.professionalNames.join(' ou ')}`}` : ''}${seats ? `, ${seats === 'último lugar' ? 'último lugar livre na sala' : `${seats} lugares livres na sala`}` : ''}${alt ? ', livre mais próximo' : ''}`}
                onClick={() => pickTime(slot)}
              >
                <span className="agd-time-t">{time}</span>
                <span className="agd-time-who">{seats ?? opt?.who}</span>
              </button>
            )
          })}
        </div>
      </div>
    )

  const pixWarn =
    pixClash && selected ? (
      <div
        ref={pixWarnRef}
        className="agd-warn agd-pix-warn"
        role={pixBlocking ? 'alert' : 'note'}
        data-slot={pixBlockingKey ?? undefined}
      >
        <TriangleAlert aria-hidden size={20} strokeWidth={2} />
        <div>
          <span>
            {pixClash.contactLabel} tem um Pix pendente às {formatSlotTime(pixClash.startsAt, timezone)} com{' '}
            {selected.professionalName}
            {pixClash.expiresAt != null ? ` (vence às ${formatSlotTime(pixClash.expiresAt, timezone)})` : ''}. Se
            pagar depois, fica paga sem horário.
          </span>
          {pixBlocking ? (
            <span className="agd-pix-actions">
              <Button className="panel-btn agd-btn" onPress={() => setPixAck(slotKey(selected))}>
                Marcar mesmo assim
              </Button>
              <Button
                className="panel-btn agd-btn"
                onPress={() => {
                  setSelected(null)
                  setPixAck(null)
                }}
              >
                Escolher outro
              </Button>
            </span>
          ) : null}
        </div>
      </div>
    ) : null

  const proOptions: PanelSelectOption[] = [
    { id: ANY, label: 'Qualquer profissional' },
    ...professionals.map((p) => ({ id: p.id, label: p.name })),
  ]

  const quandoBody = (
    <div className="agd-step-body">
      {paidSignalMode ? (
        <p className="agd-note" role="note">
          Sinal já pago — escolha outro horário para confirmar.
        </p>
      ) : null}
      <PanelSelect
        label="Profissional"
        hideLabel
        className="agd-pro-filter"
        options={proOptions}
        value={professionals.some((p) => p.id === professionalId) ? professionalId : ANY}
        onChange={(id) => {
          setProfessionalId(id)
          setSelected(null)
          setConflict(null)
        }}
      />
      <div className="agd-days-head">
        <span className="agd-days-month">{monthLabel(date)}</span>
        <button type="button" className="agd-link" onClick={() => setCalendarOpen(true)}>
          <CalendarDays aria-hidden size={16} strokeWidth={2} /> Ver mês
        </button>
      </div>
      <div className="agd-days" role="radiogroup" aria-label="Dia">
        {stripDays.map((d) => {
          const l = formatDayLabel(d, timezone)
          const isToday = d === allDays[0]
          return (
            <button
              key={d}
              type="button"
              role="radio"
              className="agd-dayb"
              aria-checked={date === d}
              data-today={isToday || undefined}
              aria-label={`${isToday ? 'hoje' : l.weekday} ${Number(l.day)}`}
              onClick={() => {
                dayTouched.current = true
                setDate(d)
                setSelected(null)
              }}
            >
              <span className="agd-dayb-wd">{isToday ? 'hoje' : l.weekday}</span>
              <span className="agd-dayb-n">{Number(l.day)}</span>
            </button>
          )
        })}
      </div>
      <EarliestFree
        state={earliest === 'searching' ? 'searching' : earliest === 'none' ? 'none' : earliest ? 'found' : null}
        label={earliestLabel}
        horizonDays={EARLIEST_FREE_HORIZON_DAYS}
        onUse={() => {
          if (!earliest || typeof earliest !== 'object') return
          dayTouched.current = true
          setDate(earliest.date)
          setSelected(earliest.slot)
          setConflict(null)
        }}
      />
      <section aria-labelledby="agd-time" aria-busy={loadingSlots}>
        <h2 id="agd-time" className="panel-sr-only">
          Horário
        </h2>
        {loadingSlots && options.length === 0 ? <InlineLoading label="Carregando horários…" /> : null}
        {availability && availability.date === date && options.length === 0 && !loadingSlots && !waitingAutoDay ? (
          <div className="agd-empty" role="status">
            <Clock aria-hidden size={22} strokeWidth={2} />
            <p>{emptyText}</p>
          </div>
        ) : null}
        {options.length > 0 ? (
          <div key={date} className="agd-times" data-day-entry={daysEntered || undefined}>
            {renderTimes(periods.manha, 'Manhã')}
            {renderTimes(periods.tarde, 'Tarde')}
          </div>
        ) : null}
        {lostLabel && !options.some((t) => t.startsAt === conflict?.lostStartsAt) ? (
          <p className="agd-lost">
            <s>{lostLabel}</s> ocupado
          </p>
        ) : null}
        {pixWarn}
        {bookingCtx.conversationId && service && !visit.zoned ? (
          <p className="agd-note">
            Precisa de outra duração?{' '}
            <button type="button" className="agd-link" onClick={() => setPeriodOpen(true)}>
              Reservar bloco
            </button>
          </p>
        ) : null}
        {accordion ? <p className="agd-note">Ou clique num espaço livre da agenda ao lado.</p> : null}
      </section>
    </div>
  )

  const zonasBody = service ? (
    <div className="agd-step-body">
      {needsLine(service) ? (
        <section aria-labelledby="agd-line">
          <h2 id="agd-line" className="agd-label">
            Para quem
          </h2>
          <div className="agd-mode agd-line" role="radiogroup" aria-labelledby="agd-line">
            {(['feminino', 'masculino'] as const).map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={line === l}
                className="agd-mode-btn"
                onClick={() => chooseLine(l)}
              >
                {l === 'feminino' ? 'Feminino' : 'Masculino'}
              </button>
            ))}
          </div>
          {lineUndo ? (
            <p className="agd-note agd-line-undo" role="status">
              <span>
                Tiramos {lineUndo.dropped.join(', ')} ({lineUndo.line}).
              </span>
              <button
                type="button"
                className="agd-link"
                onClick={() => {
                  lineFromProfile.current = false
                  setLine(lineUndo.line)
                  setZoneIds(lineUndo.zoneIds)
                  setLineUndo(null)
                  setSelected(null)
                }}
              >
                Desfazer
              </button>
            </p>
          ) : null}
          {!line ? <p className="agd-note">Escolha para quem para ver as opções.</p> : null}
        </section>
      ) : null}
      {!needsLine(service) || line ? (
        <>
          {packageCombos.length > 0 ? (
            <section aria-labelledby="agd-combo-shortcuts">
              <h2 id="agd-combo-shortcuts" className="agd-label">
                Atalho de pacote
              </h2>
              <div className="agd-pills agd-combo-shortcuts">
                {packageCombos.map((c) => {
                  const on = c.zoneIds.every((id) => zoneIds.includes(id))
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="agd-pill agd-pill-combo"
                      aria-pressed={on}
                      aria-label={`Pacote ${c.name}`}
                      onClick={() => {
                        setZoneIds((prev) => toggleComboZoneIds(prev, c.zoneIds))
                        setSelected(null)
                        setConflict(null)
                      }}
                    >
                      {c.name} · {formatBrl(c.priceCents)}
                    </button>
                  )
                })}
              </div>
            </section>
          ) : null}
          <section aria-labelledby="agd-zones">
            <h2 id="agd-zones" className="agd-label">
              {variantTitle(service)}
              {needsLine(service) && line ? ` · ${genderLabel(line)}` : ''}
            </h2>
            <ul className="agd-list" aria-labelledby="agd-zones">
              {visibleZonesOf(service, line).map((z) => {
                const on = zoneIds.includes(z.id)
                const chosen = chosenZones(service, zoneIds)
                const opposite = z.audience === 'feminino' ? 'masculino' : z.audience === 'masculino' ? 'feminino' : null
                const blocked = !on && opposite != null && chosen.some((row) => row.audience === opposite)
                return (
                  <li key={z.id}>
                    <button
                      type="button"
                      className="agd-item agd-item--check"
                      aria-pressed={on}
                      aria-label={`${z.name} · ${z.durationMinutes} min · ${z.priceCents != null ? formatBrl(z.priceCents) : 'sem preço'}`}
                      disabled={blocked}
                      onClick={() => toggleZone(z)}
                    >
                      <span className="agd-check-box" aria-hidden>
                        {on ? <Check size={16} strokeWidth={2.6} /> : null}
                      </span>
                      <span className="agd-item-text">
                        <span className="agd-item-name">{z.name}</span>
                        <span className="agd-item-meta">
                          {z.durationMinutes} min
                          {z.priceCents != null ? ` · ${formatBrl(z.priceCents)}` : ' · sem preço'}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {visit.combo ? (
              <div className="agd-combo-applied" role="status">
                <strong>Combo aplicado · {visit.combo.combo.name}</strong>
                <span>
                  {visit.minutes} min
                  {visit.priceCents != null ? ` · ${formatBrl(visit.priceCents)}` : ''}{' '}
                  <span className="agd-combo-applied-muted">(economia {formatBrl(visit.combo.discountCents)})</span>
                </span>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  ) : null

  /* ---------- Rodapé de cada pergunta (só quando há o que fazer) ---------- */
  const zonasFooter =
    service && visit.zoned && visit.zones.length > 0 ? (
      <footer className="panel-footer agd-footer agd-footer--row">
        <p className="agd-summary" aria-live="polite">
          <strong>
            {visit.zones.length} {variantKindInSentence(variantTitle(service, visit.zones.length))}
            {visit.priceCents != null ? ` · ${formatBrl(visit.priceCents)}` : ' · sem preço somado'}
          </strong>
          <span>{visit.minutes} min num só horário</span>
        </p>
        <Button className="panel-btn panel-btn-primary agd-cta" isDisabled={!zonesReady} onPress={() => advance()}>
          Continuar
        </Button>
      </footer>
    ) : null
  const quandoFooter = selected ? (
    <footer className="panel-footer agd-footer agd-footer--row">
      <p className="agd-summary" aria-live="polite">
        {percentBlocked ? <span>Sinal em porcentagem precisa de preço em todas as variantes escolhidas. </span> : null}
        <strong>{whenSummary}</strong>
        <span>{whoSummary}</span>
      </p>
      <Button
        className="panel-btn panel-btn-primary agd-cta"
        isDisabled={pixBlocking || percentBlocked}
        onPress={() => setScreen('revisar')}
      >
        Continuar
      </Button>
    </footer>
  ) : null

  const review =
    selected && service ? (
      <ReviewStep
        api={api}
        tenantId={tenantId}
        fo={fo}
        ctx={bookingCtx}
        service={service}
        line={line}
        zoneIds={visit.zones.map((z) => z.id)}
        slot={selected}
        date={date}
        today={allDays[0]}
        timezone={timezone}
        contact={contact}
        window24={window24}
        requiresSignal={requiresSignal}
        paidSignalMode={paidSignalMode}
        amountCents={amountCents}
        canCreateCharge={pix?.account.canCreateCharge === true}
        deadlineSeconds={pix?.signalSettings.deadlineSeconds ?? config.settings.signalDeadlineSeconds ?? DEFAULT_DEADLINE_SECONDS}
        reschedule={reschedule}
        onConflict={onConflict}
        onSubmitting={(on) => {
          submittingRef.current = on
        }}
        onSuccess={(s) => {
          doneRef.current = true
          setSuccess(s)
          if (s.appointmentId) panel?.onBooked?.(s.appointmentId)
        }}
        onEdit={openRow}
        canChangeClient={!clientLocked}
      />
    ) : null

  const clienteBody = (
    <ClienteStep
      api={api}
      tenantId={tenantId}
      fo={fo}
      timezone={timezone}
      value={pickedClient?.id ?? null}
      onPick={pickClient}
    />
  )
  const servicoBody = (
    <ServiceStep
      all={allServiceRows}
      doneBefore={doneBeforeRows}
      value={serviceId}
      onPick={pickService}
      filter={(q) => searchServices(config.services, q).map(serviceRow)}
    />
  )

  const bodyOf = (s: AgendarStep) =>
    s === 'cliente' ? clienteBody : s === 'servico' ? servicoBody : s === 'zonas' ? zonasBody : s === 'quando' ? quandoBody : review
  const footerOf = (s: AgendarStep) => (s === 'zonas' ? zonasFooter : s === 'quando' ? quandoFooter : null)
  const titleOf = (s: AgendarStep) =>
    s === 'cliente'
      ? 'Para quem é?'
      : s === 'servico'
        ? 'Qual serviço?'
        : s === 'zonas'
          ? `Quais ${variantKindInSentence(variantTitle(service))}?`
          : s === 'quando'
            ? reschedule
              ? 'Para quando?'
              : 'Quando?'
            : 'Tudo certo?'
  const changeClient = clientLocked ? undefined : () => setScreen('cliente')
  const reportPeriod = bookingCtx.conversationId ? (
    <ReservarBlocoSheet
      open={periodOpen}
      tenantId={tenantId}
      api={api}
      generation={generation}
      conversationId={bookingCtx.conversationId}
      contactName={contact?.name ?? null}
      windowOpen={window24?.open === true}
      initialServiceId={serviceId}
      initialProfessionalId={professionalId === ANY ? undefined : professionalId}
      initialDate={date}
      onClose={() => setPeriodOpen(false)}
      onReserved={async (message) => {
        if (message && bookingCtx.conversationId) {
          await api.sendInboxMessage(
            tenantId,
            bookingCtx.conversationId,
            { body: message.trim(), clientRequestId: crypto.randomUUID() },
            fo,
          )
        }
        setPeriodOpen(false)
        back()
      }}
    />
  ) : null
  const calendar = (
    <CalendarSheet
      isOpen={calendarOpen}
      onOpenChange={setCalendarOpen}
      days={allDays}
      value={date}
      timezone={timezone}
      onPick={(d) => {
        dayTouched.current = true
        setDate(d)
        setSelected(null)
        setCalendarOpen(false)
      }}
    />
  )
  // DEC-372 (4): «marcação» e «Remarcar» no texto da equipe; nunca «agendamento» nem «Reagendar».
  const title = reschedule ? 'Remarcar horário' : 'Novo horário'

  /* ---------- Desktop: a ficha em acordeão, ao lado da agenda ---------- */
  if (accordion) {
    return (
      <div className="agd agd--accordion" data-screen="m04-agendar">
        <header className="agd-acc-head">
          <h1 className="agd-acc-title">{title}</h1>
          <button type="button" className="agd-icon-btn" aria-label="Fechar Agendar" onClick={back}>
            <X aria-hidden size={20} strokeWidth={2} />
          </button>
        </header>
        <div className="panel-scroll agd-acc-scroll">
          {conflictBanner}
          {FICHA_ROWS.map((row, i) => {
            const v = rowView(row)
            const open = fichaRowOf(step) === row
            // DEC-372 (2): no «Tudo certo?» o resumo é um só (o da revisão), não as linhas feitas por cima.
            if (step === 'revisar' && !open) return null
            if (open) {
              return (
                <section
                  key={row}
                  className="agd-acc-open"
                  aria-labelledby={`agd-acc-${row}`}
                  data-step-entry={stepEntry ?? undefined}
                >
                  <div className="agd-acc-q">
                    <span className="agd-acc-num" aria-hidden>
                      {i + 1}
                    </span>
                    <h2 id={`agd-acc-${row}`} className="agd-acc-qtitle">
                      {titleOf(step)}
                    </h2>
                  </div>
                  {step === 'zonas' && service ? <p className="agd-context">{service.name}</p> : null}
                  {step === 'quando' && serviceSummary ? <p className="agd-context">{serviceSummary}</p> : null}
                  {bodyOf(step)}
                </section>
              )
            }
            if (v.state === 'done' && v.value) {
              return (
                <DoneLine
                  key={row}
                  row={row}
                  value={v.value}
                  detail={v.detail}
                  onEdit={v.enabled ? () => openRow(row) : undefined}
                />
              )
            }
            return (
              <div key={row} className="agd-acc-later" aria-disabled="true">
                <span className="agd-acc-num" aria-hidden>
                  {i + 1}
                </span>
                <span>{ROW_LABEL[row]}</span>
              </div>
            )
          })}
        </div>
        {footerOf(step)}
        {calendar}
        {reportPeriod}
      </div>
    )
  }

  /* ---------- Celular e tablet: uma pergunta por tela (DEC-320), sem ficha de entrada (DEC-352) ---------- */
  const previous = previousOf(step)
  const clientLabel = hasClient ? contact?.name || contact?.phone || null : null
  /** DEC-352: o que já foi respondido fica em cima, como etiquetas que levam de volta à pergunta. */
  const answers: AnswerChip[] = []
  if ((step === 'zonas' || step === 'quando') && clientLabel) {
    answers.push({ key: 'cliente', what: 'cliente', label: clientLabel, onPress: changeClient })
  }
  if (step === 'zonas' && service) {
    answers.push({ key: 'servico', what: 'serviço', label: service.name, onPress: () => setScreen('servico'), fresh: stepEntry === 'forward' })
  }
  if (step === 'quando' && serviceSummary) {
    answers.push({
      key: 'servico',
      what: 'serviço',
      label: serviceSummary,
      onPress: () => setScreen(visit.zoned ? 'zonas' : 'servico'),
      fresh: stepEntry === 'forward',
    })
  }
  return (
    <div className="agd agd--steps" data-screen="m04-agendar" data-step={step}>
      {previous ? (
        <StepTop row={fichaRowOf(step)} onBack={() => setScreen(previous)} backLabel="Voltar" />
      ) : (
        <StepTop row={fichaRowOf(step)} onBack={back} backLabel={embedded ? 'Fechar Agendar' : 'Fechar'} closeIcon />
      )}
      <div
        key={step}
        className="panel-scroll agd-scroll"
        data-step-entry={stepEntry ?? undefined}
        data-content-entry={!stepEntry && configEntry ? '' : undefined}
      >
        <div className="agd-step-head">
          {step === 'servico' && clientLabel ? <ClientChip name={clientLabel} onChange={changeClient} photo={contact?.id ? { api, tenantId, contactId: contact.id, photoId: contact.photoId } : undefined} /> : null}
          {answers.length > 0 ? <AnswerChips items={answers} /> : null}
          <h1 className="agd-step-title">{titleOf(step)}</h1>
        </div>
        {step === 'servico' || step === 'cliente' ? quoted : null}
        {conflictBanner}
        {bodyOf(step)}
      </div>
      {footerOf(step)}
      {calendar}
      {reportPeriod}
    </div>
  )
}

/**
 * DEC-352: `true` depois de `value` mudar pela primeira vez desde a montagem. Serve para o
 * movimento que só deve correr numa troca (o dia), não na entrada da tela.
 */
function useChangedSince<T>(value: T): boolean {
  const first = useRef(value)
  const changed = useRef(false)
  if (!changed.current && value !== first.current) changed.current = true
  return changed.current
}

/** «Hoje», «Amanhã» ou «Ter 15». */
function whenDay(iso: string, tz: string, today: string | undefined): string {
  if (today && iso === today) return 'Hoje'
  const l = formatDayLabel(iso, tz)
  if (today) {
    const [y, m, d] = civilParts(today)
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    if (iso === next) return 'Amanhã'
  }
  const wd = l.weekday.charAt(0).toUpperCase() + l.weekday.slice(1)
  return `${wd} ${Number(l.day)}`
}

function monthLabel(iso: string): string {
  if (!iso) return ''
  const m = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 7)}-15T12:00:00Z`))
  return m.charAt(0).toUpperCase() + m.slice(1)
}

function CalendarSheet(props: {
  isOpen: boolean
  onOpenChange: (v: boolean) => void
  days: string[]
  value: string
  timezone: string
  onPick: (d: string) => void
}) {
  const byMonth = new Map<string, string[]>()
  for (const d of props.days) {
    const k = d.slice(0, 7)
    byMonth.set(k, [...(byMonth.get(k) ?? []), d])
  }
  const monthName = (k: string) =>
    new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${k}-15T12:00:00Z`),
    )
  return (
    <ModalOverlay isOpen={props.isOpen} onOpenChange={props.onOpenChange} isDismissable className="panel-overlay">
      <Modal className="panel-choice-modal">
        <Dialog className="panel-sheet agd-sheet" aria-labelledby="agd-cal-title">
          <span className="panel-sheet-handle" aria-hidden="true" />
          <Heading slot="title" id="agd-cal-title" className="panel-title">
            <CalendarDays aria-hidden size={20} strokeWidth={2} /> Escolher dia
          </Heading>
          <div className="agd-sheet-body">
            {[...byMonth.entries()].map(([k, list]) => (
              <section key={k} aria-label={monthName(k)}>
                <h3 className="agd-period-title agd-month">{monthName(k)}</h3>
                <div className="agd-cal-grid">
                  {list.map((d) => {
                    const l = formatDayLabel(d, props.timezone)
                    return (
                      <button
                        key={d}
                        type="button"
                        className="agd-day agd-day-sm"
                        aria-pressed={props.value === d}
                        aria-label={formatCivilShortDate(d)}
                        onClick={() => props.onPick(d)}
                      >
                        <span>{l.weekday}</span>
                        <span>{Number(l.day)}</span>
                      </button>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
          <Button className="panel-btn panel-btn-secondary agd-btn" slot="close">
            Fechar
          </Button>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

type ReviewProps = {
  api: PanelApi
  tenantId: string
  fo: { generation: number; expectGeneration: () => number }
  ctx: ScheduleContext
  service: Service
  /** Linha «Para quem» do Agendar — prevalece sobre a inferida nas variantes (ex.: só `ambos`). */
  line: Line | null
  zoneIds: string[]
  slot: AvailabilitySlot
  date: string
  /** Hoje no fuso da clínica, para «Hoje» e «Amanhã». */
  today: string | undefined
  timezone: string
  contact: Contact | null
  window24: MessagingWindow | null
  requiresSignal: boolean
  paidSignalMode: boolean
  amountCents: number | null
  canCreateCharge: boolean
  deadlineSeconds: number
  onConflict: (message: string) => Promise<void>
  /** Liga enquanto um pedido de marcação desta revisão está em curso (a grade não recarrega). */
  onSubmitting: (on: boolean) => void
  onSuccess: (s: Success) => void
  reschedule: { id: string; version: number } | null
  /** «Alterar» de cada linha volta à pergunta (DEC-320). */
  onEdit: (row: FichaRow) => void
  /** Sem «Alterar» na cliente quando ela vem presa ao pedido (remarcar, sinal já pago). */
  canChangeClient: boolean
}

/**
 * «Tudo certo?» — o último passo da ficha (DEC-320), na própria tela e não numa folha:
 * o resumo com «Alterar» em cada linha e o «Como concluir» de sempre (DEC-047, DEC-202).
 */
function ReviewStep(p: ReviewProps) {
  const channel = useChannelName()
  const { api, tenantId, fo, ctx, service, slot, timezone } = p
  const start = formatSlotTime(slot.startsAt, timezone)
  const whenLong = whenLabel(p.date, p.today, timezone, slot.startsAt, slot.endsAt)
  /** O fim do Agendar escreve a data como o resto do painel: «qua. 16/12 · 14:00». */
  const whenShort = formatDateTime(slot.startsAt, timezone)
  const canNotify = Boolean(ctx.conversationId) && p.window24?.open === true
  // DEC-053 (Confirmado, card t1868s7504): com conversa, ligado dentro da janela
  // de 24 h; fora dela desligado com explicação.
  const proposalAvailable =
    !p.reschedule && Boolean(ctx.conversationId && ctx.contactId) && !p.paidSignalMode
  /** «Marcar já» só sem sinal: com Pix a marcação imediata contradiz DEC-047. */
  const canMarkNow = proposalAvailable && !p.requiresSignal
  /** «Enviar link de agenda» (o cliente escolhe e confirma na página, DEC-202) ou «Marcar já» (a equipe marca agora). */
  const [way, setWay] = useState<'proposal' | 'now'>('proposal')
  const proposalPath = proposalAvailable && (!canMarkNow || way === 'proposal')
  const [notify, setNotify] = useState(() => defaultNotify(Boolean(ctx.conversationId), p.window24))
  const notifyTouched = useRef(false)
  useEffect(() => {
    if (!notifyTouched.current) setNotify(defaultNotify(Boolean(ctx.conversationId), p.window24))
  }, [ctx.conversationId, p.window24])
  // Cada entrada na revisão volta ao padrão «Enviar link de agenda» (o estado nasce assim).
  const setNotifyByUser = (v: boolean) => {
    notifyTouched.current = true
    setNotify(v)
  }
  const [message, setMessage] = useState(() =>
    defaultConfirmationMessage({
      contactName: p.contact?.name ?? null,
      serviceName: service.name,
      professionalName: slot.professionalName,
      whenLabel: `${formatShortDate(slot.startsAt, timezone)}, às ${start}`,
      roomSharedNotice: slot.roomSharedNotice ?? null,
    }),
  )
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [waiveOpen, setWaiveOpen] = useState(false)
  const [waiveChip, setWaiveChip] = useState<string | null>(null)
  const [waiveOther, setWaiveOther] = useState('')
  const [clientRequestId, setClientRequestId] = useState(() => crypto.randomUUID())
  const [rescheduleReason, setRescheduleReason] = useState('contato_remarcou')
  const contactLabel = p.contact?.name || p.contact?.phone || null
  const waiveReason = waiveChip === 'Outro' ? waiveOther.trim() : waiveChip ?? ''

  const base = {
    serviceLabel: `${service.name} · ${Math.round((slot.endsAt - slot.startsAt) / 60000)} min`,
    professionalName: slot.professionalName,
    whenLabel: whenShort,
  }

  async function stillFree(): Promise<boolean> {
    const check = await api.checkAvailabilitySlot(
      tenantId,
      {
        serviceId: service.id,
        professionalId: slot.professionalId,
        roomResourceId: slot.roomResourceId,
        startsAt: slot.startsAt,
        durationMinutes: Math.round((slot.endsAt - slot.startsAt) / 60_000),
        ...(p.reschedule ? { excludeAppointmentId: p.reschedule.id } : {}),
      },
      fo,
    )
    if (!check.available) {
      const detail = check.reasons.map(reasonLabel).join(' · ')
      const kept = p.reschedule ? ' O horário anterior continua marcado.' : ''
      await p.onConflict(
        `Esse horário acabou de ser ocupado${detail ? ` (${detail})` : ''}. Nada foi reservado.${kept}`,
      )
      return false
    }
    return true
  }

  async function sendNotice(): Promise<{ notice: NoticeStatus; noticeDetail?: string }> {
    if (!notify) return { notice: canNotify ? 'off' : 'unavailable' }
    try {
      await api.sendInboxMessage(tenantId, ctx.conversationId!, { body: message.trim(), clientRequestId: crypto.randomUUID() }, fo)
      return { notice: 'sent' }
    } catch (e) {
      // REQ-033: falha do aviso não desfaz o compromisso.
      return { notice: 'failed', noticeDetail: friendlyError(e, `O ${channel} não enviou.`) }
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setErr(null)
    p.onSubmitting(true)
    try {
      await action()
    } catch (e) {
      if (isConflictError(e)) {
        await p.onConflict(
          p.reschedule
            ? 'Esse horário acabou de ser ocupado. O horário anterior continua marcado.'
            : p.paidSignalMode
              ? 'Esse horário acabou de ser ocupado. Nada foi reservado. O sinal pago continua valendo.'
              : 'Esse horário acabou de ser ocupado. Nada foi reservado.',
        )
      } else {
        setErr(`Não foi possível concluir. Nada foi reservado. ${friendlyError(e, '')}`.trim())
        setClientRequestId(crypto.randomUUID())
      }
    } finally {
      p.onSubmitting(false)
      setBusy(false)
    }
  }

  /** DEC-202 / DEC-220: envia «Abrir agenda» (home — Suas próximas marcações); o cliente escolhe na página. */
  async function sendClientWebLinkAction() {
    if (!ctx.conversationId || !ctx.contactId) return
    const result = await api.sendClientWebLink(
      tenantId,
      { conversationId: ctx.conversationId, purpose: 'home', serviceId: null },
      fo,
    )
    if (result.status === 'window_closed') {
      setErr('A janela de 24 h está fechada: o link não pode ser enviado agora.')
      return
    }
    if (result.status !== 'sent') {
      setErr('Não foi possível enviar o link agora. Tente de novo ou fale com o cliente.')
      return
    }
    p.onSuccess({ ...base, kind: 'proposed', notice: 'proposed' })
  }

  const confirm = () =>
    run(async () => {
      if (!(await stillFree())) return
      if (p.paidSignalMode && ctx.alertId) {
        const r = await api.confirmPixAlertSlot(
          tenantId,
          ctx.alertId,
          { clientRequestId, serviceId: service.id, professionalId: slot.professionalId, roomResourceId: slot.roomResourceId, startsAt: slot.startsAt },
          fo,
        )
        p.onSuccess({ ...base, kind: 'paid', appointmentId: r.appointmentId, ...(await sendNotice()) })
        return
      }
      if (proposalPath) {
        await sendClientWebLinkAction()
        return
      }
      if (p.reschedule) {
        const updated = await api.rescheduleAppointment(
          tenantId,
          p.reschedule.id,
          {
            clientRequestId,
            reason: rescheduleReason,
            serviceId: service.id,
            professionalId: slot.professionalId,
            roomResourceId: slot.roomResourceId,
            startsAt: slot.startsAt,
            expectedVersion: p.reschedule.version,
            zoneIds: p.zoneIds,
          },
          fo,
        )
        p.onSuccess({
          ...base,
          kind: 'rescheduled',
          appointmentId: updated.id,
          notice:
            updated.rescheduleNotice === 'sent'
              ? 'sent'
              : updated.rescheduleNotice === 'failed'
                ? 'failed'
                : 'unavailable',
          noticeDetail:
            updated.rescheduleNotice === 'window_closed'
              ? 'A janela de 24 h está fechada: o aviso não foi enviado.'
              : updated.rescheduleNotice === 'failed'
                ? `O aviso no ${channel} não saiu.`
                : undefined,
        })
        return
      }
      const created = await api.confirmAppointment(
        tenantId,
        {
          clientRequestId,
          serviceId: service.id,
          professionalId: slot.professionalId,
          roomResourceId: slot.roomResourceId,
          startsAt: slot.startsAt,
          contactLabel,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          opportunityId: ctx.opportunityId,
          zoneIds: p.zoneIds,
        },
        fo,
      )
      p.onSuccess({ ...base, kind: 'confirmed', appointmentId: created.id, ...(await sendNotice()) })
    })

  const confirmWithoutSignal = () =>
    run(async () => {
      if (!waiveReason) {
        setErr('Escolha o motivo para confirmar sem sinal.')
        return
      }
      if (!(await stillFree())) return
      const created = await api.confirmWithoutSignal(
        tenantId,
        {
          clientRequestId,
          serviceId: service.id,
          professionalId: slot.professionalId,
          roomResourceId: slot.roomResourceId,
          startsAt: slot.startsAt,
          contactLabel,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          opportunityId: ctx.opportunityId,
          waiveReason,
          zoneIds: p.zoneIds,
        },
        fo,
      )
      p.onSuccess({ ...base, kind: 'waived', appointmentId: created.appointmentId, ...(await sendNotice()) })
    })

  const sendSignal = () =>
    run(async () => {
      if (!ctx.conversationId || p.amountCents == null) return
      const created = await api.createPixCharge(
        tenantId,
        {
          clientRequestId,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          opportunityId: ctx.opportunityId,
          serviceId: service.id,
          professionalId: slot.professionalId,
          roomResourceId: slot.roomResourceId,
          startsAt: slot.startsAt,
          zoneIds: p.zoneIds,
        },
        fo,
      )
      p.onSuccess({
        ...base,
        kind: 'signal',
        notice: created.whatsappSendError ? 'failed' : 'sent',
        noticeDetail: created.whatsappSendError ?? undefined,
      })
    })

  const signalBlocked = !ctx.conversationId
    ? 'Para enviar o sinal, abra o Agendar a partir da conversa.'
    : !p.canCreateCharge
      ? 'Conta Pix desconectada. A responsável liga o recebimento em Clínica → Recebimento.'
      : null

  // Preferir a linha do Agendar: variantes só `ambos` não bastam para `lineOf` (fica null).
  const reviewLine = p.line ?? lineOf(visitQuote(service, p.zoneIds).zones)
  const minutes = Math.round((slot.endsAt - slot.startsAt) / 60000)
  const quote = visitQuote(service, p.zoneIds)
  const zonesDetail = quote.zoned && quote.zones.length > 0 ? quote.zones.map((z) => z.name).join(', ') : null
  const total = quote.zoned ? (quote.zones.length > 0 ? quote.priceCents : null) : service.priceCents
  const name = p.contact?.name?.trim() || null
  const phone = p.contact?.phone?.trim() || null
  const summary = (
    <ReviewSummary
      client={{ name, phone }}
      service={{
        name: reviewLine ? `${service.name} · ${genderLabel(reviewLine)}` : service.name,
        detail: [quote.combo ? `${zonesDetail} · combo ${quote.combo.combo.name}` : zonesDetail, `${minutes} min`]
          .filter(Boolean)
          .join(' · '),
      }}
      when={{
        label: whenLong,
        detail: `com ${slot.professionalName}${slot.roomResourceName ? ` · ${slot.roomResourceName}` : ''}`,
      }}
      totalCents={total}
      onEdit={p.onEdit}
      canChangeClient={p.canChangeClient}
    />
  )
  const linkNotice = reviewNotice({
    name: name ?? phone,
    channel,
    hasConversation: Boolean(ctx.conversationId),
    windowOpen: p.window24?.open === true,
    notify: true,
    what: 'link',
  })
  const noticeName = name ?? phone

  return (
        <section className="agd-review" aria-label={p.reschedule ? 'Revisar a remarcação' : 'Revisar'}>
          <div className="agd-review-body">
            {summary}
            {err ? (
              <div className="agd-banner" role="alert">
                <TriangleAlert aria-hidden size={20} strokeWidth={2} />
                <span>{err}</span>
              </div>
            ) : null}

            {canMarkNow ? (
              <div className="agd-ways" role="radiogroup" aria-label="Como concluir">
                <button
                  type="button"
                  role="radio"
                  aria-checked={way === 'proposal'}
                  className="agd-way"
                  disabled={busy}
                  onClick={() => setWay('proposal')}
                >
                  <strong>Enviar link de agenda</strong>
                  <span>O cliente escolhe o dia e a hora na página e confirma lá. Nada fica marcado antes.</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={way === 'now'}
                  className="agd-way"
                  disabled={busy}
                  onClick={() => {
                    setWay('now')
                    setClientRequestId(crypto.randomUUID())
                  }}
                >
                  <strong>Marcar já</strong>
                  <span>A equipe marca agora e o horário fica ocupado na agenda.</span>
                </button>
              </div>
            ) : null}

            {proposalPath ? (
              <>
                {p.requiresSignal && p.amountCents != null ? (
                  <div className="agd-warn" role="note">
                    <Clock aria-hidden size={20} strokeWidth={2} />
                    <div>
                      <strong>Sinal Pix de {formatBrl(p.amountCents)}</strong>
                      <span>Se o cliente confirmar, o Pix é enviado e o horário só reserva após o pagamento.</span>
                    </div>
                  </div>
                ) : null}
                <section className="agd-proposal" aria-labelledby="agd-proposal-title">
                  <h3 id="agd-proposal-title" className="agd-proposal-title">
                    Link pelo {channel}
                  </h3>
                  <NoticeLine notice={linkNotice} />
                  {canNotify ? (
                    <p className="agd-proposal-hint">
                      O cliente recebe o botão «Abrir agenda» (página inicial com as marcações) e escolhe o dia e a hora.
                      O horário escolhido aqui não fica reservado: só fica marcado depois de o cliente confirmar na página.
                    </p>
                  ) : null}
                </section>
                <Button
                  className="panel-btn panel-btn-primary agd-btn"
                  isDisabled={busy}
                  onPress={() => void run(() => sendClientWebLinkAction())}
                >
                  {busy ? 'Enviando link…' : 'Enviar link de agenda'}
                </Button>
              </>
            ) : p.requiresSignal && p.amountCents != null ? (
              <>
                <div className="agd-signal">
                  <div>
                    <span className="agd-signal-meta">Sinal · {service.name} · {slot.professionalName}</span>
                    <strong className="agd-signal-amount">{formatBrl(p.amountCents)}</strong>
                  </div>
                  <div className="agd-signal-side">
                    <span>{whenShort}</span>
                    <span>prazo {formatDeadline(p.deadlineSeconds)}</span>
                  </div>
                </div>
                <div className="agd-warn" role="note">
                  <Clock aria-hidden size={20} strokeWidth={2} />
                  <div>
                    <strong>Horário só é reservado após o pagamento</strong>
                    <span>Até lá ele continua livre para outras pessoas.</span>
                  </div>
                </div>
                <p className="panel-meta">A mensagem com o código Pix é enviada pelo Tredane na conversa.</p>
                {signalBlocked ? <p className="agd-note" role="note">{signalBlocked}</p> : null}
                <Button className="panel-btn panel-btn-primary agd-btn" isDisabled={busy || Boolean(signalBlocked)} onPress={() => void sendSignal()}>
                  {busy && !waiveOpen ? 'Enviando sinal…' : `Enviar sinal de ${formatBrl(p.amountCents)}`}
                </Button>
                <Button
                  className="panel-btn panel-btn-secondary agd-btn"
                  aria-expanded={waiveOpen}
                  isDisabled={busy}
                  onPress={() => {
                    setWaiveOpen((v) => !v)
                    setClientRequestId(crypto.randomUUID())
                  }}
                >
                  Confirmar sem sinal
                </Button>
                {waiveOpen ? (
                  <div className="agd-waive">
                    <span id="agd-waive-label" className="agd-field-label">Motivo para confirmar sem sinal (obrigatório)</span>
                    <div className="agd-pills" role="group" aria-labelledby="agd-waive-label">
                      {WAIVE_REASONS.map((r) => (
                        <button key={r} type="button" className="agd-pill" aria-pressed={waiveChip === r} onClick={() => setWaiveChip(r)}>
                          {r}
                        </button>
                      ))}
                    </div>
                    {waiveChip === 'Outro' ? (
                      <TextField className="panel-field" value={waiveOther} onChange={setWaiveOther} isRequired autoFocus>
                        <Label>Qual o motivo?</Label>
                        <Input autoComplete="off" />
                      </TextField>
                    ) : null}
                    <NoticeField
                      name={noticeName}
                      canNotify={canNotify}
                      hasConversation={Boolean(ctx.conversationId)}
                      windowOpen={p.window24?.open === true}
                      notify={notify}
                      setNotify={setNotifyByUser}
                      message={message}
                      setMessage={setMessage}
                    />
                    <Button className="panel-btn panel-btn-primary agd-btn" isDisabled={busy || !waiveReason} onPress={() => void confirmWithoutSignal()}>
                      {busy ? 'Confirmando…' : 'Confirmar sem sinal'}
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {p.reschedule ? (
                  <label className="panel-field">
                    Motivo
                    <select
                      value={rescheduleReason}
                      onChange={(e) => setRescheduleReason(e.target.value)}
                    >
                      {RESCHEDULE_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {changeReasonLabel(r)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <NoticeField
                  name={noticeName}
                  canNotify={canNotify}
                  hasConversation={Boolean(ctx.conversationId)}
                  windowOpen={p.window24?.open === true}
                  notify={notify}
                  setNotify={setNotifyByUser}
                  message={message}
                  setMessage={setMessage}
                />
                <Button className="panel-btn panel-btn-primary agd-btn" isDisabled={busy || (notify && !message.trim())} onPress={() => void confirm()}>
                  {busy
                    ? 'Confirmando…'
                    : p.reschedule
                      ? 'Confirmar remarcação'
                      : p.paidSignalMode
                        ? 'Confirmar com sinal pago'
                        : notify
                          ? 'Confirmar e enviar'
                          : 'Confirmar horário'}
                </Button>
              </>
            )}
          </div>
        </section>
  )
}

/**
 * DEC-372 (2): o único resumo do «Tudo certo?»: Cliente (nome e telefone), Serviço (nome e
 * duração), Quando (dia e hora, com quem e onde), um «Alterar» em cada, e o total.
 */
export function ReviewSummary(p: {
  client: { name: string | null; phone: string | null }
  service: { name: string; detail: string | null }
  when: { label: string; detail: string }
  totalCents: number | null
  onEdit: (row: FichaRow) => void
  canChangeClient: boolean
}) {
  const clientValue = p.client.name ?? p.client.phone ?? 'Cliente sem nome'
  const clientDetail = p.client.name && p.client.phone ? p.client.phone : null
  return (
    <dl className="agd-review-rows" aria-label="Resumo">
      <ReviewRow
        label="Cliente"
        value={clientValue}
        detail={clientDetail}
        onEdit={p.canChangeClient ? () => p.onEdit('cliente') : undefined}
      />
      <ReviewRow label="Serviço" value={p.service.name} detail={p.service.detail} onEdit={() => p.onEdit('servico')} />
      <ReviewRow label="Quando" value={p.when.label} detail={p.when.detail} onEdit={() => p.onEdit('quando')} />
      {p.totalCents != null ? (
        <div className="agd-review-total">
          <dt>Total</dt>
          <dd>{formatBrl(p.totalCents)}</dd>
        </div>
      ) : null}
    </dl>
  )
}

function ReviewRow({ label, value, detail, onEdit }: { label: string; value: string; detail?: string | null; onEdit?: () => void }) {
  return (
    <div className="agd-review-row">
      <dt>{label}</dt>
      <dd>
        <span className="agd-review-value">{value}</span>
        {detail ? <span className="agd-review-detail">{detail}</span> : null}
      </dd>
      {onEdit ? (
        <button type="button" className="agd-link agd-change" aria-label={`Alterar ${midSentence(label)}`} onClick={onEdit}>
          Alterar
        </button>
      ) : null}
    </div>
  )
}

/** DEC-372 (2): o que acontece com a mensagem à cliente, e porquê, numa linha e meia. */
function NoticeLine({ notice }: { notice: ReturnType<typeof reviewNotice> }) {
  return (
    <div className="agd-notice-line" role="note" data-sends={notice.sends || undefined}>
      {notice.sends ? (
        <CheckCheck aria-hidden size={20} strokeWidth={2} />
      ) : (
        <TriangleAlert aria-hidden size={20} strokeWidth={2} />
      )}
      <div>
        <strong>{notice.text}</strong>
        <span>{notice.reason}</span>
      </div>
    </div>
  )
}

function NoticeField(p: {
  name: string | null
  canNotify: boolean
  hasConversation: boolean
  windowOpen: boolean
  notify: boolean
  setNotify: (v: boolean) => void
  message: string
  setMessage: (v: string) => void
}) {
  const channel = useChannelName()
  const notice = reviewNotice({
    name: p.name,
    channel,
    hasConversation: p.hasConversation,
    windowOpen: p.windowOpen,
    notify: p.notify,
    what: 'aviso',
  })
  if (!p.canNotify) return <NoticeLine notice={notice} />
  return (
    <div className="agd-notice">
      <NoticeLine notice={notice} />
      <label className="agd-check">
        <input type="checkbox" checked={p.notify} onChange={(e) => p.setNotify(e.target.checked)} />
        <span>Enviar confirmação ao cliente pelo {channel}</span>
      </label>
      {p.notify ? (
        <TextField className="panel-field" value={p.message} onChange={p.setMessage}>
          <Label>Mensagem para o cliente ({channel})</Label>
          <TextArea className="agd-textarea" rows={4} />
          <span className="panel-field-hint">Enviada ao confirmar. Você pode editar o texto.</span>
        </TextField>
      ) : null}
    </div>
  )
}

function AgendarSuccess(props: {
  success: Success
  contact: Contact | null
  hasConversation: boolean
  onConversation: () => void
  onAgenda: () => void
}) {
  const channel = useChannelName()
  const { success } = props
  const ref = useRef<HTMLHeadingElement | null>(null)
  useEffect(() => ref.current?.focus(), [])
  const title =
    success.kind === 'signal'
      ? 'Sinal enviado'
      : success.kind === 'waived'
        ? 'Horário marcado sem sinal'
        : success.kind === 'rescheduled'
          ? 'Horário remarcado'
          : success.kind === 'proposed'
          ? 'Link enviado'
          : 'Horário marcado'
  const noticeText: Record<NoticeStatus, string> = {
    sent: success.kind === 'signal' ? 'Cobrança enviada' : 'Mensagem enviada',
    failed: 'Não enviada',
    off: 'Não enviada (desligado)',
    unavailable: 'Não enviada',
    proposed: 'Aguarda o cliente na página',
    proposal_handoff: 'Proposta preparada · janela fechada',
  }
  return (
    <div className="agd agd-success" data-screen="m04-agendar-sucesso">
      <div className="panel-scroll agd-success-body">
        <span className="agd-success-icon" aria-hidden="true">
          <Check size={32} strokeWidth={2.4} />
        </span>
        <h1 className="panel-title-lg" tabIndex={-1} ref={ref}>
          {title}
        </h1>
        {props.contact ? (
          <p className="panel-subtitle">{[props.contact.name, props.contact.phone].filter(Boolean).join(' · ')}</p>
        ) : null}
        {success.kind === 'signal' ? (
          <p className="agd-note" role="note">O horário só é reservado quando o Pix for pago.</p>
        ) : null}
        {success.kind === 'proposed' ? (
          <p className="agd-note" role="note">
            O horário e o atendimento só mudam depois de o cliente confirmar na página.
          </p>
        ) : null}
        <dl className="agd-table">
          <div className="agd-table-row"><dt>Serviço</dt><dd>{success.serviceLabel}</dd></div>
          <div className="agd-table-row"><dt>Profissional</dt><dd>{success.professionalName}</dd></div>
          <div className="agd-table-row"><dt>Quando</dt><dd>{success.whenLabel}</dd></div>
          <div className="agd-table-row">
            <dt>{channel}</dt>
            <dd
              data-notice={success.notice === 'proposed' || success.notice === 'sent' ? 'sent' : success.notice === 'failed' ? 'failed' : undefined}
              role={success.notice === 'failed' ? 'alert' : undefined}
            >
              {success.notice === 'sent' || success.notice === 'proposed' ? (
                <CheckCheck aria-hidden size={16} strokeWidth={2} />
              ) : null}
              {noticeText[success.notice]}
            </dd>
          </div>
        </dl>
        {success.notice === 'failed' && success.noticeDetail ? (
          <p className="panel-meta">{success.noticeDetail} A marcação continua confirmada.</p>
        ) : null}
        {success.notice === 'proposal_handoff' && success.noticeDetail ? (
          <p className="panel-meta">{success.noticeDetail}</p>
        ) : null}
        {success.kind === 'rescheduled' && success.notice === 'unavailable' && success.noticeDetail ? (
          <p className="panel-meta">{success.noticeDetail}</p>
        ) : null}
      </div>
      <footer className="panel-footer agd-footer">
        {props.hasConversation ? (
          <Button className="panel-btn panel-btn-primary agd-btn" onPress={props.onConversation}>
            Voltar à conversa
          </Button>
        ) : null}
        {success.kind !== 'proposed' ? (
          <Button
            className={`panel-btn ${props.hasConversation ? 'panel-btn-secondary' : 'panel-btn-primary'} agd-btn`}
            onPress={props.onAgenda}
          >
            Ver na agenda
          </Button>
        ) : null}
      </footer>
    </div>
  )
}
