/**
 * DEC-332 — mensagens do WhatsApp no mês, para o cartão da tela do WhatsApp (M-126 a M-128).
 *
 * Fonte C da DEC-332: contagem do Tredane, lida na hora em `outbound_messages`; nada é gravado.
 * O mês é o do calendário no fuso da clínica (ponto (v)). Conta só envios que a Meta aceitou
 * (`accepted`, `delivered`, `read`): a Meta só cobra entregues, por isso a contagem do Tredane
 * fica igual ou um pouco acima da dela, e o cartão diz «Contagem do Tredane».
 *
 * - `replies`: mensagens de serviço (texto e interativas), as que entram nas 1.000 sem custo.
 * - `templates`: modelos (confirmação de presença, avisos de horário), cobrados um a um.
 *
 * Só a responsável recebe isto (a rota exige `clinic.config.write`). Não entra no contexto da IA
 * e nenhuma regra automática o lê.
 */
import type { Clock } from '../../db/clock'
import { ensureClinicSettings } from '../config/settings'
import { assertClinicSchemaReady } from '../migrations'
import { clinicCivilDateFromUtc, clinicDayBounds } from '../scheduling/timezone'
import type { ClinicDb } from '../store'

/** Mensagens de serviço por mês e por número que a Meta não cobra (desde 01/10/2026). */
export const WHATSAPP_FREE_SERVICE_MESSAGES = 1000

export type WhatsappMonthUsage = {
  /** Mês civil no fuso da clínica (AAAA-MM). */
  month: string
  /** Dia civil de hoje no fuso da clínica (AAAA-MM-DD). */
  today: string
  replies: number
  templates: number
  freeServiceMessages: number
}

/** Mês seguinte a «AAAA-MM», no primeiro dia (AAAA-MM-01). */
function firstOfNextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const ny = m === 12 ? y + 1 : y
  const nm = m === 12 ? 1 : m + 1
  return `${ny}-${String(nm).padStart(2, '0')}-01`
}

export function readWhatsappMonthUsage(db: ClinicDb, tenantId: string, clock: Clock): WhatsappMonthUsage {
  assertClinicSchemaReady(db)
  const { timezone } = ensureClinicSettings(db, tenantId, clock)
  const today = clinicCivilDateFromUtc(timezone, clock.nowMs())
  const month = today.slice(0, 7)
  const from = clinicDayBounds(timezone, `${month}-01`).dayStartsAt
  const to = clinicDayBounds(timezone, firstOfNextMonth(month)).dayStartsAt
  const rows = db.all<{ kind: string; n: number }>(
    `SELECT kind, COUNT(*) AS n FROM outbound_messages
      -- Estados que a Meta aceitou; pending, failed e unknown não contam.
      WHERE tenant_id = ? AND created_at >= ? AND created_at < ?
        AND delivery_state IN ('accepted', 'delivered', 'read')
      GROUP BY kind`,
    tenantId,
    from,
    to,
  )
  let replies = 0
  let templates = 0
  for (const r of rows) {
    if (r.kind === 'template') templates += r.n
    else replies += r.n
  }
  return { month, today, replies, templates, freeServiceMessages: WHATSAPP_FREE_SERVICE_MESSAGES }
}
