/**
 * Resumo do Início (TEL-14 / DEC-238).
 *
 * Só os números que o painel ainda não recebe por outra rota: o resto do
 * Início (conversas à espera, agenda do dia, etapas do Acompanhamento,
 * passos da configuração) vem das rotas que já existem, para que cada bloco
 * possa falhar sozinho (M-96).
 *
 * Dia e semana são do fuso da clínica (DEC-008); a semana começa à segunda
 * (DEC-040).
 */
import type { Clock } from '../../db/clock'
import { AI_ACTOR_ID } from '../ai-actor'
import { ensureClinicSettings } from '../config/settings'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { assertClinicSchemaReady } from '../migrations'
import { weekStartCivil } from '../scheduling/views'
import { addCivilDays } from '../ai/slot-offer'
import { clinicCivilDateFromUtc, clinicDayBounds } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'

/** Ação de auditoria da marcação feita pela cliente na página web (DEC-196). */
export const WEB_BOOKED_AUDIT_ACTION = 'appointment.client_web_booked'

export type HomeSummary = {
  timezone: string
  /** Data civil de hoje no fuso da clínica (AAAA-MM-DD). */
  today: string
  /** Segunda-feira da semana corrente (AAAA-MM-DD). */
  weekStart: string
  needsYou: {
    /** Sinais Pix à espera de pagamento e ainda dentro do prazo (DEC-236). */
    pendingPix: number
    /** Marcações futuras com pergunta de presença enviada e sem resposta (DEC-234). */
    presenceAwaiting: number
  }
  assistantToday: {
    /** Conversas com ao menos uma mensagem da assistente desde a meia-noite. */
    conversationsAnswered: number
    /** Marcações feitas pela cliente na página web desde a meia-noite. */
    webBookings: number
  }
  week: {
    /** Sinais pagos na semana (status `paid`; reembolsados não contam). */
    signalsPaidCount: number
    signalsPaidCents: number
    /** Marcações da semana registradas como «Não veio». */
    noShows: number
  }
  clinic: {
    whatsapp: 'disconnected' | 'connected' | 'interrupted'
    pix: 'disconnected' | 'connected' | 'revoked'
    presenceAskEnabled: boolean
  }
}

type CountRow = { n: number | null }

function count(db: ClinicDb, sql: string, ...params: (string | number)[]): number {
  return Number(db.get<CountRow>(sql, ...params)?.n ?? 0)
}

export function homeSummaryOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): HomeSummary {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const tenantId = meta.tenantId
  const settings = ensureClinicSettings(db, tenantId, clock)
  const timezone = settings.timezone
  const now = clock.nowMs()

  const today = clinicCivilDateFromUtc(timezone, now)
  const dayStartsAt = clinicDayBounds(timezone, today).dayStartsAt
  const weekStart = weekStartCivil(timezone, today)
  const weekStartsAt = clinicDayBounds(timezone, weekStart).dayStartsAt
  const weekEndsAt = clinicDayBounds(timezone, addCivilDays(weekStart, 7)).dayStartsAt

  const pendingPix = count(
    db,
    `SELECT COUNT(*) AS n FROM pix_charges
     WHERE tenant_id = ? AND status = 'awaiting_payment'
       AND (expires_at IS NULL OR expires_at > ?)`,
    tenantId,
    now,
  )

  const presenceAwaiting = count(
    db,
    `SELECT COUNT(*) AS n FROM appointments
     WHERE tenant_id = ? AND status = 'confirmed'
       AND presence_state = 'asked' AND starts_at > ?`,
    tenantId,
    now,
  )

  const conversationsAnswered = count(
    db,
    `SELECT COUNT(DISTINCT conversation_id) AS n FROM messages
     WHERE tenant_id = ? AND direction = 'outbound'
       AND author_clerk_user_id = ? AND created_at >= ?`,
    tenantId,
    AI_ACTOR_ID,
    dayStartsAt,
  )

  const webBookings = count(
    db,
    `SELECT COUNT(*) AS n FROM operational_audit
     WHERE tenant_id = ? AND action = ? AND occurred_at >= ?`,
    tenantId,
    WEB_BOOKED_AUDIT_ACTION,
    dayStartsAt,
  )

  const paid = db.get<{ n: number | null; cents: number | null }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM pix_charges
     WHERE tenant_id = ? AND status = 'paid'
       AND paid_at >= ? AND paid_at < ?`,
    tenantId,
    weekStartsAt,
    weekEndsAt,
  )

  const noShows = count(
    db,
    `SELECT COUNT(*) AS n FROM appointments
     WHERE tenant_id = ? AND attendance = 'no_show'
       AND starts_at >= ? AND starts_at < ?`,
    tenantId,
    weekStartsAt,
    weekEndsAt,
  )

  const wa = db.get<{ status: string }>(
    `SELECT status FROM whatsapp_channel WHERE tenant_id = ?`,
    tenantId,
  )
  const pix = db.get<{ status: string }>(
    `SELECT status FROM pix_account WHERE tenant_id = ?`,
    tenantId,
  )
  const presence = db.get<{ presence_ask_enabled: number | null }>(
    `SELECT presence_ask_enabled FROM clinic_settings WHERE tenant_id = ?`,
    tenantId,
  )

  return {
    timezone,
    today,
    weekStart,
    needsYou: { pendingPix, presenceAwaiting },
    assistantToday: { conversationsAnswered, webBookings },
    week: {
      signalsPaidCount: Number(paid?.n ?? 0),
      signalsPaidCents: Number(paid?.cents ?? 0),
      noShows,
    },
    clinic: {
      whatsapp: (wa?.status as HomeSummary['clinic']['whatsapp']) ?? 'disconnected',
      pix: (pix?.status as HomeSummary['clinic']['pix']) ?? 'disconnected',
      presenceAskEnabled: presence?.presence_ask_enabled === 1,
    },
  }
}
