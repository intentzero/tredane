/**
 * DEC-327 (5)(c): logo depois de «Chegou», a responsável vê um campo rápido e opcional para o
 * valor cobrado. Não é modal: flutua na camada dos avisos, não rouba o foco e «Agora não» fecha
 * sem gravar (Proposto: não volta a abrir sozinho para o mesmo horário). O valor fica sempre
 * editável no detalhe do horário (`ChargedSection`).
 */
import { useState } from 'react'
import { Button } from 'react-aria-components'
import type { PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { parsePriceToCents } from '../clinic/format'
import { MoneyField } from '../clinic/MoneyField'
import { Banner } from '../../states/Banner'

export type ChargedPromptTarget = { appointmentId: string; contactLabel: string | null }

type ChargedListener = (appointmentId: string, chargedCents: number | null) => void
const chargedListeners = new Set<ChargedListener>()

/**
 * O valor guardado no campo rápido chega a quem mostra o mesmo horário (o detalhe aberto ao lado,
 * na folha ou em tela cheia), sem cada lugar que monta o campo ter de o passar à mão.
 */
export function onChargedSaved(listener: ChargedListener): () => void {
  chargedListeners.add(listener)
  return () => {
    chargedListeners.delete(listener)
  }
}

type Props = {
  api: PanelApi
  tenantId: string
  generation: number
  target: ChargedPromptTarget
  onSaved?: (appointmentId: string, chargedCents: number | null) => void
  onClose: () => void
  /** Dentro do horário (folha do celular), em vez de flutuar por cima da Agenda. */
  inline?: boolean
}

export function ChargedPrompt({ api, tenantId, generation, target, onSaved, onClose, inline = false }: Props) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const who = target.contactLabel?.trim() || 'a cliente'

  async function save() {
    const cents = parsePriceToCents(value)
    if (cents == null) {
      setError('Escreva o valor, como 180,00.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await api.setAppointmentCharged(tenantId, target.appointmentId, cents, {
        generation,
        expectGeneration: () => generation,
      })
      onSaved?.(target.appointmentId, res.chargedCents)
      for (const l of chargedListeners) l(target.appointmentId, res.chargedCents)
      onClose()
    } catch (err) {
      setError(friendlyError(err, 'Não conseguimos salvar o valor. Tente de novo.'))
      setBusy(false)
    }
  }

  return (
    <section
      className={inline ? 'agenda-charged-prompt agenda-charged-prompt--inline' : 'agenda-charged-prompt'}
      role="region" aria-labelledby="agenda-charged-prompt-t">
      <p id="agenda-charged-prompt-t" className="agenda-charged-prompt-title">
        Quanto {who} pagou?
      </p>
      <form
        className="agenda-charged-prompt-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <MoneyField label="Valor cobrado (opcional)" value={value} onChange={setValue} isDisabled={busy} />
        <div className="agenda-charged-prompt-actions">
          <Button type="submit" className="panel-btn-primary" isDisabled={busy || !value.trim()}>
            Salvar
          </Button>
          <Button className="panel-btn-secondary" isDisabled={busy} onPress={onClose}>
            Agora não
          </Button>
        </div>
      </form>
      {error ? (
        <Banner tone="error" inline>
          <p>{error}</p>
        </Banner>
      ) : null}
    </section>
  )
}
