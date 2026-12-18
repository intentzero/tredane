// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { itemTone, roomTone, toneClass, toneMode } from './tones'
import { weekOccupancy } from './AgendaWeekSummary'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 14, 20, 0) // 28/10/2026 11:20 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)
const ROOMS = [
  { id: 'r_mass', name: 'Sala de Massagem' },
  { id: 'r_dep', name: 'Sala Depilação' },
  { id: 'r_sol', name: 'Solário' },
]

function apt(id: string, name: string, svc: string, h: number, m: number, dur: number, room: string | null, conversationId: string | null = null) {
  return {
    id,
    serviceId: 'svc',
    serviceName: svc,
    professionalId: 'p_gi',
    professionalName: 'Gi',
    roomResourceId: room,
    roomResourceName: ROOMS.find((r) => r.id === room)?.name ?? null,
    startsAt: at(h, m),
    endsAt: at(h, m) + dur * 60_000,
    occupiesUntil: at(h, m) + dur * 60_000,
    status: 'confirmed' as const,
    contactLabel: name,
    contactId: null,
    conversationId,
    opportunityId: null,
    version: 1,
    changeReason: null,
  }
}

function mockApi(pros = [{ id: 'p_gi', name: 'Gi' }]): PanelApi {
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
      appointments: [
        apt('a1', 'Elisa Prado', 'Drenagem linfática', 9, 30, 60, 'r_mass'),
        apt('a2', 'Fernanda Costa', 'Depilação', 13, 45, 105, 'r_dep', 'conv_1'),
        apt('a3', 'Gabi Torres', 'Bronzeamento', 16, 0, 40, 'r_sol'),
      ],
      holds: [],
      availability: [
        {
          professionalId: 'p_gi',
          professionalName: 'Gi',
          days: [
            { date: '2026-10-28', openMinutes: 540, busyMinutes: 205, windows: [], free: [], blocks: [] },
            { date: '2026-10-29', openMinutes: 540, busyMinutes: 0, windows: [], free: [], blocks: [] },
          ],
        },
      ],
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

describe('DEC-249 — de quem é a cor', () => {
  it('uma profissional e duas ou mais salas: cor da sala; senão, cor da profissional', () => {
    expect(toneMode([{ id: 'p' }], ROOMS)).toBe('room')
    expect(toneMode([{ id: 'p' }], [ROOMS[0]!])).toBe('professional')
    expect(toneMode([{ id: 'p' }, { id: 'q' }], ROOMS)).toBe('professional')
    expect(toneMode([], ROOMS)).toBe('professional')
  })

  it('o tom é estável pela posição da sala e neutro sem sala', () => {
    const pros = [{ id: 'p' }]
    expect(itemTone('room', pros, ROOMS, { professionalId: 'p', roomResourceId: 'r_sol' })).toBe(2)
    expect(itemTone('room', pros, ROOMS, { professionalId: 'p', roomResourceId: null })).toBeNull()
    expect(roomTone(ROOMS, 'r_outra')).toBeNull()
    expect(toneClass(null)).toBe('agenda-card--tone-none')
    expect(toneClass(1)).toBe('agenda-card--tone-1')
  })

  it('a ocupação da semana soma só os dias abertos da semana', () => {
    const availability = [
      {
        professionalId: 'p',
        professionalName: 'P',
        days: [
          { date: 'd1', openMinutes: 600, busyMinutes: 300, windows: [], free: [], blocks: [] },
          { date: 'd2', openMinutes: 0, busyMinutes: 0, windows: [], free: [], blocks: [] },
          { date: 'fora', openMinutes: 600, busyMinutes: 600, windows: [], free: [], blocks: [] },
        ],
      },
    ]
    expect(weekOccupancy(availability, ['d1', 'd2'], [])?.percent).toBe(50)
    expect(weekOccupancy(availability, ['d2'], [])).toBeNull()
  })
})

describe('DEC-249 — dia por sala e «Próxima» no desktop', () => {
  it('com uma só profissional, uma coluna larga (DEC-270), com a sala no cartão e a cor da sala', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const block = (await screen.findByText(/Gabi Torres/)).closest('.agenda-block') as HTMLElement
    // DEC-270 revê a coluna por sala: as salas não são colunas ao lado da profissional.
    expect(document.querySelector('.agenda-grid-heads')).toBeNull()
    expect(document.querySelectorAll('.agenda-grid-coldiv')).toHaveLength(1)
    expect(block.textContent).toContain('Bronzeamento · Solário')
    expect(block.className).toContain('agenda-card--tone-2')
    // DEC-372 (1): os filtros saíram da coluna para «Filtrar»; a lista das salas é a legenda das cores.
    fireEvent.click(screen.getByRole('button', { name: /^Filtrar/ }))
    const legend = await screen.findByRole('group', { name: 'Filtrar por sala' })
    expect(legend.querySelectorAll('.agenda-room-dot')).toHaveLength(3)
  })

  it('a marcação curta (40 min) cabe numa linha inteira: a hora cresce', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText(/Gabi Torres/)
    const wrap = (screen.getByText(/Gabi Torres/).closest('.agenda-block-wrap') as HTMLElement)
    expect(parseFloat(wrap.style.height)).toBeGreaterThanOrEqual(28)
  })

  it('com duas profissionais, uma linha por profissional, não por sala (DEC-262)', async () => {
    render(
      <AgendaDayWeek
        tenantId="t"
        api={mockApi([{ id: 'p_gi', name: 'Gi' }, { id: 'p_ana', name: 'Ana' }])}
        generation={1}
        view="day"
      />,
    )
    // DEC-262: «Todas» com duas ou mais profissionais é uma linha por profissional.
    await screen.findByRole('list', { name: 'Horários de Gi' })
    expect(screen.getByRole('list', { name: 'Horários de Ana' })).toBeTruthy()
    expect(screen.getByRole('listitem', { name: /^16:00, Gabi Torres, Bronzeamento/ })).toBeTruthy()
    expect(screen.queryByRole('list', { name: /Solário/ })).toBeNull()
    expect(document.querySelector('.agenda-room-dot')).toBeNull()
  })

  it('hoje, sem horário aberto, a próxima marcação fica no lugar do horário, com a conversa quando existe', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const next = await screen.findByRole('region', { name: /Próxima · em 2 h 25/ })
    expect(within(next).getByText('Fernanda Costa')).toBeTruthy()
    expect(within(next).getByText(/13:45 – 15:30 · Sala Depilação/)).toBeTruthy()
    within(next).getByRole('button', { name: 'Abrir conversa' }).click()
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ area: 'conversas', conversationId: 'conv_1' }))
  })
})

describe('DEC-249 — resumo da semana', () => {
  it('mostra marcações, ocupação e «Precisa de você» por cima da grade', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    const sum = await screen.findByRole('region', { name: /^Resumo/ })
    await within(sum).findByText('3')
    expect(within(sum).getByText('19%')).toBeTruthy()
    expect(within(sum).getByText('Tudo em dia')).toBeTruthy()
  })
})
