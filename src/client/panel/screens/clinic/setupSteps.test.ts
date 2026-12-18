import { describe, expect, it } from 'vitest'
import type { ClinicConfigSnapshot } from '../../api'
import { CLINIC_SCOPE_ID } from './clinicHours'
import { clinicSetupSteps, nextSetupStep, setupNextLabel, setupTarget, type SetupStepKey } from './setupSteps'

type Readiness = ClinicConfigSnapshot['readiness']
type Window = NonNullable<ClinicConfigSnapshot['weeklyWindows']>[number]

const win = (resourceId: string): Window =>
  ({ resourceId, dayOfWeek: 1, startMinute: 480, endMinute: 1080 }) as Window

/**
 * Espelha `computeConfigReadiness`: `weekly_availability` falta enquanto nenhuma profissional
 * ativa tem expediente (o dela, ou o da clínica em modo «clinic»).
 */
function snapFor(c: { clinicHours: boolean; pro: 'none' | 'clinic' | 'own-with' | 'own-without' }) {
  const windows: Window[] = []
  if (c.clinicHours) windows.push(win(CLINIC_SCOPE_ID))
  if (c.pro === 'own-with') windows.push(win('pro_1'))
  const proHasHours = c.pro === 'own-with' || (c.pro === 'clinic' && c.clinicHours)
  const missing: Readiness['missing'] = ['service', 'whatsapp']
  if (c.pro === 'none') missing.push('professional')
  if (!proHasHours) missing.push('weekly_availability')
  const readiness = {
    agendaConfigured: false,
    readyToServe: false,
    schedulingAllowed: false,
    missing,
    timezone: 'America/Sao_Paulo',
    counts: {
      servicesActive: 0,
      professionalsActive: c.pro === 'none' ? 0 : 1,
      roomsActive: 0,
      resourcesWithWeekly: 0,
    },
  } as Readiness
  return { readiness, weeklyWindows: windows }
}

const state = (snap: ReturnType<typeof snapFor>) => {
  const steps = clinicSetupSteps(snap)
  const of = (k: string) => steps.find((s) => s.key === k)!.ok
  return { horario: of('horario'), profissionais: of('profissionais') }
}

describe('passos da configuração: cada passo lê o que se preenche nele', () => {
  const cases = [
    // [horário da clínica, profissional] → [horário pronto, profissionais pronto]
    [{ clinicHours: false, pro: 'none' }, { horario: false, profissionais: false }],
    // O defeito: guardar o horário com zero profissionais deixava «Horário» em «Falta».
    [{ clinicHours: true, pro: 'none' }, { horario: true, profissionais: false }],
    [{ clinicHours: true, pro: 'clinic' }, { horario: true, profissionais: true }],
    // Sem horário próprio nem da clínica: falta o horário; a profissional existe mas não atende.
    [{ clinicHours: false, pro: 'clinic' }, { horario: false, profissionais: false }],
    // Profissional com horário próprio e sem faixas dela: o passo que falta é o dela.
    [{ clinicHours: true, pro: 'own-without' }, { horario: true, profissionais: false }],
    [{ clinicHours: false, pro: 'own-without' }, { horario: false, profissionais: false }],
    // Caso antigo: só horários próprios, sem horário da clínica.
    [{ clinicHours: false, pro: 'own-with' }, { horario: true, profissionais: true }],
    [{ clinicHours: true, pro: 'own-with' }, { horario: true, profissionais: true }],
  ] as const

  it.each(cases)('%o → %o', (input, expected) => {
    expect(state(snapFor(input))).toEqual(expected)
  })

  it('o primeiro passo por fazer nunca é um passo já preenchido', () => {
    for (const [input] of cases) {
      const steps = clinicSetupSteps(snapFor(input))
      const next = steps.find((s) => !s.ok)
      if (input.clinicHours) expect(next?.key).not.toBe('horario')
    }
  })
})

describe('próximo passo depois do horário', () => {
  it('numa clínica vazia, o horário leva às profissionais (salas só se algum serviço pedir)', () => {
    expect(nextSetupStep(snapFor({ clinicHours: false, pro: 'none' }), 'horario')?.key).toBe('profissionais')
  })

  it('sem nada a faltar depois, não há próximo passo', () => {
    const s = snapFor({ clinicHours: true, pro: 'clinic' })
    s.readiness.missing = []
    s.readiness.counts.servicesActive = 1
    expect(nextSetupStep(s, 'horario')).toBeUndefined()
  })
})

describe('fecho da configuração (DEC-366)', () => {
  const KEYS: SetupStepKey[] = ['horario', 'salas', 'profissionais', 'servicos', 'whatsapp']
  const done = () => {
    const s = snapFor({ clinicHours: true, pro: 'clinic' })
    s.readiness.missing = []
    s.readiness.counts.servicesActive = 1
    return s
  }

  const notDone = () => snapFor({ clinicHours: false, pro: 'none' })

  it('uma clínica que já estava toda pronta não volta ao fecho', () => {
    for (const k of KEYS) expect(setupNextLabel(done(), k, done())).toBeUndefined()
  })

  it('com tudo pronto, qualquer passo leva ao fecho «Clínica pronta»', () => {
    for (const k of KEYS) {
      expect(setupNextLabel(done(), k, notDone())).toBe('Clínica pronta')
      expect(setupTarget(done(), k)).toEqual({ section: 'pronta' })
    }
  })

  it('com um passo depois por fazer, leva a esse passo e não ao fecho', () => {
    const s = done()
    s.readiness.missing = ['whatsapp']
    for (const k of KEYS.filter((k) => k !== 'whatsapp')) {
      expect(setupNextLabel(s, k, notDone())).toBe('WhatsApp')
      expect(setupTarget(s, k)).toEqual({ section: 'whatsapp', entityId: undefined })
    }
  })

  it('com só um passo anterior por fazer, não há destino: quem chama decide', () => {
    const s = done()
    s.weeklyWindows = []
    s.readiness.missing = ['weekly_availability']
    // Sem horário, as profissionais também ficam sem expediente: só depois delas não há destino.
    for (const k of ['servicos', 'whatsapp'] as SetupStepKey[]) {
      expect(setupTarget(s, k)).toBeUndefined()
      expect(setupNextLabel(s, k, notDone())).toBeUndefined()
    }
  })
})
