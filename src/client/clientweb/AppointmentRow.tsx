/**
 * A marcação num cartão e o visto das telas de fim (C-44, C-47; também «Horário marcado»).
 * Só aparência.
 */
import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import type { ClientWebAppointment } from './api'
import { civilDateOf, DateTile } from './parts'
import { formatClockTime } from './PixDeadline'

/** C-44 a C-47: a marcação num cartão (selo do dia, hora · serviço, linha de baixo). */
export function AppointmentRow({
  a,
  timezone,
  sub,
  extra,
  filled = false,
  struck = false,
}: {
  a: Pick<ClientWebAppointment, 'startsAt' | 'serviceName'>
  timezone: string
  sub: string
  extra?: ReactNode
  filled?: boolean
  /** C-47: a marcação cancelada fica riscada. */
  struck?: boolean
}) {
  return (
    <div className={`cw-appt${filled ? ' cw-appt--filled' : ''}`}>
      <DateTile date={civilDateOf(a.startsAt, timezone)} outline={!filled} />
      <span className="cw-appt-main">
        <span className={`cw-appt-title${struck ? ' cw-struck' : ''}`}>
          {formatClockTime(a.startsAt, timezone)}
          {filled ? '' : ` · ${a.serviceName}`}
        </span>
        <span className="cw-appt-sub">{sub}</span>
        {extra}
      </span>
    </div>
  )
}

/** Visto dos fins «Horário marcado», «Horário mudado» e «Horário cancelado». Enfeite. */
export function DoneIcon() {
  return (
    <span className="cw-result-icon" aria-hidden="true">
      <Check className="cw-i" />
    </span>
  )
}

export const withWho = (name: string | null | undefined) => (name ? ` · com ${name}` : '')

