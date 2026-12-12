import { ChevronLeft, CircleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from 'react-aria-components'
import type { PanelApi, PipelineOpportunityDetail } from '../../api'
import { navigatePanel } from '../../routes'
import { ErrorState, LoadingState } from '../../states/StatusScreens'
import { civilDateInZone } from '../agenda/format'
import {
  STAGE_LABELS,
  appointmentLine,
  linkedMissed,
  contactLabel,
  relativeTime,
} from './format'
import { MoveSheet } from './MoveSheet'
import { canUndoMove } from './boardModel'
import { UndoToast, useToast } from '../../states/UndoToast'
import type { OpportunityStage } from '../../api'
import { useClinicTimezone } from '../../clinicTimezone'
import { friendlyError } from '../../copy/errors'
import { useInboxRealtime } from '../../realtime/InboxRealtime'
import { useStaffLabel } from '../../team/TeamDirectory'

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

  return (
    <div className="acomp-detail">
      <header className="inbox-thread-header">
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
        <div className="inbox-thread-title">
          <span className="inbox-thread-name">{name}</span>
          <span className="inbox-thread-sub">Contato em andamento</span>
        </div>
        <Button className="panel-move" onPress={() => setMoveOpen(true)}>
          Mover
        </Button>
        {onClose ? (
          <Button className="panel-icon-btn" aria-label="Fechar contato" onPress={onClose}>
            <X aria-hidden size={20} strokeWidth={2} />
          </Button>
        ) : null}
      </header>

      {moveError ? (
        <p className="acomp-banner-error" role="alert">
          {moveError}
        </p>
      ) : null}

      <dl className="inbox-contact-dl">
        <div>
          <dt>Etapa</dt>
          <dd>{STAGE_LABELS[data.stage]}</dd>
        </div>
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
        <div>
          <dt>Próximo compromisso</dt>
          <dd>
            {appointmentLine(
              data.linkedAppointment?.startsAt,
              data.missingAppointment,
              linkedMissed(data.linkedAppointment),
            )}
          </dd>
        </div>
        <div>
          <dt>Ciclo</dt>
          <dd>{data.cycleNumber}</dd>
        </div>
      </dl>

      {data.missingAppointment ? (
        <div className="acomp-alert">
          <CircleAlert aria-hidden size={18} strokeWidth={2.4} />
          <div>
            <strong>Sem compromisso vinculado</strong>
            <p>Pode agendar um horário sem alterar a etapa automaticamente.</p>
            <Button
              className="panel-btn-primary panel-btn-accent"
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
          </div>
        </div>
      ) : data.linkedAppointment ? (
        <div className="acomp-alert acomp-alert-ok">
          <div>
            <strong>Compromisso vinculado</strong>
            <p>
              {new Date(data.linkedAppointment.startsAt).toLocaleString('pt-BR', {
                dateStyle: 'full',
                timeStyle: 'short',
                timeZone: timezone,
              })}
            </p>
            <Button
              className="panel-btn-secondary"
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
          </div>
        </div>
      ) : null}

      <p className="clinic-muted acomp-knowledge-hint">
        Respostas do conhecimento da clínica (FAQ) aparecem no fio da conversa como mensagem da
        IA — a equipe acompanha ali.
      </p>

      <div className="acomp-links">
        <Button
          className="panel-btn-secondary"
          onPress={() =>
            navigatePanel({
              kind: 'area',
              area: 'conversas',
              tenantId,
              section: 'thread',
              conversationId: data.conversationId,
            })
          }
        >
          Abrir conversa
        </Button>
        <Button
          className="panel-btn-secondary"
          onPress={() =>
            navigatePanel({
              kind: 'area',
              area: 'conversas',
              tenantId,
              section: 'contato',
              conversationId: data.conversationId,
              contactId: data.contactId,
            })
          }
        >
          Ver contato
        </Button>
      </div>

      <h2 className="inbox-contact-h">Histórico de etapas</h2>
      <ol className="acomp-history">
        {data.history.map((h) => (
          <li key={h.id}>
            <span className="acomp-history-stage">
              {h.fromStage ? STAGE_LABELS[h.fromStage] : '—'} → {STAGE_LABELS[h.toStage]}
            </span>
            <span className="acomp-history-meta">
              {h.actorDisplayName ?? 'Sistema'} · {relativeTime(h.createdAt)}
              {h.note ? ` · ${h.note}` : ''}
            </span>
          </li>
        ))}
      </ol>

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
