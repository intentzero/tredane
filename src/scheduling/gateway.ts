import {
  readClientFeedbackOverviewOp,
  updateClientFeedbackSettingsOp,
  type ClientFeedbackOverview,
  type ClientFeedbackSettings,
} from '../clinic/feedback/client-feedback'
import { staffNoticeOp } from '../clinic/scheduling/appointment-notice'
import type { StaffNoticeInput } from '../clinic/scheduling/appointment-notice'
import {
  getPresenceSettingsOp,
  setPresenceByTeamOp,
  syncPresencePlans,
  updatePresenceSettingsOp,
  type PresenceSettings,
  type TeamPresenceInput,
  type UpdatePresenceSettingsInput,
} from '../clinic/followup/presence'
import type { PresenceView } from '../clinic/scheduling/presence-plan'
import type { Clock } from '../db/clock'
import {
  clinicConfig,
  clinicScheduling,
  type ClinicCaller,
  type ClinicDb,
  workerCaller,
} from '../clinic'
import type {
  AgendaViewInput,
  AgendaViewResult,
  AppointmentDetail,
  AppointmentMutationResult,
  AvailabilityQueryInput,
  AvailabilityQueryResult,
  CancelAppointmentInput,
  CheckSlotInput,
  CheckSlotResult,
  ConfirmAppointmentInput,
  RescheduleAppointmentInput,
  CreateHoldInput,
  CreateHoldResult,
  HoldPreviewInput,
  HoldPreviewResult,
  HoldMutationResult,
  ListHoldsInput,
  ScheduleHoldView,
} from '../clinic/scheduling'
export type StaffClientWebLinkInput = {
  conversationId: string
  purpose?: 'home' | 'agendar' | 'remarcar' | 'cancelar'
  serviceId?: string | null
  appointmentId?: string | null
}

export type StaffClientWebLinkResult = {
  status: 'sent' | 'window_closed' | 'unavailable' | 'not_found'
}

export type SchedulingGateway = {
  queryAvailability(
    caller: ClinicCaller,
    input: AvailabilityQueryInput,
  ): Promise<AvailabilityQueryResult>
  checkSlot(
    caller: ClinicCaller,
    input: CheckSlotInput,
  ): Promise<CheckSlotResult>
  confirmAppointment(
    caller: ClinicCaller,
    input: ConfirmAppointmentInput,
  ): Promise<AppointmentMutationResult<AppointmentDetail>>
  cancelAppointment(
    caller: ClinicCaller,
    input: CancelAppointmentInput,
  ): Promise<AppointmentMutationResult<AppointmentDetail>>
  rescheduleAppointment(
    caller: ClinicCaller,
    input: RescheduleAppointmentInput,
  ): Promise<AppointmentMutationResult<AppointmentDetail>>
  getAppointment(
    caller: ClinicCaller,
    appointmentId: string,
  ): Promise<AppointmentDetail>
  queryAgenda(
    caller: ClinicCaller,
    input: AgendaViewInput,
  ): Promise<AgendaViewResult>
  setAttendance(
    caller: ClinicCaller,
    input: {
      appointmentId: string
      attendance: 'arrived' | 'no_show' | null
      restrictToProfessionalId?: string | null
    },
  ): Promise<{
    appointmentId: string
    attendance: 'arrived' | 'no_show' | null
    version: number
    professionalId: string
  }>
  /** DEC-326 (6)(vi): valor cobrado num atendimento com «Chegou». */
  setCharged(
    caller: ClinicCaller,
    input: { appointmentId: string; chargedCents: number | null },
  ): Promise<{ appointmentId: string; chargedCents: number | null }>
  /** DEC-252: avaliações das clientes (Clínica › Assistente) e o interruptor. */
  getClientFeedback(caller: ClinicCaller): Promise<ClientFeedbackOverview>
  updateClientFeedbackSettings(caller: ClinicCaller, input: { enabled: boolean }): Promise<ClientFeedbackSettings>
  /** DEC-248(2): novidades da agenda por membro (o que a cliente mudou e ele não viu). */
  listAgendaNovelties(caller: ClinicCaller): Promise<clinicScheduling.AgendaNoveltiesResult>
  markAgendaSeen(
    caller: ClinicCaller,
    input: clinicScheduling.MarkAgendaSeenInput,
  ): Promise<{ ok: true }>
  /** DEC-234: configuração e ações da confirmação de presença. */
  getPresenceSettings(caller: ClinicCaller): Promise<PresenceSettings>
  updatePresenceSettings(
    caller: ClinicCaller,
    input: UpdatePresenceSettingsInput,
  ): Promise<PresenceSettings>
  setPresence(
    caller: ClinicCaller,
    input: TeamPresenceInput,
  ): Promise<{ appointmentId: string; presence: PresenceView | null }>
  previewHold(caller: ClinicCaller, input: HoldPreviewInput): Promise<HoldPreviewResult>
  createHold(
    caller: ClinicCaller,
    input: CreateHoldInput,
  ): Promise<HoldMutationResult<CreateHoldResult>>
  listHolds(caller: ClinicCaller, input: ListHoldsInput): Promise<ScheduleHoldView[]>
  /** DEC-202: a equipe envia à cliente o link da página de agenda (não marca nada). */
  sendClientWebLink(
    caller: ClinicCaller,
    input: StaffClientWebLinkInput,
  ): Promise<StaffClientWebLinkResult>
  /** DEC-304: avisa a cliente sobre um horário (texto na janela, modelo fora dela). */
  sendAppointmentNotice(
    caller: ClinicCaller,
    input: StaffNoticeInput,
  ): Promise<StaffNoticeResult>
}

export type StaffNoticeResult =
  | { status: 'sent'; channel: 'text' | 'template'; noticeId: string }
  | { status: 'no_template' | 'failed' }

export function createMemorySchedulingGateway(
  db: ClinicDb,
  clock: Clock,
): SchedulingGateway {
  return {
    async queryAvailability(caller, input) {
      return clinicScheduling.queryAvailabilityOp(db, caller, input, clock)
    },
    async checkSlot(caller, input) {
      return clinicScheduling.checkSlotAvailabilityOp(db, caller, input, clock)
    },
    async confirmAppointment(caller, input) {
      return clinicScheduling.confirmAppointmentOp(db, caller, input, clock)
    },
    async cancelAppointment(caller, input) {
      return clinicScheduling.cancelAppointmentOp(db, caller, input, clock)
    },
    async rescheduleAppointment(caller, input) {
      return clinicScheduling.rescheduleAppointmentOp(db, caller, input, clock)
    },
    async getAppointment(caller, appointmentId) {
      return clinicScheduling.getAppointmentDetailOp(
        db,
        caller,
        appointmentId,
        clock,
      )
    },
    async queryAgenda(caller, input) {
      return clinicScheduling.queryAgendaViewOp(db, caller, input, clock)
    },
    async setAttendance(caller, input) {
      return clinicScheduling.setAppointmentAttendanceOp(db, caller, input, clock)
    },
    async setCharged(caller, input) {
      return clinicScheduling.setAppointmentChargedOp(db, caller, input, clock)
    },
    async getClientFeedback(caller) {
      return readClientFeedbackOverviewOp(db, caller, clock)
    },
    async updateClientFeedbackSettings(caller, input) {
      return updateClientFeedbackSettingsOp(db, caller, input, clock)
    },
    async listAgendaNovelties(caller) {
      return clinicScheduling.listAgendaNoveltiesOp(db, caller, clock)
    },
    async markAgendaSeen(caller, input) {
      return clinicScheduling.markAgendaSeenOp(db, caller, input, clock)
    },
    async getPresenceSettings(caller) {
      return getPresenceSettingsOp(db, caller, clock)
    },
    async updatePresenceSettings(caller, input) {
      const settings = updatePresenceSettingsOp(db, caller, input, clock)
      syncPresencePlans(db, caller.tenantId, clock)
      return settings
    },
    async setPresence(caller, input) {
      const result = setPresenceByTeamOp(db, caller, input, clock)
      return { appointmentId: result.appointmentId, presence: result.presence }
    },
    async previewHold(caller, input) {
      return clinicScheduling.previewHoldOp(db, caller, input, clock)
    },
    async createHold(caller, input) {
      return clinicScheduling.createHoldOp(db, caller, input, clock)
    },
    async listHolds(caller, input) {
      return clinicScheduling.listHoldsOp(db, caller, input, clock)
    },
    async sendClientWebLink() {
      // O link emite-se no D1 central: sem ele (testes em memória) não há link possível.
      return { status: 'unavailable' as const }
    },
    async sendAppointmentNotice(caller, input) {
      return staffNoticeOp(db, caller, input, { clinicName: null }, clock).value
    },
  }
}

/** Mapa tenantId → gateway em memória para testes multi-clínica. */
export function createMemorySchedulingRegistry(
  getDb: (tenantId: string) => { db: ClinicDb; clock: Clock },
): (tenantId: string) => SchedulingGateway {
  const cache = new Map<string, SchedulingGateway>()
  return (tenantId: string) => {
    let gw = cache.get(tenantId)
    if (!gw) {
      const { db, clock } = getDb(tenantId)
      clinicConfig.getConfigSnapshotOp(db, workerCaller(tenantId), clock)
      gw = createMemorySchedulingGateway(db, clock)
      cache.set(tenantId, gw)
    }
    return gw
  }
}
