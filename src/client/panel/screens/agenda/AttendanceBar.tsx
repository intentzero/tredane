import { Check, ChevronDown, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { AgendaAppointmentItem } from '../../api'

export type AttendanceValue = 'arrived' | 'no_show'

/**
 * Presença por marcar: confirmado, já começou e ainda sem «Chegou / Não veio».
 * Só estes cartões ganham botões — os outros ficam limpos (Proposto, 19/11/2026).
 */
/** O que a presença precisa de saber de uma marcação (lista da Agenda ou detalhe do horário). */
export type AttendanceItem = Pick<AgendaAppointmentItem, 'id' | 'status' | 'attendance' | 'startsAt'> & {
  chargedCents?: number | null
}

export function attendancePending(item: Pick<AttendanceItem, 'status' | 'attendance' | 'startsAt'>, now: number): boolean {
  return item.status === 'confirmed' && item.attendance == null && item.startsAt <= now
}

/**
 * DEC-327 (5)(b): o valor cobrado como selo curto ao lado de «Chegou» («R$ 180» ou «R$ 180,50»).
 * Só vem na API para a responsável, por isso para os outros papéis é sempre `null`.
 */
export function chargedShort(item: Pick<AttendanceItem, 'attendance' | 'chargedCents'>): string | null {
  if (item.attendance !== 'arrived' || item.chargedCents == null) return null
  const cents = item.chargedCents
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })
}

/** «Chegou», ou «Chegou · R$ 180» quando a responsável registrou o valor. */
export function arrivedLabel(item: Pick<AttendanceItem, 'attendance' | 'chargedCents'>): string {
  const money = chargedShort(item)
  return money ? `Chegou · ${money}` : 'Chegou'
}

/** Presença já marcada: mostra o estado e deixa desfazer. */
export function attendanceMarked(item: Pick<AttendanceItem, 'status' | 'attendance'>): boolean {
  return item.status === 'confirmed' && item.attendance != null
}

type Props = {
  item: AttendanceItem
  now: number
  onSet: (id: string, attendance: AttendanceValue | null) => void
  /** `card` é o toque do celular (44 px); `grid` cabe no bloco do desktop. */
  variant?: 'card' | 'grid'
}

export function AttendanceBar({ item, now, onSet, variant = 'card' }: Props) {
  if (variant === 'grid') return <GridAttendance item={item} now={now} onSet={onSet} />
  if (attendancePending(item, now)) {
    return (
      <div className={`agenda-attendance-bar agenda-attendance-bar--${variant}`}>
        <button
          type="button"
          className="agenda-attendance-btn agenda-attendance-btn--yes"
          onClick={(e) => {
            e.stopPropagation()
            onSet(item.id, 'arrived')
          }}
        >
          <Check aria-hidden size={16} strokeWidth={2.4} />
          Chegou
        </button>
        <button
          type="button"
          className="agenda-attendance-btn agenda-attendance-btn--no"
          onClick={(e) => {
            e.stopPropagation()
            onSet(item.id, 'no_show')
          }}
        >
          <X aria-hidden size={16} strokeWidth={2.4} />
          Não veio
        </button>
      </div>
    )
  }
  if (attendanceMarked(item)) {
    return (
      <div className={`agenda-attendance-bar agenda-attendance-bar--${variant} agenda-attendance-bar--done`}>
        <span className={`agenda-attendance-state agenda-attendance-state--${item.attendance}`}>
          {item.attendance === 'arrived' ? arrivedLabel(item) : 'Não veio'}
        </span>
        <button
          type="button"
          className="agenda-attendance-undo"
          onClick={(e) => {
            e.stopPropagation()
            onSet(item.id, null)
          }}
        >
          Desfazer
        </button>
      </div>
    )
  }
  return null
}

/**
 * Grade do desktop (Proposto, 25/11/2026): a presença vive **dentro** do bloco, à direita do nome,
 * e nunca aumenta a altura — a altura do bloco é a duração. Por marcar: «Presença:» + Chegou
 * (cheio) + Não veio (contorno). Marcada: um selo que abre «Desfazer» num menu que flutua
 * por cima da grade (não empurra nada).
 */
function GridAttendance({ item, now, onSet }: Pick<Props, 'item' | 'now' | 'onSet'>) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (attendancePending(item, now)) {
    return (
      <div className="agenda-attendance-bar agenda-attendance-bar--grid">
        <span className="agenda-attendance-label">Presença:</span>
        <button
          type="button"
          className="agenda-attendance-pill agenda-attendance-pill--yes"
          aria-label="Chegou"
          title="Chegou"
          onClick={(e) => {
            e.stopPropagation()
            onSet(item.id, 'arrived')
          }}
        >
          <Check aria-hidden size={14} strokeWidth={2.4} />
          <span className="agenda-attendance-pill-text">Chegou</span>
        </button>
        <button
          type="button"
          className="agenda-attendance-pill agenda-attendance-pill--no"
          aria-label="Não veio"
          title="Não veio"
          onClick={(e) => {
            e.stopPropagation()
            onSet(item.id, 'no_show')
          }}
        >
          <X aria-hidden size={14} strokeWidth={2.4} />
          <span className="agenda-attendance-pill-text">Não veio</span>
        </button>
      </div>
    )
  }
  if (attendanceMarked(item)) {
    const arrived = item.attendance === 'arrived'
    return (
      <div ref={rootRef} className="agenda-attendance-bar agenda-attendance-bar--grid agenda-attendance-bar--done">
        <button
          type="button"
          className={`agenda-attendance-chip agenda-attendance-chip--${item.attendance}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation()
            setOpen((v) => !v)
          }}
        >
          {arrived ? <Check aria-hidden size={14} strokeWidth={2.4} /> : <X aria-hidden size={14} strokeWidth={2.4} />}
          {arrived ? arrivedLabel(item) : 'Não veio'}
          <ChevronDown aria-hidden size={14} strokeWidth={2.2} />
        </button>
        {open ? (
          <div role="menu" className="agenda-attendance-menu">
            <button
              type="button"
              role="menuitem"
              className="agenda-attendance-menu-item"
              onClick={(e) => {
                e.stopPropagation()
                setOpen(false)
                onSet(item.id, null)
              }}
            >
              Desfazer
            </button>
          </div>
        ) : null}
      </div>
    )
  }
  return null
}
