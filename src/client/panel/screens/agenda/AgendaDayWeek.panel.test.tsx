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
    getAppointment: vi.fn(async () => ({
      id: 'a1',
      status: 'confirmed',
      version: 1,
      serviceName: 'Depilação a laser',
      professionalName: 'Dra. Paula',
      roomResourceName: 'Sala 1',
      contactLabel: 'Laura Pires',
      startsAt: at(9, 0),
      endsAt: at(9, 30),
      events: [],
    })),
    listAppointmentReasons: vi.fn(async () => []),
    getAppointmentPaidSignal: vi.fn(async () => null),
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

const dayRoute = expect.objectContaining({
  kind: 'area',
  area: 'agenda',
  section: 'dia',
  date: '2026-10-28',
})


/** DEC-262: com várias profissionais o Dia é uma linha por profissional (`.agenda-dteam`). */
const dayView = () => document.querySelector('.agenda-grid, .agenda-dteam') as HTMLElement

describe('Agenda — o horário aberto no Dia do desktop (DEC-372 (1))', () => {
  it('abre por baixo da linha do tempo, ao lado de «Precisa de você», sem tapar o dia', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" openId="a1" />)
    const panel = await screen.findByRole('region', { name: 'Horário' })
    expect(await within(panel).findByText('Depilação a laser')).toBeTruthy()
    expect(within(panel).getByRole('heading', { name: 'Horário' })).toBeTruthy()
    expect(dayView()).toBeTruthy()
    expect(panel.getAttribute('tabindex')).toBe('-1')
    expect(panel.closest('.agenda-dayfoot')).toBeTruthy()
    // Nada por cima: nem o painel fixo nem a coluna do mês.
    expect(document.querySelector('.detail-drawer')).toBeNull()
    expect(screen.queryByRole('complementary', { name: 'Contexto da agenda' })).toBeNull()
    expect(screen.getByRole('heading', { name: /Precisa de você/ })).toBeTruthy()
  })

  it('× e Esc fecham o horário e voltam à rota do dia', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" openId="a1" />)
    const panel = await screen.findByRole('region', { name: 'Horário' })
    fireEvent.click(await within(panel).findByRole('button', { name: 'Fechar horário' }))
    expect(navigatePanel).toHaveBeenLastCalledWith(dayRoute)
    navigatePanel.mockClear()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(navigatePanel).toHaveBeenLastCalledWith(dayRoute)
  })

  it('Esc devolve o foco ao bloco que abriu o horário', async () => {
    const api = mockApi()
    const view = render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await waitFor(() => expect(dayView()).toBeTruthy())
    const block = await within(dayView()).findByLabelText(/^09:00, Laura Pires/)
    block.focus()
    fireEvent.click(block)
    expect(navigatePanel).toHaveBeenLastCalledWith(expect.objectContaining({ section: 'compromisso', appointmentId: 'a1' }))
    view.rerender(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" openId="a1" />)
    const panel = await screen.findByRole('region', { name: 'Horário' })
    await waitFor(() => expect(document.activeElement).toBe(panel))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(navigatePanel).toHaveBeenLastCalledWith(dayRoute)
    expect(document.activeElement).toBe(block)
  })

  it('tocar de novo no item aberto fecha; noutro item abre esse', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" openId="a1" />)
    await screen.findByRole('region', { name: 'Horário' })
    const grid = dayView()
    fireEvent.click(within(grid).getByLabelText(/Laura Pires/))
    expect(navigatePanel).toHaveBeenLastCalledWith(dayRoute)
    fireEvent.click(within(grid).getByLabelText(/Carla Mendes/))
    expect(navigatePanel).toHaveBeenLastCalledWith(
      expect.objectContaining({ section: 'compromisso', appointmentId: 'a2' }),
    )
  })

  it('na Semana o horário abre na gaveta comum do detalhe (DEC-372 (3))', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" openId="a1" />)
    const panel = await screen.findByRole('dialog', { name: 'Marcação' })
    expect(panel.classList.contains('detail-drawer')).toBe(true)
    expect(panel.getAttribute('aria-modal')).toBeNull()
    expect(await within(panel).findByRole('button', { name: 'Fechar marcação' })).toBeTruthy()
    expect(screen.getByRole('complementary', { name: 'Contexto da agenda' })).toBeTruthy()
  })

  it('na Semana, Esc fecha a gaveta e devolve o foco ao bloco que a abriu', async () => {
    // Uma profissional só: a Semana é a grade de horas, com um bloco por marcação (DEC-270).
    const api = mockApi() as unknown as Record<string, unknown>
    api.getClinicConfig = vi.fn(async () => ({
      resources: [{ id: 'p_paula', kind: 'professional', name: 'Dra. Paula', active: true }],
    }))
    const view = render(<AgendaDayWeek tenantId="t" api={api as unknown as PanelApi} generation={1} view="week" />)
    const block = await screen.findByLabelText(/^09:00, Laura Pires/)
    block.focus()
    fireEvent.click(block)
    expect(navigatePanel).toHaveBeenLastCalledWith(expect.objectContaining({ section: 'compromisso', appointmentId: 'a1' }))
    view.rerender(<AgendaDayWeek tenantId="t" api={api as unknown as PanelApi} generation={1} view="week" openId="a1" />)
    const panel = await screen.findByRole('dialog', { name: 'Marcação' })
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(navigatePanel).toHaveBeenLastCalledWith(expect.objectContaining({ area: 'agenda', section: 'semana' }))
    view.rerender(<AgendaDayWeek tenantId="t" api={api as unknown as PanelApi} generation={1} view="week" />)
    expect(screen.queryByRole('dialog', { name: 'Marcação' })).toBeNull()
    expect(document.activeElement).toBe(block)
  })

  it('abaixo de 1280 px não há painel por cima', async () => {
    wideScreen = false
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" openId="a1" />)
    await waitFor(() => expect(dayView()).toBeTruthy())
    expect(screen.queryByRole('dialog', { name: 'Marcação' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Horário' })).toBeNull()
  })
})

describe('Agenda — o horário aberto traz a ação que o estado pede (DEC-372 (1))', () => {
  const detail = (over: Record<string, unknown>) => ({
    id: 'a1',
    status: 'confirmed',
    version: 1,
    serviceName: 'Depilação a laser',
    professionalName: 'Dra. Paula',
    roomResourceName: 'Sala 1',
    contactLabel: 'Laura Pires',
    conversationId: 'cv_1',
    startsAt: at(9, 0),
    endsAt: at(9, 30),
    attendance: null,
    events: [],
    ...over,
  })
  const withDetail = (over: Record<string, unknown>) => {
    const api = mockApi() as unknown as Record<string, unknown>
    api.getAppointment = vi.fn(async () => detail(over))
    api.setAppointmentAttendance = vi.fn(async () => ({ id: 'a1', attendance: 'arrived', version: 2 }))
    return api as unknown as PanelApi
  }
  const open = async (api: PanelApi) => {
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" openId="a1" canMarkAttendance />)
    const panel = await screen.findByRole('region', { name: 'Horário' })
    await within(panel).findByText('Depilação a laser')
    return panel
  }

  it('presença por marcar: «Chegou» e «Não veio», e depois Abrir conversa, Remarcar e Cancelar horário', async () => {
    const api = withDetail({})
    const panel = await open(api)
    const presence = within(panel).getByRole('region', { name: 'Presença' })
    expect(within(presence).getByRole('button', { name: /Chegou/ })).toBeTruthy()
    expect(within(presence).getByRole('button', { name: /Não veio/ })).toBeTruthy()
    for (const name of ['Abrir conversa', 'Remarcar', 'Cancelar horário']) {
      expect(within(panel).getByRole('button', { name })).toBeTruthy()
    }
    expect(within(panel).queryByRole('button', { name: 'Reagendar' })).toBeNull()
    fireEvent.click(within(presence).getByRole('button', { name: /Chegou/ }))
    await waitFor(() =>
      expect(api.setAppointmentAttendance).toHaveBeenCalledWith('t', 'a1', 'arrived', expect.anything()),
    )
  })

  it.each([
    ['ainda não começou', { startsAt: at(11, 0), endsAt: at(11, 30) }],
    ['já marcada «Chegou»', { attendance: 'arrived' }],
    ['já marcada «Não veio»', { attendance: 'no_show' }],
    ['cancelada', { status: 'cancelled' }],
  ])('sem presença por marcar (%s), não oferece «Chegou» nem «Não veio»', async (_label, over) => {
    const panel = await open(withDetail(over))
    expect(within(panel).queryByRole('button', { name: /^Chegou$/ })).toBeNull()
    expect(within(panel).queryByRole('button', { name: /^Não veio$/ })).toBeNull()
  })
})

describe('Agenda — deep link do compromisso', () => {
  it('focusDate noutro dia muda a vista para esse dia civil', async () => {
    const api = mockApi()
    render(
      <AgendaDayWeek
        tenantId="t"
        api={api}
        generation={1}
        view="day"
        openId="a_future"
        focusDate="2026-11-02"
      />,
    )
    await waitFor(() =>
      expect(api.queryAgenda).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ date: '2026-11-02' }),
        expect.anything(),
      ),
    )
    expect(screen.getAllByText(/Segunda, 2 de novembro/i).length).toBeGreaterThan(0)
  })

  it('compromisso no dia de hoje mantém a vista em hoje', async () => {
    const api = mockApi()
    render(
      <AgendaDayWeek
        tenantId="t"
        api={api}
        generation={1}
        view="day"
        openId="a1"
        focusDate="2026-10-28"
      />,
    )
    await waitFor(() =>
      expect(api.queryAgenda).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ date: '2026-10-28' }),
        expect.anything(),
      ),
    )
    expect(document.querySelector('.agenda-bar-badge')?.textContent).toBe('Hoje')
  })

  it('sem openId nem focusDate abre o dia de hoje', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await waitFor(() =>
      expect(api.queryAgenda).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ date: '2026-10-28' }),
        expect.anything(),
      ),
    )
  })

  it('openId sem focusDate sincroniza o dia via getAppointment', async () => {
    const futureStart = Date.UTC(2026, 10, 2, 18, 0, 0)
    const queryAgenda = vi.fn(async (_t: string, query: { date: string }) => {
      const civil = query.date
      const isFutureWeek = civil >= '2026-11-02'
      return {
        tenantId: 't',
        timezone: TZ,
        view: 'week' as const,
        date: civil,
        rangeStartsAt: isFutureWeek ? Date.UTC(2026, 10, 2, 3) : Date.UTC(2026, 9, 26, 3),
        rangeEndsAt: isFutureWeek ? Date.UTC(2026, 10, 9, 3) : Date.UTC(2026, 10, 2, 3),
        asOf: FIXED_NOW,
        appointments: isFutureWeek
          ? [
              {
                ...apt('a_future', 'Paulo', 'Depilação a laser', 15, 0, 30, 'p_paula', 'r_1'),
                startsAt: futureStart,
                endsAt: futureStart + 30 * 60_000,
                occupiesUntil: futureStart + 30 * 60_000,
              },
            ]
          : [apt('a1', 'Laura Pires', 'Depilação a laser', 9, 0, 30, 'p_paula', 'r_1')],
        holds: [],
      }
    })
    const api = {
      ...mockApi(),
      getAppointment: vi.fn(async () => ({
        id: 'a_future',
        status: 'confirmed',
        version: 1,
        serviceName: 'Depilação a laser',
        professionalName: 'Dra. Paula',
        roomResourceName: 'Sala 1',
        contactLabel: 'Paulo',
        startsAt: futureStart,
        endsAt: futureStart + 30 * 60_000,
        events: [],
      })),
      queryAgenda,
    } as unknown as PanelApi

    render(
      <AgendaDayWeek tenantId="t" api={api} generation={1} view="day" openId="a_future" />,
    )
    await waitFor(() =>
      expect(queryAgenda).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ date: '2026-11-02' }),
        expect.anything(),
      ),
    )
  })
})
