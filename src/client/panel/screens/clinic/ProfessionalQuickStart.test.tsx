import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ClinicConfigSnapshot,
  ClinicResource,
  PanelApi,
  TeamInvitation,
  TeamMemberLite,
} from '../../api'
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

function invitation(over: Partial<TeamInvitation> = {}): TeamInvitation {
  return {
    id: 'inv_paula',
    tenantId: 't',
    email: 'paula@clinica.example',
    role: 'professional',
    status: 'pending',
    issuedAt: 0,
    expiresAt: Date.now() + 86_400_000,
    lastResentAt: null,
    manageActions: { canResend: true, canCancel: true },
    resend: {
      cooldownMs: 600_000,
      cooldownRemainingMs: 0,
      windowMs: 86_400_000,
      maxPerWindow: 5,
      usedInWindow: 0,
      remainingInWindow: 5,
    },
    ...over,
  }
}

function api(members: TeamMemberLite[] = [OWNER], invitations: TeamInvitation[] = []) {
  return {
    getMe: vi.fn(async () => ({
      kind: 'user',
      clerkUserId: 'user_owner',
      sessionId: 's',
      isSuperadmin: false,
    })),
    getTeam: vi.fn(async () => ({ tenantId: 't', members, invitations })),
    resendInvitation: vi.fn(async () => ({ invitation: invitation({ lastResentAt: Date.now() }), emailSent: true })),
    getProfessionalLogin: vi.fn(async () => null),
    upsertResource: vi.fn(async (_t: string, body: { name: string }) => ({
      ...pro({ id: `pro_${body.name.toLowerCase()}`, name: body.name }),
      servicesWithoutResource: [],
    })),
    upsertService: vi.fn(),
    setWeeklyWindows: vi.fn(),
    linkProfessionalLogin: vi.fn(async () => ({ invitationSent: false, pending: false })),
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

describe('Primeira profissional: «Eu atendo» e convite pela ficha', () => {
  it('a responsável atende ela própria: guarda a ficha ligada à conta dela e segue para os serviços', async () => {
    const { navigatePanel } = await import('../../routes')
    const a = api()
    const { rerender } = render(form(clinic(), a))
    expect(await screen.findByRole('heading', { name: 'Quem atende os clientes?' })).toBeTruthy()
    expect(screen.getByText('Na agenda como Marina, com a sua conta')).toBeTruthy()
    expect((screen.getByRole('textbox', { name: /^Nome na agenda/ }) as HTMLInputElement).value).toBe(
      'Marina',
    )
    expect(screen.getByText(/A seguir: serviços/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.linkProfessionalLogin).toHaveBeenCalled())
    const [, body] = (a.upsertResource as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(body).toMatchObject({ kind: 'professional', name: 'Marina', hoursMode: 'clinic' })
    const [, resourceId, login] = (a.linkProfessionalLogin as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(resourceId).toBe('pro_marina')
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

  it('convida quem mais atende pela ficha: uma linha por pessoa e o convite no mesmo salvar (DEC-371)', async () => {
    const a = api()
    render(form(clinic(), a))
    await screen.findByRole('heading', { name: 'Quem atende os clientes?' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da pessoa na agenda' }), {
      target: { value: 'Paula' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail, para o convite' }), {
      target: { value: 'paula@clinica.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar à lista' }))
    expect(screen.getByRole('list', { name: 'Pessoas a convidar' }).textContent).toContain(
      'paula@clinica.example',
    )
    // A segunda pessoa fica nos campos: conta ao salvar sem «Adicionar à lista».
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da pessoa na agenda' }), {
      target: { value: 'Rui' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail, para o convite' }), {
      target: { value: 'rui@clinica.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.linkProfessionalLogin).toHaveBeenCalledTimes(3))
    const names = (a.upsertResource as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1].name)
    expect(names).toEqual(['Marina', 'Paula', 'Rui'])
    const links = (a.linkProfessionalLogin as ReturnType<typeof vi.fn>).mock.calls.map((c) => [
      c[1],
      c[2],
    ])
    expect(links).toEqual([
      ['pro_marina', { email: 'marina@clinica.example', alsoAttendant: false, clerkUserId: 'user_owner' }],
      ['pro_paula', { email: 'paula@clinica.example', alsoAttendant: false, clerkUserId: undefined }],
      ['pro_rui', { email: 'rui@clinica.example', alsoAttendant: false, clerkUserId: undefined }],
    ])
  })

  it('«Só outras pessoas» cria só as fichas convidadas e pede pelo menos uma', async () => {
    const a = api()
    render(form(clinic(), a))
    fireEvent.click(await screen.findByRole('radio', { name: /Só outras pessoas/ }))
    expect(screen.queryByRole('textbox', { name: /^Nome na agenda/ })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Quem atende?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    expect(await screen.findByText('Escreva o nome e o e-mail de quem atende.')).toBeTruthy()
    expect(a.upsertResource).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da pessoa na agenda' }), {
      target: { value: 'Paula' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail, para o convite' }), {
      target: { value: 'paula@clinica.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(a.linkProfessionalLogin).toHaveBeenCalledTimes(1))
    expect((a.upsertResource as ReturnType<typeof vi.fn>).mock.calls[0]![1].name).toBe('Paula')
  })

  it('não convida com e-mail inválido nem com o e-mail de quem configura', async () => {
    const a = api()
    render(form(clinic(), a))
    await screen.findByRole('heading', { name: 'Quem atende os clientes?' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da pessoa na agenda' }), {
      target: { value: 'Paula' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail, para o convite' }), {
      target: { value: 'paula@' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar à lista' }))
    expect(screen.getByText('Escreva um e-mail válido para o convite.')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail, para o convite' }), {
      target: { value: 'Marina@clinica.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    expect(screen.getByText(/Este é o seu e-mail/)).toBeTruthy()
    expect(a.upsertResource).not.toHaveBeenCalled()
  })

  it('um convite que falha não duplica a linha ao tentar de novo', async () => {
    const a = api()
    const link = a.linkProfessionalLogin as ReturnType<typeof vi.fn>
    link.mockImplementation(async (_t: string, id: string) => {
      if (id === 'pro_paula' && link.mock.calls.filter((c) => c[1] === 'pro_paula').length === 1) {
        throw new Error('falhou')
      }
      return { invitationSent: true, pending: true }
    })
    render(form(clinic(), a))
    await screen.findByRole('heading', { name: 'Quem atende os clientes?' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da pessoa na agenda' }), {
      target: { value: 'Paula' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail, para o convite' }), {
      target: { value: 'paula@clinica.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    expect(await screen.findByText(/Não foi possível salvar/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e continuar' }))
    await waitFor(() => expect(link).toHaveBeenCalledTimes(3))
    const names = (a.upsertResource as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1].name)
    expect(names).toEqual(['Marina', 'Paula'])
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
    fireEvent.change(screen.getByRole('textbox', { name: /^Nome na agenda/ }), {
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

describe('Ficha completa: convidar por e-mail (DEC-371)', () => {
  const PAULA = pro({ id: 'pro_paula', name: 'Paula' })

  it('sem ninguém na Equipe por ligar, a ficha nova abre no convite e salva o e-mail sem membro', async () => {
    const { navigatePanel } = await import('../../routes')
    const a = api([{ ...OWNER, professionalResourceId: 'pro_marina' }])
    render(form(clinic([pro({ id: 'pro_marina' })]), a))
    expect(await screen.findByRole('heading', { name: 'Nova profissional' })).toBeTruthy()
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: 'Convidar por e-mail' }).getAttribute('aria-checked'),
      ).toBe('true'),
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome na agenda' }), {
      target: { value: 'Paula' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: /E-mail, para o convite/ }), {
      target: { value: 'paula@clinica.example' },
    })
    expect(screen.getByText(/O convite sai ao salvar/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Salvar/ }))
    await waitFor(() => expect(a.linkProfessionalLogin).toHaveBeenCalled())
    const [, , login] = (a.linkProfessionalLogin as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(login).toEqual({
      email: 'paula@clinica.example',
      alsoAttendant: false,
      clerkUserId: undefined,
    })
    await waitFor(() => expect(navigatePanel).toHaveBeenCalled())
  })

  it('com e-mail inválido não salva', async () => {
    const a = api([{ ...OWNER, professionalResourceId: 'pro_marina' }])
    render(form(clinic([pro({ id: 'pro_marina' })]), a))
    await screen.findByRole('heading', { name: 'Nova profissional' })
    await waitFor(() => expect(a.getTeam).toHaveBeenCalled())
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome na agenda' }), {
      target: { value: 'Paula' },
    })
    fireEvent.change(await screen.findByRole('textbox', { name: /E-mail, para o convite/ }), {
      target: { value: 'paula' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Salvar/ }))
    expect(await screen.findByText('Escreva um e-mail válido para o convite.')).toBeTruthy()
    expect(a.upsertResource).not.toHaveBeenCalled()
  })

  function waitingProfile(a: PanelApi) {
    ;(a.getProfessionalLogin as ReturnType<typeof vi.fn>).mockResolvedValue({
      email: 'paula@clinica.example',
      alsoAttendant: false,
      pending: true,
    })
    render(
      <ResourceForm
        tenantId="t"
        kind="professional"
        entityId="pro_paula"
        snap={clinic([PAULA])}
        api={a}
        generation={1}
        onSaved={vi.fn(async () => undefined)}
      />,
    )
  }

  it('a ficha à espera mostra que o convite foi enviado e reenvia o mesmo convite', async () => {
    const a = api([OWNER], [invitation()])
    waitingProfile(a)
    expect(
      await screen.findByText(/Convite enviado para paula@clinica.example/),
    ).toBeTruthy()
    expect(
      screen.getByRole('radio', { name: 'Convidar por e-mail' }).getAttribute('aria-checked'),
    ).toBe('true')
    fireEvent.click(await screen.findByRole('button', { name: 'Reenviar convite' }))
    await waitFor(() => expect(a.resendInvitation).toHaveBeenCalledWith('t', 'inv_paula', expect.anything()))
    expect(await screen.findByText('Convite reenviado. O link anterior deixa de valer.')).toBeTruthy()
    expect(a.linkProfessionalLogin).not.toHaveBeenCalled()
  })

  it('reenvia também o convite que a Equipe mandou para o mesmo e-mail', async () => {
    const a = api([OWNER], [invitation({ id: 'inv_equipe', role: 'attendant', email: 'Paula@Clinica.example' })])
    waitingProfile(a)
    fireEvent.click(await screen.findByRole('button', { name: 'Reenviar convite' }))
    await waitFor(() => expect(a.resendInvitation).toHaveBeenCalledWith('t', 'inv_equipe', expect.anything()))
  })

  it('dentro dos 10 minutos o botão diz quando volta a dar; sem reenvios, diz o limite', async () => {
    const cooling = invitation({ lastResentAt: Date.now() - 60_000 })
    const a = api([OWNER], [cooling])
    waitingProfile(a)
    const btn = await screen.findByRole('button', { name: 'Reenviar em 9 min' })
    expect(btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true').toBe(true)
    cleanup()
    const spent = invitation({ resend: { ...invitation().resend, remainingInWindow: 0, usedInWindow: 5 } })
    waitingProfile(api([OWNER], [spent]))
    expect(await screen.findByRole('button', { name: 'Limite de reenvios' })).toBeTruthy()
  })

  it('convite expirado ou cancelado: diz que já não vale e manda um novo pela ficha', async () => {
    const a = api([OWNER], [invitation({ status: 'expired' })])
    ;(a.linkProfessionalLogin as ReturnType<typeof vi.fn>).mockResolvedValue({ invitationSent: true, pending: true })
    waitingProfile(a)
    expect(await screen.findByText(/já não vale: expirou ou foi cancelado/)).toBeTruthy()
    expect(screen.queryByText(/Convite enviado para paula/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enviar convite novo' }))
    await waitFor(() =>
      expect(a.linkProfessionalLogin).toHaveBeenCalledWith(
        't',
        'pro_paula',
        { email: 'paula@clinica.example', alsoAttendant: false },
        expect.anything(),
      ),
    )
    expect(a.resendInvitation).not.toHaveBeenCalled()
    expect(await screen.findByText('Convite novo enviado para paula@clinica.example.')).toBeTruthy()
    await waitFor(() => expect(a.getTeam).toHaveBeenCalledTimes(2))
  })
})
