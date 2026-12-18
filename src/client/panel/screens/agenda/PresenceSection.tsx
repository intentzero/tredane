import { useState } from 'react'
import { Button } from 'react-aria-components'
import { PanelApiError, type AppointmentPresence, type PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { formatPresenceWhen, PresenceChip, presenceMark } from './presence'
import { Banner } from '../../states/Banner'

type Props = {
  tenantId: string
  appointmentId: string
  api: PanelApi
  generation: number
  presence: AppointmentPresence | null | undefined
  startsAt: number
  hasConversation: boolean
  timezone: string
  /** Compromisso confirmado; a equipe pode registar ou perguntar de novo. */
  canAct: boolean
  onChanged: (presence: AppointmentPresence | null) => void
}

type Step = { key: string; text: string; when: string | null }

function steps(p: AppointmentPresence, timezone: string, now: number): Step[] {
  const when = (ms: number | null) => (ms != null ? formatPresenceWhen(ms, timezone, now) : null)
  const out: Step[] = []
  if (p.bookedAt != null) out.push({ key: 'booked', text: 'Marcado', when: when(p.bookedAt) })
  if (p.askedAt != null) {
    const receipt =
      p.delivery === 'read'
        ? 'Pergunta enviada e lida pelo cliente'
        : p.delivery === 'delivered'
          ? 'Pergunta enviada e entregue'
          : p.delivery === 'failed'
            ? 'Pergunta enviada, mas não foi entregue'
            : 'Pergunta enviada'
    out.push({ key: 'asked', text: receipt, when: when(p.askedAt) })
  } else if (p.state === 'scheduled' && p.askAt != null) {
    out.push({ key: 'plan', text: 'A pergunta sai', when: when(p.askAt) })
  }
  if (p.state === 'confirmed') {
    out.push({
      key: 'confirmed',
      text: p.confirmedBy === 'team' ? 'Presença registrada pela equipe' : 'O cliente confirmou presença',
      when: when(p.answeredAt),
    })
  } else if (p.state === 'no_reply') {
    out.push({ key: 'deadline', text: 'Prazo passou sem resposta', when: when(p.deadlineAt) })
  } else if ((p.state === 'asked' || p.state === 'undelivered') && p.deadlineAt != null) {
    out.push({ key: 'deadline', text: 'Ela pode responder até', when: when(p.deadlineAt) })
  }
  return out
}

/** TEL-06 — secção «Presença» do compromisso (DEC-234 / REQ-121). */
export function PresenceSection({
  tenantId,
  appointmentId,
  api,
  generation,
  presence,
  startsAt,
  hasConversation,
  timezone,
  canAct,
  onChanged,
}: Props) {
  const [busy, setBusy] = useState<'confirm' | 'reask' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const now = Date.now()
  const future = startsAt > now
  const mark = presenceMark(presence, { startsAt, timezone, now })
  // Função desligada e nada registado: a secção não aparece.
  if (!presence || (presence.state === 'skipped' && presence.skipReason === 'disabled')) return null
  if (!mark && !future) return null

  async function act(action: 'confirm' | 'reask') {
    setBusy(action)
    setError(null)
    try {
      const result = await api.setAppointmentPresence(tenantId, appointmentId, action, {
        generation,
        expectGeneration: () => generation,
      })
      onChanged(result.presence)
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(
        friendlyError(
          err,
          action === 'reask'
            ? 'Não foi possível enviar a pergunta agora.'
            : 'Não foi possível registrar. Tente de novo.',
        ),
      )
    } finally {
      setBusy(null)
    }
  }

  const list = steps(presence, timezone, now)
  const showActions = canAct && future
  const canConfirm = showActions && presence.state !== 'confirmed'
  const canReask =
    showActions &&
    hasConversation &&
    (presence.state === 'no_reply' ||
      presence.state === 'undelivered' ||
      (presence.state === 'skipped' && presence.skipReason !== 'blocked'))

  return (
    <section className="appt-card appt-presence" aria-labelledby="appt-presence-t">
      <div className="appt-presence-head">
        <h2 id="appt-presence-t" className="appt-presence-title">
          Presença
        </h2>
        {mark ? <PresenceChip mark={mark} /> : null}
      </div>
      {list.length > 0 ? (
        <ol className="appt-presence-steps">
          {list.map((s) => (
            <li key={s.key}>
              <span>{s.text}</span>
              {s.when ? <span className="appt-presence-when">{s.when}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {presence.state === 'no_reply' || presence.state === 'undelivered' ? (
        <p className="appt-presence-note" role="note">
          O horário continua marcado. O Tredane não cancela por falta de resposta.
        </p>
      ) : null}
      {error ? (
        <Banner tone="error" plain>
          {error}
        </Banner>
      ) : null}
      {canConfirm || canReask ? (
        <div className="appt-presence-actions">
          {canConfirm ? (
            <Button
              className="panel-btn panel-btn-secondary"
              isDisabled={busy != null}
              onPress={() => void act('confirm')}
            >
              {busy === 'confirm' ? 'Registrando…' : 'Ela confirmou por outro meio'}
            </Button>
          ) : null}
          {canReask ? (
            <Button
              className="panel-btn panel-btn-secondary"
              isDisabled={busy != null}
              onPress={() => void act('reask')}
            >
              {busy === 'reask' ? 'Enviando…' : 'Perguntar de novo'}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
