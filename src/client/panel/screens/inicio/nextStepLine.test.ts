// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { nextStepLine, type NextStepInput } from './nextStepLine'

const tz = 'America/Sao_Paulo'
// Sexta, 18/12/2026, 10:00 em São Paulo (13:00 UTC).
const now = Date.UTC(2026, 11, 18, 13, 0)
const at = (h: number, m = 0) => Date.UTC(2026, 11, 18, h + 3, m)
const base: NextStepInput = { setupIncomplete: false, queueTotal: 0, appointments: [], now, timeZone: tz }

describe('a frase do Início (DEC-382)', () => {
  it('sem os dados, não diz nada', () => {
    expect(nextStepLine({ ...base, queueTotal: null })).toBeNull()
    expect(nextStepLine({ ...base, appointments: null })).toBeNull()
  })

  it('com a clínica por preparar não há frase: o cartão de preparação já o diz', () => {
    expect(nextStepLine({ ...base, setupIncomplete: true, queueTotal: 3 })).toBeNull()
  })

  it('quem espera vem antes da agenda, no singular e no plural', () => {
    const appointments = [{ startsAt: at(11), endsAt: at(12) }]
    expect(nextStepLine({ ...base, queueTotal: 1, appointments })?.text).toBe('1 pessoa precisa de você agora.')
    expect(nextStepLine({ ...base, queueTotal: 4, appointments })?.text).toBe('4 pessoas precisam de você agora.')
  })

  it('o horário em curso vem antes do próximo', () => {
    const appointments = [
      { startsAt: at(14), endsAt: at(15) },
      { startsAt: at(9, 30), endsAt: at(10, 30) },
    ]
    expect(nextStepLine({ ...base, appointments })?.text).toBe('Atendimento em curso até 10:30.')
  })

  it('o próximo é o mais cedo dos que faltam, venha a lista em que ordem vier', () => {
    const appointments = [
      { startsAt: at(16), endsAt: at(17) },
      { startsAt: at(8), endsAt: at(9) },
      { startsAt: at(14), endsAt: at(15) },
    ]
    expect(nextStepLine({ ...base, appointments })?.text).toBe('Ninguém espera por você. Próximo horário às 14:00.')
  })

  it('sem nada pela frente, diz se o dia já passou ou se não havia horários', () => {
    expect(nextStepLine({ ...base, appointments: [{ startsAt: at(8), endsAt: at(9) }] })?.text).toBe('Ninguém espera por você e os horários de hoje já passaram.')
    expect(nextStepLine(base)?.text).toBe('Ninguém espera por você e não há horários hoje.')
  })

  // Propriedade: com os dados todos e a clínica pronta, há sempre uma só frase, e ela acaba em ponto.
  it('para qualquer combinação, uma frase que acaba em ponto', () => {
    for (const setupIncomplete of [false, null]) {
      for (const queueTotal of [0, 1, 2, 30]) {
        for (const appointments of [[], [{ startsAt: at(9), endsAt: at(11) }], [{ startsAt: at(15), endsAt: at(16) }]]) {
          const line = nextStepLine({ ...base, setupIncomplete, queueTotal, appointments })
          expect(line?.text).toMatch(/\.$/)
        }
      }
    }
  })

  it('a frase leva ao primeiro item: a fila, a Agenda, ou nada quando não há nada pela frente', () => {
    const soon = [{ startsAt: at(14), endsAt: at(15) }]
    const running = [{ startsAt: at(9, 30), endsAt: at(10, 30) }]
    expect(nextStepLine({ ...base, queueTotal: 2, appointments: soon })?.target).toBe('fila')
    expect(nextStepLine({ ...base, appointments: running })?.target).toBe('agenda')
    expect(nextStepLine({ ...base, appointments: soon })?.target).toBe('agenda')
    expect(nextStepLine(base)?.target).toBeNull()
  })
})
