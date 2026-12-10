/**
 * DEC-173 + DEC-248(3): que evento da agenda vira aviso, e para quem o fez.
 *
 * Uma só regra para todo o fan-out do Clinic DO (não há segundo caminho):
 * - confirmado → avisa sempre (DEC-173, sem mudança);
 * - remarcado / cancelado → só quando quem mudou foi a cliente (página web, Pix,
 *   IA), com o mesmo critério das novidades da agenda (DEC-248(2)). A mudança feita
 *   pela equipe no painel não avisa (Em aberto (d) da DEC-248).
 */
import { isClientOriginActor } from '../clinic/scheduling/novelties'
import type { AppointmentPushKind } from './send'

export type AppointmentEventType =
  | 'appointment.confirmed'
  | 'appointment.rescheduled'
  | 'appointment.cancelled'

export function appointmentPushKindFor(
  eventType: string,
  actorId: string | null | undefined,
): AppointmentPushKind | null {
  if (eventType === 'appointment.confirmed') return 'appointment_confirmed'
  const fromClient = typeof actorId === 'string' && isClientOriginActor(actorId)
  if (!fromClient) return null
  if (eventType === 'appointment.rescheduled') return 'appointment_rescheduled'
  if (eventType === 'appointment.cancelled') return 'appointment_cancelled'
  return null
}
