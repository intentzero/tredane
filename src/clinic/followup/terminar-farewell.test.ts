import { afterEach, describe, expect, it } from 'vitest'
import {
  dayPartGreeting,
  isTerminarFarewellBody,
  pickTerminarFarewell,
  setTerminarFarewellIndexForTests,
  terminarFarewellCandidates,
  terminarFarewellWithGreeting,
} from './terminar-farewell'

const TZ = 'America/Sao_Paulo'

afterEach(() => {
  setTerminarFarewellIndexForTests(null)
})

describe('terminar-farewell', () => {
  it('dayPartGreeting: manhã / tarde / noite no fuso da clínica', () => {
    // 2026-11-13 10:00 BRT = 13:00 UTC
    expect(dayPartGreeting(TZ, Date.UTC(2026, 10, 13, 13))).toBe('Bom dia')
    // 14:00 BRT = 17:00 UTC
    expect(dayPartGreeting(TZ, Date.UTC(2026, 10, 13, 17))).toBe('Boa tarde')
    // 19:00 BRT = 22:00 UTC
    expect(dayPartGreeting(TZ, Date.UTC(2026, 10, 13, 22))).toBe('Boa noite')
    // 00:30 BRT = 03:30 UTC → ainda noite
    expect(dayPartGreeting(TZ, Date.UTC(2026, 10, 13, 3, 30))).toBe('Boa noite')
  })

  it('pickTerminarFarewell respeita RNG injectável e índice de teste', () => {
    const nowMs = Date.UTC(2026, 10, 13, 17) // Boa tarde
    const candidates = terminarFarewellCandidates(TZ, nowMs, true)
    expect(candidates[2]).toBe(terminarFarewellWithGreeting('Boa tarde'))

    expect(
      pickTerminarFarewell({
        timezone: TZ,
        nowMs,
        random: () => 0,
        hasUpcomingVisit: true,
      }),
    ).toBe(candidates[0])
    expect(
      pickTerminarFarewell({
        timezone: TZ,
        nowMs,
        random: () => 0.34,
        hasUpcomingVisit: true,
      }),
    ).toBe(candidates[1])
    expect(
      pickTerminarFarewell({
        timezone: TZ,
        nowMs,
        random: () => 0.99,
        hasUpcomingVisit: true,
      }),
    ).toBe(candidates[2])

    setTerminarFarewellIndexForTests(2)
    expect(
      pickTerminarFarewell({
        timezone: TZ,
        nowMs,
        random: () => 0,
        hasUpcomingVisit: true,
      }),
    ).toBe(candidates[2])
  })

  it('isTerminarFarewellBody reconhece as três frases do instante', () => {
    const nowMs = Date.UTC(2026, 10, 13, 13) // Bom dia
    for (const body of terminarFarewellCandidates(TZ, nowMs)) {
      expect(isTerminarFarewellBody(body, TZ, nowMs)).toBe(true)
    }
    expect(isTerminarFarewellBody('Sem problema. Quando quiser, é só chamar.', TZ, nowMs)).toBe(
      false,
    )
  })
})

describe('pickTerminarFarewell avoid (DEC-254, INV-08)', () => {
  it('nunca devolve a frase enviada por último, para qualquer sorteio', () => {
    const nowMs = Date.UTC(2026, 11, 9, 15)
    for (const hasUpcomingVisit of [true, false]) {
      const all = terminarFarewellCandidates('America/Sao_Paulo', nowMs, hasUpcomingVisit)
      for (const avoid of all) {
        for (const r of [0, 0.34, 0.5, 0.67, 0.999]) {
          const got = pickTerminarFarewell({
            timezone: 'America/Sao_Paulo',
            nowMs,
            random: () => r,
            avoid,
            hasUpcomingVisit,
          })
          expect(got).not.toBe(avoid)
          expect(all).toContain(got)
        }
      }
    }
  })
})

describe('adeus sem visita marcada (DEC-254)', () => {
  // Classe: frase que supõe uma visita futura. Matriz: todas as horas do dia × todos os sorteios.
  const VISIT_RE = /visita|at[eé]\s+l[aá]\b/i
  const hours = Array.from({ length: 24 }, (_, h) => Date.UTC(2026, 11, 9, h))
  const draws = [0, 0.2, 0.34, 0.5, 0.67, 0.8, 0.999]

  it('sem marcação futura, nenhuma frase possível fala da visita', () => {
    for (const nowMs of hours) {
      for (const c of terminarFarewellCandidates(TZ, nowMs, false)) expect(c).not.toMatch(VISIT_RE)
      for (const r of draws) {
        expect(
          pickTerminarFarewell({
            timezone: TZ,
            nowMs,
            random: () => r,
            hasUpcomingVisit: false,
          }),
        ).not.toMatch(VISIT_RE)
      }
    }
  })

  it('com marcação futura, mantém as três frases Confirmadas (13/11/2026)', () => {
    const nowMs = Date.UTC(2026, 11, 9, 13)
    expect(terminarFarewellCandidates(TZ, nowMs, true)).toContain(
      terminarFarewellWithGreeting('Bom dia'),
    )
  })

  it('isTerminarFarewellBody reconhece as frases dos dois conjuntos', () => {
    for (const nowMs of hours) {
      for (const v of [true, false]) {
        for (const c of terminarFarewellCandidates(TZ, nowMs, v))
          expect(isTerminarFarewellBody(c, TZ, nowMs)).toBe(true)
      }
    }
  })
})
