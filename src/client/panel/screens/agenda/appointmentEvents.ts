/**
 * «Alterações deste horário» (folha do horário): o único caminho de um registo de
 * `appointment_events` até ao texto da tela.
 *
 * Classe corrigida (staging, 18/12/2026): os três campos do registo chegavam crus à tela
 * («confirmed», «contact:web», o id de quem fez, o código do motivo). Aqui cada campo tem
 * um destino legível ou não aparece:
 * - operação: tabela fechada sobre o tipo (`EVENT_TITLE` não compila sem uma das três);
 * - autor: o cliente na página, o sinal pago, o sistema, ou a pessoa da equipe pelo
 *   nome (`useStaffLabel`, nunca o id);
 * - motivo: o código passa por `changeReasonLabel` (um código desconhecido não aparece);
 *   texto escrito pelo servidor («Remanejado ao desativar Sala 2») passa como está.
 * `appointmentEvents.test.ts` prova a classe sobre todos os valores conhecidos.
 */
import type { AppointmentDetailResponse } from '../../api'
import type { StaffLabel } from '../../team/TeamDirectory'
import { formatWhen } from '../../format/dates'
import { changeReasonLabel } from './format'

export type AppointmentEvent = AppointmentDetailResponse['events'][number]

const EVENT_TITLE: Record<AppointmentEvent['operation'], string> = {
  confirmed: 'Marcado',
  cancelled: 'Cancelado',
  rescheduled: 'Remarcado',
}

/** Autor que não é uma pessoa da equipe: o que se mostra no lugar do nome. */
const CLIENT_WEB_ACTOR = 'contact:web'
const PIX_ACTOR = 'system:pix_webhook'

function actorPhrase(actorId: string | null, staffLabel: StaffLabel): string | null {
  if (!actorId) return null
  if (actorId === CLIENT_WEB_ACTOR) return 'pelo cliente na página'
  if (actorId === PIX_ACTOR) return 'depois do pagamento do sinal'
  if (actorId.startsWith('system:')) return 'automaticamente'
  if (actorId.startsWith('contact:')) return 'pelo cliente'
  return `por ${staffLabel(actorId, null, 'alguém da equipe')}`
}

/** Um código (`contato_desistiu`) só aparece pelo nome; texto do servidor passa como está. */
export function eventReasonText(reason: string | null): string | null {
  const r = reason?.trim()
  if (!r) return null
  if (/^[a-z0-9_]+$/.test(r)) return changeReasonLabel(r)
  return r
}

export function appointmentEventLine(
  e: AppointmentEvent,
  staffLabel: StaffLabel,
  timeZone: string,
  now: number = Date.now(),
): { title: string; meta: string } {
  const actor = actorPhrase(e.actorId, staffLabel)
  const title = actor ? `${EVENT_TITLE[e.operation]} ${actor}` : EVENT_TITLE[e.operation]
  const reason = eventReasonText(e.reason)
  const when = formatWhen(e.occurredAt, timeZone, now)
  return { title, meta: reason ? `${reason} · ${when}` : when }
}
