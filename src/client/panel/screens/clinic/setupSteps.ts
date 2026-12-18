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
  /** DEC-367: o que o passo pede, numa linha, para o caminho no Início. */
  hint: string
  key: SetupStepKey
  label: string
  ok: boolean
  why: string
  cta: string
  section: ClinicaSection
  entityId?: string
}

/** Ordem dos passos, também para os que não estão na lista (salas sem falta). */
const STEP_ORDER: SetupStepKey[] = ['horario', 'salas', 'profissionais', 'servicos', 'whatsapp']

/**
 * Passos da configuração da clínica, na ordem em que dependem uns dos outros:
 * o horário vale para as profissionais; as profissionais e as salas valem para
 * os serviços. Partilhado pela Clínica (M-88), pelo Início (M-100, DEC-240) e pelo fecho.
 *
 * DEC-367: «Salas» só entra quando algum serviço pede sala e falta uma ativa. Contada como
 * pronta sem nada feito, dava «1 de 5» a uma clínica vazia; a contagem começa em 0 de 4.
 */
export function clinicSetupSteps(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
): SetupStep[] {
  return allClinicSetupSteps(snap).filter((s) => s.key !== 'salas' || !s.ok)
}

function allClinicSetupSteps(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
): SetupStep[] {
  const { readiness } = snap
  return [
    {
      key: 'horario',
      hint: 'Dias e horas da semana',
      label: 'Horário da clínica',
      ok: clinicHoursOk(snap),
      why: 'Dias e horas de atendimento, feriados e fechamentos',
      cta: 'Definir horário',
      section: 'horarios',
    },
    {
      key: 'salas',
      hint: 'Algum serviço precisa de sala',
      label: 'Salas',
      ok: !readiness.missing.includes('room_or_equipment'),
      why: 'Só se algum serviço precisar; pode pular',
      cta: 'Cadastrar sala',
      section: 'sala',
      entityId: 'novo',
    },
    {
      key: 'profissionais',
      hint: 'Você e quem mais faz os serviços',
      label: 'Profissionais',
      ok: professionalsOk(readiness),
      why: 'Cadastre cada profissional e os dias em que trabalha',
      cta: 'Adicionar profissional',
      section: 'profissional',
      entityId: 'novo',
    },
    {
      key: 'servicos',
      hint: 'Nome, duração e preço',
      label: 'Serviços',
      ok: readiness.counts.servicesActive > 0,
      why: 'Depois das profissionais: escolhe quem faz e onde',
      cta: 'Adicionar serviço',
      section: 'servico',
      entityId: 'novo',
    },
    {
      key: 'whatsapp',
      hint: 'Pode conectar a qualquer momento',
      label: 'WhatsApp',
      ok: !readiness.missing.includes('whatsapp'),
      why: 'Não depende dos outros; pode conectar já',
      cta: 'Conectar WhatsApp',
      section: 'whatsapp',
    },
  ]
}

/**
 * O passo por fazer que vem depois de `after`, contando `after` como feito: é para onde leva
 * «Salvar e continuar». `undefined` quando já não falta nada depois dele.
 */
export function nextSetupStep(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
  after: SetupStepKey,
): SetupStep | undefined {
  const from = STEP_ORDER.indexOf(after)
  return clinicSetupSteps(snap).find((s) => STEP_ORDER.indexOf(s.key) > from && !s.ok)
}

/**
 * Como fica a prontidão logo depois de guardar o primeiro horário da clínica, para dizer
 * «A seguir: …» antes de guardar. Segue a regra do servidor (`computeConfigReadiness`): uma
 * profissional ativa que segue o horário da clínica passa a ter expediente. Só serve o rótulo:
 * para onde se vai depois de guardar decide-o o snapshot que o servidor devolve.
 */
export function afterClinicHoursSaved(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows' | 'resources'>,
): Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'> {
  const followsClinic = snap.resources.some(
    (r) => r.kind === 'professional' && r.active && r.hoursMode === 'clinic',
  )
  const marker = { resourceId: CLINIC_SCOPE_ID } as NonNullable<ClinicConfigSnapshot['weeklyWindows']>[number]
  return {
    weeklyWindows: [...(snap.weeklyWindows ?? []), marker],
    readiness: {
      ...snap.readiness,
      missing: followsClinic
        ? snap.readiness.missing.filter((m) => m !== 'weekly_availability')
        : snap.readiness.missing,
    },
  }
}

/**
 * Como fica a prontidão logo depois de guardar uma profissional ativa que segue o horário da
 * clínica, para dizer «A seguir: …» antes de guardar. Pela regra do servidor, ela tem expediente
 * se a clínica tiver horário. Como em `afterClinicHoursSaved`, só serve o rótulo.
 */
export function afterProfessionalSaved(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
): Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'> {
  const clinicHasWindows = (snap.weeklyWindows ?? []).some((w) => w.resourceId === CLINIC_SCOPE_ID)
  return {
    weeklyWindows: snap.weeklyWindows,
    readiness: {
      ...snap.readiness,
      counts: {
        ...snap.readiness.counts,
        professionalsActive: snap.readiness.counts.professionalsActive + 1,
      },
      missing: snap.readiness.missing.filter(
        (m) => m !== 'professional' && !(clinicHasWindows && m === 'weekly_availability'),
      ),
    },
  }
}

/**
 * Como fica a prontidão logo depois de guardar o primeiro serviço com o padrão do passo rápido
 * (todas as profissionais ativas; sem sala, ou as salas que a responsável escolheu, DEC-364 (ii)),
 * para dizer «A seguir: …» antes de guardar. O passo não guarda sem saber onde acontece, por isso
 * nunca deixa sala em falta. Como em `afterClinicHoursSaved`, só
 * serve o rótulo.
 */
export function afterServiceSaved(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
): Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'> {
  return {
    weeklyWindows: snap.weeklyWindows,
    readiness: {
      ...snap.readiness,
      counts: { ...snap.readiness.counts, servicesActive: snap.readiness.counts.servicesActive + 1 },
      missing: snap.readiness.missing.filter((m) => m !== 'service'),
    },
  }
}

/** Todos os passos da configuração prontos. */
export function allSetupDone(snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>): boolean {
  return clinicSetupSteps(snap).every((s) => s.ok)
}

/**
 * O que diz «A seguir: …» depois de guardar o passo `after`, a partir da prontidão prevista: o
 * passo que falta a seguir ou, sem nenhum por fazer, o fecho «Clínica pronta» (DEC-366). Uma
 * clínica que já estava toda pronta antes (`current`) não volta ao fecho: sem rótulo, só guarda.
 */
export function setupNextLabel(
  predicted: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
  after: SetupStepKey,
  current: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
): string | undefined {
  if (allSetupDone(current)) return undefined
  return nextSetupStep(predicted, after)?.label ?? (allSetupDone(predicted) ? 'Clínica pronta' : undefined)
}

/**
 * Para onde leva «Salvar e continuar» com o snapshot que o servidor devolveu: o passo que falta a
 * seguir, o fecho quando já está tudo pronto (DEC-366), ou nada quando ainda falta um passo
 * anterior (quem chama decide).
 */
export function setupTarget(
  snap: Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows'>,
  after: SetupStepKey,
): { section: ClinicaSection; entityId?: string } | undefined {
  const step = nextSetupStep(snap, after)
  if (step) return { section: step.section, entityId: step.entityId }
  return allSetupDone(snap) ? { section: 'pronta' } : undefined
}
