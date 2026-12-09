import { avatarTone, initials } from '../inbox/format'
import { CalendarDays, CircleAlert, MessageCircle } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Button, Tab, TabList, Tabs } from 'react-aria-components'
import type {
  OpportunityStage,
  PanelApi,
  PipelineOpportunity,
  PipelineStageCount,
} from '../../api'
import { useClinicTimezone } from '../../clinicTimezone'
import { PanelApiError } from '../../api'
import { navigatePanel } from '../../routes'
import { EmptyState, ErrorState } from '../../states/StatusScreens'
import {
  STAGE_ORDER,
  STAGE_TAB_LABELS,
  appointmentLine,
  contactLabel,
  relativeTime,
} from './format'
import { MoveSheet } from './MoveSheet'
import { TERMINAL_WINDOW_LABEL, TerminalWindowNote } from './TerminalWindowNote'
import {
  OPEN_GROUP_LABEL,
  groupByDay,
  groupOpenCards,
  shortDate,
  shortTime,
  stageSegments,
  useClinicNames,
} from './boardModel'
import { isAiActorId } from '../../../../clinic/ai-actor'
import { friendlyError } from '../../copy/errors'
import { ListSkeleton } from '../../states/ListSkeleton'
import { useInboxRealtime } from '../../realtime/InboxRealtime'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
}

export function AcompanhamentoBoard({ tenantId, api, generation }: Props) {
  const [stage, setStage] = useState<OpportunityStage>('em_atendimento')
  const [items, setItems] = useState<PipelineOpportunity[] | null>(null)
  const [counts, setCounts] = useState<PipelineStageCount[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [movingCard, setMovingCard] = useState<PipelineOpportunity | null>(null)
  const [moveBusy, setMoveBusy] = useState(false)
  const [moveError, setMoveError] = useState<string | null>(null)
  const [tabsScrolled, setTabsScrolled] = useState(false)
  const tabListRef = useRef<HTMLDivElement | null>(null)
  // Datas no fuso da clínica (Agenda → Horários).
  useClinicTimezone(api, tenantId, generation)
  const names = useClinicNames(api, tenantId, generation)
  const [linkSent, setLinkSent] = useState<Record<string, string>>({})
  const [sendingId, setSendingId] = useState<string | null>(null)

  // DEC-202 / DEC-251: a equipe envia «Abrir agenda» a quem concluiu e ainda não voltou a marcar.
  async function sendAgenda(card: PipelineOpportunity) {
    setSendingId(card.id)
    try {
      const res = await api.sendClientWebLink(
        tenantId,
        { conversationId: card.conversationId, purpose: 'agendar' },
        { generation, expectGeneration: () => generation },
      )
      const msg =
        res.status === 'sent'
          ? 'Link da agenda enviado.'
          : res.status === 'window_closed'
            ? 'Fora das 24 h do WhatsApp: escreva pela conversa.'
            : 'Não foi possível enviar o link agora.'
      setLinkSent((cur) => ({ ...cur, [card.id]: msg }))
    } catch (err) {
      setLinkSent((cur) => ({ ...cur, [card.id]: friendlyError(err, 'Não foi possível enviar o link agora.') }))
    } finally {
      setSendingId(null)
    }
  }

  // Pin da etapa activa ao início da faixa (TR-310 / mock Acompanhar mobile).
  useEffect(() => {
    const list = tabListRef.current
    if (!list) return
    const active = list.querySelector<HTMLElement>(
      '[data-selected="true"], [aria-selected="true"]',
    )
    if (!active) return
    const listPad = parseFloat(getComputedStyle(list).paddingInlineStart) || 0
    const nextLeft = active.offsetLeft - listPad
    if (Math.abs(list.scrollLeft - nextLeft) > 1) {
      list.scrollLeft = Math.max(0, nextLeft)
    }
    setTabsScrolled(list.scrollLeft > 0)
  }, [stage, counts])

  useEffect(() => {
    const list = tabListRef.current
    if (!list) return
    const onScroll = () => setTabsScrolled(list.scrollLeft > 0)
    onScroll()
    list.addEventListener('scroll', onScroll, { passive: true })
    return () => list.removeEventListener('scroll', onScroll)
  }, [counts])

  async function load(opts?: { keep?: boolean }) {
    if (!opts?.keep) setLoading(true)
    setError(null)
    try {
      const res = await api.listPipelineOpportunities(
        tenantId,
        // Concluído e Perdido são etapas finais (oportunidade «closed»): sem isto vêm sempre vazias.
        { stage, limit: 100, includeClosed: stage === 'concluido' || stage === 'perdido' },
        { generation, expectGeneration: () => generation },
      )
      setItems(res.opportunities)
      setCounts(res.counts)
    } catch (err) {
      setError(friendlyError(err, 'Não conseguimos carregar. Tente de novo.'))
      if (!opts?.keep) setItems(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, generation, stage])

  // Qualquer sinal aceite (mensagem/IA/etapa/compromisso/exclusão): refetch sem flash.
  useInboxRealtime((signals) => {
    if (signals.length === 0) return
    void load({ keep: true })
  }, 400)

  async function handleMove(toStage: OpportunityStage) {
    if (!movingCard || !items) return
    const card = movingCard
    setMoveBusy(true)
    setMoveError(null)
    // Optimistic: cartão some da lista atual («Movendo…»).
    const previous = items
    setItems(items.filter((o) => o.id !== card.id))
    try {
      await api.movePipelineStage(
        tenantId,
        card.id,
        { toStage, expectedUpdatedAt: card.updatedAt },
        { generation, expectGeneration: () => generation },
      )
      setMovingCard(null)
      await load({ keep: true })
    } catch (err) {
      // Falha preserva estado anterior visível (AC).
      setItems(previous)
      const msg =
        err instanceof PanelApiError && err.status === 409
          ? 'Outra sessão atualizou este contato. Estado anterior restaurado.'
          : friendlyError(err, 'Não foi possível mover. Tente de novo.')
      setMoveError(msg)
    } finally {
      setMoveBusy(false)
    }
  }

  if (loading && !items) {
    return <ListSkeleton label="Carregando acompanhamento…" />
  }

  if (error && !items) {
    return (
      <ErrorState
        title="Não foi possível carregar o Acompanhamento"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    )
  }

  const list = items ?? []
  const countMap = new Map((counts ?? []).map((c) => [c.stage, c.count]))
  const stageTotal = countMap.get(stage) ?? 0
  const archivedCount = (counts ?? []).find((c) => c.stage === stage)?.archivedCount
  const windowLabel = TERMINAL_WINDOW_LABEL[stage]
  // Soma de cartões (DEC-187: gémeo de atendimento conta na coluna cedo).
  const totalOpen = (counts ?? [])
    .filter((c) => c.stage !== 'concluido' && c.stage !== 'perdido')
    .reduce((n, c) => n + c.count, 0)
  const segments = stageSegments(counts, STAGE_ORDER)
  const segmentTotal = segments.reduce((n, s) => n + s.count, 0)

  const openDetail = (card: PipelineOpportunity) =>
    navigatePanel({
      kind: 'area',
      area: 'acompanhamento',
      tenantId,
      section: 'detalhe',
      opportunityId: card.id,
    })
  const openConversation = (card: PipelineOpportunity) =>
    navigatePanel({
      kind: 'area',
      area: 'conversas',
      tenantId,
      section: 'thread',
      conversationId: card.conversationId,
    })
  const startMove = (card: PipelineOpportunity) => {
    setMoveError(null)
    setMovingCard(card)
  }

  /** Linha sob o nome: serviço e horário quando há; em atendimento sem horário, nada a repetir. */
  function serviceLine(card: PipelineOpportunity): string | null {
    if (card.cardKind === 'open_attendance') return 'Atendimento em curso'
    const svc = names.service(card.linkedAppointment?.serviceId)
    if (card.stage === 'agendado') {
      // Sem compromisso: o aviso «Sem compromisso vinculado» já diz isso (DEC-040).
      if (card.missingAppointment || !card.linkedAppointment) return null
      return svc
    }
    if (card.linkedAppointment?.changeReason === 'nao_compareceu') {
      return appointmentLine(card.linkedAppointment.startsAt, false, 'nao_compareceu')
    }
    return svc
  }

  function avatar(name: string, size: 'sm' | 'md') {
    return (
      <span
        className={`inbox-avatar inbox-avatar--${size === 'md' ? 'md' : 'sm'} inbox-avatar--${avatarTone(name)} acomp-m-avatar acomp-m-avatar--${size}`}
        aria-hidden
      >
        {initials(name)}
      </span>
    )
  }

  function urgentCard(card: PipelineOpportunity) {
    const name = contactLabel(card.contact.displayName, card.contact.waId)
    const pendingPix = card.stage === 'em_atendimento' && card.hasPendingPix === true
    const isTwin = card.cardKind === 'open_attendance'
    return (
      <article className="acomp-m-card acomp-m-card--urgent" data-card-kind={card.cardKind ?? 'cycle'}>
        <div className="acomp-m-top">
          {avatar(name, 'md')}
          <div className="acomp-m-body">
            <div className="acomp-m-titleline">
              <button type="button" className="acomp-m-name" aria-label={`Abrir ${name}`} onClick={() => openDetail(card)}>
                {name}
              </button>
              <span className="acomp-m-time acomp-m-time--warn">{relativeTime(card.lastInteractionAt)}</span>
            </div>
            {serviceLine(card) ? <span className="acomp-m-meta">{serviceLine(card)}</span> : null}
          </div>
        </div>
        <div className="acomp-m-flags">
          {card.needsPerson ? <span className="acomp-chip-needs-person">Precisa de alguém</span> : null}
          {pendingPix ? <span className="acomp-chip-pix">Aguardando Pix</span> : null}
          {card.missingAppointment ? (
            <span className="acomp-warn">
              <CircleAlert aria-hidden size={14} strokeWidth={2.4} />
              Sem compromisso vinculado
            </span>
          ) : null}
        </div>
        <div className="acomp-m-actions">
          <Button
            className="panel-btn-primary acomp-m-primary"
            aria-label={`Abrir conversa de ${name}`}
            onPress={() => openConversation(card)}
          >
            Abrir conversa
          </Button>
          {isTwin ? null : (
            <Button className="panel-move" aria-label={`Mover ${name}`} onPress={() => startMove(card)}>
              Mover
            </Button>
          )}
        </div>
      </article>
    )
  }

  function compactCard(card: PipelineOpportunity) {
    const name = contactLabel(card.contact.displayName, card.contact.waId)
    const isTwin = card.cardKind === 'open_attendance'
    const aptCount = card.futureAppointmentCount ?? 0
    const booked =
      !isTwin &&
      card.stage === 'agendado' &&
      card.linkedAppointment?.startsAt != null &&
      !card.missingAppointment &&
      card.linkedAppointment.changeReason !== 'nao_compareceu'
    const owner = isAiActorId(card.assigneeClerkUserId) ? (
      <span className="acomp-chip-ai">IA</span>
    ) : card.assigneeDisplayName ? (
      <span className="acomp-m-owner">{card.assigneeDisplayName}</span>
    ) : (
      <span className="acomp-m-owner acomp-m-owner--none">Sem responsável</span>
    )
    return (
      <article className="acomp-m-card" data-card-kind={card.cardKind ?? 'cycle'}>
        <div className="acomp-m-top">
          {avatar(name, 'sm')}
          <div className="acomp-m-body">
            <div className="acomp-m-titleline">
              <button type="button" className="acomp-m-name" aria-label={`Abrir ${name}`} onClick={() => openDetail(card)}>
                {name}
              </button>
              {aptCount > 1 && card.stage === 'agendado' && !isTwin ? (
                <span className="acomp-apt-count" title={`${aptCount} horários confirmados`} aria-label={`${aptCount} horários confirmados`}>
                  {aptCount}
                </span>
              ) : null}
              <span className="acomp-m-time">{relativeTime(card.lastInteractionAt)}</span>
            </div>
            {serviceLine(card) ? <span className="acomp-m-meta">{serviceLine(card)}</span> : null}
            {booked ? (
              <span className="acomp-card-when">
                <CalendarDays aria-hidden size={13} strokeWidth={2.2} />
                {appointmentLine(card.linkedAppointment!.startsAt, false)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="acomp-m-foot">
          <div className="acomp-m-flags">
              {owner}
              {card.missingAppointment ? (
                <span className="acomp-warn">
                  <CircleAlert aria-hidden size={14} strokeWidth={2.4} />
                  Sem compromisso vinculado
                </span>
              ) : null}
          </div>
          <Button className="acomp-m-icon-btn" aria-label={`Abrir conversa de ${name}`} onPress={() => openConversation(card)}>
            <MessageCircle aria-hidden size={18} strokeWidth={2} />
          </Button>
          {isTwin ? null : (
            <Button className="panel-move" aria-label={`Mover ${name}`} onPress={() => startMove(card)}>
              Mover
            </Button>
          )}
        </div>
      </article>
    )
  }

  function terminalRow(card: PipelineOpportunity) {
    const name = contactLabel(card.contact.displayName, card.contact.waId)
    const apt = card.linkedAppointment
    const svc = names.service(apt?.serviceId)
    const pro = names.professional(apt?.professionalId)
    const detail =
      apt?.changeReason === 'nao_compareceu'
        ? appointmentLine(apt.startsAt, false, apt.changeReason)
        : [svc, apt ? shortTime(apt.startsAt) : null, pro ? `com ${pro}` : null].filter(Boolean).join(' · ') ||
          (card.stage === 'perdido' ? 'Sem horário marcado' : 'Atendimento concluído')
    const sendState = linkSent[card.id]
    return (
      <article className="acomp-m-row" data-card-kind={card.cardKind ?? 'cycle'}>
        {avatar(name, 'sm')}
        <div className="acomp-m-body">
          <button type="button" className="acomp-m-name" aria-label={`Abrir ${name}`} onClick={() => openDetail(card)}>
            {name}
          </button>
          <span className="acomp-m-meta">{detail}</span>
          {sendState ? (
            <span className="acomp-m-sent" role="status">
              {sendState}
            </span>
          ) : null}
        </div>
        {card.nextAppointmentStartsAt != null ? (
          <span className="acomp-m-back">Volta {shortDate(card.nextAppointmentStartsAt)}</span>
        ) : card.stage === 'concluido' && !sendState ? (
          <Button
            className="panel-btn-secondary acomp-m-send"
            aria-label={`Enviar agenda para ${name}`}
            isDisabled={sendingId === card.id}
            onPress={() => void sendAgenda(card)}
          >
            Enviar agenda
          </Button>
        ) : null}
      </article>
    )
  }

  return (
    <div className="acomp-root">
      <header className="panel-header-root acomp-header">
        {segmentTotal > 0 ? (
          <section className="acomp-strip" aria-label="Contatos por etapa">
            <div className="acomp-strip-head">
              <span className="acomp-strip-label">Agora no quadro</span>
              <span className="acomp-strip-total">{totalOpen} em andamento</span>
            </div>
            <div className="acomp-strip-bar" aria-hidden>
              {segments
                .filter((s) => s.count > 0)
                .map((s) => (
                  <span key={s.stage} className="acomp-strip-seg" data-stage={s.stage} style={{ flexGrow: s.count }} />
                ))}
            </div>
            <p className="acomp-strip-legend">
              {segments.map((s) => `${STAGE_TAB_LABELS[s.stage]} ${s.count}`).join(' · ')}
            </p>
          </section>
        ) : null}
        <span className="panel-subtitle">
          {windowLabel
            ? `${stageTotal} · ${windowLabel.toLowerCase()}`
            : `${stageTotal} nesta etapa · ${totalOpen} em andamento`}
        </span>
        <Tabs
          selectedKey={stage}
          onSelectionChange={(key) => {
            if (typeof key === 'string') setStage(key as OpportunityStage)
          }}
        >
          <TabList
            ref={tabListRef}
            className={`panel-tabs acomp-tabs${tabsScrolled ? ' is-scrolled' : ''}`}
            aria-label="Etapas"
          >
            {STAGE_ORDER.map((id) => (
              <Tab key={id} id={id} className="panel-chip" data-stage={id}>
                <span className="acomp-col-dot" data-stage={id} aria-hidden />
                {STAGE_TAB_LABELS[id]}
                <span className="panel-chip-count">{countMap.get(id) ?? 0}</span>
              </Tab>
            ))}
          </TabList>
        </Tabs>
      </header>

      {moveError ? (
        <p className="acomp-banner-error" role="alert">
          {moveError}
        </p>
      ) : null}

      <div className="panel-scroll-sm acomp-list" role="tabpanel" data-stage={stage}>
        {list.length === 0 ? (
          <EmptyState
            title={windowLabel ? `Ninguém nos ${windowLabel.toLowerCase()}` : 'Ninguém nesta etapa agora'}
            description="Os contatos aparecem aqui conforme o atendimento avança."
          />
        ) : windowLabel ? (
          groupByDay(list).map((g) => (
            <section key={g.key} className="acomp-m-group" aria-label={g.label}>
              <h2 className="acomp-m-day">{g.label}</h2>
              {g.cards.map((card) => (
                <Fragment key={card.boardKey ?? card.id}>{terminalRow(card)}</Fragment>
              ))}
            </section>
          ))
        ) : (
          groupOpenCards(list).map((g) => (
            <section key={g.group} className="acomp-m-group" data-group={g.group} aria-label={OPEN_GROUP_LABEL[g.group]}>
              <h2 className="acomp-m-group-title" data-group={g.group}>
                <span className="acomp-m-group-dot" aria-hidden />
                {OPEN_GROUP_LABEL[g.group]} · {g.cards.length}
              </h2>
              {g.cards.map((card) =>
                g.group === 'needs_you' ? (
                  <Fragment key={card.boardKey ?? card.id}>{urgentCard(card)}</Fragment>
                ) : (
                  <Fragment key={card.boardKey ?? card.id}>{compactCard(card)}</Fragment>
                ),
              )}
            </section>
          ))
        )}
        <TerminalWindowNote tenantId={tenantId} stage={stage} archivedCount={archivedCount} />
      </div>

      <MoveSheet
        open={movingCard !== null}
        contactName={
          movingCard
            ? contactLabel(movingCard.contact.displayName, movingCard.contact.waId)
            : 'contato'
        }
        currentStage={movingCard?.stage ?? stage}
        busy={moveBusy}
        onClose={() => {
          if (!moveBusy) setMovingCard(null)
        }}
        onMove={(to) => void handleMove(to)}
      />
    </div>
  )
}
