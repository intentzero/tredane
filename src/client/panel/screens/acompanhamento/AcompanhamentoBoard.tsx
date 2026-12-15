import { avatarTone } from '../inbox/format'
import { CalendarDays, MessageCircle, Send } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from 'react-aria-components'
import type {
  OpportunityStage,
  PanelApi,
  PipelineOpportunity,
  PipelineStageCount,
} from '../../api'
import { useClinicTimezone } from '../../clinicTimezone'
import { navigatePanel } from '../../routes'
import { EmptyState, ErrorState } from '../../states/StatusScreens'
import {
  STAGE_ORDER,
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
import { AvatarMark } from '../../ui/AvatarMark'
import { useStaffLabel } from '../../team/TeamDirectory'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
}

export function AcompanhamentoBoard({ tenantId, api, generation }: Props) {
  const staffName = useStaffLabel()
  const [stage, setStage] = useState<OpportunityStage>('em_atendimento')
  const [items, setItems] = useState<PipelineOpportunity[] | null>(null)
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
  const trackRef = useRef<HTMLDivElement>(null)
  /** Setas, Home e End movem a etapa, como numa lista de abas. */
  function onTrackKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = STAGE_ORDER.indexOf(stage)
    const next =
      e.key === 'ArrowRight' ? STAGE_ORDER[(i + 1) % STAGE_ORDER.length]
      : e.key === 'ArrowLeft' ? STAGE_ORDER[(i - 1 + STAGE_ORDER.length) % STAGE_ORDER.length]
      : e.key === 'Home' ? STAGE_ORDER[0]
      : e.key === 'End' ? STAGE_ORDER[STAGE_ORDER.length - 1]
      : null
    if (!next) return
    e.preventDefault()
    setStage(next)
    trackRef.current?.querySelector<HTMLElement>(`#acomp-stage-${next}`)?.focus()
  }
  // A faixa rola para o lado: a etapa escolhida fica sempre à vista.
  useEffect(() => {
    const chip = trackRef.current?.querySelector<HTMLElement>('[data-selected]')
    chip?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [stage, items])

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
  // A etapa inteira pelo servidor: a lista só traz até 100 cartões (sem servidor, os carregados).
  const urgentCount = windowLabel
    ? 0
    : ((counts ?? []).find((c) => c.stage === stage)?.needsYouCount ?? list.filter(isUrgent).length)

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

  function avatar(name: string, size: 'sm' | 'md') {
    return (
      <span
        className={`inbox-avatar inbox-avatar--${size === 'md' ? 'md' : 'sm'} inbox-avatar--${avatarTone(name)} acomp-m-avatar acomp-m-avatar--${size}`}
        aria-hidden
      >
        <AvatarMark label={name} />
      </span>
    )
  }

  /** Linha sob o nome: serviço e o estado em texto neutro (DEC-271(d)). */
  function whatLine(card: PipelineOpportunity): string {
    const parts: string[] = []
    const svc = serviceLine(card)
    if (svc) parts.push(svc)
    // O motivo da urgência (Pix, precisa de alguém) já está na linha do tempo, em âmbar.
    if (card.missingAppointment) parts.push('sem compromisso vinculado')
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
            : 'sem responsável',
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
          {avatar(name, 'md')}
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
          {avatar(name, 'md')}
          <span className="acomp-m-line-body">
            <span className="acomp-m-name">{name}</span>
            <span className="acomp-m-what">{detail}</span>
          </span>
        </button>
        {sendState ? (
          <span className="acomp-m-sent" role="status">
            {sendState}
          </span>
        ) : card.nextAppointmentStartsAt != null ? (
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

  // Quem precisa de você vem num bloco à parte, antes dos outros (proposta do canvas, DEC-325).
  const sorted = windowLabel ? [] : sortOpenCards(list)
  const urgentCards = sorted.filter(isUrgent)
  const otherCards = sorted.filter((c) => !isUrgent(c))

  return (
    <div className="acomp-root">
      <header className="acomp-header acomp-header--track">
        {/* As cinco etapas numa faixa que rola, com o nome inteiro e a contagem; a escolhida em branco. */}
        {/* Botões nativos e não o Tab do React Aria: o Tab escolhe ao tocar, e deslizar a faixa
            escolhia a etapa onde o dedo começou. O clique não dispara depois de rolar. */}
        <div
          ref={trackRef}
          role="tablist"
          aria-label="Etapas"
          className="acomp-stage-track"
          onKeyDown={onTrackKey}
        >
          {STAGE_ORDER.map((id) => {
            const n = countMap.get(id) ?? 0
            const selected = id === stage
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`acomp-stage-${id}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                data-selected={selected ? 'true' : undefined}
                className="acomp-stage-chip"
                aria-label={`${STAGE_TAB_LABELS[id]}: ${n}`}
                onClick={() => setStage(id)}
              >
                <span className="acomp-stage-label">{STAGE_TAB_LABELS[id]}</span>
                <span className="acomp-stage-n">{n}</span>
              </button>
            )
          })}
        </div>
      </header>

      <div className="panel-scroll-sm acomp-list" role="tabpanel" aria-labelledby={`acomp-stage-${stage}`}>
        {/* O nome da etapa já está na faixa: o título fica só para leitores de tela. */}
        <h1 className="acomp-sr-only">
          {STAGE_TAB_LABELS[stage]} · {stageTotal}
        </h1>
        {windowLabel ? <p className="acomp-window">{windowLabel.toLowerCase()}</p> : null}
        {list.length === 0 ? (
          <EmptyState
            title={windowLabel ? `Ninguém nos ${windowLabel.toLowerCase()}` : 'Ninguém nesta etapa agora'}
            description="Os contatos aparecem aqui conforme o atendimento avança."
          />
        ) : windowLabel ? (
          groupByDay(list).map((g) => (
            <section key={g.key} className="acomp-m-group" aria-label={g.label}>
              <h2 className="acomp-m-day">{g.label}</h2>
              <div className="acomp-m-list">
                {g.cards.map((card) => (
                  <Fragment key={card.boardKey ?? card.id}>{terminalRow(card)}</Fragment>
                ))}
              </div>
            </section>
          ))
        ) : (
          <>
            {urgentCards.length > 0 ? (
              <section className="acomp-m-group" data-group="needs_you" aria-labelledby="acomp-needs-you">
                <h2 id="acomp-needs-you" className="acomp-m-day acomp-m-day--late">
                  {urgentCount === 1 ? '1 precisa de você' : `${urgentCount} precisam de você`}
                </h2>
                <div className="acomp-m-list">
                  {urgentCards.map((card) => (
                    <Fragment key={card.boardKey ?? card.id}>{openRow(card)}</Fragment>
                  ))}
                </div>
              </section>
            ) : null}
            {otherCards.length > 0 ? (
              <section className="acomp-m-group" aria-labelledby="acomp-others">
                <div className="acomp-m-group-head">
                  <h2 id="acomp-others" className="acomp-m-day">
                    {OTHERS_TITLE[stage] ?? 'Os outros'}
                  </h2>
                  {otherCards.length > 1 ? <span className="acomp-m-group-hint">mais antigos primeiro</span> : null}
                </div>
                <div className="acomp-m-list">
                  {otherCards.map((card) => (
                    <Fragment key={card.boardKey ?? card.id}>{openRow(card)}</Fragment>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
        {list.length > 0 && notLoadedText(stageTotal - list.length) ? (
          <div className="acomp-archive-note" data-stage={stage}>
            <p>{notLoadedText(stageTotal - list.length)}</p>
          </div>
        ) : null}
        <TerminalWindowNote tenantId={tenantId} stage={stage} archivedCount={archivedCount} />
      </div>
    </div>
  )
}

/** Título do bloco de quem não precisa de você, por etapa. */
const OTHERS_TITLE: Partial<Record<OpportunityStage, string>> = {
  novo_contato: 'Chegaram',
  em_atendimento: 'Em andamento',
  horario_proposto: 'Em andamento',
  agendado: 'Agendados',
}
