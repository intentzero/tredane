import { X } from 'lucide-react'
import { Button } from 'react-aria-components'
import { DEFAULT_PAUSE, validateShape, type DayShape } from './clinicHours'
import { parseTimeToMinutes } from './format'
import { DateTimeInput } from '../../../ui/DateTimeInput'
import { timeInputValue } from '../../format/hour'

type Props = {
  shape: DayShape
  onChange: (next: DayShape) => void
  /** Prefixo dos rótulos acessíveis, ex.: «Segunda». Sem ele, os rótulos visíveis bastam. */
  who?: string
  /** `row`: tudo numa linha (desktop, dentro da semana); `stack`: um campo por coluna (celular). */
  layout?: 'row' | 'stack'
}

function TimeInput({
  value,
  label,
  visible,
  size,
  onChange,
}: {
  value: number
  label: string
  visible?: string
  size: 'md' | 'sm'
  onChange: (minute: number) => void
}) {
  const input = (
    <DateTimeInput
      type="time"
      step={900}
      className="hours-time"
      size={size}
      value={timeInputValue(value)}
      aria-label={visible ? undefined : label}
      onChange={(e) => {
        const m = parseTimeToMinutes(e.target.value)
        if (m != null) onChange(m)
      }}
    />
  )
  if (!visible) return input
  return (
    <label className="hours-time-field">
      <span className="hours-time-lbl">{visible}</span>
      {input}
    </label>
  )
}

/**
 * Abre às, fecha às e a pausa opcional de um dia (DEC-360). Usado na primeira vez, na semana do
 * desktop e na folha do dia no celular, para que o mesmo dia se edite sempre da mesma forma.
 */
export function DayHoursFields({ shape, onChange, who, layout = 'stack' }: Props) {
  const problem = validateShape(shape)
  const pre = who ? `${who}, ` : ''
  const row = layout === 'row'
  return (
    <div className="hours-fields" data-layout={layout}>
      <div className="hours-fields-main">
        <TimeInput
          value={shape.start}
          label={`${pre}abre às`}
          size={row ? 'sm' : 'md'}
          visible={row ? undefined : 'Abre às'}
          onChange={(start) => onChange({ ...shape, start })}
        />
        {row ? <span className="hours-fields-sep">às</span> : null}
        <TimeInput
          value={shape.end}
          label={`${pre}fecha às`}
          size={row ? 'sm' : 'md'}
          visible={row ? undefined : 'Fecha às'}
          onChange={(end) => onChange({ ...shape, end })}
        />
      </div>
      {shape.pause ? (
        <div className="hours-fields-pause">
          <span className="hours-fields-pause-lbl">Pausa</span>
          <TimeInput
            value={shape.pause.start}
            label={`${pre}pausa de`}
            size="sm"
            onChange={(start) => onChange({ ...shape, pause: { ...shape.pause!, start } })}
          />
          <span className="hours-fields-sep">às</span>
          <TimeInput
            value={shape.pause.end}
            label={`${pre}pausa até`}
            size="sm"
            onChange={(end) => onChange({ ...shape, pause: { ...shape.pause!, end } })}
          />
          <Button
            className="hours-icon-btn"
            aria-label={`Tirar a pausa${who ? ` de ${who}` : ''}`}
            onPress={() => onChange({ ...shape, pause: null })}
          >
            <X aria-hidden size={18} strokeWidth={2} />
          </Button>
        </div>
      ) : (
        <Button
          className="hours-link-btn hours-fields-add-pause"
          aria-label={`Pôr pausa${who ? ` em ${who}` : ''}`}
          onPress={() => {
            const fits = DEFAULT_PAUSE.start > shape.start && DEFAULT_PAUSE.end < shape.end
            const mid = Math.round((shape.start + shape.end) / 2 / 15) * 15
            onChange({ ...shape, pause: fits ? { ...DEFAULT_PAUSE } : { start: mid - 30, end: mid + 30 } })
          }}
        >
          + Pausa
        </Button>
      )}
      {problem ? (
        <p className="clinic-form-error hours-fields-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  )
}
