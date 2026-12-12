/**
 * ADR-0020 §5.20 (laboratório de 12/12/2026): a resposta escrita pelo código a partir dos factos
 * citados pelo redator saía com o rótulo interno do facto («Cancelamento: Para reservar…»). Classe:
 * o rótulo que o modelo lê para escolher o facto chega à cliente. Prova sobre todos os subconjuntos
 * das chaves que o código sabe escrever: nenhum parágrafo começa por um desses rótulos, e o texto da
 * clínica sai inteiro.
 */
import { describe, expect, it } from 'vitest'
import { buildExceptionFacts, type AiContextPayload } from '../../ai'
import { createControllableClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import { clinicFactsPlan, WRITABLE_CLINIC_FACTS } from './fact-reply'
import { POLICY_JOIN_PHRASE } from './policy-join'

const TENANT = 'clinic-demo-a'
const RESCHEDULE = 'Até 24 h antes, sem custo.'
const CANCEL = 'Para reservar, pague o sinal de R$ 50,00 por Pix em até 30 min.'

function context(signalEnabled: boolean): AiContextPayload {
  return {
    clinic: {
      name: 'Clínica Exemplo',
      googleBusinessUrl: null,
      timezone: 'America/Sao_Paulo',
      nowLabel: 'quinta, 19/11/2026 09:00',
      today: '2026-11-19',
      openingHours: ['Segunda: 09:00–18:00'],
      reschedulePolicy: RESCHEDULE,
      cancellationPolicy: signalEnabled ? CANCEL : null,
      signalEnabled,
    },
  } as unknown as AiContextPayload
}

/** Rótulos das linhas de facto como o modelo as lê («Cancelamento», «Remarcação», «Sinal»…). */
function factLabels(ctx: AiContextPayload): string[] {
  return buildExceptionFacts(ctx).map((f) => f.line.slice(0, f.line.indexOf(':')).trim())
}

function subsets<T>(items: readonly T[]): T[][] {
  return Array.from({ length: 2 ** items.length }, (_, mask) => items.filter((_, i) => mask & (1 << i)))
}

describe('factos escritos pelo código, sem rótulo interno (ADR-0020 §5.20)', () => {
  for (const signalEnabled of [true, false]) {
    it(`sinal ${signalEnabled ? 'ligado' : 'desligado'}: nenhum subconjunto de factos começa um parágrafo por um rótulo`, () => {
      const clock = createControllableClock(Date.UTC(2026, 10, 19, 12))
      const { db, close } = bootClinicDb({ clock })
      try {
        const ctx = context(signalEnabled)
        const labels = factLabels(ctx)
        expect(labels).toEqual(expect.arrayContaining(['Remarcação', 'Expediente']))
        let written = 0
        for (const keys of subsets(WRITABLE_CLINIC_FACTS)) {
          const plan = clinicFactsPlan(db, TENANT, clock, 'cnv_x', ctx, keys)
          if (!plan) continue
          written++
          for (const paragraph of plan.text.split(/\n+/)) {
            for (const label of labels) expect(paragraph.startsWith(`${label}:`), `${keys.join('+')}: «${paragraph}»`).toBe(false)
          }
          if (keys.includes('remarcacao')) expect(plan.text).toContain(RESCHEDULE)
          if (keys.includes('cancelamento')) expect(plan.text).toContain(CANCEL)
        }
        expect(written).toBeGreaterThan(8)
      } finally {
        close()
      }
    })
  }

  it('remarcação e cancelamento juntos: a mesma junção da resposta de `politica`', () => {
    const clock = createControllableClock(Date.UTC(2026, 10, 19, 12))
    const { db, close } = bootClinicDb({ clock })
    try {
      const plan = clinicFactsPlan(db, TENANT, clock, 'cnv_x', context(true), ['remarcacao', 'cancelamento'])
      expect(plan?.text).toBe(`${CANCEL}\n\n${POLICY_JOIN_PHRASE}\n${RESCHEDULE}`)
    } finally {
      close()
    }
  })
})
