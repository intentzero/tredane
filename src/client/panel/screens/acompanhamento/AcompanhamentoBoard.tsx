import { avatarTone, initials } from '../inbox/format'
import { CircleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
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

  return (
    <div className="acomp-root">
      <header className="panel-header-root acomp-header">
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
          <>
            <EmptyState
              title={windowLabel ? `Ninguém nos ${windowLabel.toLowerCase()}` : 'Ninguém nesta etapa agora'}
              description="Os contatos aparecem aqui conforme o atendimento avança."
            />
            <TerminalWindowNote tenantId={tenantId} stage={stage} archivedCount={archivedCount} />
          </>
        ) : (
          <>
          {list.map((card) => {
            const name = contactLabel(card.contact.displayName, card.contact.waId)
            const isAttendanceTwin = card.cardKind === 'open_attendance'
            const aptCount = card.futureAppointmentCount ?? 0
            const needsPerson = card.needsPerson === true
            const pendingPix = card.stage === 'em_atendimento' && card.hasPendingPix === true
            const meta = [
              needsPerson
                ? 'Precisa de alguém'
                : (card.assigneeDisplayName ?? 'Sem responsável'),
              pendingPix ? 'Aguardando Pix' : null,
              relativeTime(card.lastInteractionAt),
              isAttendanceTwin
                ? 'Atendimento em curso'
                : appointmentLine(
                    card.linkedAppointment?.startsAt,
                    card.missingAppointment,
                    card.linkedAppointment?.changeReason,
                  ),
            ].filter(Boolean).join(' · ')
            return (
              <article
                key={card.boardKey ?? card.id}
                className={`panel-card-lg${needsPerson ? ' acomp-card--needs-person' : ''}`}
                aria-label={`${name}. ${meta}`}
                data-card-kind={card.cardKind ?? 'cycle'}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span
                    className={`inbox-avatar inbox-avatar--sm inbox-avatar--${avatarTone(name)}`}
                    aria-hidden
                  >
                    {initials(name)}
                  </span>
                  <button
                    type="button"
                    className="panel-link acomp-card-name"
                    aria-label={`Abrir ${name}`}
                    onClick={() =>
                      navigatePanel({
                        kind: 'area',
                        area: 'acompanhamento',
                        tenantId,
                        section: 'detalhe',
                        opportunityId: card.id,
                      })
                    }
                  >
                    {name}
                  </button>
                  {!isAttendanceTwin && card.stage === 'agendado' && aptCount > 1 ? (
                    <span
                      className="acomp-apt-count"
                      title={`${aptCount} horários confirmados`}
                      aria-label={`${aptCount} horários confirmados`}
                    >
                      {aptCount}
                    </span>
                  ) : null}
                  {isAttendanceTwin ? null : (
                    <Button
                      className="panel-move"
                      aria-label={`Mover ${name}`}
                      onPress={() => {
                        setMoveError(null)
                        setMovingCard(card)
                      }}
                    >
                      Mover
                    </Button>
                  )}
                </div>
                <span className="panel-meta">{meta}</span>
                {pendingPix ? (
                  <span className="acomp-chip-pix">Aguardando Pix</span>
                ) : null}
                <Button
                  className="panel-btn-secondary"
                  aria-label={`Abrir conversa de ${name}`}
                  onPress={() =>
                    navigatePanel({
                      kind: 'area',
                      area: 'conversas',
                      tenantId,
                      section: 'thread',
                      conversationId: card.conversationId,
                    })
                  }
                >
                  Abrir conversa
                </Button>
                {card.missingAppointment ? (
                  <span className="acomp-warn">
                    <CircleAlert aria-hidden size={14} strokeWidth={2.4} />
                    Sem compromisso vinculado
                  </span>
                ) : null}
              </article>
            )
          })}
          <TerminalWindowNote tenantId={tenantId} stage={stage} archivedCount={archivedCount} />
          </>
        )}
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
