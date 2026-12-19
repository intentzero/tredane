import { useEffect, useId, useState } from 'react'
import { adminErrorMessage, type BillingCycle, type CostRates, type PlanId, type TenantPlan } from '../api'
import { useAdminApi } from '../useAdminApi'
import { CostDialog } from './RateDialogs'
import { CYCLE_LABEL, PLAN_IDS, PLAN_LABEL, formatBrl, formatDay } from './costFormat'
import { DateTimeInput } from '../../ui/DateTimeInput'

type Choice = PlanId | 'none'

/**
 * Mudar plano (DEC-269, passo 5; Q-PA-08, opção a). Acrescenta uma linha com a data em que o
 * plano começa: a primeira definição pode recuar até à criação da clínica; depois, só de hoje
 * em diante, para um mês fechado não mudar.
 */
export function MudarPlanoDialog({
  tenantId,
  clinicName,
  plan,
  onClose,
  onSaved,
}: {
  tenantId: string
  clinicName: string
  plan: TenantPlan
  onClose: () => void
  onSaved: () => void
}) {
  const api = useAdminApi()
  const id = useId()
  const current = plan.current
  const [choice, setChoice] = useState<Choice>(current?.plan ?? 'clinica')
  const [cycle, setCycle] = useState<BillingCycle>(current?.cycle ?? 'mensal')
  const [validFrom, setValidFrom] = useState(plan.today)
  const [fees, setFees] = useState<CostRates['plans'] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    api
      .getCostRates({ signal: controller.signal })
      .then((r) => {
        if (!controller.signal.aborted) setFees(r.plans)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [api])

  const hasPast = plan.history.some((p) => p.validFrom < plan.today)
  const minDay = hasPast ? plan.today : plan.createdDay
  const dateError = !/^\d{4}-\d{2}-\d{2}$/.test(validFrom)
    ? 'Escolha uma data.'
    : validFrom < minDay
      ? hasPast
        ? 'Um plano novo começa hoje ou depois: os meses fechados não mudam.'
        : `A clínica foi criada em ${formatDay(plan.createdDay)}.`
      : null
  const fee = choice === 'none' ? null : (fees?.find((f) => f.plan === choice && f.cycle === cycle)?.fee ?? null)

  const submit = async () => {
    setTouched(true)
    if (dateError) return
    setBusy(true)
    setError(null)
    try {
      await api.setTenantPlan(tenantId, { plan: choice, cycle: choice === 'none' ? null : cycle, validFrom })
      onSaved()
    } catch (err) {
      setError(adminErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <CostDialog
      title={current ? 'Mudar plano' : 'Definir plano'}
      sub={`${clinicName} · a mensalidade entra na sobra do mês`}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitLabel="Guardar"
      footnote={
        hasPast
          ? 'Fica na auditoria. A mudança começa hoje ou depois: os meses fechados não mudam.'
          : 'Fica na auditoria. Como é o primeiro plano, pode começar na criação da clínica; depois, as mudanças começam hoje ou depois.'
      }
    >
      <fieldset className="admin-field admin-cost-kind" disabled={busy}>
        <legend>Plano</legend>
        <div className="admin-cost-kind-options">
          {([...PLAN_IDS, 'none'] as Choice[]).map((p) => (
            <label key={p} className="admin-cost-kind-option">
              <input type="radio" name={`${id}-plan`} value={p} checked={choice === p} onChange={() => setChoice(p)} />
              {p === 'none' ? 'Sem mensalidade' : PLAN_LABEL[p]}
            </label>
          ))}
        </div>
        <span className="admin-field-meta admin-cost-hint">
          Sem mensalidade: demo, cortesia ou clínica que deixou de pagar; fica fora da sobra.
        </span>
      </fieldset>

      {choice === 'none' ? null : (
        <fieldset className="admin-field admin-cost-kind" disabled={busy}>
          <legend>Ciclo</legend>
          <div className="admin-cost-kind-options">
            {(['mensal', 'anual'] as BillingCycle[]).map((c) => (
              <label key={c} className="admin-cost-kind-option">
                <input type="radio" name={`${id}-cycle`} value={c} checked={cycle === c} onChange={() => setCycle(c)} />
                {CYCLE_LABEL[c].charAt(0).toUpperCase() + CYCLE_LABEL[c].slice(1)}
              </label>
            ))}
          </div>
          <span className="admin-field-meta admin-cost-hint">No anual conta o valor mensal equivalente.</span>
        </fieldset>
      )}

      <div className="admin-field">
        <label htmlFor={`${id}-from`}>Começa em</label>
        <DateTimeInput
          id={`${id}-from`}
          type="date" skin="host"
          value={validFrom}
          min={minDay}
          onChange={(e) => setValidFrom(e.target.value)}
          aria-invalid={touched && dateError ? true : undefined}
          disabled={busy}
        />
        {touched && dateError ? (
          <span className="admin-field-error" role="alert">
            {dateError}
          </span>
        ) : null}
      </div>

      <div className="admin-card admin-cost-preview" aria-live="polite">
        <span className="admin-muted">Mensalidade</span>
        {choice === 'none' ? (
          <span>
            <b>{formatBrl(0)}</b>
            <span className="admin-muted"> · a clínica sai da soma das mensalidades</span>
          </span>
        ) : fee ? (
          <span>
            <b>{formatBrl(fee.value)}</b>
            <span className="admin-muted"> por mês · preço em vigor hoje, na tabela de preços</span>
          </span>
        ) : fees ? (
          <span>
            <span className="admin-cost-missing">sem valor</span>
            <span className="admin-muted"> · falta o preço deste plano na tabela de preços</span>
          </span>
        ) : (
          <span className="admin-muted">Carregando o preço…</span>
        )}
      </div>
    </CostDialog>
  )
}
