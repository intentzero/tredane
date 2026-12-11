// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaAppointmentItem, PanelApi } from '../../api'
import { groupByCacheKey, hourWidthFor, itemsOfRow, layoutOf, lineRowsOf } from './lineRows'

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

function mockApi(pros = [{ id: 'p_gi', name: 'Gi' }], rooms = ROOMS): PanelApi {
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
        ...rooms.map((r) => ({ ...r, kind: 'room', active: true, capacity: 1 })),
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

const GI = [{ id: 'p_gi', name: 'Gi' }]
const TWO = [...GI, { id: 'p_ana', name: 'Ana' }]

describe('DEC-269 — cada linha é de um só tipo', () => {
  const items = [apt('a1', 'Elisa', 9, 'r_mass'), apt('a2', 'Bia', 10, 'r_mass', 'p_ana'), apt('a3', 'Gabi', 16, null)]

  it('Profissionais: só profissionais; a marcação fica na linha de quem atende, seja qual for a sala', () => {
    const one = lineRowsOf('professional', GI, GI, ROOMS, ROOMS, items)
    expect(one.map((r) => r.name)).toEqual(['Gi'])
    expect(itemsOfRow(one[0]!, items).map((a) => a.id)).toEqual(['a1', 'a3'])
    const two = lineRowsOf('professional', TWO, TWO, ROOMS, ROOMS, items)
    expect(two.map((r) => r.kind)).toEqual(['professional', 'professional'])
    expect(itemsOfRow(two[1]!, items).map((a) => a.id)).toEqual(['a2'])
  })

  it('Salas: só salas; a linha da sala tem as marcações de todas as profissionais nela', () => {
    const rows = lineRowsOf('room', GI, GI, ROOMS, ROOMS, items)
    expect(rows.map((r) => r.name)).toEqual(['Sala de Massagem', 'Sala Depilação', 'Solário', 'Sem sala'])
    expect(rows.every((r) => r.kind === 'room')).toBe(true)
    expect(itemsOfRow(rows[0]!, items).map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(itemsOfRow(rows[3]!, items).map((a) => a.id)).toEqual(['a3'])
    // «Sem sala» só sem filtro de sala e só se houver marcação sem sala.
    expect(lineRowsOf('room', GI, GI, [ROOMS[0]!], ROOMS, items).map((r) => r.name)).toEqual(['Sala de Massagem'])
    expect(lineRowsOf('room', GI, GI, ROOMS, ROOMS, [items[0]!]).map((r) => r.name)).not.toContain('Sem sala')
  })

  it('orientação: uma linha à vista é a grade vertical; mais de uma são linhas', () => {
    expect(layoutOf(1)).toBe('grid')
    expect(layoutOf(0)).toBe('grid')
    expect(layoutOf(2)).toBe('lines')
  })

  it('a hora alarga para a marcação mais curta caber sem cortar', () => {
    const m = (min: number) => ({ startsAt: 0, endsAt: min * 60_000 })
    expect(hourWidthFor([])).toBe(80)
    expect(hourWidthFor([m(60)])).toBe(80)
    expect(hourWidthFor([m(60), m(20)])).toBe(192)
    expect(hourWidthFor([m(5)])).toBe(256)
  })
})

describe('DEC-269 — «Ver por» no painel', () => {
  it('uma profissional: grade de uma coluna com a sala no cartão; não há linha de sala', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const sw = await screen.findByRole('radiogroup', { name: 'Ver por' })
    await screen.findByText(/Elisa Prado/)
    expect(within(sw).getByRole('radio', { name: 'Profissionais' }).getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('.agenda-dteam')).toBeNull()
    expect(document.querySelector('.agenda-grid-heads')).toBeNull()
    expect(screen.getByText(/Drenagem · Sala de Massagem/)).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Ver em' })).toBeNull()
  })

  it('várias profissionais: a marcação aparece na linha de quem atende (o defeito da Gi)', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi(TWO)} generation={1} view="day" />)
    const gi = await screen.findByRole('list', { name: 'Horários de Gi' })
    expect(within(gi).getByRole('listitem', { name: /^09:00, Elisa Prado/ })).toBeTruthy()
    expect(within(gi).getByRole('listitem', { name: /^16:00, Gabi Torres/ })).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Horários de Sala de Massagem' })).toBeNull()
  })

  it('Salas: uma linha por sala, sem linha de profissional nem «+»; o cartão diz quem atende', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const sw = await screen.findByRole('radiogroup', { name: 'Ver por' })
    fireEvent.click(within(sw).getByRole('radio', { name: 'Salas' }))
    expect(localStorage.getItem(groupByCacheKey('t'))).toBe('room')
    const mass = await screen.findByRole('list', { name: 'Horários de Sala de Massagem' })
    expect(within(mass).getByRole('listitem', { name: /^09:00, Elisa Prado, .*com Gi/ })).toBeTruthy()
    expect(within(mass).queryByRole('listitem', { name: /^Livre / })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Horários de Gi' })).toBeNull()
    expect(within(screen.getByRole('list', { name: 'Horários de Sem sala' })).getByRole('listitem', { name: /Gabi Torres/ })).toBeTruthy()

    // Tocar no nome da sala filtra: uma sala à vista volta à grade de uma coluna.
    fireEvent.click(screen.getByRole('button', { name: 'Ver só Sala Depilação' }))
    await waitFor(() => expect(document.querySelector('.agenda-dteam')).toBeNull())
    expect(screen.getAllByText(/Fernanda Costa/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Elisa Prado/)).toBeNull()
  })

  it('sem salas não há «Ver por»', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi(GI, [])} generation={1} view="day" />)
    await screen.findByText(/Elisa Prado/)
    expect(screen.queryByRole('radiogroup', { name: 'Ver por' })).toBeNull()
  })

  it('Semana por sala: a sala diz os horários e abre o dia dessa sala', async () => {
    localStorage.setItem(groupByCacheKey('t'), 'room')
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    expect(await screen.findByRole('button', { name: 'Ver só a semana de Sala de Massagem' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Sala de Massagem, Quarta, 28 de outubro: 1 horário\. Abrir o dia de Sala de Massagem$/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver só a semana de Gi' })).toBeNull()
  })
})

describe('DEC-269 — a escolha fica na conta, por clínica', () => {
  it('abre no que a conta guardou, mesmo num aparelho sem cópia', async () => {
    accountPrefs = { 'agenda.groupBy': 'room' }
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    expect(await screen.findByRole('list', { name: 'Horários de Sala de Massagem' })).toBeTruthy()
    expect(localStorage.getItem(groupByCacheKey('t'))).toBe('room')
  })

  it('a conta manda sobre a cópia do aparelho', async () => {
    localStorage.setItem(groupByCacheKey('t'), 'room')
    accountPrefs = { 'agenda.groupBy': 'professional' }
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await waitFor(() => expect(document.querySelector('.agenda-dteam')).toBeNull())
    expect(localStorage.getItem(groupByCacheKey('t'))).toBe('professional')
  })

  it('trocar grava na conta', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const sw = await screen.findByRole('radiogroup', { name: 'Ver por' })
    fireEvent.click(within(sw).getByRole('radio', { name: 'Salas' }))
    await waitFor(() => expect(saved).toEqual([['agenda.groupBy', 'room']]))
  })

  it('a cópia do aparelho é por clínica', async () => {
    localStorage.setItem(groupByCacheKey('outra'), 'room')
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText(/Elisa Prado/)
    expect(document.querySelector('.agenda-dteam')).toBeNull()
  })
})

describe('DEC-269 — linhas: só o que se sobrepõe no tempo vai para outra sub-linha', () => {
  it('10:30–10:50 e 11:00 ficam na mesma sub-linha', async () => {
    const { AgendaDayTeam } = await import('./AgendaDayTeam')
    const short = { ...apt('s1', 'Júlia', 10, 'r_dep'), startsAt: at(10, 30), endsAt: at(10, 50) }
    const items = [short, apt('s2', 'Renata', 11, 'r_mass')]
    render(
      <AgendaDayTeam
        rows={lineRowsOf('professional', TWO, TWO, ROOMS, ROOMS, items)}
        items={items}
        availability={undefined}
        pendingPix={[]}
        date="2026-10-28"
        timezone={TZ}
        now={FIXED_NOW}
        isToday={false}
        onOpen={() => {}}
        onPickRow={() => {}}
      />,
    )
    const gi = screen.getByRole('list', { name: 'Horários de Gi' })
    const blocks = within(gi).getAllByRole('listitem') as HTMLElement[]
    expect(blocks.map((b) => b.style.top)).toEqual([blocks[0]!.style.top, blocks[0]!.style.top])
    expect(blocks[0]!.style.height).toContain('/ 1)')
  })
})
