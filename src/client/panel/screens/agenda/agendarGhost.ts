import type { ClockText } from '../../format/hour'
/**
 * DEC-320 (5) (Paulo, 14/12/2026): com o Agendar aberto ao lado da agenda (desktop, a partir
 * de 1024 px), o horário escolhido aparece na agenda como bloco tracejado na linha de quem
 * atende, antes de marcar. Nada é gravado: o bloco existe só no cliente, enquanto o painel
 * está aberto, e não se abre nem conta como marcação.
 */
import type { AgendaAppointmentItem, AvailabilitySlot } from '../../api'

export const AGENDAR_GHOST_ID = '__agendar-ghost'

/** O que o painel do Agendar diz à agenda sobre o horário escolhido. */
export type AgendarSelection = {
  slot: Pick<
    AvailabilitySlot,
    'startsAt' | 'endsAt' | 'professionalId' | 'professionalName' | 'roomResourceId' | 'roomResourceName'
  >
  serviceName: string
  contactLabel: string | null
}

/** Um livre tocado na agenda: preenche «Quando» no painel (o caminho inverso). */
export type AgendarPick = {
  date: string
  /** HH:MM no fuso da clínica. */
  time: ClockText
  professionalId?: string
  /** Muda a cada toque, para o mesmo livre tocado duas vezes voltar a contar. */
  nonce: number
}

export function isAgendarGhost(item: Pick<AgendaAppointmentItem, 'id'>): boolean {
  return item.id === AGENDAR_GHOST_ID
}

export function ghostItem(sel: AgendarSelection): AgendaAppointmentItem {
  return {
    id: AGENDAR_GHOST_ID,
    serviceId: '',
    serviceName: sel.serviceName,
    professionalId: sel.slot.professionalId,
    professionalName: sel.slot.professionalName,
    roomResourceId: sel.slot.roomResourceId,
    roomResourceName: sel.slot.roomResourceName,
    startsAt: sel.slot.startsAt,
    endsAt: sel.slot.endsAt,
    occupiesUntil: sel.slot.endsAt,
    status: 'confirmed',
    contactLabel: sel.contactLabel ? `${sel.contactLabel} (a marcar)` : 'A marcar',
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 0,
    changeReason: null,
    attendance: null,
    presence: null,
  }
}
