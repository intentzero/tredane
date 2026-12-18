import { ChevronLeft, CircleAlert, MessageCircle, UserRound, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from 'react-aria-components'
import type { PanelApi, PipelineOpportunityDetail } from '../../api'
import { navigatePanel } from '../../routes'
import { ErrorState, LoadingState } from '../../states/StatusScreens'
import { civilDateInZone } from '../agenda/format'
import {
  STAGE_LABELS,
  STAGE_ORDER,
  STAGE_TAB_LABELS,
  appointmentFact,
  contactLabel,
  relativeTime,
} from './format'
import { MoveSheet } from './MoveSheet'
import { STAGE_GRID_LABELS, canUndoMove, stayLabel } from './boardModel'
import { avatarTone } from '../inbox/format'
import { ContactAvatarMark } from '../../ui/ContactPhoto'
import { UndoToast, useToast } from '../../states/UndoToast'
import type { OpportunityStage } from '../../api'
import { useClinicTimezone } from '../../clinicTimezone'
import { friendlyError } from '../../copy/errors'
import { useInboxRealtime } from '../../realtime/InboxRealtime'
import { useStaffLabel } from '../../team/TeamDirectory'
import { prefetchFicha } from '../inbox/fichaPrefetch'

type Props = {
  tenantId: string
  opportunityId: string
  api: PanelApi
  generation: number
  /** No painel do desktop: fecha o painel (no lugar do «Voltar» de tela cheia). */
  onClose?: () => void
  /** Chamado depois de mover a etapa, para o quadro recarregar. */
  onChanged?: () => void
}

/**
 * Detalhe do contato em andamento — vínculos a conversa, contato e agenda (DEC-040).
 */
export function AcompanhamentoDetail({
  tenantId,
  opportunityId,
  api,
  generation,
  onClose,
  onChanged,
}: Props) {
  const staffName = useStaffLabel()
  const timezone = useClinicTimezone(api, tenantId, generation)
  const [data, setData] = useState<PipelineOpportunityDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [moveOpen, setMoveOpen] = useState(false)
  const [moveBusy, setMoveBusy] = useState(false)
  const [moveError, setMoveError] = useState<string | null>(null)
  const notice = useToast()
  // O Desfazer chama a versão desta função com os dados já devolvidos pelo servidor.
  const handleMoveRef = useRef<(to: OpportunityStage, undo?: boolean) => Promise<void>>(async () => {})

  async function load(opts?: { keep?: boolean }) {
    if (!opts?.keep) setLoading(true)
    setError(null)
    try {
      const res = await api.getPipelineOpportunity(tenantId, opportunityId, {
        generation,
        expectGeneration: () => generation,
      })
      setData(res.opportunity)
    } catch (err) {
      setError(friendlyError(err, 'Não deu para concluir agora. Tente de novo.'))
      if (!opts?.keep) setData(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, opportunityId, generation])

  useInboxRealtime((signals) => {
    const gone = signals.some((s) => {
      if (s.kind !== 'event' || s.event.eventType !== 'contact.deleted') return false
      const ids = s.event.payload?.opportunityIds
      return Array.isArray(ids) && ids.includes(opportunityId)
    })
    if (gone) {
      setData(null)
      setError('Este contato foi excluído. O acompanhamento já não está disponível.')
      return
    }
    if (signals.length === 0) return
    void load({ keep: true })
  }, 400)

  async function handleMove(toStage: OpportunityStage, undo = false) {
    if (!data) return
    setMoveBusy(true)
    setMoveError(null)
    notice.dismiss()
    const previous = data
    try {
      const res = await api.movePipelineStage(
        tenantId,
        opportunityId,
        { toStage, expectedUpdatedAt: data.updatedAt, ...(undo ? { note: 'Desfeito no contato' } : {}) },
        { generation, expectGeneration: () => generation },
      )
      setData(res.opportunity)
      setMoveOpen(false)
      onChanged?.()
      const who = contactLabel(previous.contact.displayName, previous.contact.waId)
      // Desfazer (DEC-272): só entre etapas em andamento; fechar o ciclo não se desfaz aqui.
      notice.show(
        undo ? `${who} voltou para ${STAGE_LABELS[toStage]}.` : `${who} foi para ${STAGE_LABELS[toStage]}.`,
        !undo && canUndoMove(previous.stage, toStage) ? () => void handleMoveRef.current(previous.stage, true) : undefined,
      )
    } catch (err) {
      setData(previous)
      setMoveError(
        friendlyError(err, 'Não foi possível mover. O contato continua na etapa anterior.'),
      )
    } finally {
      setMoveBusy(false)
    }
  }
  handleMoveRef.current = handleMove

  if (loading && !data) return <LoadingState label="Abrindo contato em andamento…" />
  if (error && !data) {
    return (
      <ErrorState
        title="Contato em andamento indisponível"
        description={error}
        actionLabel="Voltar"
        onAction={() =>
          navigatePanel({
            kind: 'area',
            area: 'acompanhamento',
            tenantId,
            section: 'quadro',
          })
        }
      />
    )
  }
  if (!data) return null

  const name = contactLabel(data.contact.displayName, data.contact.waId)
  const since = data.stageEnteredAt ?? data.lastInteractionAt
  const stayText = since != null ? stayLabel(since) : null
  const subtitle = [
    STAGE_TAB_LABELS[data.stage],
    stayText ? (stayText === 'agora' ? 'chegou agora' : `${stayText} nesta etapa`) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const attention = data.needsPerson
    ? 'Precisa de alguém agora'
    : data.stage === 'em_atendimento' && data.hasPendingPix
      ? 'Aguardando Pix'
      : null
  // «Próximo» só com horário que ainda não começou; o ligado que passou é «Último».
  const appointment = appointmentFact(
    data.linkedAppointment,
    data.nextAppointmentStartsAt,
    data.missingAppointment,
    Date.now(),
    (ms) =>
      new Date(ms).toLocaleString('pt-BR', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: timezone,
      }),
  )
  const openConversation = () =>
    navigatePanel({
      kind: 'area',
      area: 'conversas',
      tenantId,
      section: 'thread',
      conversationId: data.conversationId,
    })
  // DEC-359 (ii): a ficha pede os dados ao carregar em «Ver contato», antes de largar.
  const prefetchContact = () =>
    prefetchFicha({
      api,
      tenantId,
      generation,
      contactId: data.contactId,
      conversationId: data.conversationId,
    })
  const openContact = () => {
    prefetchContact()
    navigatePanel({
      kind: 'area',
      area: 'conversas',
      tenantId,
      section: 'contato',
      conversationId: data.conversationId,
      contactId: data.contactId,
      fromOpportunityId: opportunityId,
    })
  }

  return (
    <div className="acomp-detail acomp-detail--v2">
      <header className="acomp-d-head">
        {onClose ? null : (
          <Button
            className="panel-icon-btn"
            aria-label="Voltar ao Acompanhamento"
            onPress={() =>
              navigatePanel({
                kind: 'area',
                area: 'acompanhamento',
                tenantId,
                section: 'quadro',
              })
            }
          >
            <ChevronLeft aria-hidden size={22} strokeWidth={2} />
          </Button>
        )}
        <span
          className={`inbox-avatar inbox-avatar--md inbox-avatar--${avatarTone(name)} acomp-d-avatar`}
          aria-hidden
        >
          <ContactAvatarMark api={api} tenantId={tenantId} contactId={data.contact.id} photoId={data.contact.photoId} label={name} />
        </span>
        <div className="acomp-d-title">
          <h2 className="acomp-d-name">{name}</h2>
          <span className="acomp-d-sub">{subtitle}</span>
        </div>
        {onClose ? (
          <Button className="panel-icon-btn acomp-d-close" aria-label="Fechar contato" onPress={onClose}>
            <X aria-hidden size={20} strokeWidth={2} />
          </Button>
        ) : null}
      </header>

      <div className="acomp-d-body">
        {moveError ? (
          <p className="acomp-banner-error" role="alert">
            {moveError}
          </p>
        ) : null}

        {attention ? (
          <div className="acomp-d-attention" role="status">
            <CircleAlert aria-hidden size={18} strokeWidth={2.2} />
            <strong>{attention}</strong>
          </div>
        ) : null}

        <section className="acomp-d-section" aria-labelledby="acomp-d-stage">
          <div className="acomp-d-section-head">
            <h3 id="acomp-d-stage" className="acomp-d-label">
              Etapa
            </h3>
            <Button className="acomp-d-link" onPress={() => setMoveOpen(true)}>
              Mudar etapa
            </Button>
          </div>
          <ol className="acomp-d-track" aria-label="Etapas">
            {STAGE_ORDER.map((id) => (
              <li
                key={id}
                aria-current={id === data.stage ? 'step' : undefined}
                data-current={id === data.stage ? 'true' : undefined}
              >
                {STAGE_GRID_LABELS[id]}
              </li>
            ))}
          </ol>
          <p className="acomp-d-hint">Ciclo n.º {data.cycleNumber}</p>
        </section>

        <dl className="acomp-d-facts">
          <div>
            <dt>Responsável</dt>
            <dd>
              {data.assigneeClerkUserId || data.assigneeDisplayName
                ? staffName(data.assigneeClerkUserId, data.assigneeDisplayName, 'Equipe')
                : 'Sem responsável'}
            </dd>
          </div>
          <div>
            <dt>Última interação</dt>
            <dd>{relativeTime(data.lastInteractionAt)}</dd>
          </div>
          <div className="acomp-d-facts-wide">
            <dt>{appointment.label}</dt>
            <dd>{appointment.value}</dd>
            {data.missingAppointment ? (
              <Button
                className="panel-btn-primary panel-btn-accent acomp-d-fact-action"
                onPress={() =>
                  navigatePanel({
                    kind: 'area',
                    area: 'agenda',
                    tenantId,
                    section: 'agendar',
                    conversationId: data.conversationId,
                    contactId: data.contactId,
                    opportunityId: data.id,
                  })
                }
              >
                Agendar horário
              </Button>
            ) : data.linkedAppointment ? (
              <Button
                className="panel-btn-secondary acomp-d-fact-action"
                onPress={() =>
                  navigatePanel({
                    kind: 'area',
                    area: 'agenda',
                    tenantId,
                    section: 'compromisso',
                    appointmentId: data.linkedAppointment!.id,
                    date: civilDateInZone(data.linkedAppointment!.startsAt, timezone),
                  })
                }
              >
                Ver na agenda
              </Button>
            ) : null}
          </div>
        </dl>

        <section className="acomp-d-section" aria-labelledby="acomp-d-history">
          <h3 id="acomp-d-history" className="acomp-d-label">
            O que aconteceu
          </h3>
          <ol className="acomp-d-timeline">
            {[...data.history].reverse().map((h) => (
              <li key={h.id}>
                <span className="acomp-d-dot" aria-hidden />
                <span className="acomp-d-event">
                  <span className="acomp-d-event-what">
                    {h.fromStage
                      ? `${STAGE_LABELS[h.fromStage]} → ${STAGE_LABELS[h.toStage]}`
                      : `Entrou em ${STAGE_LABELS[h.toStage]}`}
                  </span>
                  <span className="acomp-d-event-meta">
                    {h.actorDisplayName ?? 'Sistema'} · {relativeTime(h.createdAt)}
                    {h.note ? ` · ${h.note}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <footer className="acomp-d-foot">
        <Button className="acomp-d-round" aria-label={`Ver contato de ${name}`} onPressStart={prefetchContact} onPress={openContact}>
          <UserRound aria-hidden size={20} strokeWidth={2} />
        </Button>
        <Button className="panel-btn-primary acomp-d-main" onPress={openConversation}>
          <MessageCircle aria-hidden size={18} strokeWidth={2} />
          Abrir conversa
        </Button>
      </footer>

      <UndoToast toast={notice.toast} onDismiss={notice.dismiss} />

      <MoveSheet
        open={moveOpen}
        contactName={name}
        currentStage={data.stage}
        busy={moveBusy}
        onClose={() => {
          if (!moveBusy) setMoveOpen(false)
        }}
        onMove={(to) => void handleMove(to)}
      />
    </div>
  )
}
