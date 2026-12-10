// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaProfessionalAvailability, PanelApi } from '../../api'
import { weekOccupancy } from './AgendaWeekSummary'
import { AgendaWeekGrid, weekPhases } from './AgendaWeekGrid'
import { AgendaMiniMonth } from './AgendaMiniMonth'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 14, 20, 0) // qua 28/10/2026 11:20 em São Paulo
const on = (day: number, h: number, m = 0) => Date.UTC(2026, 9, day, h + 3, m)
const DAYS = ['2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']

function dayAvail(date: string, day: number, over: Partial<AgendaProfessionalAvailability['days'][number]> = {}) {
  return {
    date,
    openMinutes: 480,
    busyMinutes: 0,
    openMinutesAhead: 480,
    busyMinutesAhead: 0,
    windows: [{ startsAt: on(day, 9), endsAt: on(day, 17) }],
    free: [{ startsAt: on(day, 9), endsAt: on(day, 17) }],
    blocks: [],
    ...over,
  }
}

function mockApi(): PanelApi {
  return {
    listAgendaNovelties: vi.fn(async () => ({ count: 0, items: [] })),
    markAgendaSeen: vi.fn(async () => ({ ok: true })),
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: DAYS[0],
      rangeStartsAt: on(28, 0),
      rangeEndsAt: on(28, 0) + 7 * 86_400_000,
      asOf: FIXED_NOW,
      appointments: [],
      holds: [],
      availability: [
        {
          professionalId: 'p_gi',
          professionalName: 'Gi',
          days: DAYS.map((d, i) =>
            i === 0
              ? dayAvail(d, 28, { openMinutesAhead: 340, busyMinutesAhead: 60, busyMinutes: 120, free: [{ startsAt: on(28, 12), endsAt: on(28, 16), }] })
              : dayAvail(d, 28 + i),
          ),
        },
      ],
    })),
    getClinicConfig: vi.fn(async () => ({ resources: [{ id: 'p_gi', kind: 'professional', name: 'Gi', active: true }] })),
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

describe('DEC-260 — fases da semana', () => {
  it('agrupa dias seguidos: passou, hoje, a seguir', () => {
    expect(weekPhases(['a1', 'a2', 'b', 'c1', 'c2'], 'b')).toEqual([
      { phase: 'past', span: 2 },
      { phase: 'today', span: 1 },
      { phase: 'future', span: 2 },
    ])
    expect(weekPhases(['b', 'c'], 'b')).toEqual([
      { phase: 'today', span: 1 },
      { phase: 'future', span: 1 },
    ])
  })
})

describe('DEC-260 — ocupação no mesmo período do livre', () => {
  const pro = (days: AgendaProfessionalAvailability['days']) => [{ professionalId: 'p', professionalName: 'Gi', days }]

  it('conta só o expediente que ainda não passou', () => {
    const load = weekOccupancy(
      pro([
        { ...dayAvail('d1', 28), openMinutes: 480, busyMinutes: 480, openMinutesAhead: 0, busyMinutesAhead: 0 },
        { ...dayAvail('d2', 29), openMinutes: 480, busyMinutes: 120, openMinutesAhead: 480, busyMinutesAhead: 120 },
      ]),
      ['d1', 'd2'],
      [],
    )
    expect(load).toMatchObject({ percent: 25, busyMinutes: 120, openMinutes: 480, basis: 'ahead', professionals: ['Gi'] })
  })

  it('dias que já passaram todos: conta o expediente inteiro e diz que é passado', () => {
    const load = weekOccupancy(
      pro([{ ...dayAvail('d1', 28), openMinutes: 400, busyMinutes: 100, openMinutesAhead: 0, busyMinutesAhead: 0 }]),
      ['d1'],
      [],
    )
    expect(load).toMatchObject({ percent: 25, basis: 'past' })
  })
})

describe('DEC-260 — passado, hoje e futuro na grade', () => {
  it('passado liso, hoje com o que passou até agora, hachura só no que vem', () => {
    const availability = [
      {
        professionalId: 'p',
        professionalName: 'Gi',
        days: [dayAvail('2026-10-27', 27), dayAvail('2026-10-28', 28), dayAvail('2026-10-29', 29)],
      },
    ]
    render(
      <AgendaWeekGrid
        weekDays={['2026-10-27', '2026-10-28', '2026-10-29']}
        today="2026-10-28"
        timezone={TZ}
        now={FIXED_NOW}
        byDay={new Map()}
        availability={availability}
        professionals={[{ id: 'p', name: 'Gi' }]}
        selected={[]}
        range={{ startHour: 8, endHour: 18 }}
        onOpen={() => {}}
        onOpenDay={() => {}}
      />,
    )
    const [past, today, next] = [...document.querySelectorAll('.agenda-wgrid-col')] as HTMLElement[]
    expect(past!.className).toContain('agenda-wgrid-col--past')
    expect(past!.querySelectorAll('.agenda-wgrid-band')).toHaveLength(0)
    expect(today!.querySelector('.agenda-wgrid-elapsed')).toBeTruthy()
    // 08–09 já passou (são 11:20); fica só 17–18.
    expect(today!.querySelectorAll('.agenda-wgrid-band')).toHaveLength(1)
    expect(next!.querySelectorAll('.agenda-wgrid-band')).toHaveLength(2)
    const phases = [...document.querySelectorAll('.agenda-wgrid-phase:not(.agenda-wgrid-phase--gutter)')].map((p) => p.textContent)
    expect(phases).toEqual(['Já passou', 'Hoje', 'Próximos dias'])
  })
})

describe('DEC-260 — a Semana começa hoje', () => {
  it('pede sete dias a contar de hoje e o resumo diz de quando e de quem', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="week" />)
    const summary = await screen.findByRole('region', { name: 'Resumo nos próximos 7 dias' })
    expect(api.queryAgenda).toHaveBeenCalledWith('t', { date: '2026-10-28', view: 'week', weekStart: 'date' }, expect.anything())
    // DEC-261: a grade traz dias antes e depois; o de hoje é o primeiro à vista.
    const current = document.querySelector('.agenda-wgrid-head[aria-current="date"]') as HTMLElement
    expect(current.dataset.wday).toBe('2026-10-28')
    expect(within(summary).getByText('Ocupação nos próximos 7 dias')).toBeTruthy()
    // 60 de 340 + 6 × 480 = 3220 min de expediente que falta.
    expect(within(summary).getByText('2%')).toBeTruthy()
    expect(within(summary).getByText(/Ocupado: 1 h de 53 h 40 de expediente, de agora até ter 03/)).toBeTruthy()
    expect(within(summary).getByText('Livre nos próximos 7 dias')).toBeTruthy()
  })
})

describe('DEC-260 — o mês pequeno marca os sete dias à vista', () => {
  it('faixa contínua que corta no domingo e recomeça na segunda', () => {
    render(
      <AgendaMiniMonth
        date="2026-12-10"
        today="2026-12-10"
        timezone={TZ}
        marks={new Map()}
        onPick={() => {}}
        onViewMonth={() => {}}
        range={['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']}
      />,
    )
    const cell = (n: number) => screen.getByRole('button', { name: new RegExp(`^.*, ${n} de dezembro`) }).parentElement!
    expect(document.querySelectorAll('.agenda-month-cell--range')).toHaveLength(7)
    expect(cell(10).className).toContain('agenda-month-cell--start')
    expect(cell(13).className).toContain('agenda-month-cell--end')
    expect(cell(14).className).toContain('agenda-month-cell--start')
    expect(cell(16).className).toContain('agenda-month-cell--end')
    expect(cell(9).className).not.toContain('agenda-month-cell--range')
    expect(screen.getByRole('button', { name: /12 de dezembro.*, à vista$/ })).toBeTruthy()
  })
})
