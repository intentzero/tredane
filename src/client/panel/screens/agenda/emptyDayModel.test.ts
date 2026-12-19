import { describe, expect, it } from 'vitest'
import type { AgendaProfessionalAvailability } from '../../api'
import { emptyDayModel } from './emptyDayModel'

const DAY = '2026-12-21'
const at = (h: number, m = 0) => Date.UTC(2026, 11, 21, h + 3, m)

function pro(id: string, windows: Array<[number, number]>, free: Array<[number, number]>, date = DAY): AgendaProfessionalAvailability {
  const open = windows.reduce((sum, [a, b]) => sum + (b - a) * 60, 0)
  return {
    professionalId: id,
    professionalName: id,
    days: [
      {
        date,
        openMinutes: open,
        busyMinutes: 0,
        windows: windows.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })),
        free: free.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })),
        blocks: [],
      },
    ],
  }
}

describe('emptyDayModel (DEC-379)', () => {
  it('sem dados de expediente fica só a frase', () => {
    expect(emptyDayModel(undefined, DAY, DAY, at(10))).toEqual({ state: 'unknown' })
    expect(emptyDayModel([pro('ana', [[9, 18]], [[9, 18]], '2026-12-22')], DAY, DAY, at(10))).toEqual({ state: 'unknown' })
  })

  it('dia que já passou não fala de livres', () => {
    expect(emptyDayModel([pro('ana', [[9, 18]], [])], DAY, '2026-12-22', at(34))).toEqual({ state: 'past' })
  })

  it('ninguém com expediente: fechado, também pelo filtro de profissionais', () => {
    const availability = [pro('ana', [[9, 18]], [[9, 18]]), pro('carla', [], [])]
    expect(emptyDayModel([pro('carla', [], [])], DAY, DAY, at(10))).toEqual({ state: 'closed' })
    expect(emptyDayModel(availability, DAY, DAY, at(10), ['carla'])).toEqual({ state: 'closed' })
  })

  it('hoje: o livre conta de agora, o que passou fica cinza e «agora» entra na régua', () => {
    const m = emptyDayModel(
      [pro('ana', [[9, 18]], [[9, 18]]), pro('bia', [[13, 19]], [[13, 19]]), pro('carla', [], [])],
      DAY,
      DAY,
      at(10),
    )
    if (m.state !== 'open') throw new Error(m.state)
    expect(m.freeMs).toBe(14 * 3_600_000)
    expect(m.closesAt).toBe(at(19))
    expect(m.nowAt).toBeCloseTo(0.1)
    const [ana, bia, carla] = m.rows
    expect(ana!.segments).toEqual([
      { from: 0, to: expect.closeTo(0.1), kind: 'past' },
      { from: expect.closeTo(0.1), to: expect.closeTo(0.9), kind: 'free' },
    ])
    expect(bia!.segments).toEqual([{ from: expect.closeTo(0.4), to: 1, kind: 'free' }])
    expect(carla).toMatchObject({ opensAt: null, closesAt: null, freeMs: 0, segments: [] })
  })

  it('outro dia: sem «agora» e o livre inteiro; depois do fecho de hoje não sobra livre', () => {
    const availability = [pro('ana', [[9, 12], [14, 18]], [[9, 12], [14, 18]])]
    const tomorrow = emptyDayModel(availability, DAY, '2026-12-20', at(-14))
    expect(tomorrow).toMatchObject({ state: 'open', freeMs: 7 * 3_600_000, nowAt: null })
    const late = emptyDayModel(availability, DAY, DAY, at(20))
    expect(late).toMatchObject({ state: 'open', freeMs: 0, nowAt: null })
  })
})
