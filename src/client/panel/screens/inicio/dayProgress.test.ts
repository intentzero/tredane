import { describe, expect, it } from 'vitest'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { dayProgress, daySentence, freeLine, hourLabel, isDone } from './dayProgress'

const H = 3_600_000
// Segunda, 14/12/2026, 00:00 em São Paulo (UTC−3).
const DAY = Date.UTC(2026, 11, 14, 3)
const at = (h: number) => DAY + h * H

function appt(id: string, from: number, over: Partial<AgendaAppointmentItem> = {}): AgendaAppointmentItem {
  return {
    id,
    serviceId: 's',
    serviceName: 'Limpeza de pele',
    professionalId: 'p',
    professionalName: 'Ana',
    roomResourceId: null,
    roomResourceName: null,
    startsAt: at(from),
    endsAt: at(from + 1),
    occupiesUntil: at(from + 1),
    status: 'confirmed',
    contactLabel: `Cliente ${id}`,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
    ...over,
  }
}

const availability: AgendaProfessionalAvailability[] = [
  {
    professionalId: 'p',
    professionalName: 'Ana',
    days: [
      {
        date: '2026-12-14',
        openMinutes: 720,
        busyMinutes: 0,
        windows: [{ startsAt: at(8), endsAt: at(20) }],
        free: [],
        blocks: [],
      },
    ],
  },
]

describe('o dia à vista (DEC-326 (2))', () => {
  const appts = [
    appt('a', 9, { attendance: 'arrived' }),
    appt('b', 10), // terminou sem registro: conta como feito
    appt('c', 11, { attendance: 'no_show' }),
    appt('d', 14.5), // a decorrer às 15:00
    appt('e', 16),
    appt('f', 18),
    appt('x', 12, { status: 'cancelled' }),
  ]

  it('feitos, total e o que falta: faltas no total e fora dos feitos; canceladas fora de tudo', () => {
    const p = dayProgress(appts, availability, '2026-12-14', at(15))!
    expect(p).toMatchObject({ done: 2, total: 6, left: 3, noShows: 1 })
    expect(p.dots.map((d) => d.state)).toEqual(['done', 'done', 'noshow', 'now', 'later', 'later'])
  })

  it('a faixa vai da abertura ao fecho e o «agora» fica no sítio certo', () => {
    const p = dayProgress(appts, availability, '2026-12-14', at(14))!
    expect(p.opensAt).toBe(at(8))
    expect(p.closesAt).toBe(at(20))
    expect(p.nowAt).toBeCloseTo(0.5)
    expect(p.dots[0]?.at).toBeCloseTo(1 / 12)
    expect(dayProgress(appts, availability, '2026-12-14', at(21))!.nowAt).toBeNull()
  })

  it('a próxima é a que está a decorrer; senão, a primeira que vem; com presença registrada, salta', () => {
    expect(dayProgress(appts, availability, '2026-12-14', at(15))!.next?.id).toBe('d')
    expect(dayProgress(appts, availability, '2026-12-14', at(15.6))!.next?.id).toBe('e')
    expect(dayProgress([appt('a', 9, { attendance: 'arrived' })], availability, '2026-12-14', at(9.5))!.next).toBeNull()
  })

  it('uma marcação fora do expediente alarga a faixa; sem expediente nem marcações não há faixa', () => {
    expect(dayProgress([appt('z', 20)], availability, '2026-12-14', at(9))!.closesAt).toBe(at(21))
    expect(dayProgress([], [], '2026-12-14', at(9))).toBeNull()
  })

  it('«feito» é comparência ou horário terminado, nunca uma falta', () => {
    expect(isDone(appt('a', 9, { attendance: 'arrived' }), at(9))).toBe(true)
    expect(isDone(appt('b', 9), at(10))).toBe(true)
    expect(isDone(appt('b', 9), at(9.5))).toBe(false)
    expect(isDone(appt('c', 9, { attendance: 'no_show' }), at(12))).toBe(false)
  })

  it('a frase diz o que falta e quando fecha', () => {
    const p = dayProgress(appts, availability, '2026-12-14', at(15))!
    expect(daySentence(p, '20:00', at(15))).toBe('Faltam 3 atendimentos. Fecha às 20h.')
    const one = dayProgress([appt('e', 16)], availability, '2026-12-14', at(15))!
    expect(daySentence(one, '20:00', at(15))).toBe('Falta 1 atendimento. Fecha às 20h.')
    const empty = dayProgress([], availability, '2026-12-14', at(9))!
    expect(daySentence(empty, '20:00', at(9))).toBe('Nenhuma marcação hoje. Fecha às 20h.')
  })

  it('a hora redonda e os livres que ainda vêm (DEC-331)', () => {
    expect(hourLabel('20:00')).toBe('20h')
    expect(hourLabel('19:30')).toBe('19h30')
    const h = (ms: number) => new Date(ms).getUTCHours()
    const slot = (a: number, b: number) => ({ startsAt: Date.UTC(2026, 11, 14, a), endsAt: Date.UTC(2026, 11, 14, b) })
    const now = Date.UTC(2026, 11, 14, 13)
    expect(freeLine([slot(14, 15), slot(16, 17)], now, h)).toBe('2 horários livres à tarde')
    expect(freeLine([slot(9, 10), slot(14, 15)], now, h)).toBe('1 horário livre à tarde')
    expect(freeLine([slot(14, 15), slot(19, 20)], now, h)).toBe('2 horários livres hoje')
    expect(freeLine([slot(12, 13.25)], now, h)).toBe(null)
  })
})
