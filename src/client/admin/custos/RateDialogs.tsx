import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { adminErrorMessage, type CostRates, type ModelPriceField, type PlatformCostMetric, type PremiseLine } from '../api'
import { PLAN_LABEL, PREMISE_LINES, PREMISE_LINE_LABEL, costToday, formatBrl, formatUsd, monthLabel, planLabel } from './costFormat'
import { useAdminApi } from '../useAdminApi'
import {
  PLATFORM_METRICS,
  PLATFORM_METRIC_LABEL,
  PLATFORM_UNIT,
  PRICE_FIELDS,
  formatDay,
  formatMetricValue,
  formatModelPrice,
  formatShortDay,
  metricInputValue,
  metricValueFromInput,
  modelLabel,
  modelPriceError,
  parseDecimal,
  platformValueError,
} from './costFormat'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { midSentence } from '../../ui/midSentence'

const MAX_SOURCE = 200

/** Véspera de um dia AAAA-MM-DD, para dizer até quando vale o valor atual. */
function dayBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10)
}

/** Diálogo dos custos: título, campos, erro do servidor, nota de rodapé, ação principal e Cancelar. */
export function CostDialog({
  title,
  sub,
  busy,
  error,
  onClose,
  onSubmit,
  submitLabel,
  footnote = 'A mudança fica no histórico e na auditoria; não se apaga.',
  destructive = false,
  children,
}: {
  title: string
  sub: string
  busy: boolean
  error: string | null
  onClose: () => void
  onSubmit: () => void
  submitLabel: string
  footnote?: string
  destructive?: boolean
  children?: ReactNode
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!busy) onSubmit()
  }
  return (
    <ModalOverlay
      isOpen
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      isDismissable={!busy}
      className="admin-overlay"
    >
      <Modal className="admin-modal">
        <Dialog className="admin-dialog" aria-labelledby="admin-rate-title">
          <form onSubmit={submit} noValidate>
            <Heading slot="title" id="admin-rate-title" className="admin-dialog-title">
              {title}
            </Heading>
            <p className="admin-muted">{sub}</p>
            {children}
            {error ? (
              <p className="admin-dialog-error" role="alert">
                {error}
              </p>
            ) : null}
            <p className="admin-muted">{footnote}</p>
            <div className="admin-dialog-actions">
              <button type="submit" className={`admin-btn ${destructive ? 'admin-btn--danger-fill' : 'admin-btn--primary'}`} disabled={busy}>
                {busy ? 'Guardando…' : submitLabel}
              </button>
              <button type="button" className="admin-btn" onClick={onClose} disabled={busy}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

function SourceField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  const tooLong = value.trim().length > MAX_SOURCE
  return (
    <label className="admin-field">
      Fonte (opcional)
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={MAX_SOURCE + 20}
        placeholder="Página de preços do provedor, lida a…"
        aria-invalid={tooLong ? true : undefined}
        disabled={disabled}
      />
      {tooLong ? (
        <span className="admin-field-error" role="alert">
          A fonte pode ter no máximo {MAX_SOURCE} caracteres.
        </span>
      ) : null}
    </label>
  )
}

function DateField({
  value,
  onChange,
  min,
  hint,
  error,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  min?: string
  hint: string
  error: string | null
  disabled: boolean
}) {
  const id = useId()
  return (
    <div className="admin-field">
      <label htmlFor={`${id}-date`}>Vale a partir de</label>
      <DateTimeInput
        id={`${id}-date`}
        type="date" skin="host"
        value={value}
        min={min}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint`}
        disabled={disabled}
      />
      <span id={`${id}-hint`} className="admin-field-meta admin-cost-hint">
        {hint}
      </span>
      {error ? (
        <span className="admin-field-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}

type ModelTarget = CostRates['models'][number]

/**
 * PA-27 — Novo preço de um modelo; com o modelo sem preço é «Definir preço» e a data pode recuar
 * até ao primeiro dia de uso (o servidor só deixa se nunca houve preço antes de hoje).
 */
export function NovoPrecoDialog({
  target,
  today,
  firstMissingDay,
  onClose,
  onSaved,
}: {
  target: ModelTarget
  today: string
  firstMissingDay: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const api = useAdminApi()
  const defining = target.unpriced
  const [validFrom, setValidFrom] = useState(defining && firstMissingDay ? firstMissingDay : today)
  const [values, setValues] = useState<Record<ModelPriceField, string>>(() => {
    const out = {} as Record<ModelPriceField, string>
    for (const { field } of PRICE_FIELDS) {
      const cell = target.prices[field]
      out[field] = cell ? formatModelPrice(cell.value) : ''
    }
    return out
  })
  const [source, setSource] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const parsed = Object.fromEntries(PRICE_FIELDS.map(({ field }) => [field, parseDecimal(values[field])])) as Record<
    ModelPriceField,
    number | null
  >
  const fieldErrors = Object.fromEntries(
    PRICE_FIELDS.map(({ field }) => [field, modelPriceError(parsed[field])]),
  ) as Record<ModelPriceField, string | null>
  const dateError = !validFrom
    ? 'Escolha a data.'
    : !defining && validFrom < today
      ? 'Hoje ou depois: os meses fechados não mudam.'
      : null
  const invalid = Boolean(dateError) || Object.values(fieldErrors).some(Boolean) || source.trim().length > MAX_SOURCE

  const save = async () => {
    setTouched(true)
    if (invalid) return
    setBusy(true)
    setError(null)
    try {
      await api.setModelPrices({
        model: target.model,
        validFrom,
        prices: parsed as Record<ModelPriceField, number>,
        source: source.trim() || undefined,
      })
      onSaved()
    } catch (err) {
      setError(adminErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const dateHint = defining
    ? firstMissingDay
      ? `Sem preço desde ${formatDay(firstMissingDay)}: pode começar nesse dia, porque não há preço anterior a reescrever.`
      : 'Hoje ou depois.'
    : `Hoje ou depois. O preço de hoje vale até ${formatShortDay(validFrom > today ? dayBefore(validFrom) : today)}.`

  return (
    <CostDialog
      title={`${defining ? 'Definir preço' : 'Novo preço'} · ${modelLabel(target.model)}`}
      sub="US$ por milhão de tokens. Copie da tabela do provedor."
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void save()}
      submitLabel="Guardar preço"
    >
      <DateField
        value={validFrom}
        onChange={setValidFrom}
        min={defining ? undefined : today}
        hint={dateHint}
        error={touched ? dateError : null}
        disabled={busy}
      />
      <div className="admin-cost-fields">
        {PRICE_FIELDS.map(({ field, label }) => {
          const current = target.prices[field]
          const changed = current != null && parsed[field] != null && parsed[field] !== current.value
          return (
            <label key={field} className="admin-field">
              {label}
              <span className="admin-cost-input">
                <span aria-hidden="true">US$</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={values[field]}
                  onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
                  aria-label={`${label}, US$ por milhão de tokens`}
                  aria-invalid={touched && fieldErrors[field] ? true : undefined}
                  disabled={busy}
                />
              </span>
              <span className={changed ? 'admin-field-meta admin-cost-hint admin-cost-changed' : 'admin-field-meta admin-cost-hint'}>
                {current ? `hoje ${formatModelPrice(current.value)}${changed ? ' · muda' : ''}` : 'sem preço hoje'}
              </span>
              {touched && fieldErrors[field] ? (
                <span className="admin-field-error" role="alert">
                  {fieldErrors[field]}
                </span>
              ) : null}
            </label>
          )
        })}
      </div>
      <SourceField value={source} onChange={setSource} disabled={busy} />
    </CostDialog>
  )
}

/** PA-28 — Mudar um valor da plataforma (câmbio, tributos, hora interna, diluição). */
export function MudarValorDialog({
  platform,
  today,
  initialMetric,
  onClose,
  onSaved,
}: {
  platform: CostRates['platform']
  today: string
  initialMetric: PlatformCostMetric
  onClose: () => void
  onSaved: () => void
}) {
  const api = useAdminApi()
  const [metric, setMetric] = useState<PlatformCostMetric>(initialMetric)
  const [text, setText] = useState('')
  const [validFrom, setValidFrom] = useState(today)
  const [source, setSource] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const current = platform[metric]
  // Um valor nunca definido pode recuar, como o preço de um modelo sem preço.
  const canBackdate = current == null

  useEffect(() => {
    setText(current ? metricInputValue(metric, current.value) : '')
    setTouched(false)
    setError(null)
  }, [metric, current])

  const value = metricValueFromInput(metric, text)
  const valueError = platformValueError(metric, value)
  const dateError = !validFrom
    ? 'Escolha a data.'
    : !canBackdate && validFrom < today
      ? 'Hoje ou depois: os meses fechados não mudam.'
      : null
  const unit = PLATFORM_UNIT[metric]

  const save = async () => {
    setTouched(true)
    if (valueError || dateError || source.trim().length > MAX_SOURCE) return
    setBusy(true)
    setError(null)
    try {
      await api.setPlatformValue({ metric, value: value!, validFrom, source: source.trim() || undefined })
      onSaved()
    } catch (err) {
      setError(adminErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CostDialog
      title="Mudar um valor"
      sub="O valor novo entra no histórico; o atual vale até à véspera."
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void save()}
      submitLabel="Guardar valor"
    >
      <label className="admin-field">
        Valor
        <select value={metric} onChange={(e) => setMetric(e.target.value as PlatformCostMetric)} disabled={busy}>
          {PLATFORM_METRICS.map((m) => (
            <option key={m} value={m}>
              {PLATFORM_METRIC_LABEL[m]}
            </option>
          ))}
        </select>
      </label>
      <div className="admin-cost-fields">
        <label className="admin-field">
          Novo valor
          <span className="admin-cost-input">
            {unit.prefix ? <span aria-hidden="true">{unit.prefix}</span> : null}
            <input
              type="text"
              inputMode={unit.integer ? 'numeric' : 'decimal'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={`Novo valor de ${midSentence(PLATFORM_METRIC_LABEL[metric])}`}
              aria-invalid={touched && valueError ? true : undefined}
              disabled={busy}
            />
            {unit.suffix ? <span aria-hidden="true">{unit.suffix}</span> : null}
          </span>
          <span className="admin-field-meta admin-cost-hint">
            {current
              ? `hoje ${formatMetricValue(metric, current.value)} · desde ${formatShortDay(current.validFrom)}`
              : 'sem valor hoje'}
          </span>
          {touched && valueError ? (
            <span className="admin-field-error" role="alert">
              {valueError}
            </span>
          ) : null}
        </label>
        <DateField
          value={validFrom}
          onChange={setValidFrom}
          min={canBackdate ? undefined : today}
          hint={canBackdate ? 'Nunca definido: pode começar antes de hoje.' : 'Hoje ou depois'}
          error={touched ? dateError : null}
          disabled={busy}
        />
      </div>
      <SourceField value={source} onChange={setSource} disabled={busy} />
    </CostDialog>
  )
}

/** Mensalidade de um plano num ciclo (passo 5): a mesma regra de vigência dos outros valores. */
export function MensalidadeDialog({
  target,
  today,
  onClose,
  onSaved,
}: {
  target: CostRates['plans'][number]
  today: string
  onClose: () => void
  onSaved: () => void
}) {
  const api = useAdminApi()
  const [text, setText] = useState(target.fee ? String(target.fee.value).replace('.', ',') : '')
  const [validFrom, setValidFrom] = useState(today)
  const [source, setSource] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const label = planLabel(target.plan, target.cycle)
  const canBackdate = target.fee == null
  const value = parseDecimal(text)
  const valueError = value == null ? 'Escreva um valor em reais.' : value > 0 && value <= 100_000 ? null : 'A mensalidade fica entre R$ 0,01 e R$ 100 000.'
  const dateError = !validFrom
    ? 'Escolha a data.'
    : !canBackdate && validFrom < today
      ? 'Hoje ou depois: os meses fechados não mudam.'
      : null

  const save = async () => {
    setTouched(true)
    if (valueError || dateError || source.trim().length > MAX_SOURCE) return
    setBusy(true)
    setError(null)
    try {
      await api.setPlanFee({ plan: target.plan, cycle: target.cycle, value: value!, validFrom, source: source.trim() || undefined })
      onSaved()
    } catch (err) {
      setError(adminErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CostDialog
      title={`Mensalidade ${label}`}
      sub="O valor novo entra no histórico; o atual vale até à véspera. No anual, o mensal equivalente."
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void save()}
      submitLabel="Guardar valor"
    >
      <div className="admin-cost-fields">
        <label className="admin-field">
          Novo valor
          <span className="admin-cost-input">
            <span aria-hidden="true">R$</span>
            <input
              type="text"
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={`Nova mensalidade de ${label}`}
              aria-invalid={touched && valueError ? true : undefined}
              disabled={busy}
            />
            <span aria-hidden="true">por mês</span>
          </span>
          <span className="admin-field-meta admin-cost-hint">
            {target.fee ? `hoje ${formatBrl(target.fee.value)} · desde ${formatShortDay(target.fee.validFrom)}` : 'sem valor hoje'}
          </span>
          {touched && valueError ? (
            <span className="admin-field-error" role="alert">
              {valueError}
            </span>
          ) : null}
        </label>
        <DateField
          value={validFrom}
          onChange={setValidFrom}
          min={canBackdate ? undefined : today}
          hint={canBackdate ? 'Nunca definido: pode começar antes de hoje.' : 'Hoje ou depois'}
          error={touched ? dateError : null}
          disabled={busy}
        />
      </div>
      <SourceField value={source} onChange={setSource} disabled={busy} />
    </CostDialog>
  )
}

/**
 * Premissa do estudo de um plano (DEC-269; Paulo, 12/12/2026: «Tabela editável»): as cinco linhas do
 * custo no piloto mudam juntas, com a mesma data, como o estudo as revê.
 */
export function PremissaDialog({
  target,
  today,
  onClose,
  onSaved,
}: {
  target: CostRates['premises'][number]
  today: string
  onClose: () => void
  onSaved: () => void
}) {
  const api = useAdminApi()
  const [texts, setTexts] = useState<Record<PremiseLine, string>>(
    () =>
      Object.fromEntries(
        PREMISE_LINES.map((line) => [line, target.lines[line] ? String(target.lines[line]!.value).replace('.', ',') : '']),
      ) as Record<PremiseLine, string>,
  )
  const [validFrom, setValidFrom] = useState(today)
  const [source, setSource] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const plan = PLAN_LABEL[target.plan]
  const canBackdate = PREMISE_LINES.some((line) => target.lines[line] == null)
  const values = Object.fromEntries(PREMISE_LINES.map((line) => [line, parseDecimal(texts[line])])) as Record<PremiseLine, number | null>
  const lineError = (v: number | null) =>
    v == null ? 'Escreva um valor em reais.' : v >= 0 && v <= 100_000 ? null : 'Entre R$ 0 e R$ 100 000.'
  const hasLineError = PREMISE_LINES.some((line) => lineError(values[line]) != null)
  const total = hasLineError ? null : PREMISE_LINES.reduce((a, line) => a + (values[line] ?? 0), 0)
  const dateError = !validFrom
    ? 'Escolha a data.'
    : !canBackdate && validFrom < today
      ? 'Hoje ou depois: os meses fechados não mudam.'
      : null

  const save = async () => {
    setTouched(true)
    if (hasLineError || dateError || source.trim().length > MAX_SOURCE) return
    setBusy(true)
    setError(null)
    try {
      await api.setPremise({
        plan: target.plan,
        values: values as Record<PremiseLine, number>,
        validFrom,
        source: source.trim() || undefined,
      })
      onSaved()
    } catch (err) {
      setError(adminErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CostDialog
      title={`Premissa do estudo · ${plan}`}
      sub="Custo de uma clínica deste plano no piloto, por mês. As cinco linhas mudam juntas; as atuais valem até à véspera."
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void save()}
      submitLabel="Guardar premissa"
    >
      <div className="admin-cost-fields">
        {PREMISE_LINES.map((line) => {
          const err = touched ? lineError(values[line]) : null
          const cell = target.lines[line]
          return (
            <label key={line} className="admin-field">
              {PREMISE_LINE_LABEL[line]}
              <span className="admin-cost-input">
                <span aria-hidden="true">R$</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={texts[line]}
                  onChange={(e) => setTexts((t) => ({ ...t, [line]: e.target.value }))}
                  aria-label={`${PREMISE_LINE_LABEL[line]} na premissa de ${plan}`}
                  aria-invalid={err ? true : undefined}
                  disabled={busy}
                />
                <span aria-hidden="true">por mês</span>
              </span>
              <span className="admin-field-meta admin-cost-hint">
                {cell ? `hoje ${formatBrl(cell.value)}` : 'sem valor hoje'}
              </span>
              {err ? (
                <span className="admin-field-error" role="alert">
                  {err}
                </span>
              ) : null}
            </label>
          )
        })}
        <DateField
          value={validFrom}
          onChange={setValidFrom}
          min={canBackdate ? undefined : today}
          hint={canBackdate ? 'Nunca definida: pode começar antes de hoje.' : 'Hoje ou depois'}
          error={touched ? dateError : null}
          disabled={busy}
        />
      </div>
      <p className="admin-muted">Total da premissa: {total == null ? '—' : formatBrl(total)} por mês.</p>
      <SourceField value={source} onChange={setSource} disabled={busy} />
    </CostDialog>
  )
}

const REFERENCE_MAX = 120

/** Valor de um valor da plataforma num dia, a partir do histórico (mais recente primeiro). */
export function historyValueOn(history: CostRates['history'], metric: PlatformCostMetric, day: string): number | null {
  for (const r of history) if (r.metric === metric && r.validFrom <= day) return r.value
  return null
}

/** Último dia de um mês AAAA-MM. */
function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10)
}

/**
 * PA-26 — Lançar fatura da Cloudflare de um mês fechado. Mostra o câmbio e o mínimo do último dia do
 * mês e quanto vai para as clínicas. Lançar de novo para o mesmo mês substitui; as duas ficam no histórico.
 */
export function LancarFaturaDialog({
  rates,
  months,
  initialMonth,
  onClose,
  onSaved,
}: {
  rates: CostRates
  /** Meses fechados que se podem escolher, do mais recente para o mais antigo. */
  months: readonly string[]
  initialMonth: string
  onClose: () => void
  onSaved: (month: string) => void
}) {
  const api = useAdminApi()
  const [month, setMonth] = useState(initialMonth)
  const [text, setText] = useState('')
  const [reference, setReference] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseDecimal(text)
  const amountError =
    amount == null ? 'Escreva o valor da fatura em dólares.' : amount > 0 && amount <= 100_000 ? null : 'Entre US$ 0,01 e US$ 100 000.'
  const refTrim = reference.trim()
  const refError = refTrim.length > REFERENCE_MAX ? `A referência tem no máximo ${REFERENCE_MAX} caracteres.` : null
  const lastDay = lastDayOf(month)
  const fx = historyValueOn(rates.history, 'fx_usd_brl', lastDay)
  const minimum = historyValueOn(rates.history, 'cf_minimum_usd', lastDay)
  const current = rates.invoices.find((i) => i.month === month)
  const shared = amount != null && minimum != null ? Math.max(0, amount - minimum) : null

  const save = async () => {
    setTouched(true)
    if (amountError || refError) return
    setBusy(true)
    setError(null)
    try {
      await api.setCloudflareInvoice({ month, amountUsd: amount!, reference: refTrim || undefined })
      onSaved(month)
    } catch (err) {
      setError(adminErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CostDialog
      title="Lançar fatura da Cloudflare"
      sub="Menos o mínimo da conta, a fatura reparte-se pelas clínicas na proporção das mensagens de cada uma nesse mês."
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void save()}
      submitLabel="Lançar fatura"
      footnote="A fatura não se edita: lançar de novo para o mesmo mês substitui o valor, e as duas ficam no histórico e na auditoria."
    >
      <div className="admin-cost-fields">
        <label className="admin-field">
          Mês
          <select aria-label="Mês" value={month} onChange={(e) => setMonth(e.target.value)} disabled={busy}>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
                {rates.invoices.some((i) => i.month === m) ? ' · já lançada' : ''}
              </option>
            ))}
          </select>
          <span className="admin-field-meta admin-cost-hint">
            {current
              ? `Já lançada: ${formatUsd(current.amountUsd)} em ${formatShortDay(costDayOf(current.createdAt))}. Lançar de novo substitui.`
              : 'Só meses fechados.'}
          </span>
        </label>
        <label className="admin-field">
          Valor da fatura
          <span className="admin-cost-input">
            <span aria-hidden="true">US$</span>
            <input
              type="text"
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={`Valor da fatura de ${midSentence(monthLabel(month))}, em dólares`}
              aria-invalid={touched && amountError ? true : undefined}
              disabled={busy}
            />
          </span>
          <span className="admin-field-meta admin-cost-hint">
            {fx == null ? 'sem câmbio no fim do mês' : `câmbio de ${formatShortDay(lastDay)}: R$ ${formatModelPrice(fx)}`}
            {minimum == null ? ' · sem mínimo da conta na tabela' : ` · mínimo da conta ${formatUsd(minimum)}`}
          </span>
          {touched && amountError ? (
            <span className="admin-field-error" role="alert">
              {amountError}
            </span>
          ) : null}
        </label>
      </div>
      <label className="admin-field">
        Referência (opcional)
        <input
          type="text"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          maxLength={REFERENCE_MAX + 20}
          placeholder="Número da fatura"
          aria-invalid={refError ? true : undefined}
          disabled={busy}
        />
        {refError ? (
          <span className="admin-field-error" role="alert">
            {refError}
          </span>
        ) : null}
      </label>
      {shared != null ? (
        <div className="admin-card admin-cost-preview" role="status">
          <span>
            Vai para as clínicas: <strong>{formatUsd(shared)}</strong>
            {fx != null ? ` (${formatBrl(shared * fx)})` : ''}
          </span>
          <span className="admin-muted">Fica como custo fixo da plataforma: {formatUsd(Math.min(amount!, minimum!))}.</span>
        </div>
      ) : null}
    </CostDialog>
  )
}

/** Dia (AAAA-MM-DD) de um instante no fuso de custo. */
function costDayOf(ms: number): string {
  return costToday(ms)
}
