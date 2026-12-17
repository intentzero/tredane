import { useState } from 'react'
import { Button, Radio, RadioGroup, Switch } from 'react-aria-components'
import type { WeekDraft } from './clinicHours'
import { describeWeek } from './clinicHours'
import { formatMinutes, parseTimeToMinutes } from './format'
import { weekHours } from './hubSummary'
import {
  lunchFits,
  presetProblem,
  presetWeek,
  PRESET_DEFAULT,
  type PresetDays,
  type PresetInput,
} from './weekPresets'

type Props = {
  saving: boolean
  error: string | null
  /** Nome do passo seguinte, para «A seguir: …»; sem ele o botão só guarda. */
  nextLabel?: string
  onSave: (week: WeekDraft) => void
  /** «Outra semana»: volta ao editor dia a dia, com o rascunho desta escolha. */
  onCustom: (week: WeekDraft) => void
}

const LETTERS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D']

/**
 * Primeiro horário da clínica (proposta do passo Horário, Paulo 17/12/2026): escolher a semana
 * mais parecida, ajustar abertura, fecho e almoço, e um só botão que guarda e segue para o passo
 * seguinte. Feriados e exceções ficam para depois, na tela completa.
 */
export function HoursQuickStart({ saving, error, nextLabel, onSave, onCustom }: Props) {
  const [input, setInput] = useState<PresetInput>(PRESET_DEFAULT)
  const set = (patch: Partial<PresetInput>) => setInput((p) => ({ ...p, ...patch }))
  const week = presetWeek(input)
  const problem = presetProblem(input)
  const lunchOk = lunchFits(input.open, input.close)
  const hours = Math.round(weekHours(week) * 10) / 10

  function setTime(key: 'open' | 'close', raw: string) {
    const m = parseTimeToMinutes(raw)
    if (m != null) set({ [key]: m })
  }

  return (
    <section className="hours-quick" aria-labelledby="hours-quick-t">
      <h2 id="hours-quick-t" className="hours-quick-title">
        Quando a clínica atende?
      </h2>
      <p className="hours-quick-lede">
        Escolha a semana mais parecida. Feriados e exceções ficam para depois.
      </p>

      <RadioGroup
        className="hours-quick-presets"
        aria-label="Semana"
        value={input.days}
        onChange={(v) => {
          if (v === 'custom') onCustom(week)
          else set({ days: v as PresetDays })
        }}
      >
        <Radio value="weekdays" className="hours-preset">
          <strong>Segunda a sexta</strong>
          <span>5 dias por semana</span>
        </Radio>
        <Radio value="weekdays_sat" className="hours-preset">
          <strong>Segunda a sábado</strong>
          <span>Sábado só de manhã, se quiser</span>
        </Radio>
        <Radio value="custom" className="hours-preset">
          <strong>Outra semana</strong>
          <span>Escolher dia a dia, com pausas</span>
        </Radio>
      </RadioGroup>

      <div className="week-editor-window hours-quick-times">
        <label>
          <span className="week-editor-lbl">Abre às</span>
          <input
            type="time"
            step={900}
            value={formatMinutes(input.open)}
            onChange={(e) => setTime('open', e.target.value)}
          />
        </label>
        <label>
          <span className="week-editor-lbl">Fecha às</span>
          <input
            type="time"
            step={900}
            value={formatMinutes(input.close)}
            onChange={(e) => setTime('close', e.target.value)}
          />
        </label>
      </div>

      <Switch
        className="clinic-switch"
        isSelected={input.lunch && lunchOk}
        isDisabled={!lunchOk}
        onChange={(lunch) => set({ lunch })}
      >
        <span className="clinic-switch-track" aria-hidden>
          <span className="clinic-switch-thumb" />
        </span>
        Pausa para o almoço, das 12:00 às 13:00
      </Switch>
      {input.days === 'weekdays_sat' ? (
        <Switch
          className="clinic-switch"
          isSelected={input.saturdayMorning}
          onChange={(saturdayMorning) => set({ saturdayMorning })}
        >
          <span className="clinic-switch-track" aria-hidden>
            <span className="clinic-switch-thumb" />
          </span>
          Sábado só de manhã, até às 12:00
        </Switch>
      ) : null}

      <div className="hours-quick-preview" aria-live="polite">
        <span className="hub-week-bars hub-week-bars--compact" aria-hidden>
          {LETTERS.map((n, i) => {
            const list = week[i + 1] ?? []
            const h = list.reduce((t, w) => t + (w.endMinute - w.startMinute) / 60, 0)
            return (
              <span key={i} className="hub-week-col">
                <i style={{ height: h > 0 ? Math.max(6, Math.round((h / 12) * 32)) : 4 }} data-open={h > 0} />
                <b>{n}</b>
              </span>
            )
          })}
        </span>
        <p>
          {problem ?? (
            <>
              {describeWeek(week)} · {hours.toLocaleString('pt-BR')} h por semana
            </>
          )}
        </p>
      </div>

      {error ? (
        <p className="clinic-form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="hours-quick-actions">
        <Button
          className="panel-btn panel-btn-primary"
          isDisabled={saving || problem != null}
          onPress={() => onSave(week)}
        >
          {saving ? 'Salvando…' : nextLabel ? 'Salvar e continuar' : 'Salvar horário'}
        </Button>
        {nextLabel ? <span className="hours-quick-next">A seguir: {nextLabel.toLowerCase()}</span> : null}
      </div>
    </section>
  )
}
