/**
 * «Valor cobrado» (DEC-326 (6)(vi)): campo opcional num atendimento com «Chegou», só para a
 * responsável. Quando registrado, o faturamento estimado do Início usa este valor no lugar do
 * preço do cadastro. Sai sozinho se a presença deixar de ser «Chegou».
 */
import { useState } from 'react'
import { Button } from 'react-aria-components'
import type { PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { formatPriceAmount, formatPriceCents, parsePriceToCents } from '../clinic/format'
import { MoneyField } from '../clinic/MoneyField'
import { Banner } from '../../states/Banner'

type Props = {
  api: PanelApi
  tenantId: string
  appointmentId: string
  generation: number
  chargedCents: number | null
  onChanged: (chargedCents: number | null) => void
}

export function ChargedSection({ api, tenantId, appointmentId, generation, chargedCents, onChanged }: Props) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(() => formatPriceAmount(chargedCents))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(next: number | null) {
    setBusy(true)
    setError(null)
    try {
      const res = await api.setAppointmentCharged(tenantId, appointmentId, next, {
        generation,
        expectGeneration: () => generation,
      })
      onChanged(res.chargedCents)
      setValue(formatPriceAmount(res.chargedCents))
      setEditing(false)
    } catch (err) {
      setError(friendlyError(err, 'Não conseguimos guardar o valor. Tente de novo.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="appt-charged" aria-labelledby="appt-charged-t">
      <h2 id="appt-charged-t" className="appt-charged-title">
        Valor cobrado
      </h2>
      {editing ? (
        <form
          className="appt-charged-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save(value.trim() ? parsePriceToCents(value) : null)
          }}
        >
          <MoneyField label="Quanto a cliente pagou" value={value} onChange={setValue} isDisabled={busy} />
          <div className="appt-charged-actions">
            <Button type="submit" className="panel-btn-primary" isDisabled={busy}>
              Guardar
            </Button>
            <Button
              className="panel-btn-secondary"
              isDisabled={busy}
              onPress={() => {
                setValue(formatPriceAmount(chargedCents))
                setEditing(false)
                setError(null)
              }}
            >
              Cancelar
            </Button>
          </div>
        </form>
      ) : chargedCents != null ? (
        <div className="appt-charged-row">
          <strong className="appt-charged-value">{formatPriceCents(chargedCents)}</strong>
          <Button className="panel-btn-secondary" isDisabled={busy} onPress={() => setEditing(true)}>
            Alterar
          </Button>
          <Button className="panel-btn-secondary" isDisabled={busy} onPress={() => void save(null)}>
            Limpar
          </Button>
        </div>
      ) : (
        <div className="appt-charged-row">
          <p className="panel-field-hint">Opcional. Sem valor, o Início usa o preço do cadastro.</p>
          <Button className="panel-btn-secondary" onPress={() => setEditing(true)}>
            Registrar valor
          </Button>
        </div>
      )}
      {error ? (
        <Banner tone="error" inline>
          <p>{error}</p>
        </Banner>
      ) : null}
    </section>
  )
}
