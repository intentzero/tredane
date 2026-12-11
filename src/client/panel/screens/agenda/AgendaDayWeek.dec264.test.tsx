// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaAppointmentItem, PanelApi } from '../../api'
import { defaultLayout, layoutCacheKey, itemsOfRow, layoutHint, lineRowsOf } from './lineRows'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 14, 20, 0) // qua 28/10/2026 11:20 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)
const ROOMS = [
  { id: 'r_mass', name: 'Sala de Massagem' },
  { id: 'r_dep', name: 'Sala Depilação' },
  { id: 'r_sol', name: 'Solário' },
]

function apt(id: string, name: string, h: number, room: string | null, pro = 'p_gi'): AgendaAppointmentItem {
  return {
    id,
    serviceId: 'svc',
    serviceName: 'Drenagem',
    professionalId: pro,
    professionalName: pro === 'p_gi' ? 'Gi' : 'Ana',
    roomResourceId: room,
    roomResourceName: ROOMS.find((r) => r.id === room)?.name ?? null,
    startsAt: at(h),
    endsAt: at(h + 1),
    occupiesUntil: at(h + 1),
    status: 'confirmed',
    contactLabel: name,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
  } as AgendaAppointmentItem
}

const day = (date: string, d: number) => ({
  date,
  openMinutes: 540,
  busyMinutes: 60,
  openMinutesAhead: 400,
  busyMinutesAhead: 60,
  windows: [{ startsAt: Date.UTC(2026, 9, d, 12), endsAt: Date.UTC(2026, 9, d, 21) }],
  free: [{ startsAt: Date.UTC(2026, 9, d, 16), endsAt: Date.UTC(2026, 9, d, 21) }],
  blocks: [],
})

const saved: Array<[string, string]> = []
let accountPrefs: Record<string, string> = {}

function mockApi(pros = [{ id: 'p_gi', name: 'Gi' }]): PanelApi {
  return {
    getMemberPreferences: vi.fn(async () => accountPrefs),
    setMemberPreference: vi.fn(async (_t: string, key: string, value: string) => {
      saved.push([key, value])
    }),
    listAgendaNovelties: vi.fn(async () => ({ count: 0, items: [] })),
    markAgendaSeen: vi.fn(async () => ({ ok: true })),
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 28, 3),
      rangeEndsAt: Date.UTC(2026, 10, 4, 3),
      asOf: FIXED_NOW,
      appointments: [apt('a1', 'Elisa Prado', 9, 'r_mass'), apt('a2', 'Fernanda Costa', 14, 'r_dep'), apt('a3', 'Gabi Torres', 16, null)],
      holds: [],
      availability: pros.map((p) => ({
        professionalId: p.id,
        professionalName: p.name,
        days: [day('2026-10-28', 28), day('2026-10-29', 29)],
      })),
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [
        ...pros.map((p) => ({ id: p.id, kind: 'professional', name: p.name, active: true })),
        ...ROOMS.map((r) => ({ ...r, kind: 'room', active: true, capacity: 1 })),
      ],
    })),
  } as unknown as PanelApi
}

beforeEach(() => {
  localStorage.clear()
  saved.length = 0
  accountPrefs = {}
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW)
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('min-width: 1280'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterEach(() => {
  cleanup()
  navigatePanel.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('DEC-264 — linhas: profissionais, ou a profissional e as salas', () => {
  const GI = [{ id: 'p_gi', name: 'Gi' }]
  const items = [apt('a1', 'Elisa', 9, 'r_mass'), apt('a3', 'Gabi', 16, null)]

  it('várias profissionais: uma linha por profissional', () => {
    const rows = lineRowsOf([...GI, { id: 'p_ana', name: 'Ana' }], [...GI, { id: 'p_ana', name: 'Ana' }], ROOMS, items)
    expect(rows.map((r) => r.name)).toEqual(['Gi', 'Ana'])
  })

  it('uma profissional: a linha dela, uma por sala e «Sem sala» só se houver marcação sem sala', () => {
    const rows = lineRowsOf(GI, GI, ROOMS, items)
    expect(rows.map((r) => r.name)).toEqual(['Gi', 'Sala de Massagem', 'Sala Depilação', 'Solário', 'Sem sala'])
    expect(itemsOfRow(rows[1]!, items).map((a) => a.id)).toEqual(['a1'])
    expect(itemsOfRow(rows[4]!, items).map((a) => a.id)).toEqual(['a3'])
    expect(itemsOfRow(rows[0]!, items)).toHaveLength(2)
    expect(lineRowsOf(GI, GI, ROOMS, [items[0]!]).map((r) => r.name)).not.toContain('Sem sala')
  })

  it('sem escolha: Linhas com mais de uma profissional, senão Grade', () => {
    expect(defaultLayout(2)).toBe('lines')
    expect(defaultLayout(1)).toBe('grid')
  })
})

describe('DEC-264 — frase da vista', () => {
  it('diz o que cada vista mostra, por sala ou por profissional', () => {
    expect(layoutHint('day', 'lines', true)).toMatch(/^Linhas: a linha da profissional e uma por sala, com as horas da esquerda para a direita/)
    expect(layoutHint('day', 'lines', false)).toMatch(/^Linhas: uma linha por profissional,/)
    expect(layoutHint('week', 'lines', false)).toMatch(/Toque numa barra para abrir o dia\.$/)
    expect(layoutHint('day', 'grid', true)).toMatch(/uma coluna por sala\./)
    expect(layoutHint('week', 'grid', false)).toMatch(/de todas as profissionais\.$/)
  })
})

describe('DEC-264 — seletor «Linhas · Grade» no painel', () => {
  it('uma profissional abre em Grade; Linhas mostra a dela e as salas e fica guardado', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const sw = await screen.findByRole('radiogroup', { name: 'Ver em' })
    await screen.findByText(/Elisa Prado/)
    expect(within(sw).getByRole('radio', { name: 'Grade' }).getAttribute('aria-checked')).toBe('true')
    // A frase da coluna da esquerda acompanha a escolha.
    expect(screen.getByText(/^Grade: as horas de cima para baixo e uma coluna por sala\./)).toBeTruthy()
    expect(document.querySelector('.agenda-dteam')).toBeNull()

    fireEvent.click(within(sw).getByRole('radio', { name: 'Linhas' }))
    expect(localStorage.getItem(layoutCacheKey('day', 't'))).toBe('lines')
    expect(await screen.findByText(/^Linhas: a linha da profissional e uma por sala/)).toBeTruthy()
    const gi = await screen.findByRole('list', { name: 'Horários de Gi' })
    // A linha da profissional tem o livre e o «+»; os blocos ficam nas salas.
    expect(within(gi).getAllByRole('listitem', { name: /^Livre / }).length).toBeGreaterThan(0)
    expect(within(gi).queryByRole('listitem', { name: /Elisa Prado/ })).toBeNull()
    const mass = screen.getByRole('list', { name: 'Horários de Sala de Massagem' })
    expect(within(mass).getByRole('listitem', { name: /^09:00, Elisa Prado/ })).toBeTruthy()
    expect(within(mass).queryByRole('listitem', { name: /^Livre / })).toBeNull()
    expect(within(screen.getByRole('list', { name: 'Horários de Sem sala' })).getByRole('listitem', { name: /Gabi Torres/ })).toBeTruthy()

    // Tocar no nome da sala filtra por essa sala.
    fireEvent.click(screen.getByRole('button', { name: 'Ver só Sala Depilação' }))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Horários de Sala de Massagem' })).toBeNull())
    expect(screen.getByRole('list', { name: 'Horários de Sala Depilação' })).toBeTruthy()
  })

  it('a escolha guardada vale ao voltar, à parte no Dia e na Semana', async () => {
    localStorage.setItem(layoutCacheKey('week', 't'), 'lines')
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    expect(await screen.findByRole('button', { name: 'Ver só a semana de Sala de Massagem' })).toBeTruthy()
    // A sala diz os horários; o livre fica na linha da profissional.
    expect(screen.getByRole('button', { name: /^Sala de Massagem, Quarta, 28 de outubro: 1 horário\. Abrir o dia de Sala de Massagem$/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Gi, Quarta, 28 de outubro: 3 horários, .* livres\. Abrir o dia de Gi$/ })).toBeTruthy()
    cleanup()
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText(/Elisa Prado/)
    expect(document.querySelector('.agenda-dteam')).toBeNull()
  })

  it('várias profissionais abrem em Linhas; Grade volta às colunas e fica guardada', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi([{ id: 'p_gi', name: 'Gi' }, { id: 'p_ana', name: 'Ana' }])} generation={1} view="day" />)
    await screen.findByRole('list', { name: 'Horários de Ana' })
    const sw = screen.getByRole('radiogroup', { name: 'Ver em' })
    fireEvent.click(within(sw).getByRole('radio', { name: 'Grade' }))
    expect(localStorage.getItem(layoutCacheKey('day', 't'))).toBe('grid')
    await waitFor(() => expect(document.querySelector('.agenda-grid')).toBeTruthy())
    expect(document.querySelector('.agenda-dteam')).toBeNull()
  })
})

describe('DEC-264 — a escolha fica na conta', () => {
  it('abre na vista guardada na conta, mesmo num aparelho sem cópia', async () => {
    accountPrefs = { 'agenda.layout.day': 'lines' }
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    expect(await screen.findByRole('list', { name: 'Horários de Sala de Massagem' })).toBeTruthy()
    expect(localStorage.getItem(layoutCacheKey('day', 't'))).toBe('lines')
  })

  it('a conta manda sobre a cópia do aparelho', async () => {
    localStorage.setItem(layoutCacheKey('day', 't'), 'lines')
    accountPrefs = { 'agenda.layout.day': 'grid' }
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await waitFor(() => expect(document.querySelector('.agenda-dteam')).toBeNull())
    expect(localStorage.getItem(layoutCacheKey('day', 't'))).toBe('grid')
  })

  it('trocar grava na conta, à parte no Dia', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const sw = await screen.findByRole('radiogroup', { name: 'Ver em' })
    fireEvent.click(within(sw).getByRole('radio', { name: 'Linhas' }))
    await waitFor(() => expect(saved).toEqual([['agenda.layout.day', 'lines']]))
  })

  it('a cópia do aparelho é por clínica', async () => {
    localStorage.setItem(layoutCacheKey('day', 'outra'), 'lines')
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText(/Elisa Prado/)
    expect(document.querySelector('.agenda-dteam')).toBeNull()
  })
})
