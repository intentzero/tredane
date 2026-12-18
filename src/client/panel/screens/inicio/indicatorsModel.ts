/**
 * Contas dos indicadores do Início (DEC-286). O servidor entrega as janelas; aqui só se
 * compara a janela atual com a média das anteriores e se desenha a linha.
 */
import type { HomeIndicators, HomeTrendWindow } from '../../api'
import { formatMoneyEstimate } from '../../format/money'

/** Janelas anteriores que fazem a média de comparação (igual ao servidor). */
export const TREND_BASELINE = 4

export type IndicatorKey = 'arrived' | 'noShows' | 'revenue'

export type IndicatorDelta = {
  /** `none`: sem histórico para comparar. `flat`: na média. */
  direction: 'none' | 'flat' | 'up' | 'down'
  /** `good` quando a mudança é boa para a clínica; faltas a descer é bom. */
  tone: 'neutral' | 'good' | 'warn'
  label: string
}

export function windowValue(w: HomeTrendWindow, key: IndicatorKey): number | null {
  if (key === 'arrived') return w.arrived
  if (key === 'noShows') return w.noShows
  return w.revenueCents
}

export function seriesOf(ind: HomeIndicators, key: IndicatorKey): number[] {
  return ind.windows.map((w) => windowValue(w, key) ?? 0)
}

/** A janela atual contra a média das quatro anteriores. */
export function indicatorDelta(ind: HomeIndicators, key: IndicatorKey): IndicatorDelta {
  const values = seriesOf(ind, key)
  const current = values.at(-1) ?? 0
  const before = values.slice(-1 - TREND_BASELINE, -1)
  if (!ind.baselineReady || before.length < TREND_BASELINE) {
    return { direction: 'none', tone: 'neutral', label: 'sem comparação' }
  }
  const mean = before.reduce((n, v) => n + v, 0) / before.length
  const lowerIsBetter = key === 'noShows'
  let amount: number
  let label: (n: number, up: boolean) => string
  if (key === 'revenue') {
    if (mean <= 0) return { direction: 'none', tone: 'neutral', label: 'sem comparação' }
    amount = roundAway(((current - mean) / mean) * 100)
    label = (n, up) => `${n}% ${up ? 'acima' : 'abaixo'}`
  } else {
    amount = roundAway(current - mean)
    label = (n, up) => `${n} a ${up ? 'mais' : 'menos'}`
  }
  if (amount === 0) return { direction: 'flat', tone: 'neutral', label: 'na média' }
  const up = amount > 0
  return {
    direction: up ? 'up' : 'down',
    tone: up !== lowerIsBetter ? 'good' : 'warn',
    label: label(Math.abs(amount), up),
  }
}

/** Arredonda para longe do zero, para subir e descer o mesmo tanto darem o mesmo número. */
function roundAway(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n))
}

/** Parte das presenças registradas: comparências ou faltas sobre as duas somadas. */
export function shareOfRecorded(w: HomeTrendWindow, key: 'arrived' | 'noShows'): number | null {
  const recorded = w.arrived + w.noShows
  if (recorded === 0) return null
  return Math.round(((key === 'arrived' ? w.arrived : w.noShows) / recorded) * 100)
}

export function formatIndicatorValue(key: IndicatorKey, value: number): string {
  // Reais inteiros: é uma estimativa, e o número grande cabe no cartão estreito.
  return key === 'revenue' ? formatMoneyEstimate(value) : String(value)
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** «5 dez» a partir de AAAA-MM-DD. */
export function shortCivil(date: string): string {
  const [, m, d] = date.split('-').map(Number)
  return `${d} ${MONTHS[(m ?? 1) - 1]}`
}

export type SparkGeometry = {
  /**
   * `trend`: a série varia. `flat`: todos os valores iguais e diferentes de zero.
   * `empty`: tudo a zero (ou sem valores), ou seja, nada registado.
   */
  kind: 'trend' | 'flat' | 'empty'
  line: string
  /** Só numa série que varia; vazio nas outras, para a faixa não parecer uma barra cheia. */
  area: string
  points: Array<{ x: number; y: number }>
}

/**
 * Linha de tendência num retângulo `width` × `height`. A posição vertical só tem sentido quando
 * a série varia: sem variação a linha fica a meia altura (`flat`) ou rente à base (`empty`, tudo a
 * zero), e em nenhum dos dois casos há faixa por baixo.
 */
export function sparkGeometry(values: number[], width: number, height: number, pad = 5): SparkGeometry {
  const n = values.length
  if (n === 0) return { kind: 'empty', line: '', area: '', points: [] }
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const range = hi - lo
  const kind: SparkGeometry['kind'] = range > 0 ? 'trend' : hi === 0 ? 'empty' : 'flat'
  const yOf = (v: number) =>
    kind === 'trend' ? pad + (height - 2 * pad) * (1 - (v - lo) / range) : kind === 'flat' ? height / 2 : height - pad
  const points = values.map((v, i) => ({
    x: n === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (n - 1),
    y: yOf(v),
  }))
  const r = (v: number) => Math.round(v * 10) / 10
  const line = `M${points.map((p) => `${r(p.x)} ${r(p.y)}`).join(' L')}`
  const area = kind === 'trend' ? `${line} L${r(points.at(-1)!.x)} ${height} L${r(points[0]!.x)} ${height} Z` : ''
  return { kind, line, area, points }
}

/**
 * DEC-327 (4): o faturamento só deixa de dizer «estimado» quando todas as comparências da janela
 * atual têm valor cobrado registrado; basta faltar uma para voltar a «estimado».
 */
export function revenueIsCharged(ind: HomeIndicators): boolean {
  const w = ind.windows.at(-1)
  return w != null && w.arrived > 0 && (w.arrivedCharged ?? 0) >= w.arrived
}

/**
 * DEC-331: a variação numa linha, como no canvas — «↑ 8% sobre a média», «↓ 1 a menos que a
 * média», «na média» ou «sem comparação». Comparências e faturamento em percentagem; faltas em
 * número (poucas faltas dariam percentagens enormes). `short` é a forma que cabe num cartão de
 * 80 px no celular («↑ 15%», «↓ 2», «—»); a frase inteira fica para quem lê com leitor de tela.
 */
export function deltaLine(ind: HomeIndicators, key: IndicatorKey): { text: string; short: string; tone: IndicatorDelta['tone'] } {
  const d = indicatorDelta(ind, key)
  if (d.direction === 'none') return { text: 'sem comparação', short: '—', tone: 'neutral' }
  if (d.direction === 'flat') return { text: 'na média', short: '=', tone: 'neutral' }
  const up = d.direction === 'up'
  const arrow = up ? '↑' : '↓'
  if (key === 'noShows') {
    const n = d.label.split(' ')[0]
    return { text: `${arrow} ${n} a ${up ? 'mais' : 'menos'} que a média`, short: `${arrow} ${n}`, tone: d.tone }
  }
  const values = seriesOf(ind, key)
  const current = values.at(-1) ?? 0
  const before = values.slice(-1 - TREND_BASELINE, -1)
  const mean = before.reduce((n, v) => n + v, 0) / before.length
  if (mean <= 0) return { text: 'sem comparação', short: '—', tone: 'neutral' }
  const pct = Math.abs(roundAway(((current - mean) / mean) * 100))
  return { text: `${arrow} ${pct}% ${up ? 'sobre a' : 'abaixo da'} média`, short: `${arrow} ${pct}%`, tone: d.tone }
}
