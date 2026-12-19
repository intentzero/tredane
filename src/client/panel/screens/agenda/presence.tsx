/**
 * DEC-234 / REQ-121 — confirmação de presença: textos e marca na agenda (TEL-04) e no
 * compromisso (TEL-06). O estado vem do servidor; aqui só se escolhe o que mostrar.
 */
import { AlertTriangle, Check, Clock, Send } from 'lucide-react'
import type { AppointmentPresence } from '../../api'
import { civilDateInZone, formatShortDate } from './format'
import { spokenTime } from '../../format/dates'

export type PresenceTone = 'ok' | 'warn' | 'wait' | 'muted' | 'danger'

export type PresenceMark = {
  tone: PresenceTone
  label: string
  /** Complemento curto ao lado da marca (recibo e prazo). */
  detail: string | null
}

function addDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const next = new Date(Date.UTC(y!, m! - 1, d! + 1))
  return next.toISOString().slice(0, 10)
}

/** «hoje às 12h», «amanhã às 8h» ou «sex. 12/12 às 8h». */
export function formatPresenceWhen(ms: number, timezone: string, now: number): string {
  const day = civilDateInZone(ms, timezone)
  const today = civilDateInZone(now, timezone)
  const time = spokenTime(ms, timezone)
  if (day === today) return `hoje às ${time}`
  if (day === addDay(today)) return `amanhã às ${time}`
  return `${formatShortDate(day, timezone)} às ${time}`
}

const SKIP_LABEL: Record<NonNullable<AppointmentPresence['skipReason']>, string | null> = {
  recent: null,
  disabled: null,
  no_conversation: 'Sem conversa com o cliente · não perguntamos',
  blocked: 'Cliente bloqueado · não perguntamos',
  late: 'A pergunta não saiu a tempo',
  no_template: 'Sem modelo aprovado · não perguntamos',
  send_failed: 'A pergunta não saiu',
}

const DELIVERY_LABEL: Record<NonNullable<AppointmentPresence['delivery']>, string> = {
  sent: 'enviada',
  delivered: 'entregue',
  read: 'lida',
  failed: 'não entregue',
}

/**
 * O que a agenda mostra. `null` quando não há nada a dizer: função desligada, plano ainda
 * não calculado, ou horário que já passou sem pergunta respondida.
 */
export function presenceMark(
  presence: AppointmentPresence | null | undefined,
  opts: { startsAt: number; timezone: string; now: number },
): PresenceMark | null {
  if (!presence) return null
  const past = opts.startsAt <= opts.now
  switch (presence.state) {
    case 'confirmed':
      return {
        tone: 'ok',
        label: 'Presença confirmada',
        detail: presence.confirmedBy === 'team' ? 'registrada pela equipe' : null,
      }
    case 'no_reply':
      return { tone: 'warn', label: 'Sem resposta', detail: null }
    case 'undelivered':
      return past ? null : { tone: 'danger', label: 'Não foi entregue', detail: null }
    case 'asked': {
      if (past) return null
      const receipt = presence.delivery ? DELIVERY_LABEL[presence.delivery] : null
      const until =
        presence.deadlineAt != null
          ? `até ${formatPresenceWhen(presence.deadlineAt, opts.timezone, opts.now)}`
          : null
      return {
        tone: 'wait',
        label: 'Aguardando resposta',
        detail: [receipt, until].filter(Boolean).join(' · ') || null,
      }
    }
    case 'scheduled':
      if (past || presence.askAt == null) return null
      return {
        tone: 'muted',
        label: `Pergunta sai ${formatPresenceWhen(presence.askAt, opts.timezone, opts.now)}`,
        detail: null,
      }
    case 'skipped': {
      if (past || !presence.skipReason) return null
      if (presence.skipReason === 'recent') {
        return {
          tone: 'muted',
          label:
            presence.bookedAt != null
              ? `Marcou ${formatPresenceWhen(presence.bookedAt, opts.timezone, opts.now)} · não perguntamos`
              : 'Marcou há pouco · não perguntamos',
          detail: null,
        }
      }
      const label = SKIP_LABEL[presence.skipReason]
      return label ? { tone: 'muted', label, detail: null } : null
    }
  }
}

function MarkIcon({ tone, plain }: { tone: PresenceTone; plain: boolean }) {
  const props = { 'aria-hidden': true, size: 13, strokeWidth: 2.25 } as const
  if (tone === 'ok') return <Check {...props} />
  if (tone === 'warn' || tone === 'danger') return <AlertTriangle {...props} />
  if (tone === 'wait') return <Clock {...props} />
  return plain ? <Send {...props} /> : <Clock {...props} />
}

/** Marca de presença: etiqueta para os estados que pedem atenção, texto simples para os demais. */
export function PresenceChip({ mark }: { mark: PresenceMark }) {
  return (
    <span className={`presence-mark presence-mark--${mark.tone}`}>
      <span className="presence-chip">
        <MarkIcon tone={mark.tone} plain={mark.tone === 'muted'} />
        {mark.label}
      </span>
      {mark.detail ? <span className="presence-detail">{mark.detail}</span> : null}
    </span>
  )
}

/** Grade do desktop: só o ícone, com o texto para leitor de tela e no title. */
export function PresenceDot({ mark }: { mark: PresenceMark }) {
  if (mark.tone === 'muted') return null
  const text = mark.detail ? `${mark.label} · ${mark.detail}` : mark.label
  return (
    <span className={`presence-dot presence-mark--${mark.tone}`} title={text}>
      <MarkIcon tone={mark.tone} plain={false} />
      <span className="panel-sr-only"> · {text}</span>
    </span>
  )
}
