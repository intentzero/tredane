import { useEffect, useState } from 'react'
import { AdminLoadError, AdminLoading } from '../AdminUi'
import { useAdminApi } from '../useAdminApi'
import { costRows, infraMeasured, readCostMonth, type CostRow } from './CostParts'
import { costToday, formatBrl, formatShortDay, monthLabel, recentMonths } from './costFormat'

/** Um mês da clínica na vista dos últimos seis (PA-23, PA-30). */
export type MonthLine = {
  month: string
  open: boolean
  /** Dia de criação, quando a clínica nasceu neste mês. */
  partialSince: string | null
  row: CostRow | null
  infra: boolean
}

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; lines: MonthLine[] }

/** Cor da sobra (spec §6.2): vermelho abaixo de zero, âmbar abaixo de 20 %, verde acima. */
export function marginTone(share: number): 'bad' | 'warn' | 'ok' {
  if (share < 0) return 'bad'
  if (share < 0.2) return 'warn'
  return 'ok'
}

/** Os seis meses até ao corrente, sem os anteriores à criação da clínica, do mais recente ao mais antigo. */
export function sixMonths(today: string, createdDay: string): { month: string; partialSince: string | null }[] {
  const created = createdDay.slice(0, 7)
  return recentMonths(today, 6)
    .filter((m) => m >= created)
    .map((m) => ({ month: m, partialSince: m === created && createdDay.slice(8) !== '01' ? createdDay : null }))
}

const PERCENT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const percent = (share: number) => `${PERCENT.format(share * 100)} %`

/**
 * Últimos seis meses da clínica: custo, barra do custo sobre a mensalidade e sobra.
 * Cada mês sai do mesmo cálculo da vista do mês (`costRows`), para os números não divergirem.
 */
export function SixMonths({ tenantId, createdAt }: { tenantId: string; createdAt: number }) {
  const api = useAdminApi()
  const today = costToday()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const opts = { signal: controller.signal }
    setLoad({ phase: 'loading' })
    const months = sixMonths(today, costToday(createdAt))
    Promise.all(
      months.map(async ({ month, partialSince }): Promise<MonthLine> => {
        const data = await readCostMonth(api, month, opts)
        return {
          month,
          open: !data.ai.closed,
          partialSince,
          row: costRows(data).find((r) => r.tenantId === tenantId) ?? null,
          infra: infraMeasured(data),
        }
      }),
    )
      .then((lines) => {
        if (!controller.signal.aborted) setLoad({ phase: 'ready', lines })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [api, tenantId, createdAt, today, attempt])

  return (
    <section className="admin-card" aria-labelledby="adm-custos-seis">
      <h2 id="adm-custos-seis" className="admin-card-title">
        Últimos seis meses
      </h2>
      {load.phase === 'loading' ? <AdminLoading label="Carregando os últimos meses…" /> : null}
      {load.phase === 'error' ? (
        <AdminLoadError what="os últimos meses" onRetry={() => setAttempt((n) => n + 1)} />
      ) : null}
      {load.phase === 'ready' ? (
        <>
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Mês</th>
                  <th scope="col" className="admin-num">
                    Custo
                  </th>
                  <th scope="col">
                    <span className="admin-visually-hidden">Custo sobre a mensalidade</span>
                  </th>
                  <th scope="col" className="admin-num">
                    Sobra
                  </th>
                </tr>
              </thead>
              <tbody>
                {load.lines.map((line) => (
                  <MonthRow key={line.month} line={line} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="admin-muted">{sixMonthsNote(load.lines)}</p>
        </>
      ) : null}
    </section>
  )
}

function MonthRow({ line }: { line: MonthLine }) {
  const { row, open } = line
  const fee = row?.revenue?.feeBrl ?? null
  const cost = row?.total ?? 0
  const share = fee != null && fee > 0 ? cost / fee : null
  const costNote = open
    ? line.infra
      ? 'até agora'
      : 'até agora, sem infra'
    : row && !row.complete
      ? 'incompleto'
      : !line.infra
        ? 'sem infra'
        : null
  return (
    <tr>
      <th scope="row" className="admin-cost-month">
        {monthLabel(line.month)}
        {open ? <div className="admin-muted">aberto</div> : null}
        {line.partialSince ? (
          <div className="admin-muted">parcial, desde {formatShortDay(line.partialSince)}</div>
        ) : null}
      </th>
      <td className="admin-num admin-nowrap">
        {row ? formatBrl(cost) : <span className="admin-muted">sem uso</span>}
        {row && costNote ? <div className="admin-muted">{costNote}</div> : null}
      </td>
      <td className="admin-cost-bar-cell">
        {share != null ? (
          <>
            <div
              className={`admin-cost-bar${open ? ' admin-cost-bar--open' : ''}${share > 1 ? ' admin-cost-bar--over' : ''}`}
              aria-hidden="true"
            >
              <i style={{ width: `${Math.min(share, 1) * 100}%` }} />
            </div>
            <span className="admin-visually-hidden">{percent(share)} da mensalidade</span>
          </>
        ) : null}
      </td>
      <td className="admin-num">
        <MarginValue line={line} />
      </td>
    </tr>
  )
}

function MarginValue({ line }: { line: MonthLine }) {
  const { row } = line
  // Dias contra um mês inteiro induzem em erro: a sobra só aparece com o mês fechado (PA-30).
  if (line.open) return <span className="admin-muted">—</span>
  if (row?.test) return <span className="admin-muted">teste</span>
  if (!row?.revenue) return <span className="admin-muted">sem plano</span>
  const fee = row.revenue.feeBrl
  if (row.margin == null || fee == null || fee <= 0) return <span className="admin-muted">—</span>
  const share = row.margin / fee
  return (
    <div className="admin-cost-margin">
      <span className={`admin-pill admin-pill--${marginTone(share)}`}>
        <i />
        {percent(share)}
      </span>
      <div className="admin-muted">{formatBrl(row.margin)}</div>
    </div>
  )
}

function sixMonthsNote(lines: readonly MonthLine[]): string {
  const parts = ['A barra mostra o custo sobre a mensalidade; a sobra é a mensalidade menos o imposto da nota e o custo.']
  if (lines.some((l) => l.open)) parts.push('A barra tracejada é o mês aberto.')
  if (lines.some((l) => !l.open && !l.infra)) parts.push('Sem a fatura da Cloudflare, o mês fica sem infra.')
  const partial = lines.find((l) => l.partialSince)
  if (partial?.partialSince) parts.push(`A clínica foi criada em ${formatShortDay(partial.partialSince)}.`)
  return parts.join(' ')
}
