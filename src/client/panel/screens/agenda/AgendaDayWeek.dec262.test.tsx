// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { AgendaDayTeam } from './AgendaDayTeam'
import { AgendaWeekGrid } from './AgendaWeekGrid'
import { lineRowsOf } from './lineRows'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 9, 28, 14, 20, 0) // qua 28/10/2026 11:20 em São Paulo
const on = (day: number, h: number, m = 0) => Date.UTC(2026, 9, day, h + 3, m)
const PROS = [
  { id: 'p_gi', name: 'Gi Souza' },
  { id: 'p_ana', name: 'Ana Lima' },
]

function day(date: string, d: number, over: Partial<AgendaProfessionalAvailability['days'][number]> = {}) {
  return {
    date,
    openMinutes: 600,
    busyMinutes: 0,
    openMinutesAhead: 600,
    busyMinutesAhead: 0,
    windows: [{ startsAt: on(d, 8), endsAt: on(d, 18) }],
    free: [{ startsAt: on(d, 8), endsAt: on(d, 18) }],
    blocks: [],
    ...over,
  }
}

function apt(id: string, name: string, pro: string, d: number, h: number, m: number, dur: number, extra: Partial<AgendaAppointmentItem> = {}) {
  return {
    id,
    serviceId: 'svc',
    serviceName: 'Limpeza de pele',
    professionalId: pro,
    professionalName: PROS.find((p) => p.id === pro)!.name,
    roomResourceId: null,
    roomResourceName: null,
    startsAt: on(d, h, m),
    endsAt: on(d, h, m) + dur * 60_000,
    occupiesUntil: on(d, h, m) + dur * 60_000,
    status: 'confirmed',
    contactLabel: name,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
    ...extra,
  } as AgendaAppointmentItem
}

afterEach(() => cleanup())

describe('DEC-262 — Dia com uma linha por profissional', () => {
  const availability = [
    {
      professionalId: 'p_gi',
      professionalName: 'Gi Souza',
      days: [
        day('2026-10-28', 28, {
          free: [
            { startsAt: on(28, 10), endsAt: on(28, 11) },
            { startsAt: on(28, 11, 5), endsAt: on(28, 11, 50) },
            { startsAt: on(28, 12), endsAt: on(28, 13) },
          ],
          blocks: [{ id: 'b1', startsAt: on(28, 13), endsAt: on(28, 14), reason: 'almoço', scope: 'clinic' as const }],
        }),
      ],
    },
    {
      professionalId: 'p_ana',
      professionalName: 'Ana Lima',
      days: [day('2026-10-28', 28, { openMinutes: 0, windows: [], free: [] })],
    },
  ]
  const items = [
    apt('a1', 'Carla Mendes', 'p_gi', 28, 8, 0, 60),
    apt('a2', 'Renata Lima', 'p_gi', 28, 11, 0, 60),
    apt('a3', 'Bia Rocha', 'p_gi', 28, 16, 0, 15),
  ]
  const setup = (over: Partial<Parameters<typeof AgendaDayTeam>[0]> = {}) => {
    const props = {
      rows: lineRowsOf('professional', PROS, PROS, [], [], items),
      items,
      availability,
      pendingPix: [],
      date: '2026-10-28',
      timezone: TZ,
      now: NOW,
      isToday: true,
      onOpen: vi.fn(),
      onPickRow: vi.fn(),
      onScheduleAt: vi.fn(),
      ...over,
    }
    render(<AgendaDayTeam {...props} />)
    return props
  }

  it('cada profissional numa linha; o bloco fica na hora certa da linha do tempo', () => {
    setup()
    const gi = screen.getByRole('list', { name: 'Horários de Gi Souza' })
    // Faixa 08–19 (11 h): 11:00 está a 3/11 e uma hora ocupa 1/11.
    const renata = within(gi).getByRole('listitem', { name: /^11:00, Renata Lima, Limpeza de pele, com Gi Souza/ })
    expect(parseFloat(renata.style.left)).toBeCloseTo(300 / 11, 1)
    expect(parseFloat(renata.style.width)).toBeCloseTo(100 / 11, 1)
    expect(renata.textContent).toContain('Renata')
    expect(renata.textContent).not.toContain('Lima')
    // O que já acabou fica em cinza; DEC-269: a hora alarga e o curto (15 min) mostra a hora e o nome.
    expect(within(gi).getByRole('listitem', { name: /^08:00, Carla Mendes/ }).className).toContain('agenda-dteam-block--past')
    expect(within(gi).getByRole('listitem', { name: /^16:00, Bia Rocha/ }).textContent).toContain('Bia')
    expect(document.querySelector<HTMLElement>('.agenda-dteam')!.style.getPropertyValue('--dteam-min')).toBe(`${11 * 256}px`)
    // Bloqueio e fora do expediente em cinza liso, com rótulo.
    expect(within(gi).getByText('Bloqueado')).toBeTruthy()
    expect(document.querySelector('.agenda-dteam-now')).toBeTruthy()
  })

  it('o livre que ainda serve leva «+» a partir do próximo quarto de hora', () => {
    const props = setup()
    const gi = screen.getByRole('list', { name: 'Horários de Gi Souza' })
    expect(within(gi).queryByRole('listitem', { name: /^Livre 10:00/ })).toBeNull()
    const free = within(gi).getByRole('listitem', { name: /^Livre 11:30–11:50, .*Gi Souza\. Marcar nesse horário$/ })
    expect(within(gi).getByRole('listitem', { name: /^Livre 12:00–13:00, / })).toBeTruthy()
    fireEvent.click(free)
    expect(props.onScheduleAt).toHaveBeenCalledWith(on(28, 11, 30), 'p_gi')
  })

  it('folga: a linha diz «Folga» e não oferece livres', () => {
    setup()
    const ana = screen.getByRole('region', { name: /^Ana Lima, 0 horários, Folga$/ })
    expect(within(ana).queryByRole('listitem', { name: /^Livre / })).toBeNull()
  })

  it('tocar no nome mostra só essa profissional', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Ver só Gi Souza' }))
    expect(props.onPickRow).toHaveBeenCalledWith(expect.objectContaining({ kind: 'professional', id: 'p_gi' }))
  })

  it('só leitura: sem «+»', () => {
    setup({ onScheduleAt: undefined })
    expect(screen.queryByRole('listitem', { name: /^Livre / })).toBeNull()
  })
})

describe('DEC-262 — Semana «Todas»: uma linha por profissional', () => {
  const DAYS = ['2026-10-27', '2026-10-28', '2026-10-29']
  const availability = PROS.map((p) => ({
    professionalId: p.id,
    professionalName: p.name,
    days: [
      day('2026-10-27', 27),
      day('2026-10-28', 28, { free: [{ startsAt: on(28, 9), endsAt: on(28, 13) }] }),
      p.id === 'p_ana' ? day('2026-10-29', 29, { openMinutes: 0, windows: [], free: [] }) : day('2026-10-29', 29),
    ],
  }))

  it('passado diz os horários; hoje conta o livre de agora em diante; folga sem livres', () => {
    const onOpenProDay = vi.fn()
    const onPickPro = vi.fn()
    render(
      <AgendaWeekGrid
        weekDays={DAYS}
        today="2026-10-28"
        timezone={TZ}
        now={NOW}
        byDay={new Map([['2026-10-27', [apt('m1', 'Sofia Reis', 'p_gi', 27, 9, 0, 60)]]])}
        availability={availability}
        professionals={PROS}
        selected={[]}
        range={{ startHour: 8, endHour: 18 }}
        onOpen={() => {}}
        onOpenDay={() => {}}
        team
        onPickRow={onPickPro}
        onOpenProDay={onOpenProDay}
      />,
    )
    expect(screen.getByRole('button', { name: /^Gi Souza, Terça, 27 de outubro: 1 horário\. Abrir o dia de Gi$/ })).toBeTruthy()
    // Hoje às 11:20: das 9–13 sobra 11:20–13:00.
    const today = screen.getByRole('button', { name: /^Gi Souza, Quarta, 28 de outubro: Nenhum horário, 1 h 40.* livres\./ })
    fireEvent.click(today)
    expect(onOpenProDay).toHaveBeenCalledWith('2026-10-28', 'p_gi')
    expect(screen.getByRole('button', { name: /^Ana Lima, Quinta, 29 de outubro: Nenhum horário, Folga\./ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver só a semana de Ana Lima' }))
    expect(onPickPro).toHaveBeenCalledWith(expect.objectContaining({ kind: 'professional', id: 'p_ana' }))
    // Sem faixa de fases nem barra de ocupação no cabeçalho, sem hachura.
    expect(document.querySelector('.agenda-wgrid-phases')).toBeNull()
    expect(document.querySelector('.agenda-wgrid-occ')).toBeNull()
  })
})
