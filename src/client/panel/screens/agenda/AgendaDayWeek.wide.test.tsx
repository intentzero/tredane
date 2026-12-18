// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 13, 0, 0) // 28/10/2026 10:00 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)

function apt(id: string, name: string, svc: string, h: number, m: number, dur: number, pro: string, room: string | null) {
  return {
    id,
    serviceId: 'svc',
    serviceName: svc,
    professionalId: pro,
    professionalName: pro === 'p_paula' ? 'Dra. Paula' : pro === 'p_livia' ? 'Lívia' : 'Bruna',
    roomResourceId: room,
    roomResourceName: room === 'r_bem' ? 'Sala Bem-estar' : room === 'r_1' ? 'Sala 1' : null,
    startsAt: at(h, m),
    endsAt: at(h, m) + dur * 60_000,
    occupiesUntil: at(h, m) + dur * 60_000,
    status: 'confirmed' as const,
    contactLabel: name,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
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
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 26, 3),
      rangeEndsAt: Date.UTC(2026, 10, 2, 3),
      asOf: FIXED_NOW,
      appointments: [
        apt('a1', 'Laura Pires', 'Depilação a laser', 9, 0, 30, 'p_paula', 'r_1'),
        apt('a2', 'Carla Mendes', 'Drenagem', 10, 0, 60, 'p_bruna', 'r_bem'),
        apt('a3', 'Marina Alves', 'Massagem', 10, 15, 60, 'p_livia', 'r_bem'),
      ],
      holds: [],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [
        { id: 'p_paula', kind: 'professional', name: 'Dra. Paula', active: true },
        { id: 'p_bruna', kind: 'professional', name: 'Bruna', active: true },
        { id: 'p_livia', kind: 'professional', name: 'Lívia', active: true },
        { id: 'r_1', kind: 'room', name: 'Sala 1', active: true, capacity: 1 },
        { id: 'r_bem', kind: 'room', name: 'Sala Bem-estar', active: true, capacity: 3 },
      ],
    })),
  } as unknown as PanelApi
}

let wideScreen = true

beforeEach(() => {
  wideScreen = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW)
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: wideScreen && q.includes('min-width: 1280'),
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


/** DEC-262: com várias profissionais o Dia é uma linha por profissional (`.agenda-dteam`). */
const dayView = () => document.querySelector('.agenda-grid, .agenda-dteam') as HTMLElement
/** O bloco da linha do tempo mostra o primeiro nome; o nome inteiro vai no rótulo. */
const shows = (el: HTMLElement, re: RegExp) => within(el).queryAllByLabelText(re).length > 0

/** DEC-372 (1): no Dia do desktop o mês abre a partir da data e os filtros a partir de «Filtrar». */
async function openMonth() {
  fireEvent.click(await screen.findByRole('button', { name: /Escolher outro dia$/ }))
  return screen.findByRole('dialog', { name: 'Escolher dia' })
}
async function openFilters() {
  fireEvent.click(await screen.findByRole('button', { name: /^Filtrar/ }))
  return screen.findByRole('dialog', { name: 'Filtrar a agenda' })
}

describe('Agenda — Dia no desktop (DEC-372 (1), quadro 4)', () => {
  it('o dia ocupa a largura: sem coluna de contexto; mês na data, filtros em «Filtrar», Agendar na barra (DEC-170)', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await waitFor(() => expect(dayView()).toBeTruthy())
    expect(screen.queryByRole('complementary', { name: 'Contexto da agenda' })).toBeNull()
    const nav = screen.getByRole('group', { name: 'Navegação de data' })
    expect(within(nav).getByRole('button', { name: 'Hoje' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: /^Quarta, 28 de outubro/ })).toBeTruthy()
    const month = await openMonth()
    expect(within(month).getByRole('group', { name: 'Escolher o dia' })).toBeTruthy()
    // Dias do mês vizinho só completam a grade: esbatidos e fora da leitura de ecrã.
    const outside = month.querySelectorAll('.agenda-month-out')
    expect(outside.length).toBeGreaterThan(0)
    outside.forEach((d) => expect(d.getAttribute('aria-hidden')).toBe('true'))
    fireEvent.keyDown(month, { key: 'Escape' })
    const filters = await openFilters()
    expect(within(filters).getByRole('group', { name: 'Filtrar por profissional' })).toBeTruthy()
    expect(within(filters).getByRole('group', { name: 'Filtrar por sala' })).toBeTruthy()
    expect(within(filters).getByRole('button', { name: /^Sala 1, \d+ horári/ })).toBeTruthy()
    expect(shows(dayView(), /Laura Pires/)).toBe(true)
    expect(document.querySelector('.agenda-weekstrip')).toBeNull()
  })

  it('o dia marcado no mês é o da grade e escolher outro pede a agenda desse dia', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await screen.findByLabelText(/Laura Pires/)
    const month = await openMonth()
    const today = within(month).getByRole('button', { name: /, 28 de outubro/ })
    expect(today.getAttribute('aria-pressed')).toBe('true')
    expect(today.getAttribute('aria-current')).toBe('date')
    fireEvent.click(within(month).getByRole('button', { name: 'Próximo mês' }))
    fireEvent.click(await within(month).findByRole('button', { name: /, 3 de novembro/ }))
    await waitFor(() =>
      expect(api.queryAgenda).toHaveBeenLastCalledWith(
        't',
        expect.objectContaining({ date: '2026-11-03' }),
        expect.anything(),
      ),
    )
  })

  it('filtro por sala vale para a grade; «Limpar filtros» volta a tudo', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByLabelText(/Laura Pires/)
    let filters = await openFilters()
    fireEvent.click(await within(filters).findByRole('button', { name: /^Sala 1,/ }))
    expect(shows(dayView(), /Carla Mendes/)).toBe(false)
    expect(shows(dayView(), /Laura Pires, Depilação a laser/)).toBe(true)
    // O botão diz quantos filtros estão ligados.
    fireEvent.keyDown(filters, { key: 'Escape' })
    expect(await screen.findByRole('button', { name: 'Filtrar, 1 filtro' })).toBeTruthy()
    filters = await openFilters()
    fireEvent.click(within(filters).getByRole('button', { name: 'Limpar filtros' }))
    await waitFor(() => expect(shows(dayView(), /Carla Mendes, Drenagem/)).toBe(true))
  })

  it('«Agendar» da barra leva o dia que está a ver', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await waitFor(() => expect(dayView()).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Agendar' }))
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(
        expect.objectContaining({ section: 'agendar', date: '2026-10-28' }),
      ),
    )
  })

  it('DEC-316: «Agendar» na Semana guarda a origem, para o «Voltar» regressar à Semana', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Agendar' }))
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'agendar', fromWeek: true })),
    )
  })

  it('dia sem horários não mostra a faixa «Nenhum horário…» nem «Agendar horário»', async () => {
    const api = mockApi()
    ;(api.queryAgenda as ReturnType<typeof vi.fn>).mockResolvedValue({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 26, 3),
      rangeEndsAt: Date.UTC(2026, 10, 2, 3),
      asOf: FIXED_NOW,
      appointments: [],
      holds: [],
    })
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await waitFor(() => expect(dayView()).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Agendar' })).toBeTruthy()
    expect(document.querySelector('.agenda-empty')).toBeNull()
    expect(screen.queryByText(/Nenhum horário marcado/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Agendar horário' })).toBeNull()
    expect(dayView()).toBeTruthy()
  })

  it('o mês marca o dia com um ponto, igual para uma ou várias, e o filtro tira o que não entra', async () => {
    const atDay = (day: number, h: number) => Date.UTC(2026, 9, day, h + 3, 0)
    const one = (id: string, day: number, h: number, pro: string, room: string | null, status: 'confirmed' | 'cancelled' = 'confirmed') => ({
      ...apt(id, id, 'Massagem', 9, 0, 30, pro, room),
      startsAt: atDay(day, h),
      endsAt: atDay(day, h) + 30 * 60_000,
      occupiesUntil: atDay(day, h) + 30 * 60_000,
      status,
    })
    const api = mockApi()
    ;(api.queryAgenda as ReturnType<typeof vi.fn>).mockImplementation(async (_t: string, query: { view?: string }) => {
      if (query.view === 'month') {
        return {
          tenantId: 't',
          timezone: TZ,
          view: 'month',
          date: '2026-10-01',
          rangeStartsAt: Date.UTC(2026, 9, 1, 3),
          rangeEndsAt: Date.UTC(2026, 10, 1, 3),
          asOf: FIXED_NOW,
          appointments: [
            one('m1', 4, 9, 'p_paula', 'r_1'),
            one('m2', 11, 9, 'p_bruna', 'r_bem'),
            one('m3', 11, 11, 'p_livia', 'r_bem'),
            one('m4', 11, 14, 'p_paula', 'r_bem'),
            one('m5', 18, 9, 'p_paula', 'r_1', 'cancelled'),
            one('m6', 28, 10, 'p_paula', 'r_1'),
          ],
          holds: [
            {
              id: 'h1',
              status: 'active',
              opportunityId: null,
              conversationId: 'c1',
              contactId: 'ct',
              contactName: 'Ana',
              serviceId: 'svc',
              serviceName: 'Massagem',
              professionalId: 'p_paula',
              professionalName: 'Dra. Paula',
              durationMinutes: 60,
              windowStartsAt: atDay(20, 9),
              windowEndsAt: atDay(20, 12),
              confirmBy: null,
              appointmentId: null,
              responsibleClerkUserId: null,
              responsibleDisplayName: null,
              createdAt: atDay(20, 9),
              updatedAt: atDay(20, 9),
              resolvedAt: null,
              expiredAt: null,
              cancelledAt: null,
              alertDismissedAt: null,
            },
          ],
        }
      }
      return {
        tenantId: 't',
        timezone: TZ,
        view: 'week',
        date: '2026-10-28',
        rangeStartsAt: Date.UTC(2026, 9, 26, 3),
        rangeEndsAt: Date.UTC(2026, 10, 2, 3),
        asOf: FIXED_NOW,
        appointments: [apt('a1', 'Laura Pires', 'Depilação a laser', 9, 0, 30, 'p_paula', 'r_1')],
        holds: [],
      }
    })
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await screen.findByLabelText(/Laura Pires/)
    let context = await openMonth()
    const day = async (fragment: RegExp) => within(context).findByRole('button', { name: fragment })
    const dot = (button: HTMLElement) => button.querySelectorAll('.agenda-month-dot')

    const d4 = await day(/, 4 de outubro, 1 marcação/)
    const d11 = await day(/, 11 de outubro, 3 marcações/)
    expect(dot(d4)).toHaveLength(1)
    expect(dot(d11)).toHaveLength(1)
    expect(dot(d4)[0]?.getAttribute('aria-hidden')).toBe('true')

    const d18 = await day(/, 18 de outubro, sem marcações/)
    expect(dot(d18)).toHaveLength(0)

    const selected = await day(/, 28 de outubro, 1 marcação/)
    expect(selected.getAttribute('aria-pressed')).toBe('true')
    expect(dot(selected)).toHaveLength(1)

    const held = await day(/, 20 de outubro, 1 marcação/)
    expect(dot(held)).toHaveLength(1)

    fireEvent.keyDown(context, { key: 'Escape' })
    const filters = await openFilters()
    fireEvent.click(await within(filters).findByRole('button', { name: /^Sala 1,/ }))
    fireEvent.keyDown(filters, { key: 'Escape' })
    context = await openMonth()
    expect(dot(await day(/, 4 de outubro, 1 marcação/))).toHaveLength(1)
    expect(dot(await day(/, 11 de outubro, sem marcações/))).toHaveLength(0)
    expect(dot(await day(/, 20 de outubro, sem marcações/))).toHaveLength(0)
  })

  it('abaixo de 1280 px não há coluna de contexto', async () => {
    wideScreen = false
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await waitFor(() => expect(dayView()).toBeTruthy())
    expect(screen.queryByRole('complementary', { name: 'Contexto da agenda' })).toBeNull()
  })
})

describe('Agenda — presença no grid acima da linha agora', () => {
  it('horário já começado ganha wrap --attendance e Chegou chama a API', async () => {
    const setAppointmentAttendance = vi.fn(async () => ({
      id: 'a1',
      attendance: 'arrived' as const,
      version: 2,
    }))
    const api = {
      ...mockApi(),
      setAppointmentAttendance,
    } as unknown as PanelApi

    render(
      <AgendaDayWeek
        tenantId="t"
        api={api}
        generation={1}
        view="day"
        canMarkAttendance
      />,
    )
    await screen.findByLabelText(/^09:00, Laura Pires/)
    // DEC-262: «Todas» é uma linha por profissional; o bloco diz «Marcar presença» no rótulo.
    expect(screen.getByRole('listitem', { name: /^09:00, Laura Pires, .*Marcar presença$/ })).toBeTruthy()
    // Com uma profissional escolhida, a grade de horas dela marca a presença no próprio bloco.
    fireEvent.click(screen.getByRole('button', { name: 'Ver só Dra. Paula' }))
    const grid = document.querySelector('.agenda-grid') as HTMLElement
    // 9:00 e 10:00 (agora = 10:00) pedem presença; o wrap leva --attendance acima da linha.
    const wraps = grid.querySelectorAll('.agenda-block-wrap--attendance')
    expect(wraps.length).toBeGreaterThanOrEqual(1)
    expect(document.querySelector('.agenda-now')).toBeTruthy()
    const laura = within(grid).getByText(/Laura Pires/).closest('.agenda-block-wrap') as HTMLElement
    expect(laura.classList.contains('agenda-block-wrap--attendance')).toBe(true)
    fireEvent.click(within(laura).getByRole('button', { name: 'Chegou' }))
    await waitFor(() =>
      expect(setAppointmentAttendance).toHaveBeenCalledWith(
        't',
        'a1',
        'arrived',
        expect.anything(),
      ),
    )
  })
})
