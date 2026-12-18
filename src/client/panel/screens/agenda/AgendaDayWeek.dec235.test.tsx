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

const PENDING_PIX = [
  {
    id: 'chg_1',
    contactLabel: 'Bruna Teste',
    conversationId: 'conv_9',
    professionalId: 'p_gi',
    roomResourceId: null,
    startsAt: at(11, 30),
    endsAt: at(12, 30),
    expiresAt: at(10),
  },
]

/**
 * DEC-372 (1): «Precisa de você» vem do servidor (`waits`), a mesma lista do Início: aqui, a
 * presença por marcar de a1 (09:00, agora 09:30) e um wait por Pix pendente.
 */
function waitsOf(pendingPix: unknown[]) {
  return [
    {
      kind: 'attendance',
      key: 'attendance:a1',
      appointmentId: 'a1',
      contactLabel: 'Cliente a1',
      conversationId: null,
      professionalId: 'p_gi',
      startsAt: at(9),
    },
    ...(pendingPix as Array<Record<string, unknown>>).map((p) => ({
      kind: 'pix',
      key: `pix:${p.id as string}`,
      chargeId: p.id,
      contactLabel: p.contactLabel,
      conversationId: p.conversationId,
      professionalId: p.professionalId,
      startsAt: p.startsAt,
      expiresAt: p.expiresAt,
    })),
  ]
}

function mockApi(pendingPix: unknown[] = []) {
  const setAppointmentAttendance = vi.fn(async () => ({ attendance: 'arrived', version: 2 }))
  const api = {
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
      appointments: [apt('a1', 'p_gi', 'Gi', 9), apt('a2', 'p_paulo', 'Paulo', 14)],
      holds: [],
      pendingPix,
      waits: waitsOf(pendingPix),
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

/** DEC-372 (1): no Dia do desktop «Precisa de você» fica por baixo da linha do tempo. */
async function needsArea(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^Precisa de você/ })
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

describe('DEC-235 (2) e (3) — desktop', () => {
  beforeEach(() => stubWidth('desktop'))

  it('cada profissional tem a sua linha com os livres dela, e «+» abre o Agendar (DEC-262)', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" />)
    const giRow = await screen.findByRole('list', { name: 'Horários de Gi' })
    const gi = within(giRow).getByRole('listitem', { name: 'Livre 11:00–13:00, 2 h, Gi. Marcar nesse horário' })
    // Hoje às 09:30: o livre das 9–14 começa agora, nunca no passado.
    const paulo = screen.getByRole('list', { name: 'Horários de Paulo' })
    expect(within(paulo).getByRole('listitem', { name: 'Livre 09:30–14:00, 4 h 30, Paulo. Marcar nesse horário' })).toBeTruthy()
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
    const context = await needsArea()
    const needs = within(context).getByRole('heading', { name: 'Precisa de você · 1' })
    expect(needs).toBeTruthy()
    expect(within(context).getByText(/09:00 com Gi · começou há 30 min/)).toBeTruthy()
    fireEvent.click(within(context).getByRole('button', { name: 'Chegou: Cliente a1, 09:00' }))
    expect(setAppointmentAttendance).toHaveBeenCalledWith('t', 'a1', 'arrived', expect.anything())
  })

  it('a presença muda na hora, antes de o servidor responder', async () => {
    const { api, setAppointmentAttendance } = mockApi()
    setAppointmentAttendance.mockImplementation(() => new Promise(() => {}))
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" canMarkAttendance />)
    const context = await needsArea()
    fireEvent.click(within(context).getByRole('button', { name: 'Chegou: Cliente a1, 09:00' }))
    // Sem esperar a promessa: o horário deixa de estar por marcar e sai de «Precisa de você».
    expect(within(context).queryByRole('heading', { name: /Precisa de você · / })).toBeNull()
    expect(within(context).getByText('Ninguém espera por você.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Chegou: Cliente a1/ })).toBeNull()
  })

  it('se o servidor recusa, a presença volta ao que estava', async () => {
    const { api, setAppointmentAttendance } = mockApi()
    setAppointmentAttendance.mockImplementation(async () => {
      throw new Error('falhou')
    })
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" canMarkAttendance />)
    const context = await needsArea()
    fireEvent.click(within(context).getByRole('button', { name: 'Chegou: Cliente a1, 09:00' }))
    expect(await within(context).findByRole('heading', { name: 'Precisa de você · 1' })).toBeTruthy()
  })

  it('sem permissão de marcar presença, a presença por marcar não entra em «Precisa de você»', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi().api} generation={1} view="day" />)
    const context = await needsArea()
    expect(within(context).queryByRole('heading', { name: /Precisa de você · / })).toBeNull()
    expect(within(context).queryByRole('button', { name: /^Chegou:/ })).toBeNull()
  })
})

describe('DEC-236 — Pix pendente na Agenda', () => {
  it('desktop: «Precisa de você» lista o Pix pendente e abre a conversa; o livre mostra a nota', async () => {
    stubWidth('desktop')
    render(<AgendaDayWeek tenantId="t" api={mockApi(PENDING_PIX).api} generation={1} view="day" />)
    const context = await needsArea()
    // Sem permissão de marcar presença, só o Pix.
    expect(within(context).getByRole('heading', { name: 'Precisa de você · 1' })).toBeTruthy()
    expect(within(context).getByText('aguarda Pix', { exact: false })).toBeTruthy()
    expect(within(context).getByText('11:30 com Gi · vence às 10:00')).toBeTruthy()
    fireEvent.click(within(context).getByRole('button', { name: 'Abrir conversa: Bruna Teste, Pix pendente às 11:30' }))
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'conv_9' }),
    )
    // O livre continua livre e com «+» (DEC-047): só ganha a nota.
    expect(
      within(screen.getByRole('list', { name: 'Horários de Gi' })).getByRole('listitem', {
        name: 'Livre 11:00–13:00, 2 h, Gi, Pix pendente às 11:30. Marcar nesse horário',
      }),
    ).toBeTruthy()
    expect(
      within(screen.getByRole('list', { name: 'Horários de Paulo' })).getByRole('listitem', {
        name: 'Livre 09:30–14:00, 4 h 30, Paulo. Marcar nesse horário',
      }),
    ).toBeTruthy()
  })


  it('só leitura não mostra o Pix pendente', async () => {
    stubWidth('desktop')
    render(<AgendaDayWeek tenantId="t" api={mockApi(PENDING_PIX).api} generation={1} view="day" readOnly />)
    const context = await screen.findByRole('complementary', { name: 'Contexto da agenda' })
    expect(within(context).queryByText(/aguarda Pix/)).toBeNull()
  })

  it('cliente excluída: o Pix fica na lista, sem «Abrir conversa» (DEC-236 (4))', async () => {
    stubWidth('desktop')
    const deleted = [{ ...(PENDING_PIX[0] as object), contactLabel: 'Cliente excluída', conversationId: null }]
    render(<AgendaDayWeek tenantId="t" api={mockApi(deleted).api} generation={1} view="day" />)
    const context = await needsArea()
    expect(within(context).getByText('Cliente excluída')).toBeTruthy()
    expect(within(context).getByText('11:30 com Gi · vence às 10:00')).toBeTruthy()
    expect(within(context).queryByRole('button', { name: /Abrir conversa/ })).toBeNull()
  })
})
