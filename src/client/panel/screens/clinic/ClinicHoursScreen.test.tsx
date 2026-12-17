// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'

vi.mock('../../routes', () => ({ navigatePanel: vi.fn() }))

import { ClinicHoursScreen } from './ClinicHoursScreen'
import { ProfessionalExtras } from './ResourceExtras'
import { toWeekDraft, windowsOf } from './clinicHours'

afterEach(cleanup)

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

  it('abre o sábado no editor do dia, só altera o rascunho e salva no escopo da clínica', async () => {
    const a = api()
    const onSaved = vi.fn(async () => undefined)
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={onSaved} />)
    const sw = await editDay('Sábado')
    expect(document.activeElement?.textContent).toBe('Sábado')
    fireEvent.click(sw)
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar a este dia' }))
    expect(a.setWeeklyWindows).not.toHaveBeenCalled()
    expect(await screen.findByText(/Sábado alterada, ainda não salva/)).toBeTruthy()
    expect(screen.getByText(/Vale também para Ana/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar horário' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    const [, scope, windows] = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(scope).toBe('__clinic__')
    expect(windows).toContainEqual({ dayOfWeek: 6, startMinute: 480, endMinute: 1080 })
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('«Usar este horário também em» copia as faixas para os dias marcados, e Descartar volta ao salvo', async () => {
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    await editDay('Segunda')
    const [start] = screen.getAllByLabelText('Faixa 1, começa')
    fireEvent.change(start!, { target: { value: '09:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sábado' }))
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar a 2 dias' }))
    expect(await screen.findByText(/Seg, Sáb alterados, ainda não salva/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar horário' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    const windows = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]![2]
    expect(windows).toContainEqual({ dayOfWeek: 1, startMinute: 540, endMinute: 1080 })
    expect(windows).toContainEqual({ dayOfWeek: 6, startMinute: 540, endMinute: 1080 })
  })

  it('descartar remove as alterações sem salvar', async () => {
    const a = api()
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={a} generation={1} onSaved={async () => undefined} />)
    fireEvent.click(await editDay('Sábado'))
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar a este dia' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    expect(screen.queryByRole('button', { name: 'Salvar horário' })).toBeNull()
    expect(a.setWeeklyWindows).not.toHaveBeenCalled()
  })

  it('não deixa aplicar faixas sobrepostas', async () => {
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={api()} generation={1} onSaved={async () => undefined} />)
    await editDay('Segunda')
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar faixa' }))
    fireEvent.change(screen.getByLabelText('Faixa 2, começa'), { target: { value: '10:00' } })
    expect(screen.getByText('As faixas do dia não podem se sobrepor.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Aplicar a este dia' }) as HTMLButtonElement).disabled).toBe(true)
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

function emptyClinic(): ClinicConfigSnapshot {
  return {
    settings: { timezone: 'America/Sao_Paulo' },
    services: [],
    resources: [],
    weeklyWindows: [],
    blocks: [],
    readiness: {
      missing: ['service', 'professional', 'weekly_availability', 'whatsapp'],
      counts: { servicesActive: 0, professionalsActive: 0, roomsActive: 0, resourcesWithWeekly: 0 },
    },
  } as unknown as ClinicConfigSnapshot
}

describe('Primeiro horário da clínica: semanas prontas', () => {
  it('numa clínica sem horário, escolhe a semana, guarda num toque e segue para as profissionais', async () => {
    const { navigatePanel } = await import('../../routes')
    const a = api()
    const onSaved = vi.fn(async () => undefined)
    const { rerender } = render(
      <ClinicHoursScreen tenantId="t" snap={emptyClinic()} api={a} generation={1} onSaved={onSaved} />,
    )
    expect(screen.getByRole('heading', { name: 'Quando a clínica atende?' })).toBeTruthy()
    expect(screen.getByText(/A seguir: profissionais/)).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Segunda a sábado/ }))
    expect(screen.getByText(/54 h por semana/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.setWeeklyWindows).toHaveBeenCalled())
    const [, scope, windows] = (a.setWeeklyWindows as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(scope).toBe('__clinic__')
    expect((windows as Array<{ dayOfWeek: number }>).map((w) => w.dayOfWeek)).toEqual([1, 2, 3, 4, 5, 6])
    expect(navigatePanel).not.toHaveBeenCalled()
    // O servidor devolve o horário guardado: só então se segue para o passo que falta.
    const after = emptyClinic()
    after.weeklyWindows = [win('__clinic__', 1, 480, 1080)] as typeof after.weeklyWindows
    rerender(<ClinicHoursScreen tenantId="t" snap={after} api={a} generation={1} onSaved={onSaved} />)
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(
        expect.objectContaining({ section: 'profissional', entityId: 'novo' }),
      ),
    )
  })

  it('«Outra semana» abre o editor dia a dia com a semana escolhida por salvar', async () => {
    render(<ClinicHoursScreen tenantId="t" snap={emptyClinic()} api={api()} generation={1} onSaved={async () => undefined} />)
    fireEvent.click(screen.getByRole('radio', { name: /Outra semana/ }))
    expect(screen.getAllByRole('button', { name: /Editar$/ })).toHaveLength(7)
    expect(screen.getByRole('button', { name: 'Salvar e continuar' })).toBeTruthy()
  })

  it('com uma profissional que segue o horário da clínica, o passo seguinte já não é Profissionais', () => {
    const s = emptyClinic()
    s.resources = [
      { id: 'p1', kind: 'professional', name: 'Ana', category: null, active: true, hoursMode: 'clinic', futureAppointmentCount: 0, hasAppointmentHistory: false },
    ] as typeof s.resources
    s.readiness.missing = ['service', 'weekly_availability', 'whatsapp']
    s.readiness.counts.professionalsActive = 1
    render(<ClinicHoursScreen tenantId="t" snap={s} api={api()} generation={1} onSaved={async () => undefined} />)
    expect(screen.getByText(/A seguir: serviços/)).toBeTruthy()
  })

  it('com horário já guardado não aparece a escolha rápida', () => {
    render(<ClinicHoursScreen tenantId="t" snap={snap()} api={api()} generation={1} onSaved={async () => undefined} />)
    expect(screen.queryByRole('heading', { name: 'Quando a clínica atende?' })).toBeNull()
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
