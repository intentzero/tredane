/**
 * Meses de custo que o resumo de saúde conta (DEC-269, passo 6): o mês corrente e o anterior, em
 * America/Sao_Paulo. O anterior volta a ser contado nas primeiras leituras do mês novo, por isso a
 * contagem de um mês fecha sozinha, mesmo que a última leitura do mês tenha falhado.
 */
import { clinicCivilDateFromUtc, zonedCivilToUtc } from '../clinic/scheduling/timezone'

export const USAGE_MONTH_TIMEZONE = 'America/Sao_Paulo'

export type UsageMonthWindow = { month: string; fromMs: number; toMs: number }

const startOf = (year: number, month: number) => zonedCivilToUtc(USAGE_MONTH_TIMEZONE, year, month, 1, 0, 0, 0)

export function usageMonthWindows(nowMs: number): UsageMonthWindow[] {
  const [y, m] = clinicCivilDateFromUtc(USAGE_MONTH_TIMEZONE, nowMs).split('-').map(Number) as [number, number]
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 }
  const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }
  const label = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}`
  return [
    { month: label(prev.y, prev.m), fromMs: startOf(prev.y, prev.m), toMs: startOf(y, m) },
    { month: label(y, m), fromMs: startOf(y, m), toMs: startOf(next.y, next.m) },
  ]
}

/**
 * Volume de um mês: mensagens (recebidas e enviadas; as de sistema não contam), divisor do rateio da
 * infra; conversas (com mensagem da cliente no mês) e marcações (criadas no mês e não canceladas),
 * divisores do custo por conversa e por marcação (DEC-269, Paulo, 12/12/2026). Opcionais porque um
 * DO ainda na versão anterior só manda as mensagens.
 */
export type MonthlyMessageCount = { month: string; messages: number; conversations?: number; bookings?: number }
