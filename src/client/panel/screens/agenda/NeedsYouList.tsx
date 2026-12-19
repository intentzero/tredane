import type { AgendaWait } from '../../api'
import { durationLabel, type AgendaProfessional } from './AgendaDayList'
import { shortName } from './dayList'
import { civilDateInZone, formatShortDate } from './format'
import { clockTime, spokenTime } from '../../format/dates'

type Props = {
  timezone: string
  now: number
  professionals: AgendaProfessional[]
  /**
   * DEC-372 (1): «Precisa de você» é a lista do servidor (`AgendaViewResponse.waits`), a mesma
   * que o Início conta: presença por marcar (DEC-235 (3)), Pix por pagar (DEC-236) e presença
   * perguntada sem resposta (DEC-234). Já filtrada por quem pode marcar presença.
   */
  waits: readonly AgendaWait[]
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show') => void
  onOpenConversation?: (conversationId: string) => void
  onOpen: (id: string) => void
}

/**
 * A hora lida («10h»), ou dia e hora quando não é hoje («qui. 19/12 · 10:00»: a data com hora
 * fica de relógio, como no resto do painel; ponto Em aberto da DEC-379).
 */
function whenLabel(ms: number, timezone: string, now: number): string {
  const day = civilDateInZone(ms, timezone)
  return day === civilDateInZone(now, timezone)
    ? spokenTime(ms, timezone)
    : `${formatShortDate(day, timezone)} · ${clockTime(ms, timezone)}`
}

/**
 * «Precisa de você» (DEC-235, DEC-236, DEC-372): a mesma lista na Agenda do dia no desktop,
 * na coluna da Semana e na faixa do tablet.
 */
export function NeedsYouList({
  timezone,
  now,
  professionals,
  waits,
  onSetAttendance,
  onOpenConversation,
  onOpen,
}: Props) {
  const proName = (id: string | null) => (id ? shortName(professionals.find((p) => p.id === id)?.name ?? '') : '')
  return (
    <ul className="agenda-needs-list">
      {waits.map((w) => {
        if (w.kind === 'pix') {
          const at = w.startsAt != null ? whenLabel(w.startsAt, timezone, now) : null
          const pro = proName(w.professionalId)
          return (
            <li key={w.key} className="agenda-needs-item agenda-needs-item--pix">
              <span className="agenda-needs-who agenda-needs-who--static">
                <strong>{w.contactLabel}</strong> · aguarda Pix
              </span>
              <span className="agenda-needs-meta">
                {[
                  at ? `${at}${pro ? ` com ${pro}` : ''}` : null,
                  w.expiresAt != null ? `vence às ${spokenTime(w.expiresAt, timezone)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {w.conversationId && onOpenConversation ? (
                <span className="agenda-needs-actions">
                  <button
                    type="button"
                    className="agenda-needs-open"
                    aria-label={`Abrir conversa: ${w.contactLabel}, Pix pendente${at ? ` às ${at}` : ''}`}
                    onClick={() => onOpenConversation(w.conversationId!)}
                  >
                    Abrir conversa
                  </button>
                </span>
              ) : null}
            </li>
          )
        }
        if (w.kind === 'presence') {
          const at = whenLabel(w.startsAt, timezone, now)
          return (
            <li key={w.key} className="agenda-needs-item">
              <button type="button" className="agenda-needs-who" onClick={() => onOpen(w.appointmentId)}>
                <strong>{w.contactLabel}</strong> · não confirmou presença
              </button>
              <span className="agenda-needs-meta">
                {at}
                {proName(w.professionalId) ? ` com ${proName(w.professionalId)}` : ''}
                {w.deadlineAt != null ? ` · prazo ${whenLabel(w.deadlineAt, timezone, now)}` : ''}
              </span>
            </li>
          )
        }
        const at = spokenTime(w.startsAt, timezone)
        return (
          <li key={w.key} className="agenda-needs-item">
            <button type="button" className="agenda-needs-who" onClick={() => onOpen(w.appointmentId)}>
              <strong>{w.contactLabel}</strong> · presença por marcar
            </button>
            <span className="agenda-needs-meta">
              {at}
              {proName(w.professionalId) ? ` com ${proName(w.professionalId)}` : ''} · começou há{' '}
              {durationLabel(Math.max(0, now - w.startsAt))}
            </span>
            {onSetAttendance ? (
              <span className="agenda-needs-actions">
                <button
                  type="button"
                  className="agenda-needs-yes"
                  aria-label={`Chegou: ${w.contactLabel}, ${at}`}
                  onClick={() => onSetAttendance(w.appointmentId, 'arrived')}
                >
                  Chegou
                </button>
                <button
                  type="button"
                  className="agenda-needs-no"
                  aria-label={`Não veio: ${w.contactLabel}, ${at}`}
                  onClick={() => onSetAttendance(w.appointmentId, 'no_show')}
                >
                  Não veio
                </button>
              </span>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/** «1 presença · 1 Pix · 1 confirmação» — o resumo da faixa do tablet. */
export function needsSummary(waits: readonly AgendaWait[]): string {
  const n = (kind: AgendaWait['kind']) => waits.filter((w) => w.kind === kind).length
  const att = n('attendance')
  const pix = n('pix')
  const asked = n('presence')
  const parts: string[] = []
  if (att > 0) parts.push(`${att} ${att === 1 ? 'presença' : 'presenças'}`)
  if (pix > 0) parts.push(`${pix} Pix`)
  if (asked > 0) parts.push(`${asked} ${asked === 1 ? 'confirmação' : 'confirmações'}`)
  return parts.join(' · ')
}

/** «2 precisam de você» / «1 precisa de você». */
export function needsTitle(n: number): string {
  return `${n} ${n === 1 ? 'precisa' : 'precisam'} de você`
}
