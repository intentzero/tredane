/**
 * Resumo do Início (TEL-14 / DEC-240).
 *
 * Só os números que o painel ainda não recebe por outra rota: o resto do
 * Início (conversas à espera, agenda do dia, etapas do Acompanhamento,
 * passos da configuração) vem das rotas que já existem, para que cada bloco
 * possa falhar sozinho (M-99).
 *
 * Dia e semana são do fuso da clínica (DEC-008); a semana começa à segunda
 * (DEC-040).
 */
import { primaryAddressJoin } from '../contacts'
import type { Clock } from '../../db/clock'
import { AI_ACTOR_ID } from '../ai-actor'
import { ensureClinicSettings } from '../config/settings'
import { DUAL_UNREAD_SQL, NEEDS_PERSON_SQL, countNeedsPersonConversations } from '../inbox/conversations'
import { contactDisplayLabel } from '../inbox/contact-label'
import { makeWaitAlertCalculator } from '../inbox/wait-alert'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { assertClinicSchemaReady } from '../migrations'
import { weekStartCivil } from '../scheduling/views'
import { addCivilDays } from '../ai/slot-offer'
import { clinicCivilDateFromUtc, clinicDayBounds } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { readHomeIndicators, withoutIndicatorMoney, type HomeIndicators } from './indicators'
import { recordClosedDays } from './occupancy'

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
    /** O sinal que vence primeiro: quem, valor, horário e vencimento. */
    nextPix: HomePixItem | null
    /** Marcações futuras com pergunta de presença enviada e sem resposta (DEC-234). */
    presenceAwaiting: number
    /** A presença com o prazo mais próximo: quem, horário e prazo. */
    nextPresence: HomePresenceItem | null
    /**
     * Fila única (DEC-271(a)): uma linha por pessoa, as mais urgentes primeiro; as conversas
     * de quem está logada numa linha só. No máximo `HOME_QUEUE_LIMIT` linhas; `total` conta tudo.
     */
    queue: HomeQueueItem[]
    total: number
    /**
     * Parte do `total` que não é conversa (Pix e presença). É o selo da aba Início no
     * painel: as conversas têm o selo próprio na aba Conversas (DEC-306).
     */
    nonConversationTotal: number
    /**
     * Conversas «Precisa de alguém», contadas como a faixa e o separador (DEC-156). O `total`
     * soma também o Pix, a presença e as conversas sem resposta: o cartão diz a parte.
     */
    needsPersonCount: number
  }
  assistantToday: {
    /** Conversas com ao menos uma mensagem da assistente desde a meia-noite. */
    conversationsAnswered: number
    /** Marcações feitas pela cliente na página web desde a meia-noite. */
    webBookings: number
    /**
     * Conversas que a assistente atende agora: abertas, com mensagem nas
     * últimas 24 h, sem pessoa da equipe atribuída e sem pedir alguém.
     * `null` com a IA desligada na clínica.
     */
    handlingNow: number | null
  }
  week: {
    /** Sinais pagos na semana (status `paid`; reembolsados não contam). */
    signalsPaidCount: number
    /** DEC-338 (1): só chega à responsável; para a equipe a rota manda `null` (`withoutHomeMoney`). */
    signalsPaidCents: number | null
    /** Marcações da semana registradas como «Não veio». */
    noShows: number
  }
  clinic: {
    whatsapp: 'disconnected' | 'connected' | 'interrupted'
    pix: 'disconnected' | 'connected' | 'revoked'
    presenceAskEnabled: boolean
  }
  /**
   * DEC-326 (3): sinais Pix pagos desde a meia-noite da clínica, para «O que correu bem hoje».
   * Só chegam à responsável; para a equipe a rota manda `null` (`withoutHomeMoney`).
   */
  todayPix: {
    signalsPaidCount: number | null
    signalsPaidCents: number | null
  }
  /** DEC-286: tendências em janelas de sete dias; o dinheiro só chega à responsável. */
  indicators: HomeIndicators
}

export type HomePixItem = {
  contactLabel: string
  amountCents: number
  startsAt: number | null
  expiresAt: number | null
}

export type HomePresenceItem = {
  contactLabel: string
  startsAt: number
  deadlineAt: number | null
}

export const HOME_QUEUE_LIMIT = 12

/** Pix que vence dentro deste tempo sobe na fila e fica em âmbar. */
export const HOME_PIX_SOON_MS = 60 * 60_000

export type HomeQueueItem =
  | {
      kind: 'unassigned'
      key: string
      conversationId: string
      contactLabel: string
      /** Última mensagem da cliente. */
      since: number
      /** DEC-231(1): a espera fica em âmbar a partir daqui. */
      waitAlertAt: number | null
      /** IA pausada ou alerta à equipe aberto. */
      needsPerson: boolean
      assignmentVersion: number
    }
  | {
      kind: 'pix'
      key: string
      chargeId: string
      conversationId: string | null
      contactLabel: string
      amountCents: number
      startsAt: number | null
      expiresAt: number | null
    }
  | {
      kind: 'presence'
      key: string
      appointmentId: string
      contactLabel: string
      startsAt: number
      deadlineAt: number | null
    }
  | {
      kind: 'mine'
      key: 'mine'
      count: number
      /** A mensagem mais antiga à espera de quem está logada. */
      since: number | null
      /** Com uma só conversa, a linha leva direto a ela. */
      single: { conversationId: string; contactLabel: string } | null
    }

const DAY_MS = 24 * 60 * 60 * 1000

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

  const pixRow = db.get<{
    contact_label: string | null
    amount_cents: number
    starts_at: number | null
    expires_at: number | null
  }>(
    `SELECT c.display_name AS contact_label, p.amount_cents, p.starts_at, p.expires_at
       FROM pix_charges p
       LEFT JOIN contacts c ON c.tenant_id = p.tenant_id AND c.id = p.contact_id
      WHERE p.tenant_id = ? AND p.status = 'awaiting_payment'
        AND (p.expires_at IS NULL OR p.expires_at > ?)
      ORDER BY p.expires_at IS NULL, p.expires_at, p.starts_at, p.id
      LIMIT 1`,
    tenantId,
    now,
  )
  const nextPix: HomePixItem | null = pixRow
    ? {
        contactLabel: pixRow.contact_label?.trim() || 'Cliente',
        amountCents: Number(pixRow.amount_cents),
        startsAt: pixRow.starts_at,
        expiresAt: pixRow.expires_at,
      }
    : null

  const presenceRow = db.get<{
    contact_label: string | null
    starts_at: number
    presence_deadline_at: number | null
  }>(
    `SELECT contact_label, starts_at, presence_deadline_at FROM appointments
      WHERE tenant_id = ? AND status = 'confirmed'
        AND presence_state = 'asked' AND starts_at > ?
      ORDER BY presence_deadline_at IS NULL, presence_deadline_at, starts_at, id
      LIMIT 1`,
    tenantId,
    now,
  )
  const nextPresence: HomePresenceItem | null = presenceRow
    ? {
        contactLabel: presenceRow.contact_label?.trim() || 'Cliente',
        startsAt: presenceRow.starts_at,
        deadlineAt: presenceRow.presence_deadline_at,
      }
    : null

  const aiOn =
    db.get<{ ai_assist_enabled: number | null }>(
      `SELECT ai_assist_enabled FROM clinic_settings WHERE tenant_id = ?`,
      tenantId,
    )?.ai_assist_enabled === 1
  const handlingNow = aiOn
    ? count(
        db,
        `SELECT COUNT(*) AS n FROM conversations c
          WHERE c.tenant_id = ? AND c.status != 'closed'
            AND c.last_message_at >= ?
            AND (c.assignee_clerk_user_id IS NULL OR c.assignee_clerk_user_id = ?)
            AND NOT ${NEEDS_PERSON_SQL}`,
        tenantId,
        now - DAY_MS,
        AI_ACTOR_ID,
      )
    : null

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

  const paidToday = db.get<{ n: number | null; cents: number | null }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM pix_charges
     WHERE tenant_id = ? AND status = 'paid' AND paid_at >= ?`,
    tenantId,
    dayStartsAt,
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

  const queue = buildHomeQueue(db, tenantId, caller.actorId ?? null, clock, now)
  // DEC-326 (6)(iv): grava os dias que já fecharam, para a linha da Ocupação.
  recordClosedDays(db, tenantId, timezone, today, clock)

  return {
    timezone,
    today,
    weekStart,
    needsYou: {
      pendingPix,
      nextPix,
      presenceAwaiting,
      nextPresence,
      ...queue,
      needsPersonCount: countNeedsPersonConversations(db, tenantId),
    },
    assistantToday: { conversationsAnswered, webBookings, handlingNow },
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
    todayPix: {
      signalsPaidCount: Number(paidToday?.n ?? 0),
      signalsPaidCents: Number(paidToday?.cents ?? 0),
    },
    indicators: readHomeIndicators(db, tenantId, timezone, today, now),
  }
}

type QueueCandidate = { item: HomeQueueItem; urgentAt: number; late: boolean }

/** Nome ou telefone com máscara: o mesmo formato das outras telas (nunca o número inteiro). */
function label(name: string | null | undefined, address?: string | null): string {
  return contactDisplayLabel(name, address)
}

/**
 * Ordem da fila: primeiro o que já está em âmbar (espera passou do prazo, Pix vence em
 * menos de 1 h), depois pelo instante que vence primeiro. Uma linha por pessoa: a mesma
 * cliente com conversa sem responsável e Pix aparece nas duas, porque pedem ações diferentes.
 */
function buildHomeQueue(
  db: ClinicDb,
  tenantId: string,
  viewerId: string | null,
  clock: Clock,
  now: number,
): { queue: HomeQueueItem[]; total: number; nonConversationTotal: number } {
  const waitAlertAt = makeWaitAlertCalculator(db, tenantId, clock)
  const candidates: QueueCandidate[] = []

  const unassigned = db.all<{
    id: string
    last_message_at: number | null
    assignment_version: number
    display_name: string | null
    address: string | null
    needs_person: number
  }>(
    `SELECT c.id, c.last_message_at, c.assignment_version, ct.display_name, ca.address,
            CASE WHEN ${NEEDS_PERSON_SQL} THEN 1 ELSE 0 END AS needs_person
       FROM conversations c
       JOIN contacts ct ON ct.tenant_id = c.tenant_id AND ct.id = c.contact_id
       ${primaryAddressJoin()}
      WHERE c.tenant_id = ?
        AND (
          (c.assignee_clerk_user_id IS NULL AND ${DUAL_UNREAD_SQL})
          -- «Precisa de alguém» entra mesmo depois da frase fixa da IA (última mensagem nossa)
          -- ou com a conversa na assistente: é o mesmo critério da faixa e do chip de Conversas.
          OR (
            (c.assignee_clerk_user_id IS NULL OR c.assignee_clerk_user_id = ?)
            AND c.status != 'closed'
            AND ${NEEDS_PERSON_SQL}
          )
        )
      ORDER BY c.last_message_at, c.id`,
    tenantId,
    AI_ACTOR_ID,
  )
  for (const r of unassigned) {
    const since = r.last_message_at ?? now
    const alertAt = waitAlertAt(since)
    candidates.push({
      item: {
        kind: 'unassigned',
        key: `conv:${r.id}`,
        conversationId: r.id,
        contactLabel: label(r.display_name, r.address),
        since,
        waitAlertAt: alertAt,
        needsPerson: r.needs_person === 1,
        assignmentVersion: r.assignment_version,
      },
      urgentAt: alertAt ?? since,
      late: r.needs_person === 1 || (alertAt != null && now >= alertAt),
    })
  }

  const pix = db.all<{
    id: string
    conversation_id: string | null
    amount_cents: number
    starts_at: number | null
    expires_at: number | null
    display_name: string | null
    address: string | null
  }>(
    `SELECT p.id, p.conversation_id, p.amount_cents, p.starts_at, p.expires_at,
            ct.display_name, ca.address
       FROM pix_charges p
       LEFT JOIN contacts ct ON ct.tenant_id = p.tenant_id AND ct.id = p.contact_id
       ${primaryAddressJoin()}
      WHERE p.tenant_id = ? AND p.status = 'awaiting_payment'
        AND (p.expires_at IS NULL OR p.expires_at > ?)
      ORDER BY p.expires_at IS NULL, p.expires_at, p.id`,
    tenantId,
    now,
  )
  for (const r of pix) {
    candidates.push({
      item: {
        kind: 'pix',
        key: `pix:${r.id}`,
        chargeId: r.id,
        conversationId: r.conversation_id,
        contactLabel: label(r.display_name, r.address),
        amountCents: Number(r.amount_cents),
        startsAt: r.starts_at,
        expiresAt: r.expires_at,
      },
      urgentAt: r.expires_at ?? r.starts_at ?? Number.MAX_SAFE_INTEGER,
      late: r.expires_at != null && r.expires_at - now <= HOME_PIX_SOON_MS,
    })
  }

  const presence = db.all<{
    id: string
    contact_label: string | null
    starts_at: number
    presence_deadline_at: number | null
  }>(
    `SELECT id, contact_label, starts_at, presence_deadline_at FROM appointments
      WHERE tenant_id = ? AND status = 'confirmed'
        AND presence_state = 'asked' AND starts_at > ?
      ORDER BY presence_deadline_at IS NULL, presence_deadline_at, starts_at, id`,
    tenantId,
    now,
  )
  for (const r of presence) {
    candidates.push({
      item: {
        kind: 'presence',
        key: `presence:${r.id}`,
        appointmentId: r.id,
        contactLabel: label(r.contact_label),
        startsAt: r.starts_at,
        deadlineAt: r.presence_deadline_at,
      },
      urgentAt: r.presence_deadline_at ?? r.starts_at,
      late: false,
    })
  }

  if (viewerId) {
    const mine = db.all<{
      id: string
      last_message_at: number | null
      display_name: string | null
      address: string | null
    }>(
      `SELECT c.id, c.last_message_at, ct.display_name, ca.address
         FROM conversations c
         JOIN contacts ct ON ct.tenant_id = c.tenant_id AND ct.id = c.contact_id
         ${primaryAddressJoin()}
        WHERE c.tenant_id = ? AND c.assignee_clerk_user_id = ? AND ${DUAL_UNREAD_SQL}
        ORDER BY c.last_message_at, c.id`,
      tenantId,
      viewerId,
    )
    if (mine.length > 0) {
      const first = mine[0]!
      const since = first.last_message_at
      const alertAt = since != null ? waitAlertAt(since) : null
      candidates.push({
        item: {
          kind: 'mine',
          key: 'mine',
          count: mine.length,
          since,
          single:
            mine.length === 1
              ? { conversationId: first.id, contactLabel: label(first.display_name, first.address) }
              : null,
        },
        urgentAt: alertAt ?? since ?? now,
        late: alertAt != null && now >= alertAt,
      })
    }
  }

  candidates.sort((a, b) =>
    a.late !== b.late ? (a.late ? -1 : 1) : a.urgentAt - b.urgentAt || a.item.key.localeCompare(b.item.key),
  )
  const total = candidates.reduce((n, c) => n + (c.item.kind === 'mine' ? c.item.count : 1), 0)
  const nonConversationTotal = candidates.filter(
    (c) => c.item.kind === 'pix' || c.item.kind === 'presence',
  ).length
  return {
    queue: candidates.slice(0, HOME_QUEUE_LIMIT).map((c) => c.item),
    total,
    nonConversationTotal,
  }
}

/**
 * DEC-286, DEC-326 (3) e DEC-338 (1): o resumo como a equipe o recebe. Toda soma em dinheiro
 * (o faturamento, os sinais dos indicadores, da semana e de hoje) só chega à responsável.
 * Fica o valor de cada Pix da fila (`needsYou`): é a ação que a equipe tem de fazer.
 * Um campo novo terminado em `Cents` fora de `needsYou` tem de sair aqui: o teste
 * «nenhuma soma em dinheiro chega à equipe» em `summary.test.ts` falha se não sair.
 */
export function withoutHomeMoney(summary: HomeSummary): HomeSummary {
  return {
    ...summary,
    week: { ...summary.week, signalsPaidCents: null },
    todayPix: { signalsPaidCount: null, signalsPaidCents: null },
    indicators: withoutIndicatorMoney(summary.indicators),
  }
}
