import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button, Input, Label, NumberField, TextField } from 'react-aria-components'
import { MoneyField } from './MoneyField'
import { midSentence } from '../../../ui/midSentence'
import { Banner } from '../../states/Banner'

type Props = {
  name: string
  onName: (name: string) => void
  duration: number
  onDuration: (minutes: number) => void
  price: string
  onPrice: (price: string) => void
  /** Quem faz, já escolhido: todas as profissionais ativas. */
  who: string
  /** Onde acontece, já escolhido quando a clínica não tem salas («Sem sala definida»). */
  where: string
  /**
   * Com salas, a escolha de onde acontece (DEC-364 (ii), Paulo 18/12/2026): pergunta-se em vez de
   * ficar com um padrão.
   */
  whereChoice?: ReactNode
  whereError?: string | null
  /** Intervalo depois de cada marcação, em minutos. */
  buffer: number
  saving: boolean
  error: string | null
  /** Nome do passo seguinte, para «A seguir: …»; sem ele o botão só guarda. */
  nextLabel?: string
  onSave: () => void
  /** A ficha completa, com o que já se escreveu aqui. */
  onMore: () => void
}

/**
 * Primeiro serviço da clínica (DEC-364): só nome,
 * duração e preço, e onde acontece quando a clínica tem salas. O resto fica com um padrão que se vê antes de guardar, e «Mais opções» abre a
 * ficha completa com o que já foi escrito.
 */
export function ServiceQuickStart({
  name,
  onName,
  duration,
  onDuration,
  price,
  onPrice,
  who,
  where,
  whereChoice,
  whereError,
  buffer,
  saving,
  error,
  nextLabel,
  onSave,
  onMore,
}: Props) {
  const nameOk = name.trim() !== ''
  return (
    <section className="setup-quick" aria-labelledby="svc-quick-t">
      <h2 id="svc-quick-t" className="setup-quick-title">
        Qual é o primeiro serviço?
      </h2>
      <p className="setup-quick-lede">Comece pelo mais pedido. Os outros entram depois, em Serviços.</p>

      <TextField className="clinic-field" isRequired value={name} onChange={onName}>
        <Label>Nome, como o cliente pede</Label>
        <Input autoComplete="off" />
      </TextField>
      <div className="clinic-field-row">
        <NumberField
          className="clinic-field"
          minValue={1}
          maxValue={24 * 60}
          step={1}
          formatOptions={{ maximumFractionDigits: 0 }}
          value={duration}
          onChange={(value) => {
            if (Number.isInteger(value) && value >= 1 && value <= 24 * 60) onDuration(value)
          }}
        >
          <Label>Duração (min)</Label>
          <Input />
        </NumberField>
        <MoneyField label="Preço" value={price} onChange={onPrice} />
      </div>
      {price.trim() === '' ? (
        <Banner tone="warn" plain>
          Sem preço, a IA não informa valor e diz que a equipe confirma.
        </Banner>
      ) : null}

      {whereChoice ? (
        <section className="svc-quick-where" aria-labelledby="svc-quick-where-t">
          <h3 id="svc-quick-where-t" className="svc-quick-where-title">
            Onde acontece?
          </h3>
          {whereChoice}
          <p className="clinic-footnote">
            A marcação ocupa a primeira sala livre das escolhidas. Sem espaço definido não ocupa sala.
          </p>
          {whereError ? (
            <p className="clinic-form-error" role="alert">
              {whereError}
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="svc-quick-defaults" aria-label="O que já fica definido">
        <div className="svc-quick-row">
          <span>Quem faz</span>
          <strong>{who}</strong>
        </div>
        {whereChoice ? null : (
          <div className="svc-quick-row">
            <span>Onde acontece</span>
            <strong>{where}</strong>
          </div>
        )}
        <div className="svc-quick-row">
          <span>Intervalo depois</span>
          <strong>{buffer === 0 ? 'Sem intervalo' : `${buffer} min`}</strong>
        </div>
        <Button className="svc-quick-more" onPress={onMore}>
          {whereChoice ? 'Mais opções: variantes, para quem' : 'Mais opções: variantes, para quem, sala'}
          <ChevronRight size={18} aria-hidden />
        </Button>
      </section>

      {error ? (
        <p className="clinic-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="setup-quick-actions">
        <Button
          className="panel-btn panel-btn-primary"
          isDisabled={saving || !nameOk}
          onPress={onSave}
        >
          {saving ? 'Salvando…' : nextLabel ? 'Salvar e continuar' : 'Salvar serviço'}
        </Button>
        {nextLabel ? <p className="setup-next">A seguir: {midSentence(nextLabel)}</p> : null}
      </div>
    </section>
  )
}
