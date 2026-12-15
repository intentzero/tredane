import { ArrowRightLeft, CalendarDays, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Menu, MenuItem, MenuTrigger, Popover, SearchField } from 'react-aria-components'
import type { OpportunityStage, PanelApi, PipelineOpportunity, PipelineStageCount } from '../../api'
import { getClinicTimezone, useClinicTimezone } from '../../clinicTimezone'
import { friendlyError } from '../../copy/errors'
import { navigatePanel } from '../../routes'
import { useOutsideClose } from '../../ui/useOutsideClose'
import { useKanbanFlip } from '../../../ui/useKanbanFlip'
import { ErrorState } from '../../states/StatusScreens'
import { ListSkeleton } from '../../states/ListSkeleton'
import { UndoToast, useToast } from '../../states/UndoToast'
import { useInboxRealtime } from '../../realtime/InboxRealtime'
import { isAiActorId } from '../../../../clinic/ai-actor'
import { avatarTone } from '../inbox/format'
import { AcompanhamentoDetail } from './AcompanhamentoDetail'
import { TERMINAL_WINDOW_LABEL, TerminalWindowNote } from './TerminalWindowNote'
import {
  CONFETTI,
  DUST,
  MOMENT_HOLD_MS,
  claimMoment,
  isActiveNow,
  momentFor,
  recentEntries,
  type BoardMoment,
} from './boardMoments'
import { canMoveCard, canUndoMove, moveIntent, shortDate, useClinicNames, boardColumnCount, notLoadedText, type BoardFilter } from './boardModel'

/** DEC-251: cartões visíveis por coluna antes de «Ver mais». */
const COLUMN_PREVIEW = 8
import {
  STAGE_LABELS,
  appointmentLine,
  linkedMissed,
  contactLabel,
  relativeTime,
} from './format'
import { AvatarMark } from '../../ui/AvatarMark'
import { useStaffLabel } from '../../team/TeamDirectory'
import { useDetailEntry } from '../../../ui/stepMotion'

/** Etapas com coluna própria, incluindo o destino terminal DEC-228. */
const MAIN_STAGES: OpportunityStage[] = [
  'novo_contato',
  'em_atendimento',
  'agendado',
  'concluido',
  'perdido',
]

type Filter = BoardFilter

const FILTER_LABEL: Record<Filter, string> = {
  all: 'Todos',
  mine: 'Minhas',
  unassigned: 'Sem responsável',
  needs_person: 'Precisa de alguém',
}

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  /** Contato aberto no painel (rota `…/acompanhamento/:id`). */
  openId?: string
}

/**
 * Acompanhar no desktop largo (≥ 1280 px): quadro com uma coluna por etapa em largura total,
 * barra de busca e filtros por cima e contato num painel que desliza da direita.
 * DEC-271(g) (Paulo, 11/12/2026; revê o «sem arrastar» da DEC-072): o cartão arrasta-se entre
 * Novo, Em atendimento e Agendado; soltar em Agendado abre o Agendar (a etapa só muda quando o
 * horário é confirmado, DEC-062); Concluído e Perdido só pelo menu do cartão («Mover», ou a
 * tecla M no cartão) ou pelo detalhe. Arrastar nunca é o único caminho (§3.1).
 */
export function AcompanhamentoWideBoard({ tenantId, api, generation, openId }: Props) {
  const staffName = useStaffLabel()
  useClinicTimezone(api, tenantId, generation)
  const [byStage, setByStage] = useState<Partial<Record<OpportunityStage, PipelineOpportunity[]>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [archived, setArchived] = useState<Partial<Record<OpportunityStage, number>>>({})
  // Contagens da etapa inteira, do servidor: o quadro só carrega até 100 cartões por etapa.
  const [serverCounts, setServerCounts] = useState<PipelineStageCount[]>([])
  const [activeContacts, setActiveContacts] = useState<number | null>(null)
  const [expanded, setExpanded] = useState<Partial<Record<OpportunityStage, boolean>>>({})
  const names = useClinicNames(api, tenantId, generation)
  const [viewerId, setViewerId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [professionals, setProfessionals] = useState<Array<{ id: string; name: string }>>([])
  const [profFilter, setProfFilter] = useState<string[]>([])
  const returnFocus = useRef<HTMLElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  // DEC-324: trocar de cartão com o painel aberto, o conteúdo esmaece e sobe 8 px.
  useDetailEntry(panelRef, openId ?? null, { fromEmpty: false })
  const boardRef = useRef<HTMLDivElement | null>(null)
  // DEC-305: momento ao entrar em Agendado (confete) ou Perdido (assenta em cinza), à chegada do voo.
  const [moments, setMoments] = useState<Record<string, BoardMoment>>({})
  const momentTimers = useRef<number[]>([])
  function showMoment(key: string, moment: BoardMoment, delayMs: number) {
    momentTimers.current.push(
      window.setTimeout(() => setMoments((cur) => ({ ...cur, [key]: moment })), delayMs),
      window.setTimeout(
        () =>
          setMoments((cur) => {
            const rest = { ...cur }
            delete rest[key]
            return rest
          }),
        delayMs + MOMENT_HOLD_MS,
      ),
    )
  }
  useEffect(() => () => momentTimers.current.forEach((t) => window.clearTimeout(t)), [])
  const { captureBeforeUpdate } = useKanbanFlip(boardRef, byStage, (moves, landsInMs) => {
    const now = Date.now()
    for (const m of moves) {
      const moment = momentFor(m.to)
      if (moment && claimMoment(m.key, m.to, now)) showMoment(m.key, moment, landsInMs)
    }
  })
  // DEC-305: «Conversa ativa» depende da hora. O relógio relê-se a cada 30 s e sempre que chegam
  // dados novos: um cartão com interação posterior ao último tique não pode ficar de fora.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  // Entrou há pouco sem que este quadro o visse mudar (voltar do Agendar, primeira leitura).
  useEffect(() => {
    if (!byStage) return
    const at = Date.now()
    setNow(at)
    for (const e of recentEntries(byStage, at)) showMoment(e.key, e.moment, 0)
  }, [byStage])
  const [dragging, setDragging] = useState<PipelineOpportunity | null>(null)
  const [overStage, setOverStage] = useState<OpportunityStage | null>(null)
  const notice = useToast()
  // ux-ui TEL-03 «Tempo real»: o cartão arrastado não se move por evento remoto até soltar.
  const dragActive = useRef(false)
  const reloadAfterDrag = useRef(false)
  useOutsideClose(panelRef, () => closePanel(), openId != null)

  async function load(opts?: { keep?: boolean }) {
    setError(null)
    try {
      const results = await Promise.all(
        MAIN_STAGES.map((stage) =>
          api.listPipelineOpportunities(
            tenantId,
            // Concluído e Perdido são etapas finais (oportunidade «closed»): sem isto vêm sempre vazias.
            { stage, limit: 100, includeClosed: stage === 'concluido' || stage === 'perdido' },
            { generation, expectGeneration: () => generation },
          ),
        ),
      )
      const next: Partial<Record<OpportunityStage, PipelineOpportunity[]>> = {}
      MAIN_STAGES.forEach((stage, i) => {
        next[stage] = results[i]?.opportunities ?? []
      })
      const older: Partial<Record<OpportunityStage, number>> = {}
      for (const c of results[0]?.counts ?? []) {
        if (c.archivedCount) older[c.stage] = c.archivedCount
      }
      captureBeforeUpdate()
      setByStage(next)
      setArchived(older)
      setServerCounts(results[0]?.counts ?? [])
      setActiveContacts(results[0]?.activeContactCount ?? null)
    } catch (err) {
      setError(friendlyError(err, 'Não conseguimos carregar. Tente de novo.'))
      // keep: true → não limpar o quadro (evita flash/skeleton em refetch ao vivo).
      if (!opts?.keep) setByStage(null)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, generation])

  // Debounce maior no wide (várias colunas): coalescer rajadas sem jitter.
  useInboxRealtime((signals) => {
    if (signals.length === 0) return
    if (dragActive.current) {
      reloadAfterDrag.current = true
      return
    }
    void load({ keep: true })
  }, 400)

  function endDrag(dropped: boolean) {
    dragActive.current = false
    setDragging(null)
    setOverStage(null)
    // Soltar já relê pelo moveCard; largar fora relê aqui o que chegou entretanto.
    if (reloadAfterDrag.current && !dropped) void load({ keep: true })
    reloadAfterDrag.current = false
  }

  useEffect(() => {
    let cancelled = false
    void api.getMe({ generation, expectGeneration: () => generation }).then(
      (me) => {
        if (!cancelled) setViewerId(me.clerkUserId)
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [api, generation])

  // Profissionais ativas da clínica para o filtro (pelo compromisso ligado ao cartão).
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const snap = await api.getClinicConfig(tenantId, { generation, expectGeneration: () => generation })
        if (cancelled) return
        setProfessionals(
          snap.resources
            .filter((r) => r.kind === 'professional' && r.active)
            .map((r) => ({ id: r.id, name: r.name })),
        )
      } catch {
        /* sem cadastro legível: o quadro segue sem o filtro por profissional */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [api, tenantId, generation])

  // Esc fecha o painel.
  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePanel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId])

  // Foco no painel ao abrir.
  useEffect(() => {
    if (openId) panelRef.current?.focus({ preventScroll: true })
  }, [openId])

  function openCard(card: PipelineOpportunity, el: HTMLElement | null) {
    if (openId === card.id) {
      closePanel()
      return
    }
    if (!openId) returnFocus.current = el
    navigatePanel({
      kind: 'area',
      area: 'acompanhamento',
      tenantId,
      section: 'detalhe',
      opportunityId: card.id,
    })
  }

  /** Mesmo caminho para soltar e para o menu (DEC-271(g)); o servidor decide conflitos. */
  async function moveCard(card: PipelineOpportunity, to: OpportunityStage, via: 'drop' | 'menu') {
    const intent = moveIntent(card, to, via)
    if (intent === 'none') return
    const name = contactLabel(card.contact.displayName, card.contact.waId)
    if (intent === 'schedule') {
      navigatePanel({
        kind: 'area',
        area: 'agenda',
        tenantId,
        section: 'agendar',
        conversationId: card.conversationId,
        contactId: card.contactId,
        opportunityId: card.id,
      })
      return
    }
    setError(null)
    notice.dismiss()
    // Otimista: o cartão já aparece na coluna nova; se o servidor recusar, a releitura repõe-no.
    captureBeforeUpdate()
    setByStage((cur) => {
      if (!cur) return cur
      const from = (cur[card.stage] ?? []).filter((c) => c.id !== card.id || c.cardKind === 'open_attendance')
      return { ...cur, [card.stage]: from, [to]: [{ ...card, stage: to }, ...(cur[to] ?? [])] }
    })
    let failure: string | null = null
    try {
      const res = await api.movePipelineStage(
        tenantId,
        card.id,
        { toStage: to, expectedUpdatedAt: card.updatedAt },
        { generation, expectGeneration: () => generation },
      )
      const from = card.stage
      notice.show(
        `${name} foi para ${STAGE_LABELS[to]}.`,
        canUndoMove(from, to) ? () => void undoMove(card.id, name, from, res.opportunity.updatedAt) : undefined,
      )
    } catch (err) {
      failure = friendlyError(err, `Não foi possível mover ${name}. Continua em ${STAGE_LABELS[card.stage]}.`)
    }
    // A releitura repõe o quadro do servidor (e limpa o erro); o aviso de falha vem depois dela.
    await load({ keep: true })
    if (failure) setError(failure)
  }

  /** Desfazer (DEC-272): volta à etapa de antes com a versão que o servidor devolveu. */
  async function undoMove(id: string, name: string, back: OpportunityStage, version: number) {
    setError(null)
    let failure: string | null = null
    try {
      await api.movePipelineStage(
        tenantId,
        id,
        { toStage: back, expectedUpdatedAt: version, note: 'Desfeito no quadro' },
        { generation, expectGeneration: () => generation },
      )
      notice.show(`${name} voltou para ${STAGE_LABELS[back]}.`)
    } catch (err) {
      failure = friendlyError(err, `Não foi possível desfazer. ${name} continua onde estava.`)
    }
    await load({ keep: true })
    if (failure) setError(failure)
  }

  function closePanel() {
    navigatePanel({ kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' })
    returnFocus.current?.focus?.({ preventScroll: true })
  }

  const needle = q.trim().toLowerCase()

  function visible(card: PipelineOpportunity): boolean {
    if (needle) {
      const name = contactLabel(card.contact.displayName, card.contact.waId).toLowerCase()
      if (!name.includes(needle) && !card.contact.waId.includes(needle)) return false
    }
    if (profFilter.length > 0) {
      // Só cartões com compromisso ligado têm profissional (#254).
      if (!card.linkedAppointment || !profFilter.includes(card.linkedAppointment.professionalId)) return false
    }
    if (filter === 'mine') return viewerId != null && card.assigneeClerkUserId === viewerId
    if (filter === 'unassigned') return card.assigneeClerkUserId == null
    if (filter === 'needs_person') return card.needsPerson === true
    return true
  }

  if (error && !byStage) {
    return (
      <ErrorState
        title="Não foi possível carregar o Acompanhamento"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    )
  }
  if (!byStage) return <ListSkeleton label="Carregando acompanhamento…" />

  const all = MAIN_STAGES.flatMap((s) => byStage[s] ?? [])
  // DEC-187: «contatos em andamento» = contactos distintos (gémeo não duplica o total).
  const total =
    activeContacts ??
    new Set(
      all
        .filter((c) => c.stage !== 'concluido' && c.stage !== 'perdido')
        .map((c) => c.contactId),
    ).size
  const narrowed = needle.length > 0 || profFilter.length > 0
  const serverOf = (stage: OpportunityStage) => serverCounts.find((c) => c.stage === stage)
  /** Soma das colunas para um filtro: etapa inteira pelo servidor; finais pelo que está carregado. */
  const sumFor = (f: Filter, loaded: (c: PipelineOpportunity) => boolean) =>
    MAIN_STAGES.reduce(
      (n, stage) =>
        n + boardColumnCount(serverOf(stage), f, (byStage[stage] ?? []).filter(loaded).length, narrowed),
      0,
    )
  const proCount = (id: string) =>
    all.filter(
      (c) =>
        c.cardKind !== 'open_attendance' &&
        c.linkedAppointment?.professionalId === id,
    ).length
  const profNames = professionals.filter((p) => profFilter.includes(p.id)).map((p) => p.name)
  const counts: Record<Filter, number> = {
    all: sumFor('all', () => true),
    mine: viewerId ? sumFor('mine', (c) => c.assigneeClerkUserId === viewerId) : 0,
    unassigned: sumFor('unassigned', (c) => c.assigneeClerkUserId == null),
    needs_person: sumFor('needs_person', (c) => c.needsPerson === true),
  }

  function columnSub(stage: OpportunityStage, cards: PipelineOpportunity[]): { text: string; tone?: 'warn' } {
    const window = TERMINAL_WINDOW_LABEL[stage]
    if (window) return { text: window }
    if (stage === 'em_atendimento') {
      const waiting = boardColumnCount(
        serverOf(stage),
        'needs_person',
        cards.filter((c) => c.needsPerson === true).length,
        narrowed || filter !== 'all',
      )
      if (waiting > 0) return { text: waiting === 1 ? '1 espera a equipe' : `${waiting} esperam a equipe`, tone: 'warn' }
      return { text: cards.length > 0 ? 'Ninguém à espera da equipe' : '' }
    }
    if (stage === 'agendado') {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: getClinicTimezone() })
      const n = cards.filter(
        (c) =>
          c.linkedAppointment?.startsAt != null &&
          new Date(c.linkedAppointment.startsAt).toLocaleDateString('en-CA', { timeZone: getClinicTimezone() }) === today,
      ).length
      return { text: n > 0 ? `${n} hoje` : '' }
    }
    return { text: '' }
  }

  return (
    <div className="acomp-wide" data-panel={openId ? 'open' : 'closed'}>
      <div className="acomp-wide-bar">
        <span className="panel-subtitle">{total} contatos em andamento</span>
        <SearchField
          className="acomp-wide-search"
          aria-label="Buscar contato"
          value={q}
          onChange={setQ}
        >
          <Search aria-hidden size={16} strokeWidth={2} className="inbox-search-icon" />
          <Input className="inbox-search-input" placeholder="Buscar contato" autoComplete="off" />
        </SearchField>
        <div className="acomp-wide-filters" role="toolbar" aria-label="Filtros">
          {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
            <Button
              key={f}
              className={`panel-chip${f === 'needs_person' && counts.needs_person > 0 ? ' panel-chip--warn' : ''}`}
              aria-pressed={filter === f}
              onPress={() => setFilter(f)}
            >
              {FILTER_LABEL[f]}
              <span
                className={`panel-chip-count${
                  f === 'needs_person' && counts.needs_person > 0 ? ' panel-chip-count--warn' : ''
                }`}
              >
                {counts[f]}
              </span>
            </Button>
          ))}
        </div>
        {professionals.length > 1 ? (
          <div className="acomp-wide-filters" role="group" aria-label="Filtrar por profissional">
            {professionals.map((p) => (
              <Button
                key={p.id}
                className="panel-chip"
                aria-pressed={profFilter.includes(p.id)}
                onPress={() =>
                  setProfFilter((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]))
                }
              >
                {p.name}
                <span className="panel-chip-count">{proCount(p.id)}</span>
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {profNames.length > 0 ? (
        <p className="acomp-wide-note" role="status">
          Mostrando só quem já tem horário com {profNames.join(' e ')}.{' '}
          <button type="button" onClick={() => setProfFilter([])}>
            Limpar
          </button>
        </p>
      ) : null}

      {error ? (
        <p className="acomp-banner-error" role="alert">
          {error}
        </p>
      ) : null}

      <div ref={boardRef} className="acomp-wide-board" role="group" aria-label="Quadro por etapa">
          {MAIN_STAGES.map((stage) => {
          const cards = (byStage[stage] ?? []).filter(visible)
          const shown = expanded[stage] ? cards : cards.slice(0, COLUMN_PREVIEW)
          const hidden = cards.length - shown.length
          const sub = columnSub(stage, cards)
          const columnCount = boardColumnCount(serverOf(stage), filter, cards.length, narrowed)
          // O quadro só traz os mais recentes: o resto da etapa não está nesta coluna.
          const notLoaded = Math.max(0, columnCount - cards.length)
          return (
            <section
              key={stage}
              className="acomp-col"
              data-stage={stage}
              data-drop={
                dragging == null || dragging.stage === stage
                  ? undefined
                  : moveIntent(dragging, stage, 'drop') === 'none'
                    ? 'no'
                    : overStage === stage
                      ? 'over'
                      : 'ok'
              }
              aria-label={`${STAGE_LABELS[stage]}, ${columnCount}`}
              onDragOver={(e) => {
                if (!dragging || moveIntent(dragging, stage, 'drop') === 'none') return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (overStage !== stage) setOverStage(stage)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setOverStage((cur) => (cur === stage ? null : cur))
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                const card = dragging
                const intent = card ? moveIntent(card, stage, 'drop') : 'none'
                endDrag(intent === 'move')
                if (card) void moveCard(card, stage, 'drop')
              }}
            >
              <h2 className="acomp-col-head">
                <span className="acomp-col-dot" aria-hidden />
                {STAGE_LABELS[stage]}
                {stage === 'agendado' && Object.values(moments).includes('won') ? (
                  <span className="acomp-col-plus" aria-hidden>
                    +1
                  </span>
                ) : null}
                <span className="acomp-col-count">{columnCount}</span>
              </h2>
              <p className="acomp-col-sub" data-tone={sub.tone}>
                {dragging && dragging.stage !== stage
                  ? moveIntent(dragging, stage, 'drop') === 'schedule'
                    ? 'Solte para agendar'
                    : moveIntent(dragging, stage, 'drop') === 'move'
                      ? 'Solte para mover'
                      : 'Pelo menu ou pelo detalhe'
                  : sub.text}
              </p>
              <div className="acomp-col-list">
                {shown.map((card) => {
                  const name = contactLabel(card.contact.displayName, card.contact.waId)
                  const isAttendanceTwin = card.cardKind === 'open_attendance'
                  const aptCount = card.futureAppointmentCount ?? 0
                  const needsPerson = card.needsPerson === true
                  const pendingPix = card.stage === 'em_atendimento' && card.hasPendingPix === true
                  const terminal = card.stage === 'concluido' || card.stage === 'perdido'
                  const movable = canMoveCard(card)
                  const cardKey = card.boardKey ?? card.id
                  const active = isActiveNow(card, now)
                  const moment = moments[cardKey]
                  return (
                    <div
                      key={cardKey}
                      className="acomp-card-wrap"
                      data-flip-key={cardKey}
                      data-dragging={dragging?.id === card.id && movable ? 'true' : undefined}
                      data-moment={moment}
                      draggable={movable}
                      onDragStart={(e) => {
                        if (!movable) return
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', name)
                        dragActive.current = true
                        setDragging(card)
                      }}
                      onDragEnd={() => endDrag(false)}
                    >
                    <button
                      type="button"
                      className={`acomp-card${openId === card.id ? ' acomp-card--open' : ''}${needsPerson || pendingPix ? ' acomp-card--needs-person' : ''}`}
                      aria-label={`Abrir ${name}${needsPerson ? '. Precisa de alguém' : ''}${active ? '. Conversa ativa' : ''}`}
                      data-active={active ? 'true' : undefined}
                      aria-expanded={openId === card.id}
                      aria-controls="acomp-panel"
                      data-card-kind={card.cardKind ?? 'cycle'}
                      aria-keyshortcuts={movable ? 'M' : undefined}
                      onClick={(e) => openCard(card, e.currentTarget)}
                      onKeyDown={(e) => {
                        if (!movable || e.metaKey || e.ctrlKey || e.altKey) return
                        if (e.key === 'm' || e.key === 'M') {
                          e.preventDefault()
                          // O mesmo botão «Mover»: o menu abre com o foco dentro, como por teclado.
                          e.currentTarget.parentElement
                            ?.querySelector<HTMLButtonElement>('.acomp-card-move')
                            ?.click()
                        }
                      }}
                    >
                      <span className="acomp-card-top">
                        <span
                          className={`inbox-avatar inbox-avatar--sm inbox-avatar--${avatarTone(name)}`}
                          aria-hidden
                        >
                          <AvatarMark label={name} />
                          {active ? <span className="acomp-live-dot" /> : null}
                        </span>
                        <span className="acomp-card-name">{name}</span>
                        {!isAttendanceTwin && card.stage === 'agendado' && aptCount > 1 ? (
                          <span
                            className="acomp-apt-count"
                            title={`${aptCount} horários confirmados`}
                            aria-label={`${aptCount} horários confirmados`}
                          >
                            {aptCount}
                          </span>
                        ) : null}
                        <span className="acomp-card-time">{relativeTime(card.lastInteractionAt)}</span>
                      </span>
                      {!isAttendanceTwin && names.service(card.linkedAppointment?.serviceId) ? (
                        <span className="acomp-card-svc">
                          {names.service(card.linkedAppointment?.serviceId)}
                        </span>
                      ) : null}
                      {isAttendanceTwin ? (
                        <span className="acomp-card-line">Atendimento em curso</span>
                      ) : card.linkedAppointment?.startsAt != null &&
                        !card.missingAppointment &&
                        !linkedMissed(card.linkedAppointment) ? (
                        <span className="acomp-card-when">
                          <CalendarDays aria-hidden size={13} strokeWidth={2.2} />
                          {appointmentLine(card.linkedAppointment.startsAt, false)}
                        </span>
                      ) : card.stage === 'agendado' || card.linkedAppointment ? (
                        <span className="acomp-card-line">
                          {appointmentLine(
                            card.linkedAppointment?.startsAt,
                            card.missingAppointment,
                            linkedMissed(card.linkedAppointment),
                          )}
                        </span>
                      ) : null}
                      {active ? (
                        <span className="acomp-live">
                          <span className="acomp-live-dots" aria-hidden>
                            <i />
                            <i />
                            <i />
                          </span>
                          Conversa ativa
                        </span>
                      ) : null}
                      <span className="acomp-card-foot">
                        {needsPerson ? (
                          <span className="acomp-chip-needs-person">Precisa de alguém</span>
                        ) : null}
                        {pendingPix ? (
                          <span className="acomp-chip-pix">Aguardando Pix</span>
                        ) : null}
                        {(card.stage === 'concluido' || card.stage === 'perdido') &&
                        card.nextAppointmentStartsAt != null ? (
                          <span className="acomp-m-back">Volta {shortDate(card.nextAppointmentStartsAt)}</span>
                        ) : null}
                        {terminal ? null : !needsPerson && !pendingPix && isAiActorId(card.assigneeClerkUserId) ? (
                          <span className="acomp-chip-ai">IA</span>
                        ) : !needsPerson && !pendingPix && (card.assigneeClerkUserId || card.assigneeDisplayName) ? (
                          <span>{staffName(card.assigneeClerkUserId, card.assigneeDisplayName, 'Equipe')}</span>
                        ) : !needsPerson && !pendingPix ? (
                          <span className="acomp-card-unassigned">Sem responsável</span>
                        ) : null}
                      </span>
                    </button>
                    {moment === 'won' ? (
                      <span className="acomp-confetti" aria-hidden>
                        {CONFETTI.map((p, i) => (
                          <i
                            key={i}
                            style={{ ['--burst-dx' as string]: `${p.dx}px`, ['--burst-dy' as string]: `${p.dy}px`, ['--burst-r' as string]: `${p.r}deg` }}
                          />
                        ))}
                      </span>
                    ) : moment === 'lost' ? (
                      <span className="acomp-dust" aria-hidden>
                        {DUST.map((d, i) => (
                          <i key={i} style={{ left: `${d.x}%`, ['--dust-dx' as string]: `${d.dx}px` }} />
                        ))}
                      </span>
                    ) : null}
                    {movable ? (
                      <MenuTrigger>
                        <Button className="acomp-card-move" aria-label={`Mover ${name}`}>
                          <ArrowRightLeft aria-hidden size={16} strokeWidth={2} />
                        </Button>
                        <Popover className="panel-popover" placement="bottom end">
                          <Menu
                            className="panel-menu"
                            aria-label={`Mover ${name} para`}
                            autoFocus="first"
                            onAction={(key) => void moveCard(card, key as OpportunityStage, 'menu')}
                          >
                            {MAIN_STAGES.filter((st) => st !== card.stage).map((st) => (
                              <MenuItem
                                key={st}
                                id={st}
                                className={`panel-menu-item${st === 'perdido' ? ' panel-menu-item--danger' : ''}`}
                              >
                                {st === 'agendado' ? 'Agendar horário…' : `Mover para ${STAGE_LABELS[st]}`}
                              </MenuItem>
                            ))}
                          </Menu>
                        </Popover>
                      </MenuTrigger>
                    ) : null}
                    </div>
                  )
                })}
                {hidden > 0 ? (
                  <button
                    type="button"
                    className="acomp-col-more"
                    onClick={() => setExpanded((cur) => ({ ...cur, [stage]: true }))}
                  >
                    Ver mais {hidden}
                  </button>
                ) : null}
                {notLoaded > 0 && (hidden === 0 || expanded[stage]) ? (
                  <div className="acomp-archive-note" data-stage={stage}>
                    <p>{notLoadedText(notLoaded)}</p>
                  </div>
                ) : null}
                <TerminalWindowNote tenantId={tenantId} stage={stage} archivedCount={archived[stage]} />
              </div>
            </section>
          )
        })}
      </div>

      {openId ? (
        <aside
          id="acomp-panel"
          ref={panelRef}
          tabIndex={-1}
          className="acomp-panel"
          aria-label="Contato em andamento"
        >
          <AcompanhamentoDetail
            key={openId}
            tenantId={tenantId}
            opportunityId={openId}
            api={api}
            generation={generation}
            onClose={closePanel}
            onChanged={() => void load()}
          />
        </aside>
      ) : null}
      <UndoToast toast={notice.toast} onDismiss={notice.dismiss} />
    </div>
  )
}
