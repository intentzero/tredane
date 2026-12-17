import { useState } from 'react'
import { Button } from 'react-aria-components'
import { DayHoursFields } from './DayHoursFields'
import { fromShape, toShape, type DayWindows, type WeekDraft } from './clinicHours'
import { dayLabel, onDay } from './format'

const SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

type Props = {
  value: WeekDraft
  changed: number[]
  onChange: (next: WeekDraft) => void
}

/** «Copiar para»: os outros dias que recebem as faixas deste. */
function CopyPanel({
  day,
  onCopy,
  onClose,
}: {
  day: number
  onCopy: (days: number[]) => void
  onClose: () => void
}) {
  const [targets, setTargets] = useState<number[]>(day <= 5 ? [1, 2, 3, 4, 5].filter((d) => d !== day) : [])
  return (
    <div className="hours-copy" role="group" aria-label={`Copiar ${dayLabel(day).toLowerCase()} para`}>
      <span className="hours-copy-lbl">Copiar {dayLabel(day).toLowerCase()} para</span>
      <div className="hours-chips">
        {[1, 2, 3, 4, 5, 6, 7]
          .filter((d) => d !== day)
          .map((d) => (
            <button
              key={d}
              type="button"
              className="hours-chip hours-chip--sm"
              aria-label={dayLabel(d)}
              aria-pressed={targets.includes(d)}
              onClick={() => setTargets(targets.includes(d) ? targets.filter((x) => x !== d) : [...targets, d])}
            >
              {SHORT[d]}
            </button>
          ))}
      </div>
      <div className="hours-copy-actions">
        <Button className="hours-link-btn" onPress={onClose}>
          Cancelar
        </Button>
        <Button
          className="panel-btn panel-btn-secondary panel-btn-compact"
          isDisabled={targets.length === 0}
          onPress={() => onCopy(targets)}
        >
          {targets.length <= 1 ? 'Copiar' : `Copiar para ${targets.length} dias`}
        </Button>
      </div>
    </div>
  )
}

/**
 * «Toda semana» no desktop (DEC-360): os sete dias editam-se na própria linha, sem datas, porque
 * valem todas as semanas. Só muda o rascunho; quem grava é a barra «Salvar horário».
 */
export function HoursWeekTable({ value, changed, onChange }: Props) {
  const [copying, setCopying] = useState<number | null>(null)
  const setDay = (day: number, list: DayWindows) => onChange({ ...value, [day]: list })

  return (
    <ul className="hours-table">
      {[1, 2, 3, 4, 5, 6, 7].map((day) => {
        const list = value[day] ?? []
        const shape = toShape(list)
        const name = dayLabel(day)
        return (
          <li key={day} className="hours-table-row" data-closed={!shape.open || undefined}>
            <span className="hours-table-day">
              <strong>{name}</strong>
              {changed.includes(day) ? <em className="hours-changed">Alterado</em> : null}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={shape.open}
              aria-label={`${name}: ${shape.open ? 'aberta' : 'fechada'}`}
              className="week-switch"
              onClick={() => setDay(day, fromShape({ ...shape, open: !shape.open }))}
            >
              <span className="week-switch-knob" />
            </button>
            <div className="hours-table-main">
              {shape.open ? (
                <DayHoursFields
                  layout="row"
                  who={name}
                  shape={shape}
                  onChange={(next) => setDay(day, fromShape(next))}
                />
              ) : (
                <span className="hours-table-closed">Fechada: ninguém agenda {onDay(day)}</span>
              )}
              {copying === day ? (
                <CopyPanel
                  day={day}
                  onClose={() => setCopying(null)}
                  onCopy={(days) => {
                    const next = { ...value }
                    for (const d of days) next[d] = list.map((w) => ({ ...w }))
                    onChange(next)
                    setCopying(null)
                  }}
                />
              ) : null}
            </div>
            <Button
              className="hours-link-btn hours-table-copy"
              aria-expanded={copying === day}
              aria-label={`Copiar ${name.toLowerCase()} para outros dias`}
              onPress={() => setCopying(copying === day ? null : day)}
            >
              Copiar para…
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
