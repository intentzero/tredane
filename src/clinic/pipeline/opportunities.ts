import { loadOpenHoldForOpportunity } from '../scheduling/hold-rows'
import type { Clock } from '../../db/clock'
import {
  OPPORTUNITY_STAGE_LABELS,
  OPPORTUNITY_STAGES,
  TERMINAL_OPPORTUNITY_STAGES,
  type OpportunityStage,
} from '../constants'
import { NotFoundError, ValidationError } from '../errors'
import { newId } from '../ids'
import { NEEDS_PERSON_SQL, conversationNeedsPerson, loadContactSummary } from '../inbox/conversations'
import { contactHasPendingPix } from '../inbox/pending-pix'
import type { ClinicDb, SqlValue } from '../store'
import {
  boardKeyFor,
  countFutureConfirmedAppointmentsForContact,
  hasOpenAttendance,
  openAttendanceBoardStage,
  shouldProjectOpenAttendance,
  toOpenAttendanceCard,
} from './board-cards'
import { mapLinkedAppointment, mapOpportunity, mapStageHistory } from './rows'
import type {
  LinkedAppointmentSummary,
  ListOpportunitiesInput,
  OpportunityDetail,
  OpportunityListItem,
  OpportunityRow,
  StageCount,
  StageHistoryRow,
} from './types'

type OppSql = Parameters<typeof mapOpportunity>[0]
type HistSql = Parameters<typeof mapStageHistory>[0]

export function isOpportunityStage(value: string): value is OpportunityStage {
  return (OPPORTUNITY_STAGES as readonly string[]).includes(value)
}

export function isTerminalStage(stage: OpportunityStage): boolean {
  return (TERMINAL_OPPORTUNITY_STAGES as readonly OpportunityStage[]).includes(stage)
}

export function getOpportunity(
  db: ClinicDb,
  tenantId: string,
  opportunityId: string,
): OpportunityRow | null {
  const row = db.get<OppSql>(
    `SELECT * FROM opportunities WHERE tenant_id = ? AND id = ?`,
    tenantId,
    opportunityId,
  )
  return row ? mapOpportunity(row) : null
}

export function requireOpportunity(
  db: ClinicDb,
  tenantId: string,
  opportunityId: string,
): OpportunityRow {
  const row = getOpportunity(db, tenantId, opportunityId)
  if (!row) {
    throw new NotFoundError('opportunity_not_found', 'Contato em andamento não encontrado')
  }
  return row
}

export function findOpenOpportunityForConversation(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): OpportunityRow | null {
  const row = db.get<OppSql>(
    `SELECT * FROM opportunities
     WHERE tenant_id = ? AND conversation_id = ? AND status = 'open'
     ORDER BY updated_at DESC, id DESC
     LIMIT 1`,
    tenantId,
    conversationId,
  )
  return row ? mapOpportunity(row) : null
}

export function maxCycleForConversation(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): number {
  const row = db.get<{ n: number | null }>(
    `SELECT MAX(cycle_number) AS n FROM opportunities
     WHERE tenant_id = ? AND conversation_id = ?`,
    tenantId,
    conversationId,
  )
  return row?.n ?? 0
}

export function loadLinkedAppointment(
  db: ClinicDb,
  tenantId: string,
  appointmentId: string | null,
): LinkedAppointmentSummary | null {
  if (!appointmentId) return null
  const row = db.get<{
    id: string
    starts_at: number
    ends_at: number
    status: string
    contact_label: string | null
    service_id: string
    professional_id: string
    change_reason: string | null
    attendance: string | null
  }>(
    `SELECT id, starts_at, ends_at, status, contact_label, service_id, professional_id, change_reason, attendance
     FROM appointments WHERE tenant_id = ? AND id = ?`,
    tenantId,
    appointmentId,
  )
  return row ? mapLinkedAppointment(row) : null
}

function toListItem(
  db: ClinicDb,
  opp: OpportunityRow,
  clock: Clock,
): OpportunityListItem {
  const contact = loadContactSummary(db, opp.tenantId, opp.contactId)
  if (!contact) {
    throw new NotFoundError('contact_not_found', 'Contacto da oportunidade ausente')
  }
  const linkedAppointment = loadLinkedAppointment(
    db,
    opp.tenantId,
    opp.linkedAppointmentId,
  )
  const missingAppointment =
    opp.stage === 'agendado' && linkedAppointment === null
  const now = clock.nowMs()
  const futureAppointmentCount = countFutureConfirmedAppointmentsForContact(
    db,
    opp.tenantId,
    opp.contactId,
    now,
  )
  const openAtt = hasOpenAttendance(db, opp.tenantId, opp.conversationId, clock)
  const needsPerson = conversationNeedsPerson(db, opp.tenantId, opp.conversationId)
  const hasPendingPix = contactHasPendingPix(db, opp.tenantId, opp.contactId, now)
  // DEC-251 (visual): dia de entrada na etapa e próximo horário confirmado («Volta dd/mm»).
  const entered = db.get<{ at: number | null }>(
    `SELECT MAX(created_at) AS at FROM opportunity_stage_history
     WHERE tenant_id = ? AND opportunity_id = ? AND to_stage = ?`,
    opp.tenantId,
    opp.id,
    opp.stage,
  )
  const next = db.get<{ at: number | null }>(
    `SELECT MIN(starts_at) AS at FROM appointments
     WHERE tenant_id = ? AND contact_id = ? AND status = 'confirmed' AND starts_at > ?`,
    opp.tenantId,
    opp.contactId,
    now,
  )
  // DEC-228: `horario_proposto` permanece no schema/histórico, mas a leitura
  // operacional projecta esses registos legados em Em atendimento.
  const viewStage: OpportunityStage =
    opp.stage === 'horario_proposto' ? 'em_atendimento' : opp.stage
  const base: OpportunityListItem = {
    ...opp,
    stage: viewStage,
    contact,
    missingAppointment,
    linkedAppointment,
    openHold: loadOpenHoldForOpportunity(db, opp.tenantId, opp.id),
    cardKind: 'cycle',
    boardKey: boardKeyFor({ id: opp.id, cardKind: 'cycle' }),
    futureAppointmentCount,
    hasOpenAttendance: openAtt,
    needsPerson,
    hasPendingPix,
    stageEnteredAt: entered?.at ?? opp.updatedAt,
    nextAppointmentStartsAt: next?.at ?? null,
  }
  return base
}

function loadOpenAgendado(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): OpportunityListItem[] {
  const rows = db.all<OppSql>(
    `SELECT * FROM opportunities
     WHERE tenant_id = ? AND status = 'open' AND stage = 'agendado'
     ORDER BY updated_at DESC, id DESC`,
    tenantId,
  )
  return rows.map((r) => toListItem(db, mapOpportunity(r), clock))
}

/**
 * DEC-229: Perdido é a situação comercial actual do contacto, não o arquivo
 * de todos os ciclos que terminaram sem marcação.
 *
 * Conservamos cada ciclo no histórico, mas projectamos no quadro apenas o
 * último ciclo do contacto, desde que ainda seja Perdido, não exista outro
 * ciclo aberto e não haja compromisso futuro confirmado.
 */
const DAY_MS = 86_400_000

/**
 * DEC-251: o quadro mostra as etapas finais só numa janela recente, para a
 * coluna não crescer sem fim. Os ciclos mais antigos continuam no histórico e
 * na ficha da cliente; só deixam de ser projectados no Acompanhar.
 */
export const BOARD_TERMINAL_WINDOW_MS = {
  concluido: 7 * DAY_MS,
  perdido: 30 * DAY_MS,
} as const

/** Quando o ciclo entrou na etapa actual (último registo do histórico; senão updated_at). */
function enteredStageAtSql(alias: string): string {
  return `COALESCE((
    SELECT MAX(h.created_at)
    FROM opportunity_stage_history h
    WHERE h.tenant_id = ${alias}.tenant_id
      AND h.opportunity_id = ${alias}.id
      AND h.to_stage = ${alias}.stage
  ), ${alias}.updated_at)`
}

const VISIBLE_LOST_WHERE = `
  lost.tenant_id = ?
  AND lost.status = 'closed'
  AND lost.stage = 'perdido'
  AND NOT EXISTS (
    SELECT 1
    FROM opportunities active
    WHERE active.tenant_id = lost.tenant_id
      AND active.contact_id = lost.contact_id
      AND active.status = 'open'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM opportunities newer
    WHERE newer.tenant_id = lost.tenant_id
      AND newer.contact_id = lost.contact_id
      AND (
        newer.updated_at > lost.updated_at
        OR (newer.updated_at = lost.updated_at AND newer.id > lost.id)
      )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM appointments future
    WHERE future.tenant_id = lost.tenant_id
      AND future.contact_id = lost.contact_id
      AND future.status = 'confirmed'
      AND future.ends_at > ?
  )`

function loadVisibleLost(
  db: ClinicDb,
  tenantId: string,
  limit: number,
  clock: Clock,
): OpportunityListItem[] {
  const rows = db.all<OppSql>(
    `SELECT lost.*
     FROM opportunities lost
     WHERE ${VISIBLE_LOST_WHERE}
       AND ${enteredStageAtSql('lost')} >= ?
     ORDER BY lost.updated_at DESC, lost.id DESC
     LIMIT ?`,
    tenantId,
    clock.nowMs(),
    clock.nowMs() - BOARD_TERMINAL_WINDOW_MS.perdido,
    limit,
  )
  return rows.map((row) => toListItem(db, mapOpportunity(row), clock))
}

/** Perdidos visíveis: dentro da janela (DEC-251) e os que já saíram dela. */
function countVisibleLost(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): { recent: number; archived: number } {
  const since = clock.nowMs() - BOARD_TERMINAL_WINDOW_MS.perdido
  const row = db.get<{ recent: number; archived: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN ${enteredStageAtSql('lost')} >= ? THEN 1 ELSE 0 END), 0) AS recent,
       COALESCE(SUM(CASE WHEN ${enteredStageAtSql('lost')} < ? THEN 1 ELSE 0 END), 0) AS archived
     FROM opportunities lost
     WHERE ${VISIBLE_LOST_WHERE}`,
    since,
    since,
    tenantId,
    clock.nowMs(),
  )
  return { recent: row?.recent ?? 0, archived: row?.archived ?? 0 }
}

/** Concluídos: dentro da janela de 7 dias (DEC-251) e os que já saíram dela. */
function countConcluded(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): { recent: number; archived: number } {
  const since = clock.nowMs() - BOARD_TERMINAL_WINDOW_MS.concluido
  const row = db.get<{ recent: number; archived: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN ${enteredStageAtSql('o')} >= ? THEN 1 ELSE 0 END), 0) AS recent,
       COALESCE(SUM(CASE WHEN ${enteredStageAtSql('o')} < ? THEN 1 ELSE 0 END), 0) AS archived
     FROM opportunities o
     WHERE o.tenant_id = ? AND o.stage = 'concluido'`,
    since,
    since,
    tenantId,
  )
  return { recent: row?.recent ?? 0, archived: row?.archived ?? 0 }
}

/**
 * DEC-187: com Agendado + horários futuros + atendimento aberto (sessão,
 * proposta, quadro, handoff ou inbound pós-confirmação), projecta cartão
 * gémeo em Em atendimento. Ao confirmar a nova marcação
 * o gémeo some (merge no Agendado).
 */
function expandBoardCards(
  db: ClinicDb,
  tenantId: string,
  items: OpportunityListItem[],
  input: ListOpportunitiesInput,
  clock: Clock,
): OpportunityListItem[] {
  const wantAttendance = !input.stage || input.stage === 'em_atendimento'
  if (!wantAttendance) return items

  const agendadoSources =
    input.stage === 'agendado' || !input.stage
      ? items.filter((i) => i.stage === 'agendado')
      : loadOpenAgendado(db, tenantId, clock)

  const twins: OpportunityListItem[] = []
  for (const cycle of agendadoSources) {
    if (!shouldProjectOpenAttendance(cycle)) continue
    const stage = openAttendanceBoardStage()
    if (input.stage && input.stage !== stage) continue
    twins.push(toOpenAttendanceCard(cycle, stage))
  }

  if (twins.length === 0) return items
  // Gémeos à frente na coluna de atendimento (actividade recente primeiro).
  if (input.stage === 'em_atendimento') {
    return [...twins, ...items]
  }
  return [...items, ...twins]
}

export function listOpportunities(
  db: ClinicDb,
  tenantId: string,
  input: ListOpportunitiesInput = {},
  clock: Clock = { nowMs: () => Date.now() },
  viewerId: string | null = null,
): { items: OpportunityListItem[]; counts: StageCount[]; activeContactCount: number } {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 200)
  // Alias de compatibilidade para clientes antigos que ainda peçam a coluna removida.
  const viewInput: ListOpportunitiesInput =
    input.stage === 'horario_proposto'
      ? { ...input, stage: 'em_atendimento' }
      : input
  if (viewInput.stage === 'perdido' && viewInput.includeClosed) {
    return {
      items: loadVisibleLost(db, tenantId, limit, clock),
      counts: countByStage(db, tenantId, clock, viewerId),
      activeContactCount: countActiveContacts(db, tenantId),
    }
  }
  const params: SqlValue[] = [tenantId]
  let where = `tenant_id = ?`
  if (!viewInput.includeClosed) {
    where += ` AND status = 'open'`
  }
  if (viewInput.stage) {
    if (!isOpportunityStage(viewInput.stage)) {
      throw new ValidationError('invalid_stage', `Etapa inválida: ${viewInput.stage}`)
    }
    if (viewInput.stage === 'em_atendimento') {
      where += ` AND stage IN ('em_atendimento', 'horario_proposto')`
    } else {
      where += ` AND stage = ?`
      params.push(viewInput.stage)
    }
    // DEC-251: a coluna Concluído do quadro só projecta os últimos 7 dias.
    if (viewInput.stage === 'concluido' && viewInput.includeClosed) {
      where += ` AND ${enteredStageAtSql('opportunities')} >= ?`
      params.push(clock.nowMs() - BOARD_TERMINAL_WINDOW_MS.concluido)
    }
  }
  params.push(limit)
  const rows = db.all<OppSql>(
    `SELECT * FROM opportunities
     WHERE ${where}
     ORDER BY updated_at DESC, id DESC
     LIMIT ?`,
    ...params,
  )
  const items = expandBoardCards(
    db,
    tenantId,
    rows.map((r) => toListItem(db, mapOpportunity(r), clock)),
    viewInput,
    clock,
  )
  return { items, counts: countByStage(db, tenantId, clock, viewerId), activeContactCount: countActiveContacts(db, tenantId) }
}

/**
 * DEC-187: «N contatos em andamento» — contatos distintos com ciclo aberto numa etapa em
 * andamento (o gémeo de atendimento não conta duas vezes). Do banco, não dos cartões carregados.
 */
export function countActiveContacts(db: ClinicDb, tenantId: string): number {
  const row = db.get<{ n: number }>(
    `SELECT COUNT(DISTINCT contact_id) AS n FROM opportunities
      WHERE tenant_id = ? AND status = 'open'
        AND stage IN ('novo_contato', 'em_atendimento', 'horario_proposto', 'agendado')`,
    tenantId,
  )
  return Number(row?.n ?? 0)
}

/** Etapas em andamento: onde o quadro mostra quem precisa de alguém, sem responsável e «Minhas». */
const ACTIVE_BOARD_STAGES = new Set<OpportunityStage>(['novo_contato', 'em_atendimento', 'agendado'])

export function countByStage(
  db: ClinicDb,
  tenantId: string,
  clock: Clock = { nowMs: () => Date.now() },
  viewerId: string | null = null,
): StageCount[] {
  const rows = db.all<{ stage: string; n: number }>(
    `SELECT stage, COUNT(*) AS n FROM opportunities
     WHERE tenant_id = ? AND status = 'open'
     GROUP BY stage`,
    tenantId,
  )
  const map = new Map(rows.map((r) => [r.stage, r.n]))
  map.set(
    'em_atendimento',
    (map.get('em_atendimento') ?? 0) + (map.get('horario_proposto') ?? 0),
  )
  map.set('horario_proposto', 0)
  const lost = countVisibleLost(db, tenantId, clock)
  const concluded = countConcluded(db, tenantId, clock)
  map.set('perdido', lost.recent)
  map.set('concluido', concluded.recent)
  const archived = new Map<OpportunityStage, number>([
    ['concluido', concluded.archived],
    ['perdido', lost.archived],
  ])
  // Contagens da etapa inteira para os filtros e o «N esperam a equipe»: as mesmas regras
  // do cartão (needsPerson = conversationNeedsPerson; responsável = o da oportunidade).
  // «Precisa de você» (o cartão em âmbar, `isUrgent` no painel): precisa de alguém ou, em
  // Em atendimento, Pix à espera dentro do prazo (`contactHasPendingPix`).
  const now = clock.nowMs()
  const sub = db.all<{ stage: string; needs: number; urgent: number; unassigned: number; mine: number }>(
    `SELECT CASE o.stage WHEN 'horario_proposto' THEN 'em_atendimento' ELSE o.stage END AS stage,
            SUM(CASE WHEN c.id IS NOT NULL AND c.status != 'closed' AND ${NEEDS_PERSON_SQL} THEN 1 ELSE 0 END) AS needs,
            SUM(CASE WHEN (c.id IS NOT NULL AND c.status != 'closed' AND ${NEEDS_PERSON_SQL})
                       OR (o.stage IN ('em_atendimento', 'horario_proposto') AND EXISTS (
                             SELECT 1 FROM pix_charges p
                              WHERE p.tenant_id = o.tenant_id AND p.contact_id = o.contact_id
                                AND p.status = 'awaiting_payment'
                                AND (p.expires_at IS NULL OR p.expires_at > ?)))
                     THEN 1 ELSE 0 END) AS urgent,
            SUM(CASE WHEN o.assignee_clerk_user_id IS NULL THEN 1 ELSE 0 END) AS unassigned,
            SUM(CASE WHEN o.assignee_clerk_user_id = ? THEN 1 ELSE 0 END) AS mine
       FROM opportunities o
       LEFT JOIN conversations c ON c.tenant_id = o.tenant_id AND c.id = o.conversation_id
      WHERE o.tenant_id = ? AND o.status = 'open'
      GROUP BY 1`,
    now,
    viewerId ?? '',
    tenantId,
  )
  const needs = new Map(sub.map((r) => [r.stage, Number(r.needs)]))
  const urgent = new Map(sub.map((r) => [r.stage, Number(r.urgent)]))
  const unassigned = new Map(sub.map((r) => [r.stage, Number(r.unassigned)]))
  const mine = new Map(sub.map((r) => [r.stage, Number(r.mine)]))
  const bump = (m: Map<string, number>, stage: string) => m.set(stage, (m.get(stage) ?? 0) + 1)
  // DEC-187: gémeos de atendimento entram nas contagens das colunas cedo.
  for (const cycle of loadOpenAgendado(db, tenantId, clock)) {
    if (!shouldProjectOpenAttendance(cycle)) continue
    const stage = openAttendanceBoardStage()
    map.set(stage, (map.get(stage) ?? 0) + 1)
    if (cycle.needsPerson) bump(needs, stage)
    if (cycle.needsPerson || cycle.hasPendingPix) bump(urgent, stage)
    if (cycle.assigneeClerkUserId == null) bump(unassigned, stage)
    else if (viewerId && cycle.assigneeClerkUserId === viewerId) bump(mine, stage)
  }
  return OPPORTUNITY_STAGES.map((stage) => {
    const base: StageCount = {
      stage,
      label: OPPORTUNITY_STAGE_LABELS[stage],
      count: map.get(stage) ?? 0,
    }
    const older = archived.get(stage)
    const withArchive = older === undefined ? base : { ...base, archivedCount: older }
    if (!ACTIVE_BOARD_STAGES.has(stage)) return withArchive
    return {
      ...withArchive,
      needsPersonCount: needs.get(stage) ?? 0,
      needsYouCount: urgent.get(stage) ?? 0,
      unassignedCount: unassigned.get(stage) ?? 0,
      mineCount: viewerId ? (mine.get(stage) ?? 0) : 0,
    }
  })
}

export function listStageHistory(
  db: ClinicDb,
  tenantId: string,
  opportunityId: string,
): StageHistoryRow[] {
  return db
    .all<HistSql>(
      `SELECT * FROM opportunity_stage_history
       WHERE tenant_id = ? AND opportunity_id = ?
       ORDER BY created_at ASC, id ASC`,
      tenantId,
      opportunityId,
    )
    .map(mapStageHistory)
}

export function getOpportunityDetail(
  db: ClinicDb,
  tenantId: string,
  opportunityId: string,
  clock: Clock = { nowMs: () => Date.now() },
): OpportunityDetail {
  const opp = requireOpportunity(db, tenantId, opportunityId)
  return {
    ...toListItem(db, opp, clock),
    history: listStageHistory(db, tenantId, opportunityId),
  }
}

export function insertOpportunity(
  db: ClinicDb,
  input: {
    tenantId: string
    contactId: string
    conversationId: string
    stage?: OpportunityStage
    cycleNumber?: number
    assigneeClerkUserId?: string | null
    assigneeDisplayName?: string | null
    lastInteractionAt?: number | null
    linkedAppointmentId?: string | null
    id?: string
  },
  clock: Clock,
): OpportunityRow {
  const stage = input.stage ?? 'novo_contato'
  if (!isOpportunityStage(stage)) {
    throw new ValidationError('invalid_stage', `Etapa inválida: ${stage}`)
  }
  const now = clock.nowMs()
  const id = input.id ?? newId('opp')
  const status = isTerminalStage(stage) ? 'closed' : 'open'
  db.run(
    `INSERT INTO opportunities (
      id, tenant_id, contact_id, conversation_id, stage, status, cycle_number,
      assignee_clerk_user_id, assignee_display_name, last_interaction_at,
      linked_appointment_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.tenantId,
    input.contactId,
    input.conversationId,
    stage,
    status,
    input.cycleNumber ?? 1,
    input.assigneeClerkUserId ?? null,
    input.assigneeDisplayName ?? null,
    input.lastInteractionAt ?? now,
    input.linkedAppointmentId ?? null,
    now,
    now,
  )
  return getOpportunity(db, input.tenantId, id)!
}

export function insertStageHistory(
  db: ClinicDb,
  input: {
    tenantId: string
    opportunityId: string
    fromStage: OpportunityStage | null
    toStage: OpportunityStage
    actorClerkUserId?: string | null
    actorDisplayName?: string | null
    note?: string | null
    id?: string
    createdAt?: number
  },
  clock: Clock,
): StageHistoryRow {
  const id = input.id ?? newId('osh')
  const createdAt = input.createdAt ?? clock.nowMs()
  db.run(
    `INSERT INTO opportunity_stage_history (
      id, tenant_id, opportunity_id, from_stage, to_stage,
      actor_clerk_user_id, actor_display_name, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.tenantId,
    input.opportunityId,
    input.fromStage,
    input.toStage,
    input.actorClerkUserId ?? null,
    input.actorDisplayName ?? null,
    input.note ?? null,
    createdAt,
  )
  return listStageHistory(db, input.tenantId, input.opportunityId).find((h) => h.id === id)!
}

export function updateOpportunityStage(
  db: ClinicDb,
  input: {
    tenantId: string
    opportunityId: string
    stage: OpportunityStage
    status: 'open' | 'closed'
    updatedAt: number
    lastInteractionAt?: number
  },
): OpportunityRow {
  db.run(
    `UPDATE opportunities SET
      stage = ?,
      status = ?,
      updated_at = ?,
      last_interaction_at = COALESCE(?, last_interaction_at)
     WHERE tenant_id = ? AND id = ?`,
    input.stage,
    input.status,
    input.updatedAt,
    input.lastInteractionAt ?? null,
    input.tenantId,
    input.opportunityId,
  )
  return requireOpportunity(db, input.tenantId, input.opportunityId)
}

export function setLinkedAppointment(
  db: ClinicDb,
  input: {
    tenantId: string
    opportunityId: string
    appointmentId: string | null
    updatedAt: number
  },
): OpportunityRow {
  db.run(
    `UPDATE opportunities SET linked_appointment_id = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.appointmentId,
    input.updatedAt,
    input.tenantId,
    input.opportunityId,
  )
  return requireOpportunity(db, input.tenantId, input.opportunityId)
}

export function touchLastInteraction(
  db: ClinicDb,
  tenantId: string,
  opportunityId: string,
  at: number,
): void {
  db.run(
    `UPDATE opportunities SET last_interaction_at = ?, updated_at = ?
     WHERE tenant_id = ? AND id = ?`,
    at,
    at,
    tenantId,
    opportunityId,
  )
}
