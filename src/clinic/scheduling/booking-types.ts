import type { AgendaWait } from './waits'
import type { ScheduleHoldView } from './hold-rows'
import type { AppointmentChangeReason } from '../constants'
import type { AppointmentRow, ComboSnapshot, ZoneSnapshot } from '../config/types'
import type { OutboxRow } from '../outbox'
import type { UnavailabilityReason } from './types'

export type AppointmentMutationResult<T> = {
  value: T
  outbox: OutboxRow[]
  /** true se o clientRequestId já tinha sido processado. */
  idempotentReplay: boolean
  /** DEC-095: aviso de cancelamento no WhatsApp. A falha não desfaz o cancelamento. */
  cancelNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
  /** DEC-097: aviso de reagendamento no WhatsApp. A falha não desfaz a mudança. */
  rescheduleNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
}

export type ConfirmAppointmentInput = {
  clientRequestId: string
  serviceId: string
  professionalId: string
  roomResourceId?: string | null
  startsAt: number
  /** Rótulo sintético quando ainda não há contacto. */
  contactLabel?: string | null
  contactId?: string | null
  conversationId?: string | null
  opportunityId?: string | null
  actorClerkUserId: string
  /** Definir hora de um bloco: o próprio bloco não conta como conflito. */
  excludeHoldId?: string | null
  /** Reserva por bloco: o compromisso ocupa a duração do bloco, não a do serviço. */
  durationMinutesOverride?: number | null
  /** DEC-052: quem chama já move a etapa (ex.: bloco com nota própria). */
  skipStageMove?: boolean
  /** Nota do histórico ao ir para «Agendado». Padrão: confirmação no Agendar. */
  stageNote?: string | null
  /** DEC-051: duração escolhida no Agendar (validada contra mín/máx do serviço). */
  appliedDurationMinutes?: number | null
  /** DEC-078: zonas escolhidas. Obrigatório quando o serviço tem zonas ativas. */
  zoneIds?: string[] | null
  /**
   * Cópia já gravada na cobrança. O pagamento marca o mesmo bloco,
   * mesmo que o catálogo tenha mudado depois.
   */
  frozenZoneSnapshots?: ZoneSnapshot[] | null
  /** Combo já cobrado (DEC-080): vem da cobrança Pix junto com as variantes. */
  frozenCombo?: ComboSnapshot | null
  actorDisplayName?: string | null
  /** DEC-227: a equipe no painel ignora a antecedência mínima (padrão: aplica). */
  applyBookingLead?: boolean
}

export type CancelAppointmentInput = {
  clientRequestId: string
  appointmentId: string
  reason: AppointmentChangeReason
  actorClerkUserId: string
  /** Se informado e diferente da versão actual → conflito (TEL-06). */
  expectedVersion?: number | null
  /**
   * Cancelamento pela página web: o recibo «Cancelado pela página…» sai noutro
   * caminho (DEC-197/198). Sem isto, `deliverCancelNotice` duplicava o aviso.
   */
  skipCancelNotice?: boolean
  /**
   * DEC-304: a equipe cancelou pelo painel. Fora da janela de 24 h o aviso sai pelo modelo
   * `tredane_cancelamento_clinica`. Omitido: como antes, sem aviso fora da janela.
   */
  noticeByTemplate?: boolean
  /** Nome da clínica no modelo (o DO preenche). */
  clinicName?: string | null
  actorDisplayName?: string | null
}

export type RescheduleAppointmentInput = {
  clientRequestId: string
  appointmentId: string
  reason: AppointmentChangeReason
  serviceId?: string
  professionalId: string
  roomResourceId?: string | null
  startsAt: number
  actorClerkUserId: string
  expectedVersion?: number | null
  /** DEC-078: troca o conjunto de zonas e revalida o bloco. Omitido: mantém a cópia. */
  zoneIds?: string[] | null
  /** DEC-091: o botão da proposta já avisa. O aviso do painel (DEC-097) não sai. */
  skipRescheduleNotice?: boolean
  /** DEC-227: a equipe no painel ignora a antecedência mínima (padrão: aplica). */
  applyBookingLead?: boolean
  /** DEC-304: remarcação pela equipe no painel; fora da janela sai `tredane_horario_alterado`. */
  noticeByTemplate?: boolean
  clinicName?: string | null
  actorDisplayName?: string | null
}

export type AppointmentDetail = AppointmentRow & {
  serviceName: string
  professionalName: string
  roomResourceName: string | null
  /** Cópia das zonas no momento da marcação (DEC-078). */
  zones: ZoneSnapshot[]
  events: AppointmentEventView[]
  /** DEC-326 (6)(vi): valor cobrado (centavos); a rota só o manda à responsável. */
  chargedCents?: number | null
  /** DEC-234: confirmação de presença; null = plano ainda não calculado. */
  presence?: import('./presence-plan').PresenceView | null
}

export type AppointmentEventView = {
  id: string
  operation: 'confirmed' | 'cancelled' | 'rescheduled'
  actorId: string | null
  reason: string | null
  previousJson: string | null
  newJson: string | null
  occurredAt: number
}

export type AppointmentListItem = {
  id: string
  serviceId: string
  serviceName: string
  professionalId: string
  professionalName: string
  roomResourceId: string | null
  roomResourceName: string | null
  startsAt: number
  endsAt: number
  occupiesUntil: number
  status: 'confirmed' | 'cancelled'
  contactLabel: string | null
  contactId: string | null
  /** DEC-349: id opaco da foto do contato; o ficheiro só sai pela rota autenticada. */
  contactPhotoId?: string | null
  conversationId: string | null
  opportunityId: string | null
  version: number
  changeReason: string | null
  /** DEC-051(i): duração aplicada ≠ padrão do serviço → rótulo «duração ajustada». */
  durationAdjusted: boolean
  /** Compromisso criado pela IA após confirmação explícita da cliente (28/10/2026). */
  bookedByAi: boolean
  /** DEC-205: chegou / não veio; null = ainda sem registo. */
  attendance?: 'arrived' | 'no_show' | null
  /** DEC-327 (5)(b): valor cobrado com «Chegou»; a API só o manda à responsável. */
  chargedCents?: number | null
  /** DEC-234: confirmação de presença; null = plano ainda não calculado. */
  presence?: import('./presence-plan').PresenceView | null
}

export type AgendaViewInput = {
  /** Data civil âncora YYYY-MM-DD no fuso da clínica. */
  date: string
  view: 'day' | 'week' | 'month'
  /**
   * Só com `view: 'week'`. `monday` (padrão): segunda a domingo da semana de `date` (DEC-040).
   * `date`: sete dias a contar de `date` — a Semana do painel começa no dia escolhido (DEC-260).
   */
  weekStart?: 'monday' | 'date'
  professionalId?: string | null
  roomResourceId?: string | null
  /** Incluir cancelados (default false). */
  includeCancelled?: boolean
}

/** Bloqueio que cai no dia (da profissional ou da clínica inteira). */
export type AgendaBlockView = {
  id: string
  startsAt: number
  endsAt: number
  reason: string
  scope: 'professional' | 'clinic'
}

export type AgendaDayAvailability = {
  /** Dia civil AAAA-MM-DD no fuso da clínica. */
  date: string
  /** Expediente do dia em minutos (0 = fechado). */
  openMinutes: number
  /** Minutos do expediente tomados por compromissos ou bloqueios. */
  busyMinutes: number
  /** DEC-260: expediente do dia que ainda não passou (minutos, a contar de agora). */
  openMinutesAhead: number
  /** DEC-260: desse expediente que falta, minutos tomados por compromissos ou bloqueios. */
  busyMinutesAhead: number
  /** Expediente aberto (UTC ms), já unido. */
  windows: Array<{ startsAt: number; endsAt: number }>
  /** Blocos livres daqui para a frente, mínimo uma grade (15 min). */
  free: Array<{ startsAt: number; endsAt: number }>
  blocks: AgendaBlockView[]
}

export type AgendaProfessionalAvailability = {
  professionalId: string
  professionalName: string
  days: AgendaDayAvailability[]
}

export type AgendaViewResult = {
  tenantId: string
  timezone: string
  view: 'day' | 'week' | 'month'
  date: string
  rangeStartsAt: number
  rangeEndsAt: number
  asOf: number
  appointments: AppointmentListItem[]
  /** Reservas por bloco activas no intervalo (faixa «hora a definir»). */
  holds: ScheduleHoldView[]
  /** Expediente, livres e bloqueios por profissional (sem decidir conflito). */
  availability: AgendaProfessionalAvailability[]
  /**
   * DEC-236: Pix de sinal por pagar com horário no intervalo. Não reserva nada
   * (DEC-047); só avisa. Sem valor.
   */
  pendingPix: AgendaPendingPix[]
  /**
   * DEC-372 (1): «Precisa de você» — a mesma lista que o Início conta (`listAgendaWaits`),
   * relativa a agora e não ao intervalo pedido. Vazia na vista do mês.
   */
  waits: AgendaWait[]
}

export type AgendaPendingPix = {
  id: string
  contactLabel: string
  conversationId: string | null
  professionalId: string
  roomResourceId: string | null
  startsAt: number
  endsAt: number
  /** Quando a cobrança vence (UTC ms); null sem prazo. */
  expiresAt: number | null
}

export type SlotConflictDetails = {
  reasons: UnavailabilityReason[]
  conflictingAppointmentIds: string[]
  /** Compromisso anterior preservado (reagendar). */
  preservedAppointmentId?: string
  preservedStartsAt?: number
  preservedEndsAt?: number
}
