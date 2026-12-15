/**
 * Indicadores do Início (DEC-286, Proposto): comparências, faltas e faturamento estimado em
 * janelas de sete dias, e as conversas que a assistente respondeu por dia.
 *
 * Tudo é lido na hora, menos a ocupação de cada dia, gravada quando o dia fecha (DEC-326 (6)(iv),
 * `occupancy.ts`); nenhuma regra automática lê estes números e eles não entram no contexto da IA. O faturamento é uma estimativa: atendimentos com comparência
 * registrada, pelo preço do cadastro (a mesma regra do «gasto» do perfil, DEC-281).
 */
import { AI_ACTOR_ID } from '../ai-actor'
import { addCivilDays } from '../ai/slot-offer'
import { visitPriceCents } from '../profile/contact-profile'
import { clinicDayBounds } from '../scheduling/timezone'
import { occupancyByWindow } from './occupancy'
import type { ClinicDb } from '../store'

/** Janelas de sete dias na tendência; a última termina hoje. */
export const HOME_TREND_WINDOWS = 8
/** Janelas anteriores que fazem a média de comparação. */
export const HOME_TREND_BASELINE = 4
/** Dias na tendência da assistente; o último é hoje. */
export const HOME_ASSISTANT_DAYS = 7

export type HomeTrendWindow = {
  /** Primeiro dia civil da janela (AAAA-MM-DD). */
  startsOn: string
  /** Marcações registradas como «Compareceu». */
  arrived: number
  /** Marcações registradas como «Não veio». */
  noShows: number
  /** Horários que já terminaram sem registro de presença. */
  unrecorded: number
  /** Comparências × preço do cadastro. `null` para quem não é a responsável. */
  revenueCents: number | null
  /** Comparências sem preço no cadastro, fora da estimativa. `null` para quem não é a responsável. */
  arrivedWithoutPrice: number | null
  /** Sinais Pix pagos na janela. `null` para quem não é a responsável. */
  signalsPaidCents: number | null
  /**
   * DEC-326 (6)(iv): ocupação dos dias já fechados da janela (percentagem inteira), lida do
   * histórico gravado (`daily_occupancy`). `null` sem nenhum dia gravado ou sem expediente.
   */
  occupancyPct: number | null
  /**
   * DEC-326 (6)(vi): comparências com valor cobrado registrado (o faturamento usa esse valor no
   * lugar do preço do cadastro). `null` para quem não é a responsável.
   */
  arrivedCharged: number | null
}

export type HomeIndicators = {
  /** Da mais antiga para a atual; sempre `HOME_TREND_WINDOWS` janelas. */
  windows: HomeTrendWindow[]
  /** A clínica tem marcações desde antes das janelas de comparação. */
  baselineReady: boolean
  /** Conversas com resposta da assistente, por dia; o último é hoje. */
  assistantDaily: Array<{ date: string; conversationsAnswered: number }>
}

export function readHomeIndicators(
  db: ClinicDb,
  tenantId: string,
  timezone: string,
  today: string,
  now: number,
): HomeIndicators {
  const starts: string[] = []
  for (let i = 0; i < HOME_TREND_WINDOWS; i++) {
    starts.push(addCivilDays(today, -7 * (HOME_TREND_WINDOWS - i) + 1))
  }
  const bounds = starts.map((d) => clinicDayBounds(timezone, d).dayStartsAt)
  const rangeStartsAt = bounds[0]!
  const rangeEndsAt = clinicDayBounds(timezone, addCivilDays(today, 1)).dayStartsAt
  const windowOf = (at: number): number => {
    let idx = -1
    for (let i = 0; i < bounds.length; i++) if (at >= bounds[i]!) idx = i
    return idx
  }

  const windows: HomeTrendWindow[] = starts.map((startsOn) => ({
    startsOn,
    arrived: 0,
    noShows: 0,
    unrecorded: 0,
    revenueCents: 0,
    arrivedWithoutPrice: 0,
    signalsPaidCents: 0,
    occupancyPct: null,
    arrivedCharged: 0,
  }))
  occupancyByWindow(db, tenantId, starts, today).forEach((pct, i) => {
    windows[i]!.occupancyPct = pct
  })

  const zones = new Map<string, Array<{ priceCents: number | null }>>()
  for (const z of db.all<{ owner_id: string; price_cents: number | null }>(
    `SELECT z.owner_id, z.price_cents
       FROM visit_zone_snapshots z
       JOIN appointments a ON a.tenant_id = z.tenant_id AND a.id = z.owner_id
      WHERE z.tenant_id = ? AND z.owner_kind = 'appointment' AND a.attendance = 'arrived'
        AND a.starts_at >= ? AND a.starts_at < ?`,
    tenantId,
    rangeStartsAt,
    rangeEndsAt,
  )) {
    const list = zones.get(z.owner_id) ?? []
    list.push({ priceCents: z.price_cents })
    zones.set(z.owner_id, list)
  }
  const combos = new Map<string, number>()
  for (const c of db.all<{ owner_id: string; price_cents: number }>(
    `SELECT c.owner_id, c.price_cents
       FROM visit_combo_snapshots c
       JOIN appointments a ON a.tenant_id = c.tenant_id AND a.id = c.owner_id
      WHERE c.tenant_id = ? AND c.owner_kind = 'appointment' AND a.attendance = 'arrived'
        AND a.starts_at >= ? AND a.starts_at < ?`,
    tenantId,
    rangeStartsAt,
    rangeEndsAt,
  )) {
    combos.set(c.owner_id, c.price_cents)
  }

  for (const row of db.all<{
    id: string
    starts_at: number
    ends_at: number
    attendance: string | null
    charged_cents: number | null
    service_price_cents: number | null
  }>(
    `SELECT a.id, a.starts_at, a.ends_at, a.attendance, a.charged_cents,
            s.price_cents AS service_price_cents
       FROM appointments a
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
      WHERE a.tenant_id = ? AND a.status = 'confirmed'
        AND a.starts_at >= ? AND a.starts_at < ?`,
    tenantId,
    rangeStartsAt,
    rangeEndsAt,
  )) {
    const w = windows[windowOf(row.starts_at)]
    if (!w) continue
    if (row.attendance === 'no_show') {
      w.noShows += 1
    } else if (row.attendance === 'arrived') {
      w.arrived += 1
      if (row.charged_cents != null) {
        // DEC-326 (6)(vi): o valor cobrado registrado vale mais do que o preço do cadastro.
        w.arrivedCharged = (w.arrivedCharged ?? 0) + 1
        w.revenueCents = (w.revenueCents ?? 0) + Number(row.charged_cents)
        continue
      }
      const price = visitPriceCents(combos.get(row.id), zones.get(row.id) ?? [], row.service_price_cents)
      if (price == null) w.arrivedWithoutPrice = (w.arrivedWithoutPrice ?? 0) + 1
      else w.revenueCents = (w.revenueCents ?? 0) + price
    } else if (row.ends_at <= now) {
      w.unrecorded += 1
    }
  }

  for (const row of db.all<{ paid_at: number; amount_cents: number }>(
    `SELECT paid_at, amount_cents FROM pix_charges
      WHERE tenant_id = ? AND status = 'paid' AND paid_at >= ? AND paid_at < ?`,
    tenantId,
    rangeStartsAt,
    rangeEndsAt,
  )) {
    const w = windows[windowOf(row.paid_at)]
    if (w) w.signalsPaidCents = (w.signalsPaidCents ?? 0) + Number(row.amount_cents)
  }

  const first = db.get<{ at: number | null }>(
    `SELECT MIN(starts_at) AS at FROM appointments WHERE tenant_id = ?`,
    tenantId,
  )
  const baselineFrom = bounds[HOME_TREND_WINDOWS - 1 - HOME_TREND_BASELINE]!
  const baselineReady = first?.at != null && first.at < baselineFrom

  const assistantDaily: HomeIndicators['assistantDaily'] = []
  for (let i = HOME_ASSISTANT_DAYS - 1; i >= 0; i--) {
    const date = addCivilDays(today, -i)
    const from = clinicDayBounds(timezone, date).dayStartsAt
    const to = clinicDayBounds(timezone, addCivilDays(date, 1)).dayStartsAt
    const n = db.get<{ n: number | null }>(
      `SELECT COUNT(DISTINCT conversation_id) AS n FROM messages
        WHERE tenant_id = ? AND direction = 'outbound'
          AND author_clerk_user_id = ? AND created_at >= ? AND created_at < ?`,
      tenantId,
      AI_ACTOR_ID,
      from,
      to,
    )
    assistantDaily.push({ date, conversationsAnswered: Number(n?.n ?? 0) })
  }

  return { windows, baselineReady, assistantDaily }
}

/** Para quem não é a responsável, o resumo segue sem valores em dinheiro nos indicadores. */
export function withoutIndicatorMoney(indicators: HomeIndicators): HomeIndicators {
  return {
    ...indicators,
    windows: indicators.windows.map((w) => ({
      ...w,
      revenueCents: null,
      arrivedWithoutPrice: null,
      signalsPaidCents: null,
      arrivedCharged: null,
    })),
  }
}
