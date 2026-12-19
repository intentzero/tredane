// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import type { AgendarPick, AgendarSelection } from './agendarGhost'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

/** O painel do Agendar é testado no `AgendarScreen.test.tsx`; aqui só a ligação com a agenda. */
const panelProps = vi.hoisted(() => ({
  current: null as null | {
    onClose: () => void
    onSelection: (s: AgendarSelection | null) => void
    pick: AgendarPick | null
  },
}))
vi.mock('./AgendarScreen', () => ({
  AgendarScreen: (p: { panel?: typeof panelProps.current }) => {
    panelProps.current = p.panel ?? null
    return <div data-testid="agendar-panel">{p.panel?.pick ? `pick ${p.panel.pick.date} ${p.panel.pick.time}` : 'sem pick'}</div>
  },
}))

import { AgendaDayWeek } from './AgendaDayWeek'

const TZ = 'America/Sao_Paulo'
const FIXED_NOW = Date.UTC(2026, 9, 28, 11, 0, 0) // qua 28/10/2026 08:00 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)

function mockApi(): PanelApi {
  return {
    listAgendaNovelties: vi.fn(async () => ({ count: 0, items: [] })),
    markAgendaSeen: vi.fn(async () => ({ ok: true })),
    getMemberPreferences: vi.fn(async () => ({})),
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 26, 3),
      rangeEndsAt: Date.UTC(2026, 10, 2, 3),
      asOf: FIXED_NOW,
      appointments: [
        {
          id: 'a1',
          serviceId: 'svc',
          serviceName: 'Drenagem',
          professionalId: 'p_ana',
          professionalName: 'Dra. Ana',
          roomResourceId: null,
          roomResourceName: null,
          startsAt: at(9),
          endsAt: at(10),
          occupiesUntil: at(10),
          status: 'confirmed',
          contactLabel: 'Laura Pires',
          contactId: null,
          conversationId: null,
          opportunityId: null,
          version: 1,
          changeReason: null,
        },
      ],
      holds: [],
      availability: [
        {
          professionalId: 'p_ana',
          professionalName: 'Dra. Ana',
          days: [
            {
              date: '2026-10-28',
              openMinutes: 600,
              busyMinutes: 60,
              openMinutesAhead: 600,
              busyMinutesAhead: 60,
              windows: [{ startsAt: at(8), endsAt: at(18) }],
              free: [{ startsAt: at(14), endsAt: at(16) }],
              blocks: [],
            },
          ],
        },
      ],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [{ id: 'p_ana', kind: 'professional', name: 'Dra. Ana', active: true }],
    })),
  } as unknown as PanelApi
}

let width = 1100

beforeEach(() => {
  width = 1100
  panelProps.current = null
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW)
  vi.stubGlobal('matchMedia', (q: string) => {
    const min = /min-width: (\d+)/.exec(q)
    const max = /max-width: ([\d.]+)/.exec(q)
    return {
      matches: (!min || width >= Number(min[1])) && (!max || width <= Number(max[1])),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }
  })
})

afterEach(() => {
  cleanup()
  navigatePanel.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('DEC-320 — Agendar ao lado da agenda (desktop, a partir de 1024 px)', () => {
  it('o painel abre à direita e a agenda continua à vista', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" agendar />)
    const aside = await screen.findByRole('complementary', { name: 'Agendar horário' })
    expect(within(aside).getByTestId('agendar-panel')).toBeTruthy()
    expect(document.querySelector('.agenda-with-agendar > .agenda-day')).toBeTruthy()
    expect(await screen.findByText(/Laura Pires/)).toBeTruthy()
  })

  it('clicar num livre da agenda preenche «Quando» no painel, sem sair do Agendar', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" agendar />)
    const free = await screen.findByRole('listitem', { name: /^Livre 14:00–16:00.*Marcar nesse horário/ })
    fireEvent.click(free)
    expect(await screen.findByText('pick 2026-10-28 14:00')).toBeTruthy()
    expect(panelProps.current?.pick).toMatchObject({ date: '2026-10-28', time: '14:00', professionalId: 'p_ana' })
    expect(navigatePanel).not.toHaveBeenCalled()
  })

  it('o horário escolhido no painel aparece tracejado na agenda e some ao limpar', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" agendar />)
    await screen.findByText(/Laura Pires/)
    await waitFor(() => expect(panelProps.current).not.toBeNull())
    act(() =>
      panelProps.current!.onSelection({
        slot: {
          startsAt: at(14),
          endsAt: at(14, 45),
          professionalId: 'p_ana',
          professionalName: 'Dra. Ana',
          roomResourceId: null,
          roomResourceName: null,
        },
        serviceName: 'Limpeza',
        contactLabel: 'Marina Souza',
      }),
    )
    const ghost = await screen.findByRole('listitem', { name: /^Horário escolhido, ainda não marcado: 14:00, Limpeza, com Dra\. Ana/ })
    expect(ghost.className).toContain('agenda-ghost')
    expect(ghost.querySelector('button')).toBeNull()
    act(() => panelProps.current!.onSelection(null))
    await waitFor(() => expect(document.querySelector('.agenda-ghost')).toBeNull())
  })

  it('na Semana o horário escolhido também aparece tracejado; Dia · Semana não fecha o painel', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" agendar />)
    await screen.findByText(/Laura Pires/)
    fireEvent.click(screen.getByRole('radio', { name: 'Semana' }))
    await waitFor(() => expect(document.querySelector('.agenda-wgrid-body, .agenda-wteam')).toBeTruthy())
    expect(navigatePanel).not.toHaveBeenCalled()
    expect(screen.getByRole('complementary', { name: 'Agendar horário' })).toBeTruthy()
    act(() =>
      panelProps.current!.onSelection({
        slot: {
          startsAt: at(14),
          endsAt: at(14, 45),
          professionalId: 'p_ana',
          professionalName: 'Dra. Ana',
          roomResourceId: null,
          roomResourceName: null,
        },
        serviceName: 'Limpeza',
        contactLabel: null,
      }),
    )
    expect(await screen.findByRole('listitem', { name: /^Horário escolhido, ainda não marcado: 14:00/ })).toBeTruthy()
    // O tracejado ainda não é marcação: o resumo da semana conta só a que existe.
    expect(document.querySelector('.agenda-wsum')?.textContent).toMatch(/1\s*marcação/)
  })

  it('sem a rota do Agendar não há painel', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    await screen.findByText(/Laura Pires/)
    expect(screen.queryByRole('complementary', { name: 'Agendar horário' })).toBeNull()
  })
})

/**
 * Classe do defeito: um estado da agenda que retornava antes de montar o painel (carregando, erro)
 * deixava a rota `/agenda/agendar` só com a agenda. O painel tem de estar em todo estado da grade,
 * nas duas vistas.
 */
describe('DEC-320 — o painel do Agendar não depende do estado da agenda', () => {
  const states = {
    carregando: (api: PanelApi) => {
      api.queryAgenda = vi.fn(() => new Promise(() => {})) as unknown as PanelApi['queryAgenda']
    },
    erro: (api: PanelApi) => {
      api.queryAgenda = vi.fn(async () => {
        throw new Error('falhou')
      }) as unknown as PanelApi['queryAgenda']
    },
    pronta: () => {},
  } as const
  for (const view of ['day', 'week'] as const) {
    for (const [name, apply] of Object.entries(states)) {
      it(`${view}: com a agenda ${name}, o painel já está ao lado`, async () => {
        const api = mockApi()
        apply(api)
        render(<AgendaDayWeek tenantId="t" api={api} generation={1} view={view} agendar />)
        const aside = await screen.findByRole('complementary', { name: 'Agendar horário' })
        expect(within(aside).getByTestId('agendar-panel')).toBeTruthy()
        if (name === 'erro') await screen.findByText('Agenda indisponível')
      })
    }
  }
})
