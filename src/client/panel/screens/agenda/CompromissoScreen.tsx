import { getAgendaNovelties, markAgendaSeen } from '../../agendaNovelties'
import { ChevronLeft, ChevronRight, MessageCircle, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { PanelSelect } from '../../ui/PanelSelect'
import {
  Button,
} from 'react-aria-components'
import {
  PanelApiError,
  type AppointmentDetailResponse,
  type AppointmentReasonOption,
  type PanelApi,
  type PixChargeDetail,
} from '../../api'
import { useClinicTimezone } from '../../clinicTimezone'
import { navigatePanel } from '../../routes'
import { ErrorState, LoadingState } from '../../states/StatusScreens'
import { civilDateInZone, compromissoStatusLabel, formatLongDate } from './format'
import { friendlyError } from '../../copy/errors'
import { Banner, type Notice } from '../../states/Banner'
import { PresenceSection } from './PresenceSection'
import { AttendanceBar, attendanceMarked, attendancePending, type AttendanceValue } from './AttendanceBar'
import { ChargedSection } from './ChargedSection'
import { AppointmentHistory } from './AppointmentHistory'
import { appointmentEventLine } from './appointmentEvents'
import { useStaffLabel } from '../../team/TeamDirectory'
import { onChargedSaved } from './ChargedPrompt'
import type { AttendanceBefore } from './useChargePrompt'
import { useChannelName } from '../../tenant/TenantContext'
import { prefetchFicha } from '../inbox/fichaPrefetch'
import { formatMoney } from '../../format/money'
import { clockTime } from '../../format/dates'

type Props = {
  tenantId: string
  appointmentId: string
  api: PanelApi
  generation: number
  /** Responsável: vê «Permitir os dois» (DEC-075 / S5). */
  isOwner?: boolean
  /** No desktop o compromisso abre num painel por cima da grade (DEC-069): fecha em vez de voltar. */
  onClose?: () => void
  /** Cancelamento ou devolução concluídos: a grade refaz a leitura. */
  onChanged?: () => void
  /**
   * DEC-372 (1), Dia do desktop: o horário abre ao lado de «Precisa de você», sem tapar o dia,
   * com o título «Horário», a hora em destaque e as ações juntas (Abrir conversa, Remarcar,
   * Cancelar horário).
   */
  inline?: boolean
  /**
   * DEC-372 (1): com presença por marcar, «Chegou» e «Não veio» no próprio horário. A Agenda faz o
   * pedido (o mesmo de «Precisa de você», com o cartão otimista e o valor cobrado da DEC-327).
   */
  onSetAttendance?: (id: string, attendance: AttendanceValue | null, before?: AttendanceBefore) => void
  /**
   * O que vem logo a seguir à presença (o campo do valor cobrado depois de «Chegou»). Numa folha
   * modal tudo o que fica fora dela é inerte, por isso quem abre o horário numa folha passa o
   * campo por aqui em vez de o pôr a flutuar por cima.
   */
  afterAttendance?: ReactNode
}

/**
 * TEL-06 — detalhe, cancelar e reagendar com motivo (#36 / REQ-032/033).
 * Com sinal pago: Devolver/Reter + política (#40 / REQ-082 / AC-50).
 */
export function CompromissoScreen({
  tenantId,
  appointmentId,
  api,
  generation,
  isOwner = false,
  onClose,
  onChanged,
  inline = false,
  onSetAttendance,
  afterAttendance,
}: Props) {
  const channel = useChannelName()
  const timezone = useClinicTimezone(api, tenantId, generation)
  const staffLabel = useStaffLabel()
  // DEC-248(2): abrir o detalhe de um horário Novo conta como «vi» (só para este membro).
  useEffect(() => {
    if (getAgendaNovelties(tenantId).some((n) => n.appointmentId === appointmentId)) {
      void markAgendaSeen(api, tenantId, { appointmentId })
    }
  }, [api, tenantId, appointmentId])
  const [detail, setDetail] = useState<AppointmentDetailResponse | null>(null)
  const [reasons, setReasons] = useState<AppointmentReasonOption[]>([])
  const [paidSignal, setPaidSignal] = useState<PixChargeDetail | null>(null)
  const [reason, setReason] = useState<string>('')
  const [disposition, setDisposition] = useState<'refund' | 'retain' | ''>('')
  const [mode, setMode] = useState<'view' | 'cancel' | 'reschedule' | 'allow-both'>('view')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Notice | null>(null)
  const [roomSameSex, setRoomSameSex] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [d, r, signal, snap] = await Promise.all([
        api.getAppointment(tenantId, appointmentId, {
          generation,
          expectGeneration: () => generation,
        }),
        api.listAppointmentReasons(tenantId, {
          generation,
          expectGeneration: () => generation,
        }),
        api.getAppointmentPaidSignal(tenantId, appointmentId, {
          generation,
          expectGeneration: () => generation,
        }),
        isOwner
          ? api.getClinicConfig(tenantId, {
              generation,
              expectGeneration: () => generation,
            })
          : Promise.resolve(null),
      ])
      setDetail(d)
      setReasons(r)
      setPaidSignal(signal)
      if (snap && d.roomResourceId) {
        const room = snap.resources.find((x) => x.id === d.roomResourceId)
        setRoomSameSex(Boolean(room?.sameSexInSlot && (room.capacity ?? 1) > 1))
      } else {
        setRoomSameSex(false)
      }
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, 'Não conseguimos carregar. Tente de novo.'))
    }
  }, [api, tenantId, appointmentId, generation, isOwner])

  useEffect(() => {
    void load()
  }, [load])

  // DEC-327 (5)(c): o valor guardado no campo rápido aparece já no detalhe aberto.
  useEffect(
    () =>
      onChargedSaved((id, chargedCents) => {
        if (id === appointmentId) setDetail((d) => (d ? { ...d, chargedCents } : d))
      }),
    [appointmentId],
  )

  // DEC-234: a resposta do cliente chega pelo WhatsApp com o compromisso aberto. A Agenda não
  // tem WebSocket (a grade consulta a cada 15 s); a presença segue o mesmo ritmo.
  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      void api
        .getAppointment(tenantId, appointmentId, { generation, expectGeneration: () => generation })
        .then((d) => setDetail((cur) => (cur ? { ...cur, presence: d.presence } : cur)))
        .catch(() => {
          /* a próxima leitura corrige */
        })
    }, 15_000)
    return () => clearInterval(id)
  }, [api, tenantId, appointmentId, generation])

  if (!detail && !error) return <LoadingState label="Carregando marcação…" />
  if (error && !detail) {
    return (
      <ErrorState
        title="Marcação indisponível"
        description={error}
        actionLabel="Voltar"
        onAction={() =>
          navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'dia' })
        }
      />
    )
  }
  if (!detail) return null

  const canChange = detail.status === 'confirmed'
  const attendanceItem = onSetAttendance
    ? {
        id: detail.id,
        status: detail.status,
        attendance: detail.attendance ?? null,
        startsAt: detail.startsAt,
        chargedCents: detail.chargedCents ?? null,
      }
    : null
  const needsDisposition =
    paidSignal != null &&
    (paidSignal.status === 'paid' ||
      paidSignal.status === 'refund_failed' ||
      paidSignal.status === 'refund_requested')

  async function handleCancel() {
    if (!reason || !detail) return
    if (needsDisposition && !disposition) return
    setBusy(true)
    setMessage(null)
    try {
      if (needsDisposition && disposition) {
        const result = await api.cancelAppointmentWithSignal(
          tenantId,
          appointmentId,
          {
            clientRequestId: crypto.randomUUID(),
            reason,
            signalDisposition: disposition,
            expectedVersion: detail.version,
          },
          { generation, expectGeneration: () => generation },
        )
        setDetail(result.appointment)
        setPaidSignal(result.charge)
        setMode('view')
        onChanged?.()
        const avisoTone = result.cancelNotice === 'window_closed' || result.cancelNotice === 'failed' ? 'warn' : 'ok'
        const aviso =
          result.cancelNotice === 'sent'
            ? ` O aviso foi enviado no ${channel}.`
            : result.cancelNotice === 'window_closed'
              ? ' A janela de 24 h está fechada: o aviso não foi enviado.'
              : result.cancelNotice === 'failed'
                ? ` O aviso no ${channel} não saiu.`
                : ''
        if (disposition === 'retain') {
          setMessage({ text: `Marcação cancelada. Sinal retido (decisão registrada).${aviso}`, tone: avisoTone })
        } else if (result.refundConfirmed) {
          setMessage({ text: `Marcação cancelada. Sinal devolvido.${aviso}`, tone: avisoTone })
        } else if (result.uncertain) {
          setMessage({
            text: `Marcação cancelada. Pedido de devolução do sinal enviado; o dinheiro ainda não voltou para a cliente.${aviso}`,
            tone: 'warn',
          })
        } else {
          setMessage({
            text: `Marcação cancelada. Devolução do sinal em andamento. O horário já ficou livre.${aviso}`,
            tone: 'warn',
          })
        }
      } else {
        const updated = await api.cancelAppointment(
          tenantId,
          appointmentId,
          {
            clientRequestId: crypto.randomUUID(),
            reason,
            expectedVersion: detail.version,
          },
          { generation, expectGeneration: () => generation },
        )
        setDetail(updated)
        setMode('view')
        onChanged?.()
        setMessage({
          tone: updated.cancelNotice === 'window_closed' || updated.cancelNotice === 'failed' ? 'warn' : 'ok',
          text: updated.cancelNotice === 'sent'
            ? `Marcação cancelada. O aviso foi enviado no ${channel}.`
            : updated.cancelNotice === 'window_closed'
              ? 'Marcação cancelada. A janela de 24 h está fechada: o aviso não foi enviado.'
              : updated.cancelNotice === 'failed'
                ? `Marcação cancelada. O aviso no ${channel} não saiu.`
                : 'Marcação cancelada. Recursos liberados.',
        })
      }
    } catch (err) {
      setMessage({ text: friendlyError(err, 'Não foi possível cancelar a marcação.'), tone: 'error' })
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function retryRefund() {
    if (!paidSignal) return
    setBusy(true)
    setMessage(null)
    try {
      const result = await api.requestPixRefund(
        tenantId,
        paidSignal.id,
        { clientRequestId: crypto.randomUUID() },
        { generation, expectGeneration: () => generation },
      )
      setPaidSignal(result.charge)
      if (result.refundConfirmed) {
        setMessage({ text: 'Sinal devolvido.', tone: 'ok' })
      } else if (result.uncertain) {
        setMessage({
          text: 'Estado incerto no provedor — consulte antes de repetir. Ainda não está devolvido.',
          tone: 'warn',
        })
      } else {
        setMessage(
          result.charge.status === 'refund_failed'
            ? { text: 'A devolução não deu certo de novo.', tone: 'error' }
            : { text: 'Pedido de devolução enviado.', tone: 'ok' },
        )
      }
    } catch (err) {
      setMessage({ text: friendlyError(err, 'Não foi possível devolver o sinal.'), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function allowBoth() {
    if (!detail?.roomResourceId) return
    setBusy(true)
    setMessage(null)
    try {
      await api.allowBothSexesInBlock(
        tenantId,
        detail.roomResourceId,
        { startsAt: detail.startsAt, endsAt: detail.endsAt },
        { generation, expectGeneration: () => generation },
      )
      setMode('view')
      onChanged?.()
      setMessage({ text: 'Neste horário a sala aceita os dois públicos.', tone: 'ok' })
    } catch (err) {
      setMessage({ text: friendlyError(err, 'Não foi possível permitir os dois neste horário.'), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`agenda-detail${inline ? ' agenda-detail--inline' : ''}`} data-screen="m05-compromisso">
      <header className="panel-header">
        {onClose ? null : (
          <Button
            className="panel-icon-btn"
            aria-label="Voltar à agenda"
            onPress={() =>
              navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'dia' })
            }
          >
            <ChevronLeft aria-hidden size={22} strokeWidth={2} />
          </Button>
        )}
        <div style={onClose ? { flex: 1 } : undefined}>
          {onClose ? (
            <h2 className="panel-title">{inline ? 'Horário' : 'Marcação'}</h2>
          ) : (
            <h1 className="panel-title">Marcação</h1>
          )}
          <span className="panel-subtitle">
            {compromissoStatusLabel(detail)}
          </span>
        </div>
        {onClose ? (
          <Button className="panel-icon-btn" aria-label={inline ? 'Fechar horário' : 'Fechar marcação'} onPress={onClose}>
            <X aria-hidden size={20} strokeWidth={2} />
          </Button>
        ) : null}
      </header>

      <div className="panel-scroll">
        {message ? (
          <Banner tone={message.tone} inline role={message.tone === 'error' ? 'alert' : 'status'}>
            {message.text}
          </Banner>
        ) : null}

        {/* DEC-165 (tela 13): dia, intervalo e duração no topo; cliente e conversa à mão. */}
        <section className="appt-when" aria-label="Quando">
          <span className="appt-when-day">
            {formatLongDate(civilDateInZone(detail.startsAt, timezone), timezone)}
          </span>
          <span className="appt-when-time">
            {clockTime(detail.startsAt, timezone)} – {clockTime(detail.endsAt, timezone)}
          </span>
          <span className="appt-when-service">{detail.serviceName}</span>
          <span className="appt-when-meta">
            {Math.round((detail.endsAt - detail.startsAt) / 60000)} min
            {detail.appliedDurationMinutes != null &&
            detail.defaultDurationMinutes != null &&
            detail.appliedDurationMinutes !== detail.defaultDurationMinutes
              ? ` · duração ajustada (padrão ${detail.defaultDurationMinutes} min)`
              : ''}
            {detail.confirmedBy === 'system:ai-autobook' ? ' · Marcado pela IA' : ''}
          </span>
        </section>

        <section className="appt-card" aria-label="Cliente">
          {detail.contactId ? (
            <Button
              className="appt-card-row appt-card-row--link"
              onPressStart={() =>
                prefetchFicha({ api, tenantId, generation, contactId: detail.contactId! })
              }
              onPress={() =>
                navigatePanel({
                  kind: 'area',
                  area: 'clientes',
                  tenantId,
                  section: 'ficha',
                  contactId: detail.contactId!,
                })
              }
            >
              <span className="appt-card-main">
                <strong>{detail.contactLabel ?? 'Cliente'}</strong>
                <span>Ver ficha do cliente</span>
              </span>
              <ChevronRight aria-hidden size={18} />
            </Button>
          ) : (
            <div className="appt-card-row">
              <span className="appt-card-main">
                <strong>{detail.contactLabel ?? 'Cliente excluído'}</strong>
              </span>
            </div>
          )}
          {mode === 'view' && detail.conversationId && !inline ? (
            <Button
              className="appt-card-row appt-card-row--action agenda-open-chat"
              onPress={() =>
                navigatePanel({
                  kind: 'area',
                  area: 'conversas',
                  tenantId,
                  section: 'thread',
                  conversationId: detail.conversationId!,
                })
              }
            >
              <MessageCircle aria-hidden size={18} strokeWidth={2} />
              Abrir conversa
            </Button>
          ) : null}
        </section>

        <dl className="appt-card appt-facts" aria-label="Quem e onde">
          <div>
            <dt>Profissional</dt>
            <dd>{detail.professionalName}</dd>
          </div>
          {detail.roomResourceName ? (
            <div>
              <dt>Sala</dt>
              <dd>{detail.roomResourceName}</dd>
            </div>
          ) : null}
        </dl>

        {/* DEC-372 (1): a ação que o estado pede vem logo a seguir a quem e onde. */}
        {mode === 'view' && attendanceItem && (attendancePending(attendanceItem, Date.now()) || attendanceMarked(attendanceItem)) ? (
          <section className="appt-attendance" aria-label="Presença">
            {attendancePending(attendanceItem, Date.now()) ? (
              <p className="appt-attendance-ask">Presença por marcar: chegou?</p>
            ) : null}
            <AttendanceBar
              item={attendanceItem}
              now={Date.now()}
              onSet={(id, attendance) => {
                const before = { chargedCents: detail.chargedCents ?? null, contactLabel: detail.contactLabel ?? null }
                setDetail((d) =>
                  d ? { ...d, attendance, chargedCents: attendance === 'arrived' ? d.chargedCents : null } : d,
                )
                onSetAttendance?.(id, attendance, before)
              }}
            />
            {afterAttendance}
          </section>
        ) : null}

        {mode === 'view' ? (
          <PresenceSection
            tenantId={tenantId}
            appointmentId={appointmentId}
            api={api}
            generation={generation}
            presence={detail.presence}
            startsAt={detail.startsAt}
            hasConversation={detail.conversationId != null}
            timezone={timezone}
            canAct={canChange}
            onChanged={(presence) => {
              setDetail((d) => (d ? { ...d, presence } : d))
              onChanged?.()
            }}
          />
        ) : null}

        {mode === 'view' && detail.contactId ? (
          <AppointmentHistory api={api} tenantId={tenantId} contactId={detail.contactId} generation={generation} />
        ) : null}

        {/* Com o campo rápido aberto logo acima, o bloco do valor não se repete por baixo. */}
        {isOwner && mode === 'view' && detail.status === 'confirmed' && detail.attendance === 'arrived' && !afterAttendance ? (
          <ChargedSection
            key={`${detail.id}:${detail.chargedCents ?? 'none'}`}
            api={api}
            tenantId={tenantId}
            appointmentId={detail.id}
            generation={generation}
            chargedCents={detail.chargedCents ?? null}
            onChanged={(chargedCents) => setDetail((d) => (d ? { ...d, chargedCents } : d))}
          />
        ) : null}

        {paidSignal ? (
          <Banner
            tone={
              paidSignal.status === 'refund_failed'
                ? 'error'
                : paidSignal.status === 'refund_requested'
                  ? 'warn'
                  : 'info'
            }
            inline
            role="status"
            title="Sinal Pix"
            action={
              paidSignal.status === 'refund_failed' ? (
                <Button
                  className="panel-btn-secondary"
                  onPress={() => void retryRefund()}
                  isDisabled={busy}
                >
                  Tentar devolver de novo
                </Button>
              ) : undefined
            }
          >
            <p>
              {formatMoney(paidSignal.amountCents)}
              {' · '}
              {paidSignal.status === 'refunded'
                ? 'Devolvido'
                : paidSignal.status === 'refund_requested'
                  ? 'Devolução pedida'
                  : paidSignal.status === 'refund_failed'
                    ? 'A devolução não deu certo'
                    : paidSignal.signalDisposition === 'retain'
                      ? 'Retido'
                      : 'Pago'}
            </p>
            {paidSignal.cancellationPolicySnapshot ? (
              <p className="panel-field-hint">
                Política: {paidSignal.cancellationPolicySnapshot}
              </p>
            ) : null}
          </Banner>
        ) : null}

        {canChange && mode === 'view' ? (
          <div className="appt-actions">
            {inline && detail.conversationId ? (
              <Button
                className="panel-btn-secondary agenda-open-chat"
                onPress={() =>
                  navigatePanel({
                    kind: 'area',
                    area: 'conversas',
                    tenantId,
                    section: 'thread',
                    conversationId: detail.conversationId!,
                  })
                }
              >
                <MessageCircle aria-hidden size={18} strokeWidth={2} />
                Abrir conversa
              </Button>
            ) : null}
            <Button
              className={inline ? 'panel-btn-secondary' : 'panel-btn-primary'}
              onPress={() =>
                navigatePanel({
                  kind: 'area',
                  area: 'agenda',
                  tenantId,
                  section: 'agendar',
                  rescheduleAppointmentId: detail.id,
                  conversationId: detail.conversationId ?? undefined,
                  contactId: detail.contactId ?? undefined,
                  opportunityId: detail.opportunityId ?? undefined,
                  date: civilDateInZone(detail.startsAt, timezone),
                })
              }
            >
              Remarcar
            </Button>
            {isOwner && roomSameSex && detail.roomResourceId ? (
              <Button
                className="panel-btn-secondary"
                onPress={() => setMode('allow-both')}
              >
                Permitir os dois
              </Button>
            ) : null}
            {/* Cancelar no fim e em vermelho; o motivo é pedido antes de valer. */}
            <Button
              className="panel-btn-danger appt-cancel"
              onPress={() => {
                setMode('cancel')
                setReason('')
                setDisposition('')
              }}
            >
              Cancelar horário
            </Button>
          </div>
        ) : null}

        {mode === 'allow-both' && detail.roomResourceId ? (
          <div className="agenda-reason" style={{ padding: '0 16px 24px' }}>
            <p className="panel-field-hint" role="note">
              Neste horário a sala passa a aceitar público feminino e masculino, só enquanto houver
              sobreposição. Depois de a sala ficar livre, o bloco seguinte volta à regra «mesmo sexo».
            </p>
            <div className="clinic-actions">
              <Button
                className="panel-btn-secondary"
                onPress={() => setMode('view')}
                isDisabled={busy}
              >
                Voltar
              </Button>
              <Button
                className="panel-btn-primary"
                isDisabled={busy}
                onPress={() => void allowBoth()}
              >
                {busy ? 'Confirmando…' : 'Confirmar permitir os dois'}
              </Button>
            </div>
          </div>
        ) : null}

        {mode === 'cancel' ? (
          <div className="agenda-reason" style={{ padding: '0 16px 24px' }}>
            <PanelSelect
              label="Motivo (obrigatório)"
              placeholder="Escolha um motivo"
              value={reason || null}
              onChange={(id) => setReason(id)}
              options={reasons.map((r) => ({ id: r.code, label: r.label }))}
            />

            {needsDisposition ? (
              <>
                {paidSignal?.cancellationPolicySnapshot ? (
                  <p className="panel-field-hint" role="note">
                    Política da clínica: {paidSignal.cancellationPolicySnapshot}
                  </p>
                ) : (
                  <p className="panel-field-hint" role="note">
                    Política de cancelamento da clínica (mostrada à cliente antes
                    de pagar).
                  </p>
                )}
                <PanelSelect
                  label="Sinal pago (obrigatório)"
                  placeholder="Escolha Devolver ou Reter"
                  value={disposition || null}
                  onChange={(id) => {
                    if (id === 'refund' || id === 'retain') setDisposition(id)
                  }}
                  options={[
                    { id: 'refund', label: 'Devolver sinal' },
                    { id: 'retain', label: 'Reter sinal' },
                  ]}
                />
              </>
            ) : null}

            <div className="clinic-actions">
              <Button
                className="panel-btn-secondary"
                onPress={() => setMode('view')}
                isDisabled={busy}
              >
                Voltar
              </Button>
              <Button
                className="panel-btn-primary"
                isDisabled={
                  !reason || busy || (needsDisposition && !disposition)
                }
                onPress={() => void handleCancel()}
              >
                {busy ? 'Cancelando…' : 'Confirmar cancelamento'}
              </Button>
            </div>
          </div>
        ) : null}

        {/* DEC-281 (Paulo, 18/12/2026): «Histórico» é o bloco da cliente (AppointmentHistory); aqui são as alterações deste horário. */}
        {detail.events.length > 0 ? (
          <h2 className="panel-legend" style={{ padding: '0 16px' }}>
            Alterações deste horário
          </h2>
        ) : null}
        <ul className="acomp-history">
          {detail.events.map((e) => {
            const line = appointmentEventLine(e, staffLabel, timezone)
            return (
              <li key={e.id}>
                <span className="acomp-history-stage">{line.title}</span>
                <span className="acomp-history-meta">{line.meta}</span>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
