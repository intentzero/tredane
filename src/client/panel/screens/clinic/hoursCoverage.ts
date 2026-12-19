import type { ClinicConfigSnapshot } from '../../api'
import { CLINIC_SCOPE_ID, windowsOf } from './clinicHours'

/**
 * Quem pode receber marcações, dito a partir do horário da clínica e do das profissionais (DEC-163).
 *
 * Há dois factos diferentes que as telas confundiam: «a clínica tem uma semana própria» e «alguém
 * pode ser marcado». Sem semana da clínica, quem tem horário próprio continua a receber marcações;
 * só quem segue a clínica (ou tem horário próprio vazio) fica sem horários. Toda frase sobre
 * «agendar», «aberta» ou «sem horário» nas telas da Clínica sai daqui.
 *
 * `bookable` é a regra do servidor (`readiness.missing` sem `weekly_availability`), não uma cópia.
 */
export type HoursCoverage = {
  /** A clínica tem pelo menos uma janela na semana. */
  clinicHasWeek: boolean
  /** Alguém pode receber marcações: a mesma regra do «Pronta para atender». */
  bookable: boolean
  /** Profissionais ativas sem nenhum horário: seguem a clínica vazia ou têm o próprio vazio. */
  blocked: string[]
}

export function hoursCoverage(snap: ClinicConfigSnapshot): HoursCoverage {
  const clinicHasWeek = windowsOf(snap, CLINIC_SCOPE_ID).length > 0
  const blocked = (snap.resources ?? [])
    .filter((r) => r.kind === 'professional' && r.active)
    .filter((r) => (r.hoursMode === 'clinic' ? !clinicHasWeek : windowsOf(snap, r.id).length === 0))
    .map((r) => r.name)
  return {
    clinicHasWeek,
    bookable: !snap.readiness.missing.includes('weekly_availability'),
    blocked,
  }
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

/**
 * A frase do estado quando a clínica não tem semana própria. `null` quando tem: aí vale
 * «Aberta agora» ou «Fechada agora». O tom diz se há algo a resolver.
 */
/**
 * `nobody`: ninguém pode ser marcado (o aviso geral, que no passo da preparação fica só no
 * Início, DEC-385); `blocked`: há nomes sem marcações; `own`: cada uma no seu horário.
 */
export type CoverageNote = { text: string; tone: 'warn' | 'info'; kind: 'nobody' | 'blocked' | 'own' }

export function coverageNote(c: HoursCoverage): CoverageNote | null {
  if (c.clinicHasWeek) return null
  if (!c.bookable) return { text: 'Ainda sem horário: ninguém consegue agendar', tone: 'warn', kind: 'nobody' }
  if (c.blocked.length > 0) {
    return { text: `Sem horário da clínica: ninguém marca com ${joinNames(c.blocked)}`, tone: 'warn', kind: 'blocked' }
  }
  return { text: 'Sem horário da clínica: cada profissional atende no seu horário', tone: 'info', kind: 'own' }
}
