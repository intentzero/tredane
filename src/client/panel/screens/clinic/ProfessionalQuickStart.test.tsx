import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, ClinicResource, PanelApi, TeamMemberLite } from '../../api'
import { ResourceForm } from './ResourcesScreen'

vi.mock('../../routes', async (orig) => ({
  ...(await orig<typeof import('../../routes')>()),
  navigatePanel: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const OWNER: TeamMemberLite = {
  clerkUserId: 'user_owner',
  displayName: 'Marina',
  email: 'marina@clinica.example',
  role: 'owner',
  status: 'active',
  professionalResourceId: null,
}

/** Clínica com horário guardado e sem profissional: o passo «Quem atende» por fazer. */
function clinic(resources: ClinicResource[] = []): ClinicConfigSnapshot {
  return {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
    resources,
    services: [],
    weeklyWindows: [{ resourceId: '__clinic__', dayOfWeek: 1, startMinute: 480, endMinute: 1080 }],
    blocks: [],
    readiness: {
      missing: ['service', 'professional', 'weekly_availability', 'whatsapp'],
      counts: {
        servicesActive: 0,
        professionalsActive: resources.filter((r) => r.active).length,
        roomsActive: 0,
        resourcesWithWeekly: 0,
      },
    },
  } as unknown as ClinicConfigSnapshot
}

function pro(over: Partial<ClinicResource> = {}): ClinicResource {
  return {
    id: 'pro_new',
    kind: 'professional',
    name: 'Marina',
    category: null,
    active: true,
    hoursMode: 'clinic',
    futureAppointmentCount: 0,
    hasAppointmentHistory: false,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  } as ClinicResource
}

function api(members: TeamMemberLite[] = [OWNER]) {
  return {
    getMe: vi.fn(async () => ({
      kind: 'user',
      clerkUserId: 'user_owner',
      sessionId: 's',
      isSuperadmin: false,
    })),
    getTeam: vi.fn(async () => ({ tenantId: 't', members, invitations: [] })),
    getProfessionalLogin: vi.fn(async () => null),
    upsertResource: vi.fn(async () => ({ ...pro(), servicesWithoutResource: [] })),
    upsertService: vi.fn(),
    setWeeklyWindows: vi.fn(),
    linkProfessionalLogin: vi.fn(async () => undefined),
  } as unknown as PanelApi
}

function form(snap: ClinicConfigSnapshot, a: PanelApi, onSaved = vi.fn(async () => undefined)) {
  return (
    <ResourceForm
      tenantId="t"
      kind="professional"
      entityId="novo"
      snap={snap}
      api={a}
      generation={1}
      onSaved={onSaved}
    />
  )
}

describe('Primeira profissional: «Eu atendo» num toque', () => {
  it('a responsável atende ela própria: guarda a ficha ligada à conta dela e segue para os serviços', async () => {
    const { navigatePanel } = await import('../../routes')
    const a = api()
    const { rerender } = render(form(clinic(), a))
    expect(await screen.findByRole('heading', { name: 'Quem atende os clientes?' })).toBeTruthy()
    expect(screen.getByText('Na agenda como Marina, com a sua conta')).toBeTruthy()
    expect((screen.getByRole('textbox', { name: /Nome na agenda/ }) as HTMLInputElement).value).toBe(
      'Marina',
    )
    expect(screen.getByText(/A seguir: serviços/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.linkProfessionalLogin).toHaveBeenCalled())
    const [, body] = (a.upsertResource as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(body).toMatchObject({ kind: 'professional', name: 'Marina', hoursMode: 'clinic' })
    const [, resourceId, login] = (a.linkProfessionalLogin as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(resourceId).toBe('pro_new')
    expect(login).toEqual({
      email: 'marina@clinica.example',
      alsoAttendant: false,
      clerkUserId: 'user_owner',
    })
    expect(navigatePanel).not.toHaveBeenCalled()

    // O servidor devolve a ficha nova: só então se segue para o passo que falta.
    const after = clinic([pro()])
    after.readiness.missing = ['service', 'whatsapp']
    rerender(form(after, a))
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith({
        kind: 'area',
        area: 'clinica',
        tenantId: 't',
        section: 'servico',
        entityId: 'novo',
      }),
    )
  })

  it('«Só outras pessoas» não cria ficha: leva a Equipe, onde a pessoa é convidada primeiro (DEC-204)', async () => {
    const { navigatePanel } = await import('../../routes')
    const a = api()
    render(form(clinic(), a))
    fireEvent.click(await screen.findByRole('radio', { name: /Só outras pessoas/ }))
    expect(screen.queryByRole('textbox', { name: /Nome na agenda/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Convidar em Equipe' }))
    expect(navigatePanel).toHaveBeenCalledWith({
      kind: 'area',
      area: 'clinica',
      tenantId: 't',
      section: 'equipe',
    })
    expect(a.upsertResource).not.toHaveBeenCalled()
  })

  it('enquanto se pergunta quem configura, não mostra a ficha completa por um instante', async () => {
    const a = api()
    render(form(clinic(), a))
    expect(screen.queryByRole('heading', { name: 'Nova profissional' })).toBeNull()
    expect(await screen.findByRole('heading', { name: 'Quem atende os clientes?' })).toBeTruthy()
  })

  it('sem nome na agenda não guarda', async () => {
    const a = api()
    render(form(clinic(), a))
    await screen.findByRole('heading', { name: 'Quem atende os clientes?' })
    fireEvent.change(screen.getByRole('textbox', { name: /Nome na agenda/ }), {
      target: { value: '  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    expect(a.upsertResource).not.toHaveBeenCalled()
  })

  it('«Preencher a ficha completa» abre a ficha de sempre', async () => {
    const a = api()
    render(form(clinic(), a))
    fireEvent.click(await screen.findByRole('button', { name: 'Preencher a ficha completa' }))
    expect(screen.getByRole('heading', { name: 'Nova profissional' })).toBeTruthy()
  })

  it('com uma profissional ativa, ou quando a responsável já tem ficha, abre a ficha de sempre', async () => {
    const withPro = api()
    render(form(clinic([pro({ id: 'pro_x', name: 'Paula' })]), withPro))
    expect(await screen.findByRole('heading', { name: 'Nova profissional' })).toBeTruthy()
    expect(withPro.getMe).not.toHaveBeenCalled()
    cleanup()

    const linked = api([{ ...OWNER, professionalResourceId: 'pro_old' }])
    render(form(clinic(), linked))
    await waitFor(() => expect(linked.getTeam).toHaveBeenCalled())
    expect(screen.getByRole('heading', { name: 'Nova profissional' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Quem atende os clientes?' })).toBeNull()
  })
})
