import { Info, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Button } from 'react-aria-components'
import { DayHoursFields } from './DayHoursFields'
import type { CoverageNote } from './hoursCoverage'
import {
  DEFAULT_PAUSE,
  describeWeek,
  toShape,
  validateShape,
  weekFromShape,
  type DayShape,
  type WeekDraft,
} from './clinicHours'
import { dayLabel } from './format'
import { midSentence } from '../../../ui/midSentence'
import { WeekPreview } from './WeekPreview'

const SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

type Preset = { id: string; label: string; days: number[]; shape: DayShape }

type Props = {
  /** O que vale sem semana da clínica: quem fica sem marcações (`coverageNote`, DEC-163). */
  note: CoverageNote | null
  /** Horário mais comum das profissionais com horário próprio (DEC-163), se houver. */
  common: { week: WeekDraft; label: string } | null
  /** Quem segue o horário da clínica e muda junto, para a linha de resumo. */
  followers: string[]
  saving: boolean
  /** Passo da configuração que falta depois deste, para «A seguir: …»; sem ele o botão só guarda. */
  nextLabel?: string
  onSave: (week: WeekDraft) => void
}

const BASE: DayShape = { open: true, start: 9 * 60, end: 18 * 60, pause: { ...DEFAULT_PAUSE } }

/** Dias abertos e a forma do primeiro deles: o ponto de partida «Igual a …» (DEC-163). */
function presetFromWeek(week: WeekDraft): { days: number[]; shape: DayShape } {
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => (week[d] ?? []).length > 0)
  const s = toShape(week[days[0] ?? 1] ?? [])
  return { days, shape: { open: true, start: s.start, end: s.end, pause: s.pause } }
}

/**
 * Primeira vez (DEC-360): a clínica ainda não tem horário. Um só passo com atalhos, os dias
 * abertos e abre, fecha e pausa; «Salvar horário» grava a semana inteira. Dias diferentes
 * (sábado só de manhã) ajustam-se depois, na semana.
 */
export function HoursQuickSetup({ note, common, followers, saving, nextLabel, onSave }: Props) {
  const presets: Preset[] = [
    { id: 'wk', label: 'Seg a sex, 9h às 18h', days: [1, 2, 3, 4, 5], shape: BASE },
    { id: 'sat', label: 'Seg a sáb, 9h às 18h', days: [1, 2, 3, 4, 5, 6], shape: BASE },
    ...(common ? [{ id: 'common', label: common.label, ...presetFromWeek(common.week) }] : []),
  ]
  const [days, setDays] = useState<number[]>(presets[0]!.days)
  const [shape, setShape] = useState<DayShape>(presets[0]!.shape)
  const picked = presets.find(
    (p) => p.days.join() === days.join() && JSON.stringify(p.shape) === JSON.stringify(shape),
  )?.id
  const week = weekFromShape(days, shape)
  const problem = days.length === 0 ? 'Marque pelo menos um dia.' : validateShape(shape)

  return (
    <section className="hours-setup" aria-labelledby="hours-setup-t">
      <header className="hours-setup-head">
        {/* DEC-385: o aviso geral «ninguém consegue agendar» fica no Início; aqui só o que diz nomes. */}
        {note && note.kind !== 'nobody' ? (
          <p className="hours-setup-flag" data-tone={note.tone}>
            {note.tone === 'warn' ? (
              <TriangleAlert aria-hidden size={16} strokeWidth={2} />
            ) : (
              <Info aria-hidden size={16} strokeWidth={2} />
            )}
            <span>{note.detail}</span>
          </p>
        ) : null}
        <h2 id="hours-setup-t" className="setup-quick-title">
          Quando a clínica atende?
        </h2>
        <p className="setup-quick-lede">Defina a semana normal. Feriados e folgas vêm depois.</p>
      </header>

      <div className="hours-setup-card">
        <div className="hours-setup-block" role="group" aria-labelledby="hours-setup-from">
          <span id="hours-setup-from" className="hours-setup-small">
            Começar de
          </span>
          <div className="hours-chips">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                className="hours-chip"
                aria-pressed={picked === p.id}
                onClick={() => {
                  setDays(p.days)
                  setShape(p.shape)
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <fieldset className="hours-setup-block">
          <legend className="hours-setup-legend">Dias abertos</legend>
          <div className="hours-days-pick">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <button
                key={d}
                type="button"
                className="hours-day-chip"
                aria-label={dayLabel(d)}
                aria-pressed={days.includes(d)}
                onClick={() =>
                  setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort((a, b) => a - b))
                }
              >
                {SHORT[d]}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="hours-setup-block">
          <legend className="hours-setup-legend">Horário desses dias</legend>
          <DayHoursFields shape={shape} onChange={setShape} />
          <p className="clinic-footnote">Sábado só de manhã? Ajuste o dia depois, na semana.</p>
        </fieldset>

        <div className="hours-setup-foot">
          <p className="hours-setup-summary">
            <strong>{days.length > 0 ? describeWeek(week) : 'Nenhum dia aberto'}</strong>
            {followers.length > 0 ? (
              <span>
                {followers.join(' e ')} {followers.length === 1 ? 'passa' : 'passam'} a atender neste horário.
              </span>
            ) : null}
          </p>
          {problem && days.length === 0 ? (
            <p className="clinic-form-error" role="alert">
              {problem}
            </p>
          ) : null}
          <Button
            className="panel-btn panel-btn-primary hours-setup-save"
            isDisabled={saving || problem !== null}
            onPress={() => onSave(week)}
          >
            {saving ? 'Salvando…' : nextLabel ? 'Salvar e continuar' : 'Salvar horário'}
          </Button>
          {nextLabel ? <p className="setup-next">A seguir: {midSentence(nextLabel)}</p> : null}
        </div>
      </div>
      <WeekPreview week={week} />
    </section>
  )
}
