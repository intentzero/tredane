// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 12, 0, 0) // 28/10/2026 09:00 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)

function day(free: Array<[number, number]>) {
  return {
    date: '2026-10-28',
    openMinutes: 600,
    busyMinutes: 60,
    windows: [],
    free: free.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })),
    blocks: [],
  }
}

const apt = (id: string, pro: string, name: string, h: number) => ({
  id,
  serviceId: 's1',
  serviceName: 'Depilação',
  professionalId: pro,
  professionalName: name,
  roomResourceId: null,
  roomResourceName: null,
  startsAt: at(h),
  endsAt: at(h + 1),
  occupiesUntil: at(h + 1),
  status: 'confirmed',
  contactLabel: `Cliente ${id}`,
  contactId: null,
  conversationId: null,
  opportunityId: null,
  version: 1,
  changeReason: null,
})

function mockApi(onlyGi = false): PanelApi {
  return {
    listAgendaNovelties: vi.fn(async () => ({ count: 0, items: [] })),
    markAgendaSeen: vi.fn(async () => ({ ok: true })),
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'day',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 28, 3),
      rangeEndsAt: Date.UTC(2026, 9, 29, 3),
      asOf: FIXED_NOW,
      appointments: onlyGi
        ? [apt('a1', 'p_gi', 'Gi', 10)]
        : [apt('a1', 'p_gi', 'Gi', 10), apt('a2', 'p_paulo', 'Paulo', 14)],
      holds: [],
      availability: [
        { professionalId: 'p_gi', professionalName: 'Gi', days: [day([[11, 13]])] },
        ...(onlyGi ? [] : [{ professionalId: 'p_paulo', professionalName: 'Paulo', days: [day([[15, 16]])] }]),
      ],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [
        { id: 'p_gi', kind: 'professional', name: 'Gi', active: true },
        { id: 'p_paulo', kind: 'professional', name: 'Paulo', active: !onlyGi },
      ],
    })),
  } as unknown as PanelApi
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW)
  vi.stubGlobal(
    'matchMedia',
    (q: string) => ({ matches: q.includes('max-width: 767'), media: q, addEventListener: () => {}, removeEventListener: () => {} }),
  )
})

afterEach(() => {
  cleanup()
  navigatePanel.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Agenda celular — sem livres na lista do dia (DEC-328, revê DEC-231 (3))', () => {
  it('com várias profissionais, a lista do celular só tem marcações (DEC-316: sem «Quem atende»)', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const list = await screen.findByRole('list', { name: 'Horários do dia' })
    expect(within(list).queryByRole('button', { name: /^Livre / })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Gi, 1 horário/ })).toBeNull()
  })

  it('nem com uma só profissional ativa a lista mostra livres: só o que ocupa ou tira tempo', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi(true)} generation={1} view="day" />)
    const list = await screen.findByRole('list', { name: 'Horários do dia' })
    expect(within(list).queryByRole('button', { name: /^Livre / })).toBeNull()
    expect(within(list).queryByText(/^Livre /)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Gi, 1 horário/ })).toBeNull()
  })
})
