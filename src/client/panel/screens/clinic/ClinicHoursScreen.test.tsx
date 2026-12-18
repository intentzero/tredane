// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'

vi.mock('../../routes', async (orig) => ({
  ...(await orig<typeof import('../../routes')>()),
  navigatePanel: vi.fn(),
}))
const media = vi.hoisted(() => ({ wide: false }))
vi.mock('../../ui/useMediaQuery', () => ({ useMediaQuery: () => media.wide }))

import { ClinicHoursScreen } from './ClinicHoursScreen'
import { ProfessionalExtras } from './ResourceExtras'
import { toWeekDraft, windowsOf } from './clinicHours'

afterEach(() => {
  cleanup()
  media.wide = false
})

const win = (resourceId: string, dayOfWeek: number, startMinute: number, endMinute: number) => ({
  id: `${resourceId}-${dayOfWeek}`, resourceId, dayOfWeek, startMinute, endMinute,
})

function snap(): ClinicConfigSnapshot {
  return {
    settings: { timezone: 'America/Sao_Paulo' },
    services: [
      { id: 's1', name: 'Limpeza de pele', active: true, durationMinutes: 60, bufferMinutes: 15, occupiedMinutes: 75,
        priceCents: null, clientExplanation: null, requiresSignal: false, signalKind: null, signalFixedCents: null,
        signalPercent: null, professionalIds: ['p1'], roomRequirement: { mode: 'none' }, createdAt: 0, updatedAt: 0 },
      { id: 's2', name: 'Peeling', active: true, durationMinutes: 45, bufferMinutes: 0, occupiedMinutes: 45,
        priceCents: null, clientExplanation: null, requiresSignal: false, signalKind: null, signalFixedCents: null,
        signalPercent: null, professionalIds: [], roomRequirement: { mode: 'none' }, createdAt: 0, updatedAt: 0 },
    ],
    resources: [
      { id: 'p1', kind: 'professional', name: 'Ana', category: null, active: true, hoursMode: 'clinic', futureAppointmentCount: 0, hasAppointmentHistory: false },
      { id: 'p2', kind: 'professional', name: 'Bia', category: null, active: true, hoursMode: 'own', futureAppointmentCount: 0, hasAppointmentHistory: false },
    ],
    weeklyWindows: [
      ...[1, 2, 3, 4, 5].map((d) => win('__clinic__', d, 480, 1080)),
      win('p2', 1, 840, 1080),
    ],
    blocks: [],
    readiness: { missing: [], counts: {} },
  } as unknown as ClinicConfigSnapshot
}

function api(): PanelApi {
  return {
    setWeeklyWindows: vi.fn(async () => ({ windows: [] })),
    upsertService: vi.fn(async () => ({})),
    upsertResource: vi.fn(async () => ({})),
    createBlock: vi.fn(async () => ({ created: false, block: null, affectedAppointments: [] })),
    deleteBlock: vi.fn(async () => undefined),
  } as unknown as PanelApi
}

const day = 86_400_000

async function editDay(name: string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name},.*Editar$`) }))
  return await screen.findByRole('switch', { name: new RegExp(`^${name}:`) })
}

describe('Horário da clínica', () => {
  it('mostra o resumo, os sete dias e quem segue o horário; sem alteração não há barra de salvar', () => {
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={api()} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByText('Seg–sex 08:00–18:00')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Editar$/ })).toHaveLength(7)
    expect(screen.getByText(/Ana/)).toBeTruthy()
    expect(screen.getByText('Bia · horário próprio')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Salvar horário' })).toBeNull()
  })

  it('no celular, o dia abre numa folha que grava logo e oferece Desfazer', async () => {
    const a = api()
    const onSaved = vi.fn(async () => undefined)
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={onSaved} />)
    const sw = await editDay('Sábado')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Ninguém agenda no sábado.')).toBeTruthy()
    fireEvent.click(sw)
    expect(screen.getByText('Clientes podem agendar no sábado.')).toBeTruthy()
    expect(screen.getByText(/Muda também a agenda de Ana/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar sábado' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalledTimes(1))
    const [, scope, windows] = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(scope).toBe('__clinic__')
    expect(windows).toContainEqual({ dayOfWeek: 6, startMinute: 540, endMinute: 1080 })
    expect(windows).toContainEqual({ dayOfWeek: 1, startMinute: 480, endMinute: 1080 })
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(await screen.findByText('Horário de sábado salvo')).toBeTruthy()
    // Sem barra de salvar: já gravou.
    expect(screen.queryByRole('button', { name: 'Salvar horário' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalledTimes(2))
    const undone = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[1]![2]
    expect(undone.some((w: { dayOfWeek: number }) => w.dayOfWeek === 6)).toBe(false)
  })

  it('«Mesmo horário em» copia o dia, com pausa, e o botão diz quantos dias grava', async () => {
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    await editDay('Segunda')
    fireEvent.change(screen.getByLabelText('Abre às'), { target: { value: '09:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Pôr pausa' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sábado' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar seg e mais 1 dia' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    const windows = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]![2]
    for (const d of [1, 6]) {
      expect(windows).toContainEqual({ dayOfWeek: d, startMinute: 540, endMinute: 720 })
      expect(windows).toContainEqual({ dayOfWeek: d, startMinute: 780, endMinute: 1080 })
    }
    expect(windows).toContainEqual({ dayOfWeek: 2, startMinute: 480, endMinute: 1080 })
  })

  it('não deixa salvar uma pausa fora do horário do dia', async () => {
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    await editDay('Segunda')
    fireEvent.click(screen.getByRole('button', { name: 'Pôr pausa' }))
    fireEvent.change(screen.getByLabelText('pausa de'), { target: { value: '07:00' } })
    expect(screen.getByText('A pausa precisa ficar entre a abertura e o fecho.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Salvar segunda' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lista folgas e fechamentos na mesma página e pede confirmação antes de remover', async () => {
    const s = snap()
    const t0 = Date.now() + 5 * day
    s.blocks = [
      { id: 'b1', resourceId: '__clinic__', startsAt: t0, endsAt: t0 + day, reason: 'feriado' },
      { id: 'b2', resourceId: 'p2', startsAt: t0 + 3 * day, endsAt: t0 + 4 * day, reason: 'folga' },
    ] as unknown as ClinicConfigSnapshot['blocks']
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={s} api={a} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByText(/Clínica inteira · Feriado/)).toBeTruthy()
    expect(screen.getByText(/Bia · Folga/)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: /^Opções de Bia/ })[0]!)
    expect(await screen.findByText(/Remover Bia · Folga\?/)).toBeTruthy()
    expect(a.deleteBlock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }))
    await waitFor(() => expect(a.deleteBlock).toHaveBeenCalledWith('t', 'b2', expect.anything()))
  })

  it('feriado da clínica que cobre agora: badge «Fechada agora», não «Aberta agora»', () => {
    const s = snap()
    const now = Date.now()
    s.blocks = [
      {
        id: 'b-hoje',
        resourceId: '__clinic__',
        startsAt: now - 60_000,
        endsAt: now + day,
        reason: 'feriado',
      },
    ] as unknown as ClinicConfigSnapshot['blocks']
    render(<ClinicHoursScreen tenantId="t" snap={s} api={api()} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByText('Fechada agora')).toBeTruthy()
    expect(screen.queryByText(/Aberta agora/)).toBeNull()
    const closure = screen.getByText((_, el) => el?.classList.contains('hours-summary-closure') === true)
    expect(closure.textContent).toMatch(/Feriado/)
  })

  it('fechar a clínica mostra o impacto antes de salvar e cria o bloqueio no escopo da clínica', async () => {
    const a = api()
    ;(a.createBlock as ReturnType<typeof vi.fn>).mockImplementation(async (_t: string, body: { dryRun?: boolean }) =>
      body.dryRun
        ? { created: false, block: null, affectedAppointments: [{ id: 'a1', contactLabel: 'Carla', startsAt: Date.UTC(2026, 10, 15, 13), endsAt: Date.UTC(2026, 10, 15, 14), status: 'confirmed' }] }
        : { created: true, block: {}, affectedAppointments: [] },
    )
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    const [from, to] = Array.from(await screen.findAllByLabelText(/^(De|Até)$/)) as HTMLInputElement[]
    fireEvent.change(from!, { target: { value: '2026-11-15' } })
    fireEvent.change(to!, { target: { value: '2026-11-15' } })
    expect(await screen.findByText('1 horário marcado nesse período')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() =>
      expect(a.createBlock).toHaveBeenLastCalledWith(
        't',
        expect.objectContaining({ resourceId: '__clinic__', reason: 'feriado' }),
        expect.anything(),
      ),
    )
    const last = (a.createBlock as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1]
    expect(last.dryRun).toBeUndefined()
  })

  it('«Quem fica fora» aceita várias pessoas, cria um bloqueio por pessoa e «Clínica inteira» é exclusiva', async () => {
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    fireEvent.click(await screen.findByRole('button', { name: /Quem fica fora/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Ana/ }))
    // «Clínica inteira» vem marcada; escolher uma pessoa a desmarca.
    expect(screen.getByText('1 selecionada')).toBeTruthy()
    fireEvent.click((await screen.findByRole('option', { name: /Bia/ })))
    expect(screen.getByText('2 selecionadas')).toBeTruthy()
    // Marcar «Clínica inteira» de novo desmarca as pessoas.
    fireEvent.click((await screen.findByRole('option', { name: /Clínica inteira/ })))
    expect(screen.getByText('1 selecionada')).toBeTruthy()
    fireEvent.click((await screen.findByRole('option', { name: /Ana/ })))
    fireEvent.click((await screen.findByRole('option', { name: /Bia/ })))
    expect(screen.getByText('2 selecionadas')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Concluir' }))
    const [from, to] = Array.from(await screen.findAllByLabelText(/^(De|Até)$/)) as HTMLInputElement[]
    fireEvent.change(from!, { target: { value: '2026-11-10' } })
    fireEvent.change(to!, { target: { value: '2026-11-20' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Salvar para 2 pessoas' }))
    await waitFor(() => {
      const real = (a.createBlock as ReturnType<typeof vi.fn>).mock.calls.filter((c) => !c[1].dryRun)
      expect(real.map((c) => c[1].resourceId)).toEqual(['p1', 'p2'])
    })
  })
})

describe('Horário da clínica — primeira vez e desktop (DEC-360)', () => {
  function empty(): ClinicConfigSnapshot {
    const s = snap()
    s.weeklyWindows = [win('p2', 2, 600, 1140), win('p2', 3, 600, 1140)] as ClinicConfigSnapshot['weeklyWindows']
    // Nada mais falta na configuração: o botão só guarda («Salvar horário»).
    s.readiness = {
      missing: [],
      counts: { servicesActive: 2, professionalsActive: 2, roomsActive: 0, resourcesWithWeekly: 1 },
    } as unknown as ClinicConfigSnapshot['readiness']
    return s
  }

  it('sem horário, mostra um passo só com atalhos e grava a semana inteira', async () => {
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={empty()} api={a} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByRole('heading', { name: 'Quando a clínica atende?' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Toda semana' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Seg a sex, 9h às 18h' }).getAttribute('aria-pressed')).toBe('true')
    // O atalho «Igual à Bia» copia o horário da profissional (DEC-163).
    fireEvent.click(screen.getByRole('button', { name: /^Igual à Bia/ }))
    expect(screen.getByRole('button', { name: 'Segunda' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Terça' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Seg a sáb, 9h às 18h' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tirar a pausa' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar horário' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    const windows = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]![2]
    expect(windows).toHaveLength(6)
    expect(windows).toContainEqual({ dayOfWeek: 6, startMinute: 540, endMinute: 1080 })
  })

  it('sem nenhum dia marcado, não deixa salvar', () => {
    render(<ClinicHoursScreen tenantId="t" snap={empty()} api={api()} generation={1} onSaved={async () => undefined} />)
    for (const d of ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta']) fireEvent.click(screen.getByRole('button', { name: d }))
    expect(screen.getByText('Marque pelo menos um dia.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Salvar horário' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('no desktop a semana edita-se na linha, sem datas, e «Copiar para» só muda o rascunho', async () => {
    media.wide = true
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByRole('heading', { name: 'Toda semana' })).toBeTruthy()
    expect(screen.queryByText(/de dezembro|de novembro/)).toBeNull()
    fireEvent.change(screen.getByLabelText('Segunda, fecha às'), { target: { value: '17:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copiar segunda para outros dias' }))
    // Num dia útil, os outros dias úteis vêm marcados.
    expect(screen.getByRole('button', { name: 'Sábado' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Copiar para 4 dias' }))
    expect(a.setWeeklyWindows).not.toHaveBeenCalled()
    expect(await screen.findByText(/Horário de seg, ter, qua, qui, sex alterado, ainda não salvo/)).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Domingo: fechada' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar horário' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    const windows = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]![2]
    for (const d of [1, 2, 3, 4, 5]) expect(windows).toContainEqual({ dayOfWeek: d, startMinute: 480, endMinute: 1020 })
    expect(windows).toContainEqual({ dayOfWeek: 7, startMinute: 540, endMinute: 1080 })
  })

  it('no desktop, Descartar volta ao salvo sem gravar', async () => {
    media.wide = true
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Sábado: fechada' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    expect(screen.queryByRole('button', { name: 'Salvar horário' })).toBeNull()
    expect(screen.getByRole('switch', { name: 'Sábado: fechada' })).toBeTruthy()
    expect(a.setWeeklyWindows).not.toHaveBeenCalled()
  })
})

describe('Primeiro horário num passo da configuração: «Salvar e continuar»', () => {
  function newClinic(): ClinicConfigSnapshot {
    const s = snap()
    s.resources = []
    s.services = []
    s.weeklyWindows = []
    s.readiness = {
      missing: ['service', 'professional', 'weekly_availability', 'whatsapp'],
      counts: { servicesActive: 0, professionalsActive: 0, roomsActive: 0, resourcesWithWeekly: 0 },
    } as unknown as ClinicConfigSnapshot['readiness']
    return s
  }

  it('guarda e só depois de o servidor devolver o horário segue para as profissionais', async () => {
    media.wide = false
    const { navigatePanel } = await import('../../routes')
    vi.mocked(navigatePanel).mockClear()
    const a = api()
    const { rerender } = render(
      <ClinicHoursScreen tenantId="t" snap={newClinic()} api={a} generation={1} onSaved={async () => undefined} />,
    )
    expect(screen.getByText('A seguir: profissionais')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    expect(navigatePanel).not.toHaveBeenCalled()
    const after = newClinic()
    after.weeklyWindows = [win('__clinic__', 1, 540, 1080)] as ClinicConfigSnapshot['weeklyWindows']
    rerender(<ClinicHoursScreen tenantId="t" snap={after} api={a} generation={1} onSaved={async () => undefined} />)
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith({
        kind: 'area',
        area: 'clinica',
        tenantId: 't',
        section: 'profissional',
        entityId: 'novo',
      }),
    )
  })

  it('com uma profissional que segue o horário da clínica, o passo seguinte são os serviços', () => {
    media.wide = false
    const s = newClinic()
    s.resources = snap().resources.filter((r) => r.id === 'p1')
    s.readiness.missing = ['service', 'weekly_availability', 'whatsapp']
    s.readiness.counts.professionalsActive = 1
    render(<ClinicHoursScreen tenantId="t" snap={s} api={api()} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByText('A seguir: serviços')).toBeTruthy()
  })
})

describe('Horário diferente num dia (DEC-369)', () => {
  const dated = (resourceId: string, civilDate: string, startMinute: number, endMinute: number) => ({
    id: `${resourceId}-${civilDate}-${startMinute}`, resourceId, civilDate, startMinute, endMinute,
  })

  function apiWithDates(res: Partial<{ appointmentsOutside: unknown[]; nobodyAttends: boolean }> = {}) {
    const a = api() as unknown as Record<string, unknown>
    a.setDateHours = vi.fn(async (_t: string, _r: string, _d: string, body: { windows: unknown[] }) => ({
      saved: true, windows: body.windows, appointmentsOutside: res.appointmentsOutside ?? [], nobodyAttends: res.nobodyAttends ?? false,
    }))
    return a as unknown as PanelApi
  }

  it('lista a data com horário diferente junto das folgas: «Sáb, 03/01 · abre 09:00–13:00»', () => {
    const s = snap()
    s.dateHours = [dated('__clinic__', '2099-01-03', 540, 780)]
    render(<ClinicHoursScreen tenantId="t" snap={s} api={apiWithDates()} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByText('Clínica inteira · horário diferente')).toBeTruthy()
    expect(screen.getByText('Sáb, 03/01 · abre 09:00–13:00')).toBeTruthy()
  })

  it('«Adicionar» oferece Fechar ou Horário diferente; avisa quem fica fora e que ninguém atende, e deixa salvar', async () => {
    const a = apiWithDates({
      appointmentsOutside: [{ id: 'a1', contactLabel: 'Carla', startsAt: Date.UTC(2099, 0, 3, 18), endsAt: Date.UTC(2099, 0, 3, 19), status: 'confirmed' }],
      nobodyAttends: true,
    })
    const onSaved = vi.fn(async () => undefined)
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    fireEvent.click(await screen.findByRole('radio', { name: 'Horário diferente' }))
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2099-01-03' } })
    fireEvent.change(screen.getByLabelText('Fecha às'), { target: { value: '13:00' } })
    expect(await screen.findByText(/Ninguém da equipe atende neste dia/)).toBeTruthy()
    expect(await screen.findByText('1 horário marcado fica fora destas horas')).toBeTruthy()
    const preview = (a.setDateHours as ReturnType<typeof vi.fn>).mock.calls.at(-1)!
    expect(preview[1]).toBe('__clinic__')
    expect(preview[3]).toEqual({ windows: [{ startMinute: 540, endMinute: 780 }], dryRun: true })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const saved = (a.setDateHours as ReturnType<typeof vi.fn>).mock.calls.at(-1)!
    expect(saved[3]).toEqual({ windows: [{ startMinute: 540, endMinute: 780 }] })
    expect(await screen.findByText('Horário de Sáb, 03/01 salvo')).toBeTruthy()
  })

  it('a data já marcada abre para editar e «Voltar ao horário de sempre» grava sem horas', async () => {
    const s = snap()
    s.dateHours = [dated('__clinic__', '2099-01-03', 540, 780)]
    const a = apiWithDates()
    render(<ClinicHoursScreen tenantId="t" snap={s} api={a} generation={1} onSaved={async () => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: /Editar horário diferente de Clínica inteira/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Voltar ao horário de sempre' }))
    await waitFor(() => {
      const real = (a.setDateHours as ReturnType<typeof vi.fn>).mock.calls.filter((c) => !c[3].dryRun)
      expect(real.at(-1)![3]).toEqual({ windows: [] })
    })
  })

  it('na ficha: quem tem horário próprio tem «Horário diferente»; quem segue o da clínica não', async () => {
    const s = snap()
    s.dateHours = [dated('p2', '2099-01-03', 600, 720)]
    const common = { tenantId: 't', snap: s, api: apiWithDates(), generation: 1, onSaved: async () => undefined,
      draftServiceIds: [], onToggleService: vi.fn(), onHoursMode: vi.fn(), ownDraft: toWeekDraft([]), onOwnDraft: vi.fn() }
    const { unmount } = render(<ProfessionalExtras {...common} resource={s.resources[1]!} hoursMode="own" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Folgas' }))
    expect(screen.getByText('Horário diferente · Sáb, 03/01')).toBeTruthy()
    expect(screen.getByRole('button', { name: '+ Horário diferente' })).toBeTruthy()
    unmount()
    render(<ProfessionalExtras {...common} resource={s.resources[0]!} hoursMode="clinic" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Folgas' }))
    expect(screen.queryByRole('button', { name: '+ Horário diferente' })).toBeNull()
    expect(screen.getByText(/segue o horário da clínica/)).toBeTruthy()
  })
})

describe('Ficha da profissional — rascunho (DEC-105)', () => {
  it('chip de serviço só atualiza o rascunho; não grava no servidor', () => {
    const a = api()
    const s = snap()
    const onToggle = vi.fn()
    render(
      <ProfessionalExtras
        resource={s.resources[0]!}
        tenantId="t"
        snap={s}
        api={a}
        generation={1}
        onSaved={async () => undefined}
        draftServiceIds={['s1']}
        onToggleService={onToggle}
        hoursMode="clinic"
        onHoursMode={vi.fn()}
        ownDraft={toWeekDraft([])}
        onOwnDraft={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Peeling' }))
    expect(onToggle).toHaveBeenCalledWith('s2')
    expect(a.upsertService).not.toHaveBeenCalled()
  })

  it('«Horário próprio» só muda o rascunho e copia o da clínica no editor', async () => {
    const a = api()
    const s = snap()
    const onHoursMode = vi.fn()
    const onOwnDraft = vi.fn()
    render(
      <ProfessionalExtras
        resource={s.resources[0]!}
        tenantId="t"
        snap={s}
        api={a}
        generation={1}
        onSaved={async () => undefined}
        draftServiceIds={['s1']}
        onToggleService={vi.fn()}
        hoursMode="clinic"
        onHoursMode={onHoursMode}
        ownDraft={toWeekDraft([])}
        onOwnDraft={onOwnDraft}
      />,
    )
    fireEvent.click((await screen.findByRole('tab', { name: 'Horário' })))
    fireEvent.click(screen.getByRole('radio', { name: 'Horário próprio' }))
    expect(onHoursMode).toHaveBeenCalledWith('own')
    expect(onOwnDraft).toHaveBeenCalled()
    expect(a.upsertResource).not.toHaveBeenCalled()
    expect(a.setWeeklyWindows).not.toHaveBeenCalled()
  })

  it('com horário próprio no rascunho, o editor mostra as janelas passadas', async () => {
    const s = snap()
    const own = toWeekDraft([...[1, 2, 3, 4, 5].map((d) => win('p1', d, 480, 1080))])
    render(
      <ProfessionalExtras
        resource={{ ...s.resources[0]!, hoursMode: 'own' }}
        tenantId="t"
        snap={s}
        api={api()}
        generation={1}
        onSaved={async () => undefined}
        draftServiceIds={['s1']}
        onToggleService={vi.fn()}
        hoursMode="own"
        onHoursMode={vi.fn()}
        ownDraft={own}
        onOwnDraft={vi.fn()}
      />,
    )
    fireEvent.click((await screen.findByRole('tab', { name: 'Horário' })))
    expect(screen.getAllByText('Fechado')).toHaveLength(2)
    expect(screen.getAllByText('08:00 – 18:00')).toHaveLength(5)
    expect(windowsOf(s, 'p1')).toHaveLength(0)
  })
})
