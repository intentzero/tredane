import type { ScheduleHoldView } from '../scheduling/hold-rows'
import type { OpportunityStage, OpportunityStatus } from '../constants'
import type { ContactSummary } from '../inbox/types'

export type OpportunityRow = {
  id: string
  tenantId: string
  contactId: string
  conversationId: string
  stage: OpportunityStage
  status: OpportunityStatus
  cycleNumber: number
  assigneeClerkUserId: string | null
  assigneeDisplayName: string | null
  lastInteractionAt: number | null
  linkedAppointmentId: string | null
  createdAt: number
  updatedAt: number
}

export type StageHistoryRow = {
  id: string
  tenantId: string
  opportunityId: string
  fromStage: OpportunityStage | null
  toStage: OpportunityStage
  actorClerkUserId: string | null
  actorDisplayName: string | null
  note: string | null
  createdAt: number
}

/** Resumo mínimo do compromisso vinculado (agenda completa = #35/#36). */
export type LinkedAppointmentSummary = {
  id: string
  startsAt: number
  endsAt: number
  status: 'confirmed' | 'cancelled'
  contactLabel: string | null
  changeReason: string | null
  /** Falta, pelo cancelamento «não compareceu» ou pelo comparecimento «não veio» (`outcome.ts`). */
  missed: boolean
  serviceId: string
  professionalId: string
}

export type OpportunityListItem = OpportunityRow & {
  contact: ContactSummary
  /** True quando stage=agendado e sem compromisso (DEC-040). */
  missingAppointment: boolean
  linkedAppointment: LinkedAppointmentSummary | null
  /** Reserva por bloco em aberto (activa ou vencida sem hora). */
  openHold: ScheduleHoldView | null
  /**
   * DEC-187 — cartão do ciclo (oportunidade real) ou gémeo de atendimento
   * projectado enquanto há horário futuro + marcação/atendimento aberto.
   */
  cardKind: 'cycle' | 'open_attendance'
  /** Chave estável no quadro (gémeo = `${id}:attendance`). */
  boardKey: string
  /** Horários futuros confirmados do contacto (badge no Agendado). */
  futureAppointmentCount: number
  /**
   * True com sessão/proposta/quadro activo, «Precisa de alguém» (DEC-156)
   * ou inbound novo após a última confirmação (DEC-187, revisão 16/11/2026).
   */
  hasOpenAttendance: boolean
  /** Mesmo critério do Conversas (DEC-083 / DEC-156) — feedback no quadro. */
  needsPerson: boolean
  /** DEC-228 — cobrança Pix ainda por pagar; chip no cartão em Em atendimento. */
  hasPendingPix: boolean
  /** DEC-251 — quando o ciclo entrou na etapa actual (histórico; senão updatedAt). */
  stageEnteredAt: number
  /** DEC-251 — próximo horário confirmado do contacto, se houver («Volta dd/mm»). */
  nextAppointmentStartsAt: number | null
}

export type OpportunityDetail = OpportunityListItem & {
  history: StageHistoryRow[]
}

export type StageCount = {
  stage: OpportunityStage
  label: string
  count: number
  /** DEC-251: só Concluído e Perdido — ciclos que já saíram da janela do quadro. */
  archivedCount?: number
  /**
   * Contagens da etapa inteira (o quadro só carrega até `limit` cartões por etapa): quem
   * precisa de alguém, sem responsável e de quem pede. Só nas etapas em andamento.
   */
  needsPersonCount?: number
  /** «Precisa de você» (âmbar): precisa de alguém ou, em Em atendimento, Pix à espera. */
  needsYouCount?: number
  unassignedCount?: number
  mineCount?: number
}

export type ListOpportunitiesInput = {
  /** Se omitido, lista todas as open (+ terminais se includeClosed). */
  stage?: OpportunityStage | null
  includeClosed?: boolean
  limit?: number
}

export type MoveStageInput = {
  opportunityId: string
  toStage: OpportunityStage
  actorClerkUserId: string
  actorDisplayName: string
  /**
   * Concorrência otimista: se informado e diferente de updatedAt persistido,
   * a mutação falha com ConflictError e o estado anterior permanece.
   */
  expectedUpdatedAt?: number | null
  note?: string | null
}

export type LinkAppointmentInput = {
  opportunityId: string
  appointmentId: string
  actorClerkUserId: string
  actorDisplayName: string
}

export type ReopenOpportunityInput = {
  conversationId: string
  actorClerkUserId: string
  actorDisplayName: string
  /** Etapa inicial do novo ciclo (default: novo_contato). */
  initialStage?: OpportunityStage
}
