// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

import { AgendaDayWeek } from './AgendaDayWeek'
import { useAgendarContext } from './agendarContext'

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

describe('Agenda — dia no celular', () => {
  it('lista cronológica: sala de 1 lugar solta; sala compartilhada com as pessoas e «2/3»', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    expect(await screen.findByText('Laura Pires')).toBeTruthy()
    const room = screen.getByRole('region', { name: /Sala Bem-estar.*2 de 3 lugares/ })
    expect(within(room).getByText('Carla Mendes')).toBeTruthy()
    expect(within(room).getByText('Marina Alves')).toBeTruthy()
    expect(within(room).getByText('1 lugar livre')).toBeTruthy()
  })

  it('DEC-316: só os horários — sem faixa da semana, resumo, «Quem atende» nem «Precisa de você»', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText('Laura Pires')
    expect(screen.queryByRole('group', { name: 'Dias da semana' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Dra\. Paula, 1 horário/ })).toBeNull()
    expect(document.querySelector('.agenda-summary')).toBeNull()
    expect(document.querySelector('.agenda-needs')).toBeNull()
    // O cartão diz quem atende e a sala; a duração em vez de «até».
    expect(screen.getByText('Paula · Sala 1')).toBeTruthy()
    expect(screen.getByText(/Depilação a laser · 30 min/)).toBeTruthy()
  })

  it('DEC-316: o dia é o título; ‹ › mudam de dia; fora de hoje, o botão «Hoje» volta a hoje', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await screen.findByText('Laura Pires')
    expect(screen.getByRole('heading', { level: 2, name: 'Hoje' })).toBeTruthy()
    expect(screen.getByText('qua, 28 out')).toBeTruthy()
    // DEC-330: uma fila de dias lado a lado em volta do dia; só o dia é lido.
    const panels = [...document.querySelectorAll('.agenda-pager-panel')]
    expect(panels).toHaveLength(15)
    expect(panels.filter((p) => !p.hasAttribute('inert')).map((p) => p.getAttribute('data-day'))).toEqual(['2026-10-28'])
    expect(panels[6]!.getAttribute('data-day')).toBe('2026-10-27')
    expect(panels[0]!.hasAttribute('inert')).toBe(true)
    expect(screen.queryByRole('button', { name: 'Voltar a hoje' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dia seguinte' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Amanhã' })).toBeTruthy()
    const hoje = screen.getByRole('button', { name: 'Voltar a hoje' })
    expect(hoje.textContent).toBe('Hoje')
    fireEvent.click(hoje)
    expect(await screen.findByRole('heading', { level: 2, name: 'Hoje' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dia anterior' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Ontem' })).toBeTruthy()
  })

  it('DEC-328: a meio do deslize o título já é o dia que passou do meio; recuar devolve o dia', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await screen.findByText('Laura Pires')
    const pager = document.querySelector('.agenda-pager') as HTMLElement
    const mid = pager.children[7] as HTMLElement
    Object.defineProperty(pager, 'clientWidth', { configurable: true, value: 390 })
    Object.defineProperty(mid, 'offsetWidth', { configurable: true, value: 390 })
    Object.defineProperty(mid, 'offsetLeft', { configurable: true, value: 7 * 390 })
    const calls = (api.queryAgenda as ReturnType<typeof vi.fn>).mock.calls.length
    // Dedo no ecrã: o título segue o dedo, a data não muda.
    fireEvent.touchStart(pager, { touches: [{ clientX: 200, clientY: 300 }] })
    pager.scrollLeft = 7 * 390 + 250
    fireEvent.scroll(pager)
    expect(await screen.findByRole('heading', { level: 2, name: 'Amanhã' })).toBeTruthy()
    expect(screen.getByText('qui, 29 out')).toBeTruthy()
    // Ainda não encaixou: nada se pede ao servidor.
    expect((api.queryAgenda as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)
    pager.scrollLeft = 7 * 390 + 100
    fireEvent.scroll(pager)
    expect(await screen.findByRole('heading', { level: 2, name: 'Hoje' })).toBeTruthy()
  })

  it('DEC-316: o Dia do celular pede sete dias em torno do dia, para o vizinho já ter dados', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)
    await screen.findByText('Laura Pires')
    expect(api.queryAgenda).toHaveBeenCalledWith(
      't',
      { date: '2026-10-25', view: 'week', weekStart: 'date' },
      expect.anything(),
    )
  })

  it('DEC-341: sem «Agendar» na tela; a barra de baixo recebe o dia que está a ver', async () => {
    const { unmount } = render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText('Laura Pires')
    expect(screen.queryByRole('button', { name: /^Agendar/ })).toBeNull()
    expect(document.querySelector('.agenda-fab')).toBeNull()
    const { result } = renderHook(() => useAgendarContext('t'))
    expect(result.current).toEqual({ tenantId: 't', date: '2026-10-28' })
    unmount()
    expect(result.current).toBeNull()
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
    expect((await screen.findAllByText('Nenhum horário neste dia.')).length).toBeGreaterThan(0)
    expect(document.querySelector('.agenda-empty')).toBeNull()
    expect(screen.queryByText(/Nenhum horário marcado/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Agendar horário' })).toBeNull()
  })

  it('DEC-316: semana no celular é a grade que rola; tocar num dia abre o Dia', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    expect(await screen.findByRole('heading', { level: 2, name: '28–30 out' })).toBeTruthy()
    expect(screen.getByText('De hoje em diante')).toBeTruthy()
    expect(document.querySelector('.agenda-wgrid-strip--compact')).toBeTruthy()
    const head = await screen.findByRole('button', { name: /28 de outubro.*hoje.*Abrir o dia/ })
    fireEvent.click(head)
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'dia', area: 'agenda' }))
  })
})

describe('Agenda — novidades do cliente (DEC-248(2))', () => {
  afterEach(async () => {
    const { resetAgendaNovelties } = await import('../../agendaNovelties')
    resetAgendaNovelties()
  })

  it('DEC-316: no celular não há faixa de novidades; o «Novo» fica só no horário que o cliente mudou', async () => {
    const api = mockApi()
    const novelty = {
      appointmentId: 'a2',
      kind: 'booked' as const,
      occurredAt: FIXED_NOW - 60_000,
      startsAt: at(10),
      previousStartsAt: null,
      contactLabel: 'Carla Mendes',
      serviceName: 'Drenagem',
    }
    const list = api.listAgendaNovelties as unknown as ReturnType<typeof vi.fn>
    list.mockResolvedValue({ count: 1, items: [novelty] })
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" />)

    await waitFor(() => expect(screen.getAllByText('Novo')).toHaveLength(1))
    expect(screen.queryByRole('heading', { name: '1 novidade' })).toBeNull()
    expect(screen.queryByText('Marcar como vistas')).toBeNull()
  })

  it('a profissional em só leitura não pede novidades', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" readOnly />)
    await screen.findAllByText(/Laura Pires/)
    expect(api.listAgendaNovelties).not.toHaveBeenCalled()
  })
})
