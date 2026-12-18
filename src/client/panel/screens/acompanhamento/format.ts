import { contactDisplayLabel } from '../../../../clinic/inbox/contact-label'
import type { OpportunityStage } from '../../api'
import { getClinicTimezone } from '../../clinicTimezone'
import { isUpcoming } from '../../upcoming'

export const STAGE_ORDER: OpportunityStage[] = [
  'novo_contato',
  'em_atendimento',
  'agendado',
  'concluido',
  'perdido',
]

export const STAGE_LABELS: Record<OpportunityStage, string> = {
  novo_contato: 'Novo contato',
  em_atendimento: 'Em atendimento',
  horario_proposto: 'Em atendimento',
  agendado: 'Agendado',
  concluido: 'Concluído',
  perdido: 'Perdido',
}

/** Abas curtas no mobile (M-05). */
export const STAGE_TAB_LABELS: Record<OpportunityStage, string> = {
  novo_contato: 'Novo',
  em_atendimento: 'Em atendimento',
  horario_proposto: 'Em atendimento',
  agendado: 'Agendado',
  concluido: 'Concluído',
  perdido: 'Perdido',
}

export function contactLabel(displayName: string | null, waId: string): string {
  return contactDisplayLabel(displayName, waId, 'Contato')
}

export function relativeTime(ms: number | null): string {
  if (ms == null) return '—'
  const delta = Date.now() - ms
  if (delta < 60_000) return 'agora'
  if (delta < 3_600_000) return `há ${Math.floor(delta / 60_000)} min`
  if (delta < 86_400_000) return `há ${Math.floor(delta / 3_600_000)} h`
  if (delta < 2 * 86_400_000) return 'ontem'
  return new Date(ms).toLocaleDateString('pt-BR', {
    timeZone: getClinicTimezone(),
    day: '2-digit',
    month: 'short',
  })
}

/**
 * Falta no compromisso ligado. O servidor decide (`missed`, de `clinic/scheduling/outcome.ts`);
 * o motivo do cancelamento só vale para respostas antigas, sem esse campo.
 */
export function linkedMissed(
  apt: { missed?: boolean; changeReason?: string | null } | null | undefined,
): boolean {
  if (!apt) return false
  return apt.missed ?? apt.changeReason === 'nao_compareceu'
}

export function appointmentLine(
  startsAt: number | null | undefined,
  missing: boolean,
  missed = false,
): string {
  if (missed && startsAt != null) {
    const when = new Date(startsAt).toLocaleString('pt-BR', {
      timeZone: getClinicTimezone(),
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
    return `Não compareceu · ${when}`
  }
  if (missing || startsAt == null) return 'Sem horário marcado'
  return new Date(startsAt).toLocaleString('pt-BR', {
    timeZone: getClinicTimezone(),
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * O compromisso do detalhe do Acompanhar: «Próximo» só com um horário que ainda não começou
 * (o ligado ao ciclo ou o próximo confirmado do contato); o ligado que já passou é «Último».
 * Até 18/12/2026 o horário ligado aparecia como «Próximo compromisso» mesmo passado.
 */
export function appointmentFact(
  linked: { startsAt: number; missed?: boolean; changeReason?: string | null } | null | undefined,
  nextStartsAt: number | null | undefined,
  missing: boolean,
  nowMs: number,
  format: (ms: number) => string,
): { label: 'Próximo compromisso' | 'Último compromisso'; value: string } {
  const missed = linkedMissed(linked)
  if (linked && !missed && isUpcoming(linked.startsAt, nowMs)) {
    return { label: 'Próximo compromisso', value: format(linked.startsAt) }
  }
  if (isUpcoming(nextStartsAt, nowMs)) {
    return { label: 'Próximo compromisso', value: format(nextStartsAt) }
  }
  if (linked && !missing) {
    return {
      label: 'Último compromisso',
      value: missed ? `Não compareceu · ${format(linked.startsAt)}` : format(linked.startsAt),
    }
  }
  return { label: 'Próximo compromisso', value: 'Sem horário marcado' }
}
