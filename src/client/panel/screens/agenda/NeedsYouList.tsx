import type { AgendaAppointmentItem, AgendaPendingPix } from '../../api'
import { durationLabel, type AgendaProfessional } from './AgendaDayList'
import { shortName } from './dayList'
import { formatSlotTime } from './format'

type Props = {
  timezone: string
  now: number
  professionals: AgendaProfessional[]
  /** DEC-235 (3): horários de hoje já começados com presença por marcar. */
  attendance: AgendaAppointmentItem[]
  /** DEC-236: Pix de sinal por pagar com horário; não reserva. */
  pendingPix: AgendaPendingPix[]
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show') => void
  onOpenConversation?: (conversationId: string) => void
  onOpen: (id: string) => void
}

/**
 * «Precisa de você» (DEC-235, DEC-236): a mesma lista na coluna do desktop e,
 * pela DEC-239, na faixa do celular.
 */
export function NeedsYouList({
  timezone,
  now,
  professionals,
  attendance,
  pendingPix,
  onSetAttendance,
  onOpenConversation,
  onOpen,
}: Props) {
  const proName = (id: string) => shortName(professionals.find((p) => p.id === id)?.name ?? '')
  return (
    <ul className="agenda-needs-list">
      {pendingPix.map((p) => {
        const at = formatSlotTime(p.startsAt, timezone)
        const pro = proName(p.professionalId)
        return (
          <li key={p.id} className="agenda-needs-item agenda-needs-item--pix">
            <span className="agenda-needs-who agenda-needs-who--static">
              <strong>{p.contactLabel}</strong> · aguarda Pix
            </span>
            <span className="agenda-needs-meta">
              {at}
              {pro ? ` com ${pro}` : ''}
              {p.expiresAt != null ? ` · vence às ${formatSlotTime(p.expiresAt, timezone)}` : ''}
            </span>
            {p.conversationId && onOpenConversation ? (
              <span className="agenda-needs-actions">
                <button
                  type="button"
                  className="agenda-needs-open"
                  aria-label={`Abrir conversa: ${p.contactLabel}, Pix pendente às ${at}`}
                  onClick={() => onOpenConversation(p.conversationId!)}
                >
                  Abrir conversa
                </button>
              </span>
            ) : null}
          </li>
        )
      })}
      {attendance.map((a) => (
        <li key={a.id} className="agenda-needs-item">
          <button type="button" className="agenda-needs-who" onClick={() => onOpen(a.id)}>
            <strong>{a.contactLabel || 'Sem nome'}</strong> · presença por marcar
          </button>
          <span className="agenda-needs-meta">
            {formatSlotTime(a.startsAt, timezone)} com {shortName(a.professionalName)} · começou há{' '}
            {durationLabel(Math.max(0, now - a.startsAt))}
          </span>
          <span className="agenda-needs-actions">
            <button
              type="button"
              className="agenda-needs-yes"
              aria-label={`Chegou: ${a.contactLabel || 'Sem nome'}, ${formatSlotTime(a.startsAt, timezone)}`}
              onClick={() => onSetAttendance?.(a.id, 'arrived')}
            >
              Chegou
            </button>
            <button
              type="button"
              className="agenda-needs-no"
              aria-label={`Não veio: ${a.contactLabel || 'Sem nome'}, ${formatSlotTime(a.startsAt, timezone)}`}
              onClick={() => onSetAttendance?.(a.id, 'no_show')}
            >
              Não veio
            </button>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** «1 presença · 1 Pix» — o resumo da faixa do celular e do cartão de hoje na semana. */
export function needsSummary(attendanceN: number, pixN: number): string {
  const parts: string[] = []
  if (attendanceN > 0) parts.push(`${attendanceN} ${attendanceN === 1 ? 'presença' : 'presenças'}`)
  if (pixN > 0) parts.push(`${pixN} Pix`)
  return parts.join(' · ')
}

/** «2 precisam de você» / «1 precisa de você». */
export function needsTitle(n: number): string {
  return `${n} ${n === 1 ? 'precisa' : 'precisam'} de você`
}
