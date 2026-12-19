import { useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import { PanelApiError, type PanelApi, type SetDateHoursResponse } from '../../api'
import { friendlyError } from '../../copy/errors'
import { PanelSelect } from '../../ui/PanelSelect'
import { formatSlotTime } from '../agenda/format'
import { DayHoursFields } from './DayHoursFields'
import {
  civilOf,
  DEFAULT_SHAPE,
  dateShortLabel,
  fromShape,
  toShape,
  validateShape,
  type DayShape,
  type DayWindows,
} from './clinicHours'
import { DateTimeInput } from '../../../ui/DateTimeInput'
import { midSentence } from '../../../ui/midSentence'

type Scope = { id: string; label: string }

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  timezone: string
  /** Quem pode ter horário diferente: a clínica e as profissionais com horário próprio. */
  scopes: Scope[]
  initialScope?: string
  /** Editar uma data que já tem horário diferente. */
  initial?: { civilDate: string; windows: DayWindows }
  /** Nomes de quem muda junto quando a escolha é a clínica. */
  followers?: string[]
  onSaved: (message: string) => Promise<void>
  onCancel: () => void
}

/**
 * Horário diferente num dia (DEC-369): abrir num dia em que costuma fechar ou mudar as horas de
 * um dia, só nessa data. Abre, fecha e a pausa são os mesmos campos do dia da semana (DEC-360).
 * Antes de salvar diz que horários marcados ficam fora e, na clínica, se ninguém da equipe atende;
 * nada é desmarcado. «Voltar ao horário de sempre» tira o horário da data.
 */
export function DateHoursForm({
  tenantId,
  api,
  generation,
  timezone,
  scopes,
  initialScope,
  initial,
  followers = [],
  onSaved,
  onCancel,
}: Props) {
  const today = civilOf(Date.now(), timezone)
  const [scope, setScope] = useState(initialScope ?? scopes[0]?.id ?? '')
  const [date, setDate] = useState(initial?.civilDate ?? '')
  const [shape, setShape] = useState<DayShape>(
    initial ? { ...toShape(initial.windows), open: true } : { ...DEFAULT_SHAPE },
  )
  const [impact, setImpact] = useState<SetDateHoursResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const fo = { generation, expectGeneration: () => generation }
  const problem = validateShape(shape)
  const windows = fromShape(shape)
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today
  const ready = scope !== '' && validDate && problem === null
  const key = JSON.stringify(windows)
  const isClinic = scope === '__clinic__'

  // Pré-visualização (dryRun) sempre que o dia, quem ou as horas mudam.
  useEffect(() => {
    if (!ready) {
      setImpact(null)
      return
    }
    let cancelled = false
    api
      .setDateHours(tenantId, scope, date, { windows, dryRun: true }, fo)
      .then((res) => {
        if (!cancelled) setImpact(res)
      })
      .catch(() => {
        if (!cancelled) setImpact(null)
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, scope, date, key, ready])

  async function save(next: DayWindows) {
    setSaving(true)
    setError(null)
    try {
      await api.setDateHours(tenantId, scope, date, { windows: next }, fo)
      const label = dateShortLabel(date)
      await onSaved(next.length === 0 ? `${label} volta ao horário de sempre` : `Horário de ${label} salvo`)
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, 'Não foi possível salvar. O que você preencheu continua aqui.'))
    } finally {
      setSaving(false)
    }
  }

  const outside = impact?.appointmentsOutside ?? []

  return (
    <section className="block-form date-hours-form" aria-label="Horário diferente num dia">
      {scopes.length > 1 ? (
        <PanelSelect
          className="clinic-field"
          label="Para"
          value={scope}
          onChange={setScope}
          options={scopes.map((s) => ({ id: s.id, label: s.label }))}
        />
      ) : null}
      <label className="block-form-date">
        <span>Dia</span>
        <DateTimeInput
          type="date"
          value={date}
          min={today}
          disabled={initial !== undefined}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <DayHoursFields shape={shape} onChange={(next) => setShape({ ...next, open: true })} />
      <p className="clinic-footnote">
        Só {validDate ? `em ${midSentence(dateShortLabel(date))}` : 'neste dia'}; nas outras semanas vale o horário de
        sempre.
        {isClinic && followers.length > 0 ? ` Muda também a agenda de ${followers.join(' e ')}.` : ''}
      </p>

      {ready && impact ? (
        <div
          className={`block-form-impact${outside.length > 0 || impact.nobodyAttends ? ' block-form-impact--warn' : ''}`}
          role="status"
        >
          {impact.nobodyAttends ? (
            <strong>Ninguém da equipe atende neste dia; clientes não vão conseguir agendar.</strong>
          ) : null}
          {outside.length === 0 ? (
            impact.nobodyAttends ? null : <strong>Nenhum horário marcado fica fora destas horas.</strong>
          ) : (
            <>
              <strong>
                {outside.length} {outside.length === 1 ? 'horário marcado fica' : 'horários marcados ficam'} fora destas
                horas
              </strong>
              <ul>
                {outside.slice(0, 5).map((a) => (
                  <li key={a.id}>
                    {formatSlotTime(a.startsAt, timezone)}
                    {a.contactLabel ? ` · ${a.contactLabel}` : ''}
                  </li>
                ))}
                {outside.length > 5 ? <li>e mais {outside.length - 5}</li> : null}
              </ul>
              <span>Eles continuam marcados. Remarque ou cancele cada um na Agenda.</span>
            </>
          )}
        </div>
      ) : null}

      {error ? (
        <p className="clinic-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="clinic-footer-actions">
        {initial ? (
          <Button className="panel-btn panel-btn-ghost" onPress={() => void save([])} isDisabled={saving}>
            Voltar ao horário de sempre
          </Button>
        ) : (
          <Button className="panel-btn panel-btn-ghost" onPress={onCancel} isDisabled={saving}>
            Cancelar
          </Button>
        )}
        <Button className="panel-btn panel-btn-primary" onPress={() => void save(windows)} isDisabled={saving || !ready}>
          {saving ? 'Salvando…' : !validDate ? 'Escolha o dia' : 'Salvar'}
        </Button>
      </div>
    </section>
  )
}
