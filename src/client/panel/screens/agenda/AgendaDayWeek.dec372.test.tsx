// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import type { AgendarPick, AgendarSelection } from './agendarGhost'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

/** DEC-372 (2): a agenda ao lado vai até ao horário escolhido e destaca a marcação feita. */
const panelProps = vi.hoisted(() => ({
  current: null as null | {
    onClose: () => void
    onSelection: (s: AgendarSelection | null) => void
    pick: AgendarPick | null
    onBooked?: (id: string) => void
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

function mockApi(extra: () => unknown[] = () => []): PanelApi {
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
        ...extra(),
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


const selection: AgendarSelection = {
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
}

const booked = {
  id: 'apt_new',
  serviceId: 'svc',
  serviceName: 'Limpeza',
  professionalId: 'p_ana',
  professionalName: 'Dra. Ana',
  roomResourceId: null,
  roomResourceName: null,
  startsAt: at(14),
  endsAt: at(14, 45),
  occupiesUntil: at(14, 45),
  status: 'confirmed',
  contactLabel: 'Marina Souza',
  contactId: null,
  conversationId: null,
  opportunityId: null,
  version: 1,
  changeReason: null,
}

describe('DEC-372 (2) — a agenda ao lado segue o Agendar', () => {
  let scrolled: Element[]
  beforeEach(() => {
    scrolled = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    // Movimento normal (o stub geral responde «sim» a qualquer pergunta sem largura).
    vi.stubGlobal('matchMedia', (q: string) => {
      const min = /min-width: (\d+)/.exec(q)
      const max = /max-width: ([\d.]+)/.exec(q)
      return {
        matches: !q.includes('prefers-reduced-motion') && (!min || width >= Number(min[1])) && (!max || width <= Number(max[1])),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }
    })
  })

  for (const view of ['day', 'week'] as const) {
    it(`${view}: vai até ao tracejado; depois de confirmar o bloco toma o lugar e destaca-se uma vez`, async () => {
      let arrived = false
      const api = mockApi(() => (arrived ? [booked] : []))
      render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" agendar />)
      await screen.findByText(/Laura Pires/)
      if (view === 'week') {
        fireEvent.click(screen.getByRole('radio', { name: 'Semana' }))
        await waitFor(() => expect(document.querySelector('.agenda-wgrid-body, .agenda-wteam')).toBeTruthy())
      }
      await waitFor(() => expect(panelProps.current).not.toBeNull())
      act(() => panelProps.current!.onSelection(selection))
      const ghost = await waitFor(() => {
        const g = document.querySelector('.agenda-ghost')
        expect(g).toBeTruthy()
        return g!
      })
      await waitFor(() => expect(scrolled).toContain(ghost))
      // Confirmou: a marcação chega na recarga e o tracejado sai.
      arrived = true
      act(() => panelProps.current!.onBooked?.('apt_new'))
      await waitFor(() => expect(document.querySelector('[data-appointment-id="apt_new"]')).toBeTruthy())
      await waitFor(() => expect(document.querySelector('.agenda-ghost')).toBeNull())
      const block = await waitFor(() => {
        const b = document.querySelector('[data-just-booked]')
        expect(b?.getAttribute('data-appointment-id')).toBe('apt_new')
        return b as HTMLElement
      })
      expect(document.querySelectorAll('[data-just-booked]')).toHaveLength(1)
      fireEvent.animationEnd(block)
      expect(block.hasAttribute('data-just-booked')).toBe(false)
      // Uma vez só: outra recarga não volta a destacar.
      act(() => panelProps.current!.onSelection({ ...selection }))
      await new Promise((r) => setTimeout(r, 20))
      expect(document.querySelector('[data-just-booked]')).toBeNull()
    }, 20_000)
  }

  it('com «reduzir movimento» não há destaque animado', async () => {
    vi.stubGlobal('matchMedia', (q: string) => {
      const min = /min-width: (\d+)/.exec(q)
      const max = /max-width: ([\d.]+)/.exec(q)
      return {
        matches: q.includes('prefers-reduced-motion') || ((!min || width >= Number(min[1])) && (!max || width <= Number(max[1]))),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }
    })
    let arrived = false
    render(<AgendaDayWeek tenantId="t" api={mockApi(() => (arrived ? [booked] : []))} generation={1} view="day" agendar />)
    await screen.findByText(/Laura Pires/)
    await waitFor(() => expect(panelProps.current).not.toBeNull())
    act(() => panelProps.current!.onSelection(selection))
    arrived = true
    act(() => panelProps.current!.onBooked?.('apt_new'))
    await waitFor(() => expect(document.querySelector('[data-appointment-id="apt_new"]')).toBeTruthy())
    await waitFor(() => expect(document.querySelector('.agenda-ghost')).toBeNull())
    expect(document.querySelector('[data-just-booked]')).toBeNull()
  })
})
