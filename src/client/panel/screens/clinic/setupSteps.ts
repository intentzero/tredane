import type { ClinicConfigSnapshot } from '../../api'
import type { ClinicaSection } from '../../routes'
import { CLINIC_SCOPE_ID } from './clinicHours'

/**
 * Cada passo lê o facto que a própria pessoa preenche nesse passo.
 *
 * `weekly_availability` (servidor) diz que nenhuma profissional ativa tem expediente: é um facto
 * das profissionais. Ler só ele no passo «Horário» deixava o passo em «Falta» depois de guardar
 * o horário, até existir uma profissional. O horário da clínica fica pronto quando a clínica tem
 * faixas; sem elas, vale ainda o caso antigo em que cada profissional tem o seu horário.
 */
export function clinicHoursOk(snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>): boolean {
  const clinicHasWindows = (snap.weeklyWindows ?? []).some((w) => w.resourceId === CLINIC_SCOPE_ID)
  return clinicHasWindows || !snap.readiness.missing.includes('weekly_availability')
}

/** Profissionais: pelo menos uma ativa e alguém com expediente (o dela ou o da clínica). */
export function professionalsOk(readiness: ClinicConfigSnapshot['readiness']): boolean {
  return (
    readiness.counts.professionalsActive > 0 && !readiness.missing.includes('weekly_availability')
  )
}

export type SetupStepKey = 'horario' | 'salas' | 'profissionais' | 'servicos' | 'whatsapp'

export type SetupStep = {
  key: SetupStepKey
  label: string
  ok: boolean
  why: string
  cta: string
  section: ClinicaSection
  entityId?: string
}

/**
 * Passos da configuração da clínica, na ordem em que dependem uns dos outros:
 * o horário vale para as profissionais; as profissionais e as salas valem para
 * os serviços. Partilhado pela Clínica (M-88) e pelo Início (M-100, DEC-240).
 */
export function clinicSetupSteps(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
): SetupStep[] {
  const { readiness } = snap
  return [
    {
      key: 'horario',
      label: 'Horário da clínica',
      ok: clinicHoursOk(snap),
      why: 'Dias e horas de atendimento, feriados e fechamentos',
      cta: 'Definir horário',
      section: 'horarios',
    },
    {
      key: 'salas',
      label: 'Salas',
      ok: !readiness.missing.includes('room_or_equipment'),
      why: 'Só se algum serviço precisar; pode pular',
      cta: 'Cadastrar sala',
      section: 'sala',
      entityId: 'novo',
    },
    {
      key: 'profissionais',
      label: 'Profissionais',
      ok: professionalsOk(readiness),
      why: 'Cadastre cada profissional e os dias em que trabalha',
      cta: 'Adicionar profissional',
      section: 'profissional',
      entityId: 'novo',
    },
    {
      key: 'servicos',
      label: 'Serviços',
      ok: readiness.counts.servicesActive > 0,
      why: 'Depois das profissionais: escolhe quem faz e onde',
      cta: 'Adicionar serviço',
      section: 'servico',
      entityId: 'novo',
    },
    {
      key: 'whatsapp',
      label: 'WhatsApp',
      ok: !readiness.missing.includes('whatsapp'),
      why: 'Não depende dos outros; pode conectar já',
      cta: 'Conectar WhatsApp',
      section: 'whatsapp',
    },
  ]
}
