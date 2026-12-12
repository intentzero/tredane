import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PanelApiError, type PanelApi } from '../api'
import { clearPendingInviteToken, writePendingInviteToken } from '../auth/session'

const navigatePanel = vi.fn()
const selectTenant = vi.fn(async () => true)
const reloadTenants = vi.fn()

vi.mock('../routes', async (orig) => ({
  ...(await orig<typeof import('../routes')>()),
  navigatePanel: (...a: unknown[]) => navigatePanel(...a),
}))

vi.mock('../auth/ClerkBridge', () => ({
  SignOutButton: ({ label = 'Sair' }: { label?: string }) => (
    <button type="button">{label}</button>
  ),
}))

vi.mock('../auth/AuthContext', () => ({
  useAuthSession: () => ({ api: mockApi, signedIn: true }),
}))

vi.mock('../tenant/TenantContext', () => ({
  useTenant: () => ({ selectTenant, reloadTenants }),
}))

vi.mock('../ui/Brand', () => ({
  BrandHorizontal: () => <div>marca</div>,
}))

let mockApi: PanelApi

let previewEmail: string | null = null

beforeEach(() => {
  previewEmail = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ email: previewEmail }), { status: 200 })),
  )
  sessionStorage.clear()
  navigatePanel.mockReset()
  selectTenant.mockReset()
  selectTenant.mockResolvedValue(true)
  reloadTenants.mockReset()
  window.history.replaceState(null, '', '/invite/accept')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function failWith(status: number, code: string) {
  mockApi = {
    acceptInvitation: vi.fn(async () => {
      throw new PanelApiError(status, 'unknown', code)
    }),
  } as unknown as PanelApi
}

async function mount() {
  const { AcceptInviteScreen } = await import('./AcceptInviteScreen')
  return render(<AcceptInviteScreen />)
}

describe('AcceptInviteScreen — S3', () => {
  it('aceita o convite e entra na clínica', async () => {
    writePendingInviteToken('tok_ok_nao_mostrar')
    mockApi = {
      acceptInvitation: vi.fn(async (token: string) => {
        expect(token).toBe('tok_ok_nao_mostrar')
        return {
          invitation: {
            id: 'inv_1',
            tenantId: 'clinic-demo-a',
            email: 'invitee@example.test',
            role: 'attendant',
            status: 'accepted',
            issuedAt: 1,
            expiresAt: 2,
            lastResentAt: null,
            manageActions: { canResend: false, canCancel: false },
            resend: {
              cooldownMs: 0,
              cooldownRemainingMs: 0,
              windowMs: 0,
              maxPerWindow: 5,
              usedInWindow: 0,
              remainingInWindow: 5,
            },
          },
          membership: {
            tenantId: 'clinic-demo-a',
            clerkUserId: 'user_synth_invitee',
            role: 'attendant',
            status: 'active',
          },
        }
      }),
    } as unknown as PanelApi

    await mount()
    expect(screen.getByText('Aceitando o convite…')).toBeTruthy()

    await waitFor(() => {
      expect(mockApi.acceptInvitation).toHaveBeenCalledTimes(1)
      expect(selectTenant).toHaveBeenCalledWith('clinic-demo-a')
      expect(navigatePanel).toHaveBeenCalledWith(
        { kind: 'area', area: 'inicio', tenantId: 'clinic-demo-a' },
        true,
      )
    })
    expect(sessionStorage.getItem('tredane.pendingInviteToken')).toBeNull()
    expect(screen.queryByText(/tok_ok/i)).toBeNull()
  })

  it('mostra erro claro para convite expirado sem revelar o token', async () => {
    writePendingInviteToken('tok_expirado_secreto_xyz')
    mockApi = {
      acceptInvitation: vi.fn(async () => {
        throw new PanelApiError(409, 'unknown', 'invitation_expired')
      }),
    } as unknown as PanelApi

    await mount()
    await waitFor(() => {
      expect(screen.getByText('Convite expirado')).toBeTruthy()
    })
    expect(screen.getByText(/expirou/i)).toBeTruthy()
    expect(screen.queryByText(/tok_expirado/i)).toBeNull()
    expect(sessionStorage.getItem('tredane.pendingInviteToken')).toBeNull()
  })

  it('mostra e-mail diferente sem revelar o token', async () => {
    writePendingInviteToken('tok_email_errado')
    mockApi = {
      acceptInvitation: vi.fn(async () => {
        throw new PanelApiError(409, 'unknown', 'invitation_email_mismatch')
      }),
    } as unknown as PanelApi

    await mount()
    await waitFor(() => {
      expect(screen.getByText('E-mail diferente')).toBeTruthy()
    })
    expect(screen.getByText(/Este convite é para outro e-mail/)).toBeTruthy()
    expect(screen.queryByText(/tok_email/i)).toBeNull()
  })

  it('e-mail diferente: ícone de e-mail, «Sair e entrar com outro e-mail» e o convite fica na aba', async () => {
    writePendingInviteToken('tok_email_errado')
    previewEmail = 'pa•••2@lucimark.com'
    failWith(409, 'invitation_email_mismatch')
    const { container } = await mount()
    await waitFor(() => expect(screen.getByText('E-mail diferente')).toBeTruthy())
    expect(container.querySelector('.lucide-mail-x')).toBeTruthy()
    expect(container.querySelector('.lucide-wifi-off')).toBeNull()
    expect(screen.getByRole('button', { name: 'Sair e entrar com outro e-mail' })).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByTestId('accept-invite-mask').textContent).toBe(
        'O convite foi enviado para pa•••2@lucimark.com.',
      ),
    )
    // O Entrar volta a este convite depois de sair.
    expect(sessionStorage.getItem('tredane.pendingInviteToken')).toBe('tok_email_errado')
    await userEvent.click(screen.getByRole('button', { name: 'Ir para clínicas' }))
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'clinicas' }, true)
  })

  it('e-mail diferente com o token ainda na URL: mostra para onde foi o convite', async () => {
    window.history.replaceState(null, '', '/invite/accept?token=tok_na_url')
    previewEmail = 'an•••e@exemplo.example'
    failWith(409, 'invitation_email_mismatch')
    await mount()
    await waitFor(() =>
      expect(screen.getByTestId('accept-invite-mask').textContent).toBe(
        'O convite foi enviado para an•••e@exemplo.example.',
      ),
    )
    expect(window.location.search).toBe('')
    expect(sessionStorage.getItem('tredane.pendingInviteToken')).toBe('tok_na_url')
  })

  it('cada causa tem o seu ícone; o wi-fi só aparece sem rede', async () => {
    const cases: Array<[number, string, string, string]> = [
      [409, 'invitation_expired', 'Convite expirado', '.lucide-timer-off'],
      [409, 'invitation_token_invalid', 'Convite inválido', '.lucide-link-2-off'],
      [403, 'invitation_email_unverified', 'E-mail não confirmado', '.lucide-mail-warning'],
      [401, 'unauthenticated', 'Sessão encerrada', '.lucide-log-in'],
      [0, 'network', 'Sem conexão', '.lucide-wifi-off'],
      [500, 'internal', 'Não foi possível aceitar', '.lucide-triangle-alert'],
    ]
    for (const [status, code, title, icon] of cases) {
      writePendingInviteToken('tok_x')
      mockApi = {
        acceptInvitation: vi.fn(async () => {
          throw new PanelApiError(status, code === 'network' ? 'network' : 'unknown', code)
        }),
      } as unknown as PanelApi
      const { container } = await mount()
      await waitFor(() => expect(screen.getByText(title)).toBeTruthy())
      expect(container.querySelector(icon), `${code} → ${icon}`).toBeTruthy()
      if (code !== 'network') expect(container.querySelector('.lucide-wifi-off')).toBeNull()
      cleanup()
    }
  })

  it('sessão encerrada guarda o convite e oferece entrar de novo', async () => {
    writePendingInviteToken('tok_sessao')
    failWith(401, 'unauthenticated')
    await mount()
    await waitFor(() => expect(screen.getByText('Sessão encerrada')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Entrar de novo' })).toBeTruthy()
    expect(sessionStorage.getItem('tredane.pendingInviteToken')).toBe('tok_sessao')
  })

  it('mostra convite cancelado/usado como inválido', async () => {
    writePendingInviteToken('tok_cancelado')
    mockApi = {
      acceptInvitation: vi.fn(async () => {
        throw new PanelApiError(409, 'unknown', 'invitation_token_invalid')
      }),
    } as unknown as PanelApi

    await mount()
    await waitFor(() => {
      expect(screen.getByText('Convite inválido')).toBeTruthy()
    })
    expect(screen.getByText(/cancelado|usado|substituído/i)).toBeTruthy()
  })

  it('pede o link do e-mail quando não há token', async () => {
    clearPendingInviteToken()
    mockApi = {
      acceptInvitation: vi.fn(),
    } as unknown as PanelApi

    await mount()
    await waitFor(() => {
      expect(screen.getByText('Link incompleto')).toBeTruthy()
    })
    expect(mockApi.acceptInvitation).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Ir para clínicas' }))
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'clinicas' }, true)
  })
})
