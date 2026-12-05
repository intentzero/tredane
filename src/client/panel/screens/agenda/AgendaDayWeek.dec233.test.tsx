// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 12, 30, 0) // 28/10/2026 09:30 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)

function day(free: Array<[number, number]>, busyMinutes = 60) {
  return {
    date: '2026-10-28',
    openMinutes: 600,
    busyMinutes,
    windows: [],
    free: free.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })),
    blocks: [],
  }
}

const apt = (id: string, pro: string, name: string, h: number, extra: Record<string, unknown> = {}) => ({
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
  ...extra,
})

function mockApi() {
  const setAppointmentAttendance = vi.fn(async () => ({ attendance: 'arrived', version: 2 }))
  const api = {
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 26, 3),
      rangeEndsAt: Date.UTC(2026, 10, 2, 3),
      asOf: FIXED_NOW,
      appointments: [apt('a1', 'p_gi', 'Gi', 9), apt('a2', 'p_paulo', 'Paulo', 14)],
      holds: [],
      availability: [
        { professionalId: 'p_gi', professionalName: 'Gi', days: [day([[11, 13]])] },
        { professionalId: 'p_paulo', professionalName: 'Paulo', days: [day([[9, 14]])] },
      ],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [
        { id: 'p_gi', kind: 'professional', name: 'Gi', active: true },
        { id: 'p_paulo', kind: 'professional', name: 'Paulo', active: true },
      ],
    })),
    setAppointmentAttendance,
  }
  return { api: api as unknown as PanelApi, setAppointmentAttendance }
}

function stubWidth(kind: 'phone' | 'desktop') {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: kind === 'phone' ? q.includes('max-width: 767') : q.includes('min-width'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW)
  try {
    window.localStorage.clear()
  } catch {
    /* jsdom sem storage */
  }
})

afterEach(() => {
  cleanup()
  navigatePanel.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('DEC-233 (1) — faixas por profissional no celular', () => {
  beforeEach(() => stubWidth('phone'))

  it('cada faixa diz se está livre agora ou a que horas fica livre', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" />)
    expect(await screen.findByRole('button', { name: 'Gi, 1 horário, livre às 11:00' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Paulo, 1 horário, livre agora' })).toBeTruthy()
  })

  it('recolhe para os chips e volta a abrir; o filtro continua o mesmo', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" />)
    const toggle = await screen.findByRole('button', { name: 'Quem atende' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^Gi, 1 horário/ }))
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const chip = screen.getByRole('button', { name: 'Gi, 1 horário' })
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Livre 11:00–13:00, 2 h, Gi. Marcar nesse horário' })).toBeTruthy()
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Gi, 1 horário, livre às 11:00' })).toBeTruthy()
  })
})

describe('DEC-233 (2) e (3) — desktop', () => {
  beforeEach(() => stubWidth('desktop'))

  it('a grade mostra os livres de cada profissional na coluna dela, e «+ Marcar» abre o Agendar', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" />)
    const grid = await screen.findByRole('list', { name: 'Horários do dia' })
    const gi = within(grid).getByRole('listitem', { name: 'Livre 11:00–13:00, 2 h, Gi. Marcar nesse horário' })
    expect(within(grid).getByRole('listitem', { name: 'Livre 09:00–14:00, 5 h, Paulo. Marcar nesse horário' })).toBeTruthy()
    fireEvent.click(gi)
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'agendar', date: '2026-10-28', time: '11:00', professionalId: 'p_gi' }),
    )
  })

  it('só leitura (profissional) não mostra livres na grade', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" readOnly />)
    await screen.findByRole('list', { name: 'Horários do dia' })
    expect(screen.queryByRole('listitem', { name: /^Livre / })).toBeNull()
  })

  it('«Precisa de você» lista a presença por marcar de hoje e marca dali', async () => {
    const { api, setAppointmentAttendance } = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" canMarkAttendance />)
    const context = await screen.findByRole('complementary', { name: 'Contexto da agenda' })
    const needs = within(context).getByRole('heading', { name: 'Precisa de você · 1' })
    expect(needs).toBeTruthy()
    expect(within(context).getByText(/09:00 com Gi · começou há 30 min/)).toBeTruthy()
    fireEvent.click(within(context).getByRole('button', { name: 'Chegou: Cliente a1, 09:00' }))
    expect(setAppointmentAttendance).toHaveBeenCalledWith('t', 'a1', 'arrived', expect.anything())
  })

  it('sem permissão de marcar presença, «Precisa de você» não aparece', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" />)
    const context = await screen.findByRole('complementary', { name: 'Contexto da agenda' })
    expect(within(context).queryByRole('heading', { name: /Precisa de você/ })).toBeNull()
  })
})
