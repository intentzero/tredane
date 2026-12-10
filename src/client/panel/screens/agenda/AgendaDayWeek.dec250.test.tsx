// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))
vi.mock('./CompromissoScreen', () => ({
  CompromissoScreen: ({ appointmentId, onClose }: { appointmentId: string; onClose?: () => void }) => (
    <div>
      <p>Detalhe {appointmentId}</p>
      <button type="button" onClick={onClose}>
        Fechar compromisso
      </button>
    </div>
  ),
}))

import { AgendaDayWeek } from './AgendaDayWeek'
import { buildDayEntries } from './dayList'
import { buildLane, laneTicks } from './lanes'

const TZ = 'America/Sao_Paulo'
// Quarta, 28/10/2026, 10:24 em São Paulo.
const FIXED_NOW = Date.UTC(2026, 9, 28, 13, 24, 0)
const at = (h: number, m = 0, d = 28) => Date.UTC(2026, 9, d, h + 3, m)

function apt(id: string, name: string, h: number, m: number, dur: number, pro: 'gi' | 'paulo', extra: object = {}, d = 28) {
  return {
    id,
    serviceId: 'svc',
    serviceName: 'Limpeza de pele',
    professionalId: pro,
    professionalName: pro === 'gi' ? 'Gi' : 'Paulo',
    roomResourceId: null,
    roomResourceName: null,
    startsAt: at(h, m, d),
    endsAt: at(h, m, d) + dur * 60_000,
    occupiesUntil: at(h, m, d) + dur * 60_000,
    status: 'confirmed' as const,
    contactLabel: name,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
    ...extra,
  }
}

type Block = { id: string; startsAt: number; endsAt: number; reason: string; scope: 'clinic' | 'professional' }

function proDays(id: 'gi' | 'paulo') {
  const open = (d: number, from: number, to: number, free: Array<[number, number]>, blocks: Block[] = []) => ({
    date: `2026-10-${d}`,
    openMinutes: (to - from) * 60,
    busyMinutes: 60,
    windows: [{ startsAt: at(from, 0, d), endsAt: at(to, 0, d) }],
    free: free.map(([a, b]) => ({ startsAt: at(a, 0, d), endsAt: at(b, 0, d) })),
    blocks,
  })
  const closed = (d: number) => ({ date: `2026-10-${d}`, openMinutes: 0, busyMinutes: 0, windows: [], free: [], blocks: [] as Block[] })
  const lunch: Block = { id: 'b_lunch', startsAt: at(12, 30), endsAt: at(13), reason: 'outro', scope: 'clinic' }
  return {
    professionalId: id,
    professionalName: id === 'gi' ? 'Gi' : 'Paulo',
    days: [
      open(26, 8, 19, []),
      open(27, 8, 19, []),
      open(28, 8, 19, id === 'gi' ? [[11, 12], [14, 19]] : [[11, 11], [13, 19]], [lunch]),
      open(29, 8, 19, [[8, 19]]),
      open(30, 8, 19, [[8, 12]]),
      open(31, 8, 13, [[8, 13]]),
      closed(1),
    ].map((d) => (d.date === '2026-10-1' ? { ...d, date: '2026-11-01' } : d)),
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
        apt('m1', 'Sofia Reis', 9, 0, 60, 'gi', { attendance: 'arrived' }, 26),
        apt('m2', 'Helena Dias', 14, 0, 60, 'paulo', { attendance: 'no_show' }, 26),
        apt('a1', 'Carla Mendes', 10, 0, 60, 'gi'),
        apt('a2', 'Renata Lima', 11, 30, 60, 'paulo'),
        apt('a3', 'Bianca Rocha', 14, 30, 60, 'paulo'),
      ],
      holds: [],
      availability: [proDays('gi'), proDays('paulo')],
      pendingPix: [
        {
          id: 'px1',
          contactLabel: 'Juliana Prado',
          conversationId: 'c_ju',
          professionalId: 'gi',
          roomResourceId: null,
          startsAt: at(13),
          endsAt: at(13, 40),
          expiresAt: at(12, 30),
        },
      ],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [
        { id: 'gi', kind: 'professional', name: 'Gi', active: true },
        { id: 'paulo', kind: 'professional', name: 'Paulo', active: true },
      ],
    })),
    getAppointment: vi.fn(async () => apt('a2', 'Renata Lima', 11, 30, 60, 'paulo')),
    setAppointmentAttendance: vi.fn(async (_t: string, id: string, attendance: string | null) => ({
      appointmentId: id,
      attendance,
      version: 2,
      professionalId: 'gi',
    })),
  } as unknown as PanelApi
}

function stubWidth(kind: 'narrow' | 'tablet') {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: kind === 'narrow' && q.includes('max-width: 767'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW)
  stubWidth('narrow')
})

afterEach(() => {
  cleanup()
  navigatePanel.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('DEC-250 — dia no celular', () => {
  it('«Precisa de você» numa linha: presença e Pix; abre a lista e marca «Chegou»', async () => {
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" canMarkAttendance />)
    const strip = await screen.findByRole('region', { name: 'Precisa de você' })
    const head = within(strip).getByRole('button', { name: /2 precisam de você/ })
    expect(head.textContent).toContain('1 presença · 1 Pix')
    expect(head.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(head)
    fireEvent.click(within(strip).getByRole('button', { name: 'Chegou: Carla Mendes, 10:00' }))
    await waitFor(() => expect(api.setAppointmentAttendance).toHaveBeenCalledWith('t', 'a1', 'arrived', expect.anything()))
    fireEvent.click(within(strip).getByRole('button', { name: /Abrir conversa: Juliana Prado/ }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ area: 'conversas', conversationId: 'c_ju' }))
  })

  it('sem nada por resolver, a faixa não aparece', async () => {
    const api = mockApi()
    ;(api.queryAgenda as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...(await api.queryAgenda('t', { date: '2026-10-28', view: 'week' })),
      appointments: [apt('a2', 'Renata Lima', 11, 30, 60, 'paulo')],
      pendingPix: [],
    })
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" canMarkAttendance />)
    await screen.findByText('Renata Lima')
    expect(screen.queryByRole('region', { name: 'Precisa de você' })).toBeNull()
  })

  it('lista: «Agora», «Próxima · em…», Pix pendente, bloqueio da clínica e fim do expediente', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const list = await screen.findByRole('list', { name: 'Horários do dia' })
    expect(within(list).getByText('Agora')).toBeTruthy()
    expect(within(list).getByText('Próxima · em 1 h 6')).toBeTruthy()
    expect(within(list).getByText('Aguarda Pix')).toBeTruthy()
    expect(within(list).getByText(/Pix vence às 12:30 · horário ainda não reservado/)).toBeTruthy()
    expect(within(list).getByText('Bloqueado')).toBeTruthy()
    expect(within(list).getByText('Fim do expediente')).toBeTruthy()
    // Ordem: o fim do expediente fecha a lista.
    const rows = within(list).getAllByRole('listitem')
    expect(rows[rows.length - 1]!.textContent).toContain('19:00')
    fireEvent.click(within(list).getByRole('button', { name: /Juliana Prado, aguarda Pix, 13:00/ }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ area: 'conversas', conversationId: 'c_ju' }))
  })

  it('Agendar encolhe ao rolar e leva a profissional escolhida', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" />)
    const fab = await screen.findByRole('button', { name: 'Agendar qua 28' })
    expect(fab.className).not.toContain('agenda-fab--compact')
    const body = document.querySelector('.agenda-body') as HTMLElement
    body.scrollTop = 40
    fireEvent.scroll(body)
    expect(fab.className).toContain('agenda-fab--compact')
    body.scrollTop = 0
    fireEvent.scroll(body)
    expect(fab.className).not.toContain('agenda-fab--compact')

    fireEvent.click(screen.getByRole('button', { name: /^Gi, / }))
    const withPro = screen.getByRole('button', { name: 'Marcar com Gi, qua 28' })
    fireEvent.click(withPro)
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'agendar', date: '2026-10-28', professionalId: 'gi' }),
    )
  })

  it('com um horário na rota, abre em folha por cima do dia e fechar volta ao dia', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="day" openId="a2" />)
    const sheet = await screen.findByRole('dialog', { name: 'Compromisso' })
    expect(within(sheet).getByText('Detalhe a2')).toBeTruthy()
    // O dia continua por baixo.
    expect(screen.getByText('Carla Mendes')).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fechar compromisso' }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'dia', date: '2026-10-28' }))
  })
})

describe('DEC-250 — semana no celular', () => {
  it('passado numa linha com o resultado, hoje aberto com as barras, dias seguintes com horas livres e «Marcar»', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" canMarkAttendance />)
    const past = await screen.findByRole('list', { name: 'Dias que já passaram' })
    expect(within(past).getByRole('button', { name: /Segunda, 26 de outubro, 2 horários, 1 chegou · 1 não veio/ })).toBeTruthy()
    expect(within(past).getByRole('button', { name: /Terça, 27 de outubro, Nenhum horário/ })).toBeTruthy()

    const today = screen.getByRole('region', { name: 'Quarta, 28 de outubro' })
    expect(within(today).getByText('2 precisam de você · 1 presença · 1 Pix')).toBeTruthy()
    expect(within(today).getByRole('img', { name: 'Gi: 6 h livres' })).toBeTruthy()
    expect(within(today).getByText('Carla Mendes')).toBeTruthy()
    fireEvent.click(within(today).getByRole('button', { name: /Agendar hoje/ }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'agendar', date: '2026-10-28' }))

    const thu = screen.getByRole('region', { name: 'Quinta, 29 de outubro' })
    expect(within(thu).getByText('22 h livres')).toBeTruthy()
    fireEvent.click(within(thu).getByRole('button', { name: 'Marcar em Quinta, 29 de outubro' }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'agendar', date: '2026-10-29' }))

    expect(screen.getByText('Clínica fechada')).toBeTruthy()
    fireEvent.click(within(past).getByRole('button', { name: /Segunda, 26 de outubro/ }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'dia' }))
  })

  it('filtro de uma profissional de cada vez', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    const filter = await screen.findByRole('group', { name: 'Filtrar por profissional' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Paulo' }))
    const today = screen.getByRole('region', { name: 'Quarta, 28 de outubro' })
    expect(within(today).queryByText('Carla Mendes')).toBeNull()
    expect(within(today).getByText('Renata Lima')).toBeTruthy()
    expect(within(today).queryByRole('img', { name: /^Gi: / })).toBeNull()
  })
})

describe('DEC-250 — semana em grade (tablet e desktop)', () => {
  beforeEach(() => stubWidth('tablet'))

  it('uma coluna por dia: cabeçalho com horários e horas livres, etiqueta numa linha, dia fechado estreito', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" canMarkAttendance />)
    const todayHead = await screen.findByRole('button', { name: /Quarta, 28 de outubro, hoje, 3 horários, 12 h livres\. Abrir o dia/ })
    expect(todayHead.getAttribute('aria-current')).toBe('date')
    expect(screen.getByRole('button', { name: /Segunda, 26 de outubro, 2 horários, 1 chegou · 1 não veio/ })).toBeTruthy()
    expect(screen.getByLabelText('Domingo, 1 de novembro, fechado')).toBeTruthy()

    // DEC-262: com duas profissionais, uma linha por profissional; cada dia é a barra dela.
    expect(screen.queryByRole('list', { name: 'Horários de Quarta, 28 de outubro' })).toBeNull()
    const giToday = screen.getByRole('button', { name: /^Gi, Quarta, 28 de outubro: 1 horário, .* livres\. Abrir o dia de Gi$/ })
    expect(screen.getByRole('button', { name: /^Paulo, Segunda, 26 de outubro: 1 horário\. Abrir o dia de Paulo$/ })).toBeTruthy()
    fireEvent.click(giToday)
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'dia' }))
    navigatePanel.mockClear()

    // Abrir o dia de Gi deixa Gi escolhida; «Ver todas» volta às linhas e o nome escolhe de novo.
    fireEvent.click(screen.getByRole('button', { name: 'Ver todas' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ver só a semana de Gi' }))
    expect(screen.getByRole('button', { name: 'Ver todas' })).toBeTruthy()
    const col = screen.getByRole('list', { name: 'Horários de Quarta, 28 de outubro' })
    expect(within(col).getByRole('button', { name: '10:00, Carla Mendes, Limpeza de pele, com Gi, Marcar presença' })).toBeTruthy()
    expect(within(col).queryByRole('button', { name: /Renata Lima/ })).toBeNull()
    expect(within(col).getByText('Bloqueado')).toBeTruthy()
    // A hora de «agora» fica na coluna das horas, fora dos blocos.
    expect(document.querySelector('.agenda-wgrid-gutter .agenda-wgrid-now-pill')?.textContent).toBe('10:24')
    expect(within(col).queryByText('10:24')).toBeNull()

    fireEvent.click(within(col).getByRole('button', { name: /10:00, Carla Mendes/ }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'compromisso', appointmentId: 'a1' }))
    fireEvent.click(screen.getByRole('button', { name: /Quarta, 28 de outubro, hoje, .*Abrir o dia/ }))
    expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ section: 'dia' }))
  })

  it('sábado que fecha às 13:00 mostra o rótulo em cinza liso (uma profissional)', async () => {
    render(<AgendaDayWeek tenantId="t" api={mockApi()} generation={1} view="week" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver só a semana de Gi' }))
    const sat = await screen.findByRole('list', { name: 'Horários de Sábado, 31 de outubro' })
    expect(within(sat).getByText('Fecha às 13:00')).toBeTruthy()
  })
})

describe('DEC-250 — peças puras', () => {
  it('régua da barra: 12 e 16 ficam na posição real da faixa 08–19', () => {
    const ticks = laneTicks({ startHour: 8, endHour: 19 })
    expect(ticks.map((t) => t.hour)).toEqual([8, 12, 16, 19])
    expect(ticks[1]!.pct).toBeCloseTo(36.36, 1)
    expect(ticks[2]!.pct).toBeCloseTo(72.73, 1)
  })

  it('faixa: fora do expediente é o complemento das janelas; folga cobre tudo', () => {
    const range = { startHour: 8, endHour: 19 }
    const sat = buildLane('gi', [], [proDays('gi')], '2026-10-31', TZ, range, FIXED_NOW, false)
    expect(sat.off).toHaveLength(1)
    expect(sat.off[0]!.left).toBeCloseTo(45.45, 1)
    const sun = buildLane('gi', [], [proDays('gi')], '2026-11-01', TZ, range, FIXED_NOW, false)
    expect(sun.off).toEqual([{ left: 0, width: 100 }])
    expect(sun.status).toBe('fechado')
  })

  it('lista do dia: extras só com marcações; bloqueio repetido entra uma vez', () => {
    const block = { id: 'b', startsAt: at(12, 30), endsAt: at(13), reason: 'folga', scope: 'clinic' as const }
    const extras = { blocks: [block, block], closesAt: at(19) }
    expect(buildDayEntries([], new Map(), FIXED_NOW, [], extras)).toEqual([])
    const kinds = buildDayEntries([apt('a1', 'Carla', 10, 0, 60, 'gi')], new Map(), FIXED_NOW, [], extras).map((e) => e.kind)
    expect(kinds).toEqual(['apt', 'now', 'block', 'end'])
    // Com algo marcado depois do fecho, a linha «Fim do expediente» não entra.
    const late = buildDayEntries([apt('a9', 'Lívia', 20, 0, 60, 'gi')], new Map(), FIXED_NOW, [], { closesAt: at(19) })
    expect(late.map((e) => e.kind)).toEqual(['now', 'apt'])
  })
})
