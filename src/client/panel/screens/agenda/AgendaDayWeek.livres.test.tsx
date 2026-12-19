// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 13, 0, 0) // 28/10/2026 10:00 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)

function day(date: string, open: number, busy: number, free: Array<[number, number]>) {
  return {
    date,
    openMinutes: open,
    busyMinutes: busy,
    windows: open > 0 ? [{ startsAt: at(9), endsAt: at(18) }] : [],
    free: free.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })),
    blocks: [],
  }
}

function mockApi(appointments: unknown[] = []): PanelApi {
  return {
    listAgendaNovelties: vi.fn(async () => ({ count: 0, items: [] })),
    markAgendaSeen: vi.fn(async () => ({ ok: true })),
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 26, 3),
      rangeEndsAt: Date.UTC(2026, 10, 2, 3),
      asOf: FIXED_NOW,
      appointments,
      holds: [],
      availability: [
        {
          professionalId: 'p_paula',
          professionalName: 'Dra. Paula',
          days: [
            day('2026-10-28', 480, 120, [[10, 11], [13, 14], [15, 16], [16, 17]]),
            day('2026-10-29', 0, 0, []),
          ],
        },
      ],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [{ id: 'p_paula', kind: 'professional', name: 'Dra. Paula', active: true }],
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

describe('Agenda — livres e ocupação do expediente', () => {

  it('dia celular: sem cartões «Livre»; o «Agendar» da barra cobre (Confirmado Paulo, DEC-341)', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    expect((await screen.findAllByText('Nenhum horário neste dia.')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^Agendar/ })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Horários do dia' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Agendar \d\d:\d\d, / })).toBeNull()
    expect(screen.queryByText('Livre')).toBeNull()
  })

  it('DEC-379: o dia vazio diz o tempo livre e quem atende, sem boneco', async () => {
    const { container } = render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findAllByText('Nenhum horário neste dia.')
    // 10:00 em São Paulo: os livres de 10–11, 13–14, 15–16 e 16–17 somam 4 h; fecha às 18:00.
    expect(screen.getAllByText('4 h livres até às 18:00.').length).toBeGreaterThan(0)
    const card = screen.getAllByRole('region', { name: 'Quem atende' })[0]!
    expect(within(card).getByText('Dra. Paula')).toBeTruthy()
    expect(within(card).getByText('09:00 – 18:00 · 4 h livres')).toBeTruthy()
    expect(container.querySelector('[data-gesto]')).toBeNull()
  })

  it('dia com compromisso: lista só o horário marcado, sem livres intercalados', async () => {
    const appointments = [
      {
        id: 'a1',
        serviceId: 's1',
        serviceName: 'Limpeza',
        professionalId: 'p_paula',
        professionalName: 'Dra. Paula',
        roomResourceId: null,
        roomResourceName: null,
        startsAt: at(14),
        endsAt: at(15),
        occupiesUntil: at(15),
        status: 'confirmed',
        contactLabel: 'Marina Souza',
        contactId: null,
        conversationId: null,
        opportunityId: null,
        version: 1,
        changeReason: null,
      },
    ]
    render(<AgendaDayWeek tenantId="t" api={mockApi(appointments)} generation={1} view="day" />)
    const list = await screen.findByRole('list', { name: 'Horários do dia' })
    expect(within(list).getByText('Marina Souza')).toBeTruthy()
    expect(within(list).queryByText('Livre')).toBeNull()
    expect(within(list).queryByRole('button', { name: /^Agendar \d\d:\d\d, / })).toBeNull()
  })
})
