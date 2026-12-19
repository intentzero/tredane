import { useTabReset } from '../../shell/tabReselect'
import { avatarTone } from '../inbox/format'
import { Bell, CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Send } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { isUpcoming } from '../../upcoming'
import { Button } from 'react-aria-components'
import type {
  OpportunityStage,
  PanelApi,
  PipelineContact,
  PipelineOpportunity,
  PipelineStageCount,
} from '../../api'
import { BOARD_CLOSED_STAGES, BOARD_OPEN_STAGES, boardStageQuery, type BoardClosedStage } from '../../areaQueries'
import { useClinicTimezone } from '../../clinicTimezone'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { EmptyState, ErrorState } from '../../states/StatusScreens'
import {
  STAGE_TAB_LABELS,
  appointmentLine,
  linkedMissed,
  contactLabel,
} from './format'
import { TERMINAL_WINDOW_LABEL, TerminalWindowNote } from './TerminalWindowNote'
import {
  NEXT_STEP_LABEL,
  type NextStep,
  groupByDay,
  isUrgent,
  notLoadedText,
  nextStepOf,
  shortDate,
  shortTime,
  sortOpenCards,
  stayLabel,
  useClinicNames,
} from './boardModel'
import { isAiActorId } from '../../../../clinic/ai-actor'
import { friendlyError } from '../../copy/errors'
import { ListSkeleton } from '../../states/ListSkeleton'
import { useInboxRealtime } from '../../realtime/InboxRealtime'
import { ContactAvatarMark } from '../../ui/ContactPhoto'
import { useStaffLabel } from '../../team/TeamDirectory'
import { useChannelName } from '../../tenant/TenantContext'
import { midSentence } from '../../../ui/midSentence'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  /** DEC-334: no celular, «Em andamento · Todas» por cima da lista. */
  lead?: ReactNode
}

type StageGroup = { stage: OpportunityStage; cards: PipelineOpportunity[] }

export function AcompanhamentoBoard({ tenantId, api, generation, lead }: Props) {
  const channel = useChannelName()
  const staffName = useStaffLabel()
  // DEC-357: as três etapas em andamento numa só lista; Concluído e Perdido abrem à parte.
  const [closed, setClosed] = useState<BoardClosedStage | null>(null)
  /** O que está à vista: fica até o pedido seguinte chegar, para a troca não piscar. */
  const [data, setData] = useState<{ closed: BoardClosedStage | null; groups: StageGroup[] } | null>(null)
  const loadSeq = useRef(0)
  const [counts, setCounts] = useState<PipelineStageCount[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** Relógio de 1 min: «há N nesta etapa» avança sem refetch. */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  // Datas no fuso da clínica (Agenda → Horários).
  useClinicTimezone(api, tenantId, generation)
  const names = useClinicNames(api, tenantId, generation)
  const [linkSent, setLinkSent] = useState<Record<string, string>>({})
  const [sendingId, setSendingId] = useState<string | null>(null)
  // DEC-338 (3): tocar de novo na aba fecha a etapa encerrada e volta à lista em andamento.
  useTabReset('acompanhamento', () => {
    if (!closed) return false
    setClosed(null)
    return true
  })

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
            ? `Fora da janela do ${channel}: escreva pela conversa.`
            : 'Não foi possível enviar o link agora.'
      setLinkSent((cur) => ({ ...cur, [card.id]: msg }))
    } catch (err) {
      setLinkSent((cur) => ({ ...cur, [card.id]: friendlyError(err, 'Não foi possível enviar o link agora.') }))
    } finally {
      setSendingId(null)
    }
  }

  async function load(opts?: { keep?: boolean }) {
    if (!opts?.keep) setLoading(true)
    setError(null)
    const seq = ++loadSeq.current
    const stages: OpportunityStage[] = closed ? [closed] : BOARD_OPEN_STAGES
    try {
      const results = await Promise.all(
        stages.map((stage) =>
          api.listPipelineOpportunities(tenantId, boardStageQuery(stage), {
            generation,
            expectGeneration: () => generation,
          }),
        ),
      )
      // Só a resposta do último pedido conta: trocar de vista a meio não a deixa para trás.
      if (seq !== loadSeq.current) return
      setData({ closed, groups: stages.map((stage, i) => ({ stage, cards: results[i]?.opportunities ?? [] })) })
      setCounts(results[0]?.counts ?? [])
    } catch (err) {
      if (seq !== loadSeq.current) return
      setError(friendlyError(err, 'Não conseguimos carregar. Tente de novo.'))
      if (!opts?.keep) setData(null)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, generation, closed])

  // Qualquer sinal aceite (mensagem/IA/etapa/compromisso/exclusão): refetch sem flash.
  useInboxRealtime((signals) => {
    if (signals.length === 0) return
    void load({ keep: true })
  }, 400)

  if (loading && !data) {
    return <ListSkeleton label="Carregando o Acompanhar…" />
  }

  if (error && !data) {
    return (
      <ErrorState
        title="Não foi possível carregar o Acompanhar"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    )
  }

  const shown = data?.closed ?? null
  const groups = data?.groups ?? []
  const stageCount = (id: OpportunityStage) => (counts ?? []).find((c) => c.stage === id)
  /** A etapa inteira pelo servidor: a lista só traz até 100 cartões (sem servidor, os carregados). */
  const totalOf = (g: StageGroup) => stageCount(g.stage)?.count ?? g.cards.length
  const openGroups = shown ? [] : groups.filter((g) => g.cards.length > 0)
  const urgentCount = shown
    ? 0
    : groups.reduce((n, g) => n + (stageCount(g.stage)?.needsYouCount ?? g.cards.filter(isUrgent).length), 0)
  const closedGroup = shown ? groups[0] : undefined
  const closedList = closedGroup?.cards ?? []
  const closedTotal = closedGroup ? totalOf(closedGroup) : 0
  const windowLabel = shown ? TERMINAL_WINDOW_LABEL[shown] : undefined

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
  const openAppointment = (card: PipelineOpportunity) =>
    navigatePanel({
      kind: 'area',
      area: 'agenda',
      tenantId,
      section: 'compromisso',
      appointmentId: card.linkedAppointmentId as string,
    })

  /** Linha sob o nome: serviço e horário quando há; em atendimento sem horário, nada a repetir. */
  function serviceLine(card: PipelineOpportunity): string | null {
    if (card.cardKind === 'open_attendance') return 'Atendimento em curso'
    const svc = names.service(card.linkedAppointment?.serviceId)
    if (card.stage === 'agendado') {
      // Sem compromisso: o aviso «Sem compromisso vinculado» já diz isso (DEC-040).
      if (card.missingAppointment || !card.linkedAppointment) return null
      return svc
    }
    if (card.linkedAppointment && linkedMissed(card.linkedAppointment)) {
      return appointmentLine(card.linkedAppointment.startsAt, false, true)
    }
    return svc
  }

  function avatar(name: string, size: 'sm' | 'md', contact: PipelineContact) {
    return (
      <span
        className={`inbox-avatar inbox-avatar--${size === 'md' ? 'md' : 'sm'} inbox-avatar--${avatarTone(name)} acomp-m-avatar acomp-m-avatar--${size}`}
        aria-hidden
      >
        <ContactAvatarMark api={api} tenantId={tenantId} contactId={contact.id} photoId={contact.photoId} label={name} />
      </span>
    )
  }

  /** Linha sob o nome: serviço e o estado em texto neutro (DEC-271(d)). */
  function whatLine(card: PipelineOpportunity): string {
    const parts: string[] = []
    const svc = serviceLine(card)
    if (svc) parts.push(svc)
    // O motivo da urgência (Pix, precisa de alguém) já está na linha do tempo, em âmbar.
    if (card.missingAppointment) parts.push('sem marcação')
    else if (
      card.stage === 'agendado' &&
      card.linkedAppointment?.startsAt != null &&
      !linkedMissed(card.linkedAppointment)
    ) {
      parts.push(appointmentLine(card.linkedAppointment.startsAt, false))
    } else if (card.cardKind !== 'open_attendance') {
      parts.push(
        isAiActorId(card.assigneeClerkUserId)
          ? 'com a assistente'
          : card.assigneeClerkUserId || card.assigneeDisplayName
            ? `com ${staffName(card.assigneeClerkUserId, card.assigneeDisplayName, 'a equipe')}`
            : 'sem ninguém a atender',
      )
    }
    return parts.join(' · ')
  }

  /** Tempo na etapa; o âmbar fica só para quem precisa de você (DEC-259(c)). */
  function ageLine(card: PipelineOpportunity): { text: string; late: boolean } {
    if (card.needsPerson) return { text: 'Precisa de alguém agora', late: true }
    if (card.stage === 'em_atendimento' && card.hasPendingPix === true) {
      return { text: 'Aguardando Pix', late: true }
    }
    const since = card.stageEnteredAt ?? card.lastInteractionAt
    if (since == null) return { text: '', late: false }
    const label = stayLabel(since, now)
    return { text: label === 'agora' ? 'chegou agora nesta etapa' : `${label} nesta etapa`, late: false }
  }

  /** Próximo passo como botão redondo de 44 px com ícone; o nome do passo fica no rótulo. */
  function nextIcon(step: NextStep) {
    if (step === 'appointment') return <CalendarDays aria-hidden size={20} strokeWidth={2} />
    if (step === 'agenda_link') return <Send aria-hidden size={20} strokeWidth={2} />
    return <MessageCircle aria-hidden size={20} strokeWidth={2} />
  }

  /** A linha inteira abre o detalhe; o botão redondo à direita faz o próximo passo. */
  function openRow(card: PipelineOpportunity) {
    const name = contactLabel(card.contact.displayName, card.contact.waId)
    const step = nextStepOf(card)
    const age = ageLine(card)
    const sendState = linkSent[card.id]
    const aptCount = card.futureAppointmentCount ?? 0
    const onNext = () => {
      if (step === 'appointment') openAppointment(card)
      else if (step === 'agenda_link') void sendAgenda(card)
      else openConversation(card)
    }
    return (
      <article
        className="acomp-m-line"
        data-card-kind={card.cardKind ?? 'cycle'}
        data-urgent={age.late ? 'true' : undefined}
      >
        <button type="button" className="acomp-m-open" aria-label={`Abrir ${name}`} onClick={() => openDetail(card)}>
          {avatar(name, 'md', card.contact)}
          <span className="acomp-m-line-body">
            <span className="acomp-m-line-top">
              <span className="acomp-m-name">{name}</span>
              {aptCount > 1 && card.stage === 'agendado' ? (
                <span className="acomp-apt-count" aria-label={`${aptCount} horários confirmados`}>
                  {aptCount}
                </span>
              ) : null}
            </span>
            <span className="acomp-m-what">{whatLine(card)}</span>
            {!sendState && age.text ? (
              <span className={`acomp-m-age${age.late ? ' acomp-m-age--late' : ''}`}>{age.text}</span>
            ) : null}
          </span>
        </button>
        {sendState ? (
          <span className="acomp-m-sent" role="status">
            {sendState}
          </span>
        ) : (
          <Button
            className="acomp-m-next"
            data-step={step}
            aria-label={`${NEXT_STEP_LABEL[step]}: ${name}`}
            isDisabled={step === 'agenda_link' && sendingId === card.id}
            onPress={onNext}
          >
            {nextIcon(step)}
          </Button>
        )}
      </article>
    )
  }

  function terminalRow(card: PipelineOpportunity) {
    const name = contactLabel(card.contact.displayName, card.contact.waId)
    const apt = card.linkedAppointment
    const svc = names.service(apt?.serviceId)
    const pro = names.professional(apt?.professionalId)
    const detail =
      apt && linkedMissed(apt)
        ? appointmentLine(apt.startsAt, false, true)
        : [svc, apt ? shortTime(apt.startsAt) : null, pro ? `com ${pro}` : null].filter(Boolean).join(' · ') ||
          (card.stage === 'perdido' ? 'Sem horário marcado' : 'Atendimento concluído')
    const sendState = linkSent[card.id]
    return (
      <article className="acomp-m-line acomp-m-row" data-card-kind={card.cardKind ?? 'cycle'}>
        <button type="button" className="acomp-m-open" aria-label={`Abrir ${name}`} onClick={() => openDetail(card)}>
          {avatar(name, 'md', card.contact)}
          <span className="acomp-m-line-body">
            <span className="acomp-m-name">{name}</span>
            <span className="acomp-m-what">{detail}</span>
          </span>
        </button>
        {sendState ? (
          <span className="acomp-m-sent" role="status">
            {sendState}
          </span>
        ) : isUpcoming(card.nextAppointmentStartsAt, Date.now()) ? (
          <span className="acomp-m-back">Volta {shortDate(card.nextAppointmentStartsAt)}</span>
        ) : card.stage === 'concluido' ? (
          <Button
            className="acomp-m-next"
            data-step="agenda_link"
            aria-label={`Enviar agenda para ${name}`}
            isDisabled={sendingId === card.id}
            onPress={() => void sendAgenda(card)}
          >
            <Send aria-hidden size={20} strokeWidth={2} />
          </Button>
        ) : null}
      </article>
    )
  }

  // DEC-334(3): quem precisa de você vem primeiro em cada etapa, com o motivo em âmbar na
  // linha. O bloco «N precisam de você» saiu: essa fila é a do Início, a um toque.
  const homeRoute: PanelRoute = { kind: 'area', area: 'inicio', tenantId }

  return (
    <div className="acomp-root">
      {lead}
      {shown ? (
        <div className="panel-scroll-sm acomp-list" data-view="closed">
          <div className="acomp-m-closed-head">
            <button type="button" className="acomp-m-reopen" onClick={() => setClosed(null)}>
              <ChevronLeft aria-hidden size={20} strokeWidth={2} />
              Em andamento
            </button>
            <h2 className="acomp-m-stage">
              {STAGE_TAB_LABELS[shown]}{' '}
              <span className="acomp-m-stage-n">{closedTotal}</span>
            </h2>
          </div>
          {windowLabel ? <p className="acomp-window">{midSentence(windowLabel)}</p> : null}
          {closedList.length === 0 ? (
            <EmptyState
              title={windowLabel ? `Ninguém nos ${midSentence(windowLabel)}` : 'Ninguém nesta etapa agora'}
              description="Os clientes aparecem aqui conforme o atendimento avança."
            />
          ) : (
            groupByDay(closedList).map((g) => (
              <section key={g.key} className="acomp-m-group" aria-label={g.label}>
                <h3 className="acomp-m-day">{g.label}</h3>
                <div className="acomp-m-list">
                  {g.cards.map((card) => (
                    <Fragment key={card.boardKey ?? card.id}>{terminalRow(card)}</Fragment>
                  ))}
                </div>
              </section>
            ))
          )}
          {closedList.length > 0 && notLoadedText(closedTotal - closedList.length) ? (
            <div className="acomp-archive-note" data-stage={shown}>
              <p>{notLoadedText(closedTotal - closedList.length)}</p>
            </div>
          ) : null}
          <TerminalWindowNote tenantId={tenantId} stage={shown} archivedCount={stageCount(shown)?.archivedCount} />
        </div>
      ) : (
        <div className="panel-scroll-sm acomp-list" data-view="open">
          {urgentCount > 0 ? (
            <a
              className="acomp-m-home-line"
              href={panelHref(homeRoute)}
              onClick={(e) => {
                e.preventDefault()
                navigatePanel(homeRoute)
              }}
            >
              <Bell aria-hidden size={18} strokeWidth={2} />
              <span className="acomp-m-home-line-text">
                {urgentCount === 1 ? '1 precisa de você' : `${urgentCount} precisam de você`}
              </span>
              <span className="acomp-m-home-line-go">Ver no Início</span>
              <ChevronRight aria-hidden size={18} strokeWidth={2} />
            </a>
          ) : null}
          {openGroups.length === 0 ? (
            <EmptyState
              title="Ninguém em andamento agora"
              description="Os clientes aparecem aqui conforme o atendimento avança."
            />
          ) : (
            openGroups.map((g) => {
              const total = totalOf(g)
              return (
                <section key={g.stage} className="acomp-m-group" aria-labelledby={`acomp-stage-${g.stage}`}>
                  <h2 id={`acomp-stage-${g.stage}`} className="acomp-m-stage">
                    {STAGE_TAB_LABELS[g.stage]}{' '}
                    <span className="acomp-m-stage-n">{total}</span>
                  </h2>
                  <div className="acomp-m-list">
                    {sortOpenCards(g.cards).map((card) => (
                      <Fragment key={card.boardKey ?? card.id}>{openRow(card)}</Fragment>
                    ))}
                  </div>
                  {notLoadedText(total - g.cards.length) ? (
                    <div className="acomp-archive-note" data-stage={g.stage}>
                      <p>{notLoadedText(total - g.cards.length)}</p>
                    </div>
                  ) : null}
                </section>
              )
            })
          )}
          {/* Concluído e Perdido fecham o ciclo: ficam no fim, a um toque, com a sua janela. */}
          <nav className="acomp-m-closed" aria-label="Encerrados">
            {BOARD_CLOSED_STAGES.map((id) => (
              <button key={id} type="button" className="acomp-m-closed-row" onClick={() => setClosed(id)}>
                <span className="acomp-m-closed-name">{STAGE_TAB_LABELS[id]}</span>
                <span className="acomp-m-closed-window">{midSentence(TERMINAL_WINDOW_LABEL[id] ?? '')}</span>
                <span className="acomp-m-stage-n">{stageCount(id)?.count ?? 0}</span>
                <ChevronRight aria-hidden size={18} strokeWidth={2} />
              </button>
            ))}
          </nav>
        </div>
      )}
    </div>
  )
}
