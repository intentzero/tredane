import type { ClinicConfigSnapshot } from '../../api'
import type { ClinicaSection } from '../../routes'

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
 * os serviços. Partilhado pela Clínica (M-88) e pelo Início (M-100, DEC-239).
 */
export function clinicSetupSteps(readiness: ClinicConfigSnapshot['readiness']): SetupStep[] {
  return [
    {
      key: 'horario',
      label: 'Horário da clínica',
      ok: !readiness.missing.includes('weekly_availability'),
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
      ok: readiness.counts.professionalsActive > 0,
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
