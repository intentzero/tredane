import { afterEach, describe, expect, it, vi } from 'vitest'

const setAppBadgePart = vi.fn()
vi.mock('./badge', () => ({ setAppBadgePart: (...a: unknown[]) => setAppBadgePart(...a) }))

import {
  getAgendaNovelties,
  markAgendaSeen,
  refreshAgendaNovelties,
  resetAgendaNovelties,
} from './agendaNovelties'

const items = [
  { appointmentId: 'a1', kind: 'booked' as const, occurredAt: 1, startsAt: 2, previousStartsAt: null, contactLabel: 'Ana', serviceName: 'X' },
  { appointmentId: 'a2', kind: 'cancelled' as const, occurredAt: 1, startsAt: 2, previousStartsAt: null, contactLabel: 'Bia', serviceName: 'Y' },
]

describe('store de novidades (DEC-248(2))', () => {
  afterEach(() => {
    resetAgendaNovelties()
    setAppBadgePart.mockReset()
  })

  it('guarda por clínica e põe a contagem no ícone', async () => {
    const api = {
      listAgendaNovelties: vi.fn().mockResolvedValue({ count: 2, items }),
      markAgendaSeen: vi.fn(),
    }
    await refreshAgendaNovelties(api, 't1')
    expect(getAgendaNovelties('t1')).toHaveLength(2)
    expect(getAgendaNovelties('t2')).toHaveLength(0)
    expect(setAppBadgePart).toHaveBeenLastCalledWith('agenda', 2)
  })

  it('«vi» tira já do ecrã e confirma com o servidor; erro do servidor repõe', async () => {
    const api = {
      listAgendaNovelties: vi.fn().mockResolvedValue({ count: 2, items }),
      markAgendaSeen: vi.fn().mockResolvedValue({ ok: true }),
    }
    await refreshAgendaNovelties(api, 't1')
    api.listAgendaNovelties.mockResolvedValue({ count: 1, items: [items[1]] })
    await markAgendaSeen(api, 't1', { appointmentId: 'a1' })
    expect(api.markAgendaSeen).toHaveBeenCalledWith('t1', { appointmentId: 'a1' })
    expect(getAgendaNovelties('t1').map((i) => i.appointmentId)).toEqual(['a2'])

    api.markAgendaSeen.mockRejectedValue(new Error('offline'))
    await markAgendaSeen(api, 't1', { all: true })
    // O servidor não registou: o refresh devolve o que ainda está por ver.
    expect(getAgendaNovelties('t1').map((i) => i.appointmentId)).toEqual(['a2'])
  })
})
