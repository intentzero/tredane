import { describe, expect, it } from 'vitest'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { buildLane } from './lanes'

const TZ = 'America/Sao_Paulo'
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)
const RANGE = { startHour: 8, endHour: 19 }

const apt = (h: number, dur = 60, status: 'confirmed' | 'cancelled' = 'confirmed') =>
  ({ id: `a${h}`, professionalId: 'p', startsAt: at(h), endsAt: at(h, dur), status }) as unknown as AgendaAppointmentItem

function avail(free: Array<[number, number]>, openMinutes = 660, blocks: Array<[number, number]> = []) {
  return [
    {
      professionalId: 'p',
      professionalName: 'Gi',
      days: [
        {
          date: '2026-10-28',
          openMinutes,
          busyMinutes: 0,
          windows: [],
          free: free.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })),
          blocks: blocks.map(([a, b], i) => ({ id: `b${i}`, reason: 'x', scope: 'professional' as const, startsAt: at(a), endsAt: at(b) })),
        },
      ],
    },
  ] satisfies AgendaProfessionalAvailability[]
}

describe('buildLane (DEC-235)', () => {
  it('põe compromissos e bloqueios na barra, em % da faixa de horas', () => {
    const lane = buildLane('p', [apt(9), apt(13, 30)], avail([], 660, [[17, 18]]), '2026-10-28', TZ, RANGE, at(10), true)
    expect(lane.busy.map((s) => [Math.round(s.left), Math.round(s.width)])).toEqual([
      [9, 9],
      [45, 5],
      [82, 9],
    ])
  })

  it('ignora cancelados e compromissos de outra profissional', () => {
    const other = { ...apt(10), professionalId: 'q' } as AgendaAppointmentItem
    const lane = buildLane('p', [apt(9, 60, 'cancelled'), other], avail([]), '2026-10-28', TZ, RANGE, at(8), true)
    expect(lane.busy).toEqual([])
  })

  it('«livre agora» quando o próximo livre começa em até 15 min; senão «livre às HH:MM»', () => {
    expect(buildLane('p', [], avail([[10, 12]]), '2026-10-28', TZ, RANGE, at(9, 50), true)).toMatchObject({
      status: 'livre agora',
      freeNow: true,
    })
    expect(buildLane('p', [], avail([[11, 12]]), '2026-10-28', TZ, RANGE, at(9, 50), true)).toMatchObject({
      status: 'livre às 11:00',
      freeNow: false,
    })
  })

  it('outro dia nunca diz «livre agora» e não tem passado nem linha de agora', () => {
    const lane = buildLane('p', [], avail([[8, 12]]), '2026-10-28', TZ, RANGE, at(7, 55), false)
    expect(lane).toMatchObject({ status: 'livre às 08:00', freeNow: false, nowPct: null, pastPct: null })
  })

  it('fechado, sem livres e sem dados', () => {
    expect(buildLane('p', [], avail([], 0), '2026-10-28', TZ, RANGE, at(9), true).status).toBe('fechado')
    expect(buildLane('p', [], avail([]), '2026-10-28', TZ, RANGE, at(9), true).status).toBe('sem livres')
    expect(buildLane('p', [], undefined, '2026-10-28', TZ, RANGE, at(9), true).status).toBeNull()
  })
})
