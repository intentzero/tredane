import type { Clock } from '../db/clock'
import {
  clinicPix,
  type ClinicCaller,
  type ClinicDb,
} from '../clinic'
import type {
  CancelPaidWithSignalInput,
  CancelPaidWithSignalResult,
  CancelUnpaidChargeInput,
  ConfirmWithoutSignalInput,
  ConfirmWithoutSignalResult,
  ConnectPixInput,
  CreateSignalChargeInput,
  ExpireDueChargesResult,
  PayablePixChargesSummary,
  PixAccountPublic,
  PixChargeRow,
  PixConnectDeps,
  PixPaymentAlertRow,
  PixSignalSettings,
  ProcessPixPaymentInput,
  RecordChargeInput,
  RefundOpResult,
  RequestRefundInput,
  ResolveAlertAltSlotInput,
  ResolveAlertAltSlotResult,
  ResolveAlertRefundInput,
  SchedulingIntentRow,
  SignalChargeResult,
  UpdateSignalSettingsInput,
} from '../clinic/pix'
import type { ProcessPixPaymentResult } from '../clinic/pix'
import type { PixProviderAdapter } from '../pix'
import { SimulatedPixAdapter } from '../pix'

export type PixChargeCreateDeps = PixConnectDeps & {
  /** Injectável em testes (Simulated / fixture). */
  simulatedAdapter?: PixProviderAdapter
}

export type PixAccountGateway = {
  getAccount(caller: ClinicCaller): Promise<PixAccountPublic>
  /** DEC-236 (3): Pix ainda pagáveis, para avisar antes de desconectar. */
  getPayableChargesSummary(caller: ClinicCaller): Promise<PayablePixChargesSummary>
  connect(
    caller: ClinicCaller,
    input: ConnectPixInput,
    deps: PixConnectDeps,
  ): Promise<PixAccountPublic>
  disconnect(
    caller: ClinicCaller,
  ): Promise<{ account: PixAccountPublic; chargesPreserved: number }>
  revoke(
    caller: ClinicCaller,
    reason: string,
  ): Promise<PixAccountPublic>
  getSignalSettings(caller: ClinicCaller): Promise<PixSignalSettings>
  updateSignalSettings(
    caller: ClinicCaller,
    input: UpdateSignalSettingsInput,
  ): Promise<PixSignalSettings>
  listCharges(caller: ClinicCaller, accountId?: string): Promise<PixChargeRow[]>
  /** Testes / ledger sem WhatsApp. */
  recordCharge?(
    caller: ClinicCaller,
    input: RecordChargeInput,
  ): Promise<PixChargeRow>
  createSignalCharge?(
    caller: ClinicCaller,
    input: CreateSignalChargeInput,
    deps: PixChargeCreateDeps,
  ): Promise<SignalChargeResult>
  reconcileCharge?(
    caller: ClinicCaller,
    chargeId: string,
    deps: PixChargeCreateDeps,
  ): Promise<SignalChargeResult>
  confirmWithoutSignal?(
    caller: ClinicCaller,
    input: ConfirmWithoutSignalInput,
    deps?: PixChargeCreateDeps,
  ): Promise<ConfirmWithoutSignalResult>
  getChargeDetail?(
    caller: ClinicCaller,
    chargeId: string,
  ): Promise<{ charge: PixChargeRow; intent: SchedulingIntentRow | null }>
  listConversationCharges?(
    caller: ClinicCaller,
    conversationId: string,
  ): Promise<PixChargeRow[]>
  listOpenPaymentAlerts?(
    caller: ClinicCaller,
    conversationId?: string,
  ): Promise<PixPaymentAlertRow[]>
  processPixPayment?(
    caller: ClinicCaller,
    input: ProcessPixPaymentInput,
  ): Promise<ProcessPixPaymentResult>
  remindCharge?(
    caller: ClinicCaller,
    input: import('../clinic/pix').RemindPixChargeInput,
  ): Promise<import('../clinic/pix').RemindPixChargeResult>
  cancelUnpaidCharge?(
    caller: ClinicCaller,
    input: CancelUnpaidChargeInput,
    deps?: PixChargeCreateDeps,
  ): Promise<import('../clinic/pix').ExpireChargeResult>
  resolveAlertAltSlot?(
    caller: ClinicCaller,
    input: ResolveAlertAltSlotInput,
  ): Promise<ResolveAlertAltSlotResult>
  resolveAlertRefund?(
    caller: ClinicCaller,
    input: ResolveAlertRefundInput,
    deps: PixChargeCreateDeps,
  ): Promise<RefundOpResult>
  requestRefund?(
    caller: ClinicCaller,
    input: RequestRefundInput,
    deps: PixChargeCreateDeps,
  ): Promise<RefundOpResult>
  cancelPaidWithSignal?(
    caller: ClinicCaller,
    input: CancelPaidWithSignalInput,
    deps?: PixChargeCreateDeps,
  ): Promise<CancelPaidWithSignalResult>
  getPaidSignalForAppointment?(
    caller: ClinicCaller,
    appointmentId: string,
  ): Promise<PixChargeRow | null>
  expireDueCharges?(
    caller: ClinicCaller,
    deps?: PixChargeCreateDeps,
  ): Promise<ExpireDueChargesResult>
}

export function createMemoryPixAccountGateway(
  db: ClinicDb,
  clock: Clock,
  options?: { simulatedAdapter?: SimulatedPixAdapter },
): PixAccountGateway {
  const defaultAdapter = options?.simulatedAdapter ?? new SimulatedPixAdapter()
  return {
    async getAccount(caller) {
      return clinicPix.getPixAccountOp(db, caller, clock)
    },
    async getPayableChargesSummary(caller) {
      return clinicPix.getPayablePixChargesSummaryOp(db, caller, clock)
    },
    async connect(caller, input, deps) {
      return clinicPix.connectPixAccountOp(db, caller, input, clock, deps)
    },
    async disconnect(caller) {
      return clinicPix.disconnectPixAccountOp(db, caller, clock)
    },
    async revoke(caller, reason) {
      return clinicPix.revokePixCredentialOp(db, caller, reason, clock)
    },
    async getSignalSettings(caller) {
      return clinicPix.getPixSignalSettingsOp(db, caller, clock)
    },
    async updateSignalSettings(caller, input) {
      return clinicPix.updatePixSignalSettingsOp(db, caller, input, clock)
    },
    async listCharges(caller, accountId) {
      return clinicPix.listPixChargesOp(db, caller, clock, accountId)
    },
    async recordCharge(caller, input) {
      return clinicPix.recordLocalPixChargeOp(db, caller, input, clock)
    },
    async createSignalCharge(caller, input, deps) {
      const adapter = deps.simulatedAdapter ?? defaultAdapter
      return clinicPix.createSignalChargeAndSendOp(db, caller, input, clock, {
        adapter,
      })
    },
    async reconcileCharge(caller, chargeId, deps) {
      const adapter = (deps.simulatedAdapter ?? defaultAdapter) as SimulatedPixAdapter
      return clinicPix.reconcileUncertainChargeOp(db, caller, chargeId, clock, {
        adapter,
        findByIdempotencyKey: (key) => adapter.findChargeByIdempotencyKey(key),
      })
    },
    async confirmWithoutSignal(caller, input, deps) {
      const adapter = deps?.simulatedAdapter ?? defaultAdapter
      return clinicPix.confirmWithoutSignalOp(db, caller, input, clock, {
        adapter,
      })
    },
    async getChargeDetail(caller, chargeId) {
      return clinicPix.getPixChargeDetailOp(db, caller, chargeId, clock)
    },
    async listConversationCharges(caller, conversationId) {
      return clinicPix.listConversationPixChargesOp(
        db,
        caller,
        conversationId,
        clock,
      )
    },
    async listOpenPaymentAlerts(caller, conversationId) {
      return clinicPix.listOpenPaymentAlertsOp(
        db,
        caller,
        clock,
        conversationId,
      )
    },
    async processPixPayment(caller, input) {
      return clinicPix.processPixPaymentOp(db, caller, input, clock)
    },
    async remindCharge(caller, input) {
      return clinicPix.remindPixChargeOp(db, caller, input, clock)
    },
    async cancelUnpaidCharge(caller, input, deps) {
      const adapter = deps?.simulatedAdapter ?? defaultAdapter
      return clinicPix.cancelUnpaidChargeOp(db, caller, input, clock, {
        adapter,
      })
    },
    async resolveAlertAltSlot(caller, input) {
      return clinicPix.resolveAlertAltSlotOp(db, caller, input, clock)
    },
    async resolveAlertRefund(caller, input, deps) {
      const adapter = deps.simulatedAdapter ?? defaultAdapter
      return clinicPix.resolveAlertRefundOp(db, caller, input, clock, {
        adapter,
      })
    },
    async requestRefund(caller, input, deps) {
      const adapter = deps.simulatedAdapter ?? defaultAdapter
      return clinicPix.requestRefundOp(db, caller, input, clock, { adapter })
    },
    async cancelPaidWithSignal(caller, input, deps) {
      const adapter = deps?.simulatedAdapter ?? defaultAdapter
      return clinicPix.cancelPaidAppointmentWithSignalOp(
        db,
        caller,
        input,
        clock,
        { adapter },
      )
    },
    async getPaidSignalForAppointment(caller, appointmentId) {
      return clinicPix.getPaidSignalForAppointmentOp(
        db,
        caller,
        appointmentId,
        clock,
      )
    },
    async expireDueCharges(caller, deps) {
      const adapter = deps?.simulatedAdapter ?? defaultAdapter
      return clinicPix.expireDueChargesOp(db, caller, clock, { adapter })
    },
  }
}
