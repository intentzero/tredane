// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

vi.mock('../../routes', () => ({ navigatePanel: vi.fn() }))
vi.mock('../../auth/AuthContext', () => ({ useAuthSession: () => ({ api: null }) }))

import { AgendaDayWeek } from './AgendaDayWeek'
import { TabletCompromisso } from './AgendaArea'

/**
 * Revisão do desktop (17/12/2026), DEC-372 (1): o horário com presença por marcar só oferecia
 * «Chegou» e «Não veio» no Dia do desktop. Classe: o detalhe do horário só mostra a presença se
 * quem o abre lhe passa `onSetAttendance`, e três dos quatro lugares que o abrem não passavam
 * (folha do celular, tela cheia do tablet, painel da Semana do desktop). Camada: os lugares que
 * montam `CompromissoScreen`.
 *
 * Provas: (1) cerca, todo `<CompromissoScreen>` do painel passa `onSetAttendance`; (2) a folha do
 * celular, o painel da Semana e a tela do tablet oferecem «Chegou» e gravam.
 */
const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 9, 28, 13, 0, 0) // 28/10/2026 10:00 em São Paulo
const at = (h: number, m = 0) => Date.UTC(2026, 9, 28, h + 3, m)

const detail = {
  id: 'a1',
  status: 'confirmed',
  version: 1,
  serviceName: 'Depilação a laser',
  professionalName: 'Dra. Paula',
  roomResourceName: 'Sala 1',
  contactLabel: 'Laura Pires',
  conversationId: null,
  startsAt: at(9, 0),
  endsAt: at(9, 30),
  attendance: null,
  events: [],
}

function mockApi(): PanelApi {
  return {
    getAppointment: vi.fn(async () => ({ ...detail })),
    listAppointmentReasons: vi.fn(async () => []),
    getAppointmentPaidSignal: vi.fn(async () => null),
    listAgendaNovelties: vi.fn(async () => ({ count: 0, items: [] })),
    markAgendaSeen: vi.fn(async () => ({ ok: true })),
    setAppointmentAttendance: vi.fn(async () => ({ appointmentId: 'a1', attendance: 'arrived', version: 2, professionalId: 'p_paula' })),
    queryAgenda: vi.fn(async () => ({
      tenantId: 't',
      timezone: TZ,
      view: 'week',
      date: '2026-10-28',
      rangeStartsAt: Date.UTC(2026, 9, 26, 3),
      rangeEndsAt: Date.UTC(2026, 10, 2, 3),
      asOf: NOW,
      appointments: [
        {
          id: 'a1', serviceId: 'svc', serviceName: 'Depilação a laser', professionalId: 'p_paula',
          professionalName: 'Dra. Paula', roomResourceId: 'r_1', roomResourceName: 'Sala 1',
          startsAt: at(9, 0), endsAt: at(9, 30), occupiesUntil: at(9, 30), status: 'confirmed',
          contactLabel: 'Laura Pires', contactId: null, conversationId: null, opportunityId: null,
          version: 1, changeReason: null, attendance: null,
        },
      ],
      holds: [],
    })),
    getClinicConfig: vi.fn(async () => ({
      resources: [
        { id: 'p_paula', kind: 'professional', name: 'Dra. Paula', active: true },
        { id: 'r_1', kind: 'room', name: 'Sala 1', active: true, capacity: 1 },
      ],
    })),
  } as unknown as PanelApi
}

function setWidth(px: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(q)
    const min = /min-width:\s*([\d.]+)px/.exec(q)
    let matches = true
    if (max) matches = matches && px <= Number(max[1])
    if (min) matches = matches && px >= Number(min[1])
    return { matches, media: q, addEventListener: () => {}, removeEventListener: () => {} }
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function chegouGrava(api: PanelApi) {
  const presence = await screen.findByRole('region', { name: 'Presença' })
  expect(within(presence).getByRole('button', { name: /Não veio/ })).toBeTruthy()
  fireEvent.click(within(presence).getByRole('button', { name: /Chegou/ }))
  await waitFor(() =>
    expect(api.setAppointmentAttendance).toHaveBeenCalledWith('t', 'a1', 'arrived', expect.anything()),
  )
}

describe('presença no horário aberto em todas as larguras (DEC-372 (1))', () => {
  it('cerca: todo <CompromissoScreen> do painel passa onSetAttendance', () => {
    const root = join(__dirname, '..', '..')
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? files(join(dir, e.name))
          : /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      )
    const missing: string[] = []
    let sites = 0
    for (const f of files(root)) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(/<CompromissoScreen\b[\s\S]*?\/>/g)) {
        sites++
        if (!m[0].includes('onSetAttendance=')) missing.push(`${f.slice(root.length + 1)}:${src.slice(0, m.index).split('\n').length}`)
      }
    }
    expect(sites).toBeGreaterThanOrEqual(4)
    expect(missing).toEqual([])
  })

  it('celular: a folha do horário oferece «Chegou» e «Não veio»', async () => {
    setWidth(390)
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="day" openId="a1" canMarkAttendance />)
    await chegouGrava(api)
  })

  it('desktop, Semana: o painel do horário oferece «Chegou» e «Não veio»', async () => {
    setWidth(1440)
    const api = mockApi()
    render(<AgendaDayWeek tenantId="t" api={api} generation={1} view="week" openId="a1" canMarkAttendance />)
    await chegouGrava(api)
  })

  it('tablet: a tela cheia do horário oferece «Chegou» e grava', async () => {
    setWidth(1024)
    const api = mockApi()
    render(<TabletCompromisso tenantId="t" appointmentId="a1" api={api} generation={1} isOwner />)
    await chegouGrava(api)
  })

  it('tablet: se gravar falha, relê o horário em vez de ficar com o que não gravou', async () => {
    setWidth(1024)
    const api = mockApi()
    api.setAppointmentAttendance = vi.fn(async () => {
      throw new Error('falhou')
    }) as unknown as PanelApi['setAppointmentAttendance']
    render(<TabletCompromisso tenantId="t" appointmentId="a1" api={api} generation={1} isOwner />)
    const presence = await screen.findByRole('region', { name: 'Presença' })
    fireEvent.click(within(presence).getByRole('button', { name: /Chegou/ }))
    await waitFor(() => expect(api.getAppointment).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Presença por marcar: chegou?')).toBeTruthy()
  })
})
