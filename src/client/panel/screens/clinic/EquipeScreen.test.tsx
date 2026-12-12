import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PanelApiError, type PanelApi, type TeamSnapshot } from '../../api'
import { EquipeScreen, expiresInLabel } from './EquipeScreen'
import { takeProfessionalInviteDraft } from './professionalDraft'

const navigatePanel = vi.fn()
vi.mock('../../routes', async (orig) => {
  const mod = await orig<typeof import('../../routes')>()
  return {
    ...mod,
    navigatePanel: (...args: unknown[]) => navigatePanel(...args),
  }
})

let emitTeamSignal: (() => void) | null = null
vi.mock('../../realtime/InboxRealtime', async (orig) => {
  const mod = await orig<typeof import('../../realtime/InboxRealtime')>()
  return {
    ...mod,
    useInboxRealtime: (cb: (s: unknown[]) => void) => {
      emitTeamSignal = () => cb([{ kind: 'event', event: { eventType: 'invitation.accepted' } }])
    },
  }
})

afterEach(() => {
  cleanup()
  emitTeamSignal = null
  navigatePanel.mockReset()
  sessionStorage.clear()
})

function snap(over: Partial<TeamSnapshot> = {}): TeamSnapshot {
  return {
    tenantId: 'clinic-demo-a',
    members: [
      {
        clerkUserId: 'user_owner',
        displayName: 'Luciana Moraes',
        email: 'luciana@belapele.example',
        role: 'owner',
        status: 'active',
        manageActions: {
          canRevoke: false,
          canInvite: false,
          canPromote: false,
          canDemote: true,
        },
      },
      {
        clerkUserId: 'user_att',
        displayName: 'Ana Souza',
        email: 'ana@belapele.example',
        role: 'attendant',
        status: 'active',
        manageActions: {
          canRevoke: true,
          canInvite: false,
          canPromote: true,
          canDemote: false,
        },
      },
    ],
    invitations: [
      {
        id: 'inv_1',
        tenantId: 'clinic-demo-a',
        email: 'bruno@belapele.example',
        role: 'attendant',
        status: 'pending',
        issuedAt: Date.now() - 60_000,
        expiresAt: Date.now() + 6 * 24 * 60 * 60 * 1000,
        lastResentAt: Date.now() - 2 * 60_000,
        manageActions: { canResend: false, canCancel: true },
        resend: {
          cooldownMs: 10 * 60_000,
          cooldownRemainingMs: 8 * 60_000,
          windowMs: 24 * 60 * 60 * 1000,
          maxPerWindow: 5,
          usedInWindow: 1,
          remainingInWindow: 4,
        },
      },
    ],
    ...over,
  }
}

function mockApi(team: TeamSnapshot): PanelApi {
  return {
    getTeam: vi.fn(async () => team),
    listSupportRequests: vi.fn(async () => ({ requests: [] })),
    decideSupportRequest: vi.fn(async () => undefined),
    inviteAttendant: vi.fn(async () => ({
      invitation: team.invitations[0]!,
      emailSent: true,
    })),
    promoteMember: vi.fn(async () => ({
      membership: {
        tenantId: team.tenantId,
        clerkUserId: 'user_att',
        role: 'owner',
        status: 'active',
      },
    })),
    demoteMember: vi.fn(async () => ({
      membership: {
        tenantId: team.tenantId,
        clerkUserId: 'user_other_owner',
        role: 'attendant',
        status: 'active',
      },
    })),
    resendInvitation: vi.fn(async () => ({
      invitation: {
        ...team.invitations[0]!,
        lastResentAt: Date.now(),
        manageActions: { canResend: false, canCancel: true },
        resend: { ...team.invitations[0]!.resend, cooldownRemainingMs: 10 * 60_000 },
      },
      emailSent: true,
    })),
    cancelInvitation: vi.fn(async () => ({
      invitation: {
        ...team.invitations[0]!,
        status: 'cancelled',
        manageActions: { canResend: false, canCancel: false },
      },
    })),
    revokeMember: vi.fn(async () => ({
      tenantId: team.tenantId,
      clerkUserId: 'user_att',
      status: 'revoked',
      doNotified: true,
      doError: null,
      closedConnections: [],
    })),
  } as unknown as PanelApi
}

describe('EquipeScreen — S1', () => {
  it('enquanto carrega mostra esqueleto de lista, não spinner órfão', async () => {
    let resolveTeam!: (value: TeamSnapshot) => void
    const pending = new Promise<TeamSnapshot>((resolve) => {
      resolveTeam = resolve
    })
    const api = {
      getTeam: vi.fn(async () => pending),
    } as unknown as PanelApi
    const { container } = render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(screen.getByText('Carregando Equipe').className).toContain('panel-sr-only')
    // DEC-175: esqueleto com a forma da lista, dentro da moldura (aparece após 300 ms).
    expect(container.querySelector('.clinic-skeleton[data-shape="list"]')).toBeTruthy()
    expect(container.querySelector('.panel-spin')).toBeNull()
    resolveTeam(snap())
    await waitFor(() => expect(screen.getByText('Luciana Moraes (você)')).toBeTruthy())
  })

  it('mostra nome e e-mail dos membros, não o clerkUserId como rótulo', async () => {
    const api = mockApi(snap())
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Luciana Moraes (você)')).toBeTruthy())
    expect(screen.getByText('luciana@belapele.example')).toBeTruthy()
    expect(screen.getByText('Ana Souza')).toBeTruthy()
    expect(screen.getByText('ana@belapele.example')).toBeTruthy()
    expect(screen.getAllByText('Responsável').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Atendente').length).toBeGreaterThan(0)
    expect(screen.queryByText('user_owner')).toBeNull()
    expect(screen.queryByText(/recepcionista/i)).toBeNull()
  })

  it('DEC-175: sem nome no cadastro, o e-mail faz de nome e as iniciais saem dele', async () => {
    const base = snap()
    const api = mockApi({
      ...base,
      members: [base.members[0]!, { ...base.members[1]!, displayName: null, email: 'carla.souza@belapele.example' }],
    })
    const { container } = render(
      <EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId="user_owner" />,
    )
    await waitFor(() => expect(screen.getByText('carla.souza@belapele.example')).toBeTruthy())
    expect(screen.getByText('Ainda sem nome no cadastro')).toBeTruthy()
    expect(screen.queryByText('Sem nome')).toBeNull()
    const avatars = [...container.querySelectorAll('.equipe-avatar')].map((a) => a.textContent)
    expect(avatars).toContain('CS')
    // O ⋮, o título da folha e a confirmação nomeiam a pessoa pelo e-mail, não pela linha
    // secundária «Ainda sem nome no cadastro» (leitor de ecrã, 12/12/2026).
    const user = userEvent.setup()
    expect(screen.queryByRole('button', { name: /sem nome no cadastro/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Ações para carla.souza@belapele.example' }))
    expect(screen.getByRole('heading', { name: 'carla.souza@belapele.example' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
    expect(
      screen.getByRole('heading', { name: 'Remover acesso de carla.souza@belapele.example?' }),
    ).toBeTruthy()
  })

  it('DEC-175: espera saber quem vê antes de mostrar a lista', async () => {
    const api = mockApi(snap())
    const { rerender } = render(
      <EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId={null} viewerPending />,
    )
    await waitFor(() => expect(api.getTeam).toHaveBeenCalled())
    expect(screen.queryByText('Luciana Moraes')).toBeNull()
    rerender(
      <EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId="user_owner" />,
    )
    await waitFor(() => expect(screen.getByText('Luciana Moraes (você)')).toBeTruthy())
  })

  it('desabilita reenviar durante o cooldown; cancelar pede confirmação (DEC-171)', async () => {
    const user = userEvent.setup()
    const team = snap()
    const api = mockApi(team)
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('bruno@belapele.example')).toBeTruthy())
    const resend = screen.getByRole('button', { name: /Reenviar em \d+ min/ })
    expect(resend).toHaveProperty('disabled', true)
    expect(screen.queryByText('Pendente')).toBeNull()
    expect(screen.queryByText(/Até 5 reenvios/)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Cancelar…' }))
    expect(api.cancelInvitation).not.toHaveBeenCalled()
    expect(
      screen.getByRole('heading', { name: 'Cancelar o convite de bruno@belapele.example?' }),
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Manter convite' }))
    expect(api.cancelInvitation).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancelar…' }))
    await user.click(screen.getByRole('button', { name: 'Cancelar convite' }))
    await waitFor(() =>
      expect(api.cancelInvitation).toHaveBeenCalledWith(
        'clinic-demo-a',
        'inv_1',
        expect.anything(),
      ),
    )
  })

  it('celular: ações do convite numa folha pelo ⋮ (DEC-171)', async () => {
    const user = userEvent.setup()
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('max-width: 767.98px'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
    try {
      const api = mockApi(snap())
      render(
        <EquipeScreen
          tenantId="clinic-demo-a"
          api={api}
          generation={1}
          viewerClerkUserId="user_owner"
        />,
      )
      await waitFor(() => expect(screen.getByText('bruno@belapele.example')).toBeTruthy())
      expect(screen.queryByRole('button', { name: 'Cancelar…' })).toBeNull()
      await user.click(
        screen.getByRole('button', { name: 'Ações do convite para bruno@belapele.example' }),
      )
      expect(screen.getByText(/Até 5 reenvios em 24 h/)).toBeTruthy()
      await user.click(screen.getByRole('button', { name: 'Cancelar convite…' }))
      expect(
        screen.getByRole('heading', { name: 'Cancelar o convite de bruno@belapele.example?' }),
      ).toBeTruthy()
    } finally {
      window.matchMedia = original
    }
  })

  it('responsável usa o selo neutro e há um bloco com o que cada papel pode fazer (DEC-171)', async () => {
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={mockApi(snap())}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Luciana Moraes (você)')).toBeTruthy())
    const badge = screen.getAllByText('Responsável').find((el) => el.className.includes('panel-badge'))
    expect(badge?.className).toMatch(/panel-badge-new/)
    expect(screen.getByText('O que cada papel pode fazer')).toBeTruthy()
    expect(screen.queryByText('Como responsável, você')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Membros · 2' })).toBeTruthy()
  })

  it('mostra Convidar pessoa no cabeçalho, antes das listas, e o banner Pronto após envio', async () => {
    const user = userEvent.setup()
    const api = mockApi(snap({ invitations: [] }))
    const { container } = render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Convidar pessoa' })).toBeTruthy(),
    )
    const membros = container.querySelector('#equipe-membros-t')?.closest('section')
    const cta = container.querySelector('.clinic-page-header .equipe-invite-cta')
    expect(membros).toBeTruthy()
    expect(cta).toBeTruthy()
    const position = membros!.compareDocumentPosition(cta!)
    expect(position & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    // DEC-175 + DEC-204 revista: cabeçalho explica Equipe e o atalho à ficha.
    expect(container.querySelector('.clinic-page-desc')?.textContent).toMatch(
      /Quem entra no painel.*Também executa serviços/s,
    )
    expect(screen.getByRole('heading', { name: 'Membros · 2' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Convidar pessoa' }))
    await user.type(screen.getByLabelText('E-mail'), 'nova@clinica.example')
    await user.click(screen.getByRole('button', { name: 'Enviar convite' }))
    await waitFor(() => expect(screen.getByText('Pronto')).toBeTruthy())
    expect(screen.getByText(/Convite enviado por e-mail/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Convidar pessoa' })).toBeTruthy()
  })

  it('não mostra Pronto quando emailSent é false (e-mail não saiu)', async () => {
    const user = userEvent.setup()
    const team = snap({ invitations: [] })
    const api = mockApi(team)
    api.inviteAttendant = vi.fn(async () => ({
      invitation: {
        id: 'inv_fail',
        tenantId: 'clinic-demo-a',
        email: 'falha@clinica.example',
        role: 'attendant',
        status: 'pending',
        issuedAt: Date.now(),
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
        lastResentAt: null,
        manageActions: { canResend: true, canCancel: true },
        resend: {
          cooldownMs: 10 * 60_000,
          cooldownRemainingMs: 0,
          windowMs: 24 * 60 * 60 * 1000,
          maxPerWindow: 5,
          usedInWindow: 0,
          remainingInWindow: 5,
        },
      },
      emailSent: false,
    }))
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Convidar pessoa' })).toBeTruthy(),
    )
    await user.click(screen.getByRole('button', { name: 'Convidar pessoa' }))
    await user.type(screen.getByLabelText('E-mail'), 'falha@clinica.example')
    await user.click(screen.getByRole('button', { name: 'Enviar convite' }))
    await waitFor(() => expect(screen.getByText('Não deu certo')).toBeTruthy())
    expect(screen.queryByText('Pronto')).toBeNull()
    expect(
      screen.getByText(/Convite criado e ficou pendente, mas o e-mail não saiu/),
    ).toBeTruthy()
  })

  it('reenvio sem e-mail não mostra Pronto', async () => {
    const user = userEvent.setup()
    const team = snap({
      invitations: [
        {
          id: 'inv_1',
          tenantId: 'clinic-demo-a',
          email: 'bruno@belapele.example',
          role: 'attendant',
          status: 'pending',
          issuedAt: Date.now() - 60_000,
          expiresAt: Date.now() + 6 * 24 * 60 * 60 * 1000,
          lastResentAt: Date.now() - 20 * 60_000,
          manageActions: { canResend: true, canCancel: true },
          resend: {
            cooldownMs: 10 * 60_000,
            cooldownRemainingMs: 0,
            windowMs: 24 * 60 * 60 * 1000,
            maxPerWindow: 5,
            usedInWindow: 1,
            remainingInWindow: 4,
          },
        },
      ],
    })
    const api = mockApi(team)
    api.resendInvitation = vi.fn(async () => ({
      invitation: team.invitations[0]!,
      emailSent: false,
    }))
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('bruno@belapele.example')).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Reenviar' }))
    await waitFor(() => expect(screen.getByText('Não deu certo')).toBeTruthy())
    expect(screen.queryByText('Pronto')).toBeNull()
    expect(screen.getByText(/e-mail de reenvio não saiu/)).toBeTruthy()
  })

  it('abre a folha Convidar pessoa e envia com papel', async () => {
    const user = userEvent.setup()
    const api = mockApi(snap({ invitations: [] }))
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Convidar pessoa' })).toBeTruthy(),
    )
    await user.click(screen.getByRole('button', { name: 'Convidar pessoa' }))
    expect(screen.getByLabelText('E-mail')).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Responsável' }))
    await user.type(screen.getByLabelText('E-mail'), 'nova@clinica.example')
    await user.click(screen.getByRole('button', { name: 'Enviar convite' }))
    await waitFor(() =>
      expect(api.inviteAttendant).toHaveBeenCalledWith(
        'clinic-demo-a',
        'nova@clinica.example',
        expect.objectContaining({ role: 'owner' }),
      ),
    )
  })
})

describe('EquipeScreen — S2 remoção e DEC-103', () => {
  it('owner remove attendant com confirmação e atualiza a lista', async () => {
    const user = userEvent.setup()
    const initial = snap()
    const after: TeamSnapshot = {
      ...initial,
      members: initial.members.filter((m) => m.clerkUserId !== 'user_att'),
    }
    const api = mockApi(initial)
    let calls = 0
    api.getTeam = vi.fn(async () => {
      calls += 1
      return calls === 1 ? initial : after
    })

    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())

    await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
    expect(screen.getByRole('heading', { name: 'Remover acesso de Ana Souza?' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))

    await waitFor(() =>
      expect(api.revokeMember).toHaveBeenCalledWith(
        'clinic-demo-a',
        'user_att',
        expect.anything(),
      ),
    )
    await waitFor(() => expect(screen.queryByText('Ana Souza')).toBeNull())
    expect(
      screen.getByText(
        /Acesso removido\. Ana Souza não entra mais nesta clínica\. Outras clínicas dela não mudam\./,
      ),
    ).toBeTruthy()
  })

  it('se a releitura falhar depois de remover, avisa que a lista não foi atualizada e relê ao tentar de novo', async () => {
    // Staging, 12/12/2026: o revoke passou (200), a releitura apanhou um 403 do Worker antigo
    // e a tela mostrou «Acesso removido» por cima da lista antiga, sem aviso.
    const user = userEvent.setup()
    const initial = snap()
    const after: TeamSnapshot = {
      ...initial,
      members: initial.members.filter((m) => m.clerkUserId !== 'user_att'),
    }
    const api = mockApi(initial)
    let calls = 0
    api.getTeam = vi.fn(async () => {
      calls += 1
      if (calls === 1) return initial
      if (calls === 2) throw new PanelApiError(503, 'unknown', 'authority_unavailable')
      return after
    })

    render(
      <EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId="user_owner" />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'A lista não foi atualizada' })).toBeTruthy(),
    )
    expect(screen.getByText(/Não deu para confirmar o seu acesso agora/)).toBeTruthy()
    expect(screen.getByText(/pode estar desatualizado/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(screen.queryByText('Ana Souza')).toBeNull())
    expect(screen.queryByRole('heading', { name: 'A lista não foi atualizada' })).toBeNull()
  })

  it('uma releitura mais antiga que chegue depois não repõe a lista de antes da ação', async () => {
    const user = userEvent.setup()
    const initial = snap()
    const after: TeamSnapshot = {
      ...initial,
      members: initial.members.filter((m) => m.clerkUserId !== 'user_att'),
    }
    const api = mockApi(initial)
    let releaseSlow!: () => void
    let calls = 0
    api.getTeam = vi.fn(async () => {
      calls += 1
      if (calls === 1) return initial
      if (calls === 2) {
        // Releitura disparada pelo tempo real antes da remoção, que só responde no fim.
        await new Promise<void>((resolve) => {
          releaseSlow = resolve
        })
        return initial
      }
      return after
    })

    render(
      <EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId="user_owner" />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())
    act(() => emitTeamSignal?.())
    await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
    await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
    await waitFor(() => expect(screen.queryByText('Ana Souza')).toBeNull())

    await act(async () => {
      releaseSlow()
      await Promise.resolve()
    })
    expect(screen.queryByText('Ana Souza')).toBeNull()
  })

  it('promove attendant a responsável', async () => {
    const user = userEvent.setup()
    const initial = snap()
    const after: TeamSnapshot = {
      ...initial,
      members: initial.members.map((m) =>
        m.clerkUserId === 'user_att'
          ? {
              ...m,
              role: 'owner',
              manageActions: {
                canRevoke: true,
                canInvite: false,
                canPromote: false,
                canDemote: true,
              },
            }
          : m,
      ),
    }
    const api = mockApi(initial)
    let calls = 0
    api.getTeam = vi.fn(async () => {
      calls += 1
      return calls === 1 ? initial : after
    })

    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
    await user.click(screen.getByRole('button', { name: 'Tornar responsável' }))
    await user.click(screen.getByRole('button', { name: 'Tornar responsável' }))
    await waitFor(() =>
      expect(api.promoteMember).toHaveBeenCalledWith(
        'clinic-demo-a',
        'user_att',
        expect.anything(),
      ),
    )
  })

  it('despromove outro responsável e protege o último na UI', async () => {
    const user = userEvent.setup()
    const team = snap({
      members: [
        {
          clerkUserId: 'user_owner',
          displayName: 'Luciana Moraes',
          email: 'luciana@belapele.example',
          role: 'owner',
          status: 'active',
          manageActions: {
            canRevoke: false,
            canInvite: false,
            canPromote: false,
            canDemote: true,
          },
        },
        {
          clerkUserId: 'user_other_owner',
          displayName: 'Paula Owner',
          email: 'paula@belapele.example',
          role: 'owner',
          status: 'active',
          manageActions: {
            canRevoke: true,
            canInvite: false,
            canPromote: false,
            canDemote: true,
          },
        },
      ],
    })
    const api = mockApi(team)

    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Paula Owner')).toBeTruthy())

    await user.click(screen.getByRole('button', { name: 'Ações para Paula Owner' }))
    expect(screen.getByRole('button', { name: 'Tornar atendente' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remover acesso' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Tornar atendente' }))
    await user.click(screen.getByRole('button', { name: 'Tornar atendente' }))
    await waitFor(() =>
      expect(api.demoteMember).toHaveBeenCalledWith(
        'clinic-demo-a',
        'user_other_owner',
        expect.anything(),
      ),
    )
  })

  it('não mostra remoção no único responsável (canRevoke false)', async () => {
    const user = userEvent.setup()
    const team = snap({
      members: [
        {
          clerkUserId: 'user_owner',
          displayName: 'Luciana Moraes',
          email: 'luciana@belapele.example',
          role: 'owner',
          status: 'active',
          manageActions: {
            canRevoke: false,
            canInvite: false,
            canPromote: false,
            canDemote: false,
          },
        },
      ],
    })
    const api = mockApi(team)

    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Luciana Moraes (você)')).toBeTruthy())
    // DEC-204: o ⋮ existe para «Também executa serviços…», mas sem Remover/despromover.
    await user.click(screen.getByRole('button', { name: /Ações para Luciana Moraes/ }))
    expect(screen.getByRole('button', { name: 'Também executa serviços…' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remover acesso' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tornar atendente' })).toBeNull()
  })

  it('mostra erro amigável de último owner', async () => {
    const user = userEvent.setup()
    const team = snap({
      members: [
        {
          clerkUserId: 'user_owner',
          displayName: 'Luciana Moraes',
          email: 'luciana@belapele.example',
          role: 'owner',
          status: 'active',
          manageActions: {
            canRevoke: false,
            canInvite: false,
            canPromote: false,
            canDemote: true,
          },
        },
        {
          clerkUserId: 'user_other_owner',
          displayName: 'Paula Owner',
          email: 'paula@belapele.example',
          role: 'owner',
          status: 'active',
          manageActions: {
            canRevoke: true,
            canInvite: false,
            canPromote: false,
            canDemote: true,
          },
        },
      ],
    })
    const api = mockApi(team)
    api.demoteMember = vi.fn(async () => {
      throw new PanelApiError(403, 'permission_denied', 'last_owner_protected')
    })

    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Paula Owner')).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Ações para Paula Owner' }))
    await user.click(screen.getByRole('button', { name: 'Tornar atendente' }))
    await user.click(screen.getByRole('button', { name: 'Tornar atendente' }))
    await waitFor(() =>
      expect(
        screen.getByText(
          'A clínica precisa de pelo menos um responsável. Indique outra pessoa antes de remover ou despromover.',
        ),
      ).toBeTruthy(),
    )
  })
})

describe('EquipeScreen — tempo real invitation.accepted', () => {
  it('ao receber invitation.accepted some o pendente, entra o membro e actualiza contagens', async () => {
    const pending = snap({
      invitations: [
        {
          id: 'inv_laine',
          tenantId: 'clinic-demo-a',
          email: 'lainebsb@hotmail.com',
          role: 'attendant',
          status: 'pending',
          issuedAt: Date.now() - 60_000,
          expiresAt: Date.now() + 6 * 24 * 60 * 60 * 1000,
          lastResentAt: null,
          manageActions: { canResend: true, canCancel: true },
          resend: {
            cooldownMs: 10 * 60_000,
            cooldownRemainingMs: 0,
            windowMs: 24 * 60 * 60 * 1000,
            maxPerWindow: 5,
            usedInWindow: 0,
            remainingInWindow: 5,
          },
        },
      ],
    })
    const afterAccept = snap({
      members: [
        ...pending.members,
        {
          clerkUserId: 'user_laine',
          displayName: 'Laine Silva',
          email: 'lainebsb@hotmail.com',
          role: 'attendant',
          status: 'active',
          manageActions: {
            canRevoke: true,
            canInvite: false,
            canPromote: true,
            canDemote: false,
          },
        },
      ],
      invitations: [],
    })
    let calls = 0
    const api = mockApi(pending)
    api.getTeam = vi.fn(async () => {
      calls += 1
      return calls === 1 ? pending : afterAccept
    })

    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('lainebsb@hotmail.com')).toBeTruthy())
    expect(screen.getByRole('heading', { name: /Membros · 2/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Convites pendentes · 1/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancelar…' })).toBeTruthy()
    expect(screen.queryByText('Laine Silva')).toBeNull()

    expect(emitTeamSignal).toBeTruthy()
    await act(async () => {
      emitTeamSignal!()
    })

    await waitFor(() => expect(screen.getByText('Laine Silva')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Cancelar…' })).toBeNull()
    expect(screen.getByText('Nenhum convite pendente.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Membros · 3/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /^Convites pendentes$/ })).toBeTruthy()
    expect(api.getTeam).toHaveBeenCalledTimes(2)
  })
})

describe('EquipeScreen — pedidos de suporte do Tredane (#897)', () => {
  const pendingRequest = {
    id: 'sar_1',
    tenantId: 'clinic-demo-a',
    actorClerkUserId: 'u_tredane',
    subjectClerkUserId: 'user_owner',
    reason: 'Investigar falha de envio',
    scope: 'read_diagnostics',
    status: 'pending' as const,
    decidedByOwnerClerkUserId: null,
    decidedAt: null,
    createdAt: Date.now() - 3_600_000,
    expiresAt: Date.now() + 23 * 3_600_000,
  }

  it('a responsável vê a faixa, abre o pedido, aprova e a tela confirma', async () => {
    const api = mockApi(snap())
    ;(api.listSupportRequests as ReturnType<typeof vi.fn>).mockResolvedValue({ requests: [pendingRequest] })
    const user = userEvent.setup()
    render(<EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId="user_owner" />)
    await user.click(await screen.findByRole('button', { name: 'Ver pedido' }))
    expect((await screen.findByRole('dialog', { name: 'Pedido de suporte' })).textContent).toContain('Luciana Moraes')
    await user.click(screen.getByRole('button', { name: 'Aprovar suporte' }))
    await waitFor(() =>
      expect(api.decideSupportRequest).toHaveBeenCalledWith('clinic-demo-a', 'sar_1', 'approve', expect.anything()),
    )
    expect(await screen.findByText(/Suporte aprovado\./)).toBeTruthy()
  })

  it('o link do e-mail abre o pedido; um sinal em tempo real relê a lista', async () => {
    const api = mockApi(snap())
    ;(api.listSupportRequests as ReturnType<typeof vi.fn>).mockResolvedValue({ requests: [pendingRequest] })
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
        supportRequestId="sar_1"
      />,
    )
    expect(await screen.findByRole('dialog', { name: 'Pedido de suporte' })).toBeTruthy()
    const before = (api.listSupportRequests as ReturnType<typeof vi.fn>).mock.calls.length
    act(() => emitTeamSignal?.())
    await waitFor(() =>
      expect((api.listSupportRequests as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before),
    )
  })
})

describe('EquipeScreen — DEC-204 revista (ficha depois do convite)', () => {
  it('membro sem ficha: «Também executa serviços…» grava draft e abre a ficha', async () => {
    const user = userEvent.setup()
    const api = mockApi(snap())
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())
    expect(screen.queryByText('Executa serviços')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
    await user.click(screen.getByRole('button', { name: 'Também executa serviços…' }))
    expect(navigatePanel).toHaveBeenCalledWith({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'profissional',
      entityId: 'novo',
    })
    expect(takeProfessionalInviteDraft()).toEqual({
      email: 'ana@belapele.example',
      alsoAttendant: true,
      clerkUserId: 'user_att',
    })
  })

  it('membro com ficha: selo «Executa serviços» e Abrir ficha', async () => {
    const user = userEvent.setup()
    const base = snap()
    const api = mockApi({
      ...base,
      members: base.members.map((m) =>
        m.clerkUserId === 'user_att'
          ? {
              ...m,
              professionalResourceId: 'pro_ana',
              alsoAttendantFromFicha: true,
            }
          : m,
      ),
    })
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())
    expect(screen.getByText('Executa serviços')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
    expect(screen.queryByRole('button', { name: 'Também executa serviços…' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Abrir ficha na agenda' }))
    expect(navigatePanel).toHaveBeenCalledWith({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'profissional',
      entityId: 'pro_ana',
    })
  })

  it('profissional puro tem Abrir ficha e não promove/despromove', async () => {
    const user = userEvent.setup()
    const api = mockApi(
      snap({
        members: [
          {
            clerkUserId: 'user_owner',
            displayName: 'Luciana Moraes',
            email: 'luciana@belapele.example',
            role: 'owner',
            status: 'active',
            manageActions: {
              canRevoke: false,
              canInvite: false,
              canPromote: false,
              canDemote: false,
            },
          },
          {
            clerkUserId: 'user_pro',
            displayName: 'Gi Profissional',
            email: 'gi@belapele.example',
            role: 'professional',
            status: 'active',
            professionalResourceId: 'pro_gi',
            alsoAttendantFromFicha: false,
            manageActions: {
              canRevoke: false,
              canInvite: false,
              canPromote: false,
              canDemote: false,
            },
          },
        ],
      }),
    )
    render(
      <EquipeScreen
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        viewerClerkUserId="user_owner"
      />,
    )
    await waitFor(() => expect(screen.getByText('Gi Profissional')).toBeTruthy())
    expect(screen.getAllByText('Profissional').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Ações para Gi Profissional' }))
    expect(screen.getByRole('button', { name: 'Abrir ficha na agenda' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Tornar responsável' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tornar atendente' })).toBeNull()
  })
})

describe('EquipeScreen — a confirmação só aparece com a lista já relida', () => {
  // Até 12/12/2026 cada ação mostrava «Pronto» antes de reler /team; a releitura
  // demora 1–2 s (nomes do Clerk) e a mensagem ficava por cima da lista antiga.
  const initial = snap()
  const cases: Array<{
    name: string
    after: TeamSnapshot
    act: (user: ReturnType<typeof userEvent.setup>) => Promise<void>
    ok: RegExp
    stale: () => boolean
  }> = [
    {
      name: 'remover acesso',
      after: { ...initial, members: initial.members.filter((m) => m.clerkUserId !== 'user_att') },
      act: async (user) => {
        await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
        await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
        await user.click(screen.getByRole('button', { name: 'Remover acesso' }))
      },
      ok: /Acesso removido\./,
      stale: () => screen.queryByText('Ana Souza') !== null,
    },
    {
      name: 'cancelar convite',
      after: { ...initial, invitations: [] },
      act: async (user) => {
        await user.click(screen.getByRole('button', { name: 'Cancelar…' }))
        await user.click(screen.getByRole('button', { name: 'Cancelar convite' }))
      },
      ok: /Convite cancelado\./,
      stale: () => screen.queryByText('bruno@belapele.example') !== null,
    },
    {
      name: 'tornar responsável',
      after: {
        ...initial,
        members: initial.members.map((m) =>
          m.clerkUserId === 'user_att' ? { ...m, role: 'owner' as const } : m,
        ),
      },
      act: async (user) => {
        await user.click(screen.getByRole('button', { name: 'Ações para Ana Souza' }))
        await user.click(screen.getByRole('button', { name: 'Tornar responsável' }))
        await user.click(screen.getByRole('button', { name: 'Tornar responsável' }))
      },
      ok: /Ana Souza agora é responsável/,
      // O selo na linha da Ana ainda diz «Atendente».
      stale: () => {
        const row = screen.getByText('Ana Souza').closest('li, [role="listitem"], [role="row"]')
        return /Atendente/.test(row?.textContent ?? '')
      },
    },
  ]

  it.each(cases)('$name: «Pronto» espera pela lista nova', async ({ after, act: run, ok, stale }) => {
    const user = userEvent.setup()
    const api = mockApi(initial)
    let release!: () => void
    const held = new Promise<void>((r) => {
      release = r
    })
    let calls = 0
    api.getTeam = vi.fn(async () => {
      calls += 1
      if (calls === 1) return initial
      await held
      return after
    })
    render(
      <EquipeScreen tenantId="clinic-demo-a" api={api} generation={1} viewerClerkUserId="user_owner" />,
    )
    await waitFor(() => expect(screen.getByText('Ana Souza')).toBeTruthy())

    await run(user)
    await waitFor(() => expect(api.getTeam).toHaveBeenCalledTimes(2))
    // A ação já respondeu, a releitura ainda não: nada de «Pronto» sobre a lista antiga.
    expect(stale()).toBe(true)
    expect(screen.queryByText(ok)).toBeNull()

    await act(async () => {
      release()
    })
    await waitFor(() => expect(screen.getByText(ok)).toBeTruthy())
    expect(stale()).toBe(false)
  })
})

describe('expiresInLabel — o prazo nunca aparece maior do que o prometido', () => {
  const H = 60 * 60 * 1000
  const D = 24 * H
  const NOW = Date.UTC(2026, 11, 12, 16, 0)
  // Relógio da tela atrás (tick de 15 s, diferença para o servidor) ou à frente.
  const skews = [-6 * H, -60_000, -15_000, -1, 0, 1, 15_000, 60_000, 6 * H]

  it.each(skews)('convite de 7 dias acabado de criar, relógio desviado %i ms: «7 dias»', (skew) => {
    expect(expiresInLabel(NOW + 7 * D, NOW + skew)).toBe('expira em 7 dias')
  })

  it.each([
    [7 * D, 'expira em 7 dias'],
    [2 * D, 'expira em 2 dias'],
    [36 * H, 'expira em 2 dias'],
    [35 * H, 'expira em 35 horas'],
    [24 * H + 15_000, 'expira em 24 horas'],
    [2 * H, 'expira em 2 horas'],
    [1, 'expira em 1 hora'],
    [0, 'expirado'],
  ])('%i ms → %s', (ms, label) => {
    expect(expiresInLabel(NOW + ms, NOW)).toBe(label)
  })
})
