import { useState } from 'react'
import { Button } from 'react-aria-components'
import { DayHoursFields } from './DayHoursFields'
import { fromShape, toShape, validateShape, type DayShape, type DayWindows } from './clinicHours'
import { dayLabel, onDay } from './format'

type Props = {
  day: number
  value: DayWindows
  /** Quem mais segue o horário da clínica e muda junto (nomes). */
  followers: string[]
  saving: boolean
  /** Faixas do dia e os outros dias que ficam iguais; quem chama grava logo (DEC-360). */
  onSave: (windows: DayWindows, alsoDays: number[]) => void
}

const SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

/** «Salvar segunda», «Salvar seg e mais 4 dias». */
export function saveDaysLabel(day: number, others: number): string {
  if (others === 0) return `Salvar ${dayLabel(day).toLowerCase()}`
  return `Salvar ${SHORT[day]!.toLowerCase()} e mais ${others} ${others === 1 ? 'dia' : 'dias'}`
}

/**
 * Um dia na folha de baixo (celular e tablet; DEC-360): aberta ou fechada, abre, fecha e pausa, e
 * «Mesmo horário em» para os outros dias. O botão grava logo; a tela oferece Desfazer.
 */
export function DayEditor({ day, value, followers, saving, onSave }: Props) {
  const initial = toShape(value)
  const [shape, setShape] = useState<DayShape>(initial)
  const [also, setAlso] = useState<number[]>([])
  const problem = validateShape(shape)
  const name = dayLabel(day)

  return (
    <div className="day-editor">
      <div className="day-editor-open">
        <span className="day-editor-open-text">
          <strong>{shape.open ? 'Aberta' : 'Fechada'}</strong>
          <span>
            {shape.open
              ? `Clientes podem agendar ${onDay(day)}.`
              : `Ninguém agenda ${onDay(day)}.`}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={shape.open}
          aria-label={`${name}: ${shape.open ? 'aberta' : 'fechada'}`}
          className="week-switch"
          onClick={() => setShape({ ...shape, open: !shape.open })}
        >
          <span className="week-switch-knob" />
        </button>
      </div>

      {shape.open ? <DayHoursFields shape={shape} onChange={setShape} /> : null}
      {shape.open && initial.lossy ? (
        <p className="clinic-footnote">Este dia tinha mais de uma pausa; ao salvar fica só com esta.</p>
      ) : null}

      <fieldset className="clinic-fieldset day-editor-copy">
        <legend>Mesmo horário em</legend>
        <p className="clinic-footnote">Marque os outros dias que ficam iguais.</p>
        <div className="day-editor-days">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <button
              key={d}
              type="button"
              className="hours-day-chip day-editor-day"
              aria-label={d === day ? `${dayLabel(d)}, este dia` : dayLabel(d)}
              aria-pressed={d === day || also.includes(d)}
              disabled={d === day}
              onClick={() => setAlso(also.includes(d) ? also.filter((x) => x !== d) : [...also, d])}
            >
              {SHORT[d]}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="day-editor-foot">
        {followers.length > 0 ? (
          <p className="clinic-footnote">Muda também a agenda de {followers.join(' e ')}.</p>
        ) : null}
        <Button
          className="panel-btn panel-btn-primary"
          isDisabled={saving || problem !== null}
          onPress={() => onSave(fromShape(shape), also)}
        >
          {saving ? 'Salvando…' : saveDaysLabel(day, also.length)}
        </Button>
      </div>
    </div>
  )
}
