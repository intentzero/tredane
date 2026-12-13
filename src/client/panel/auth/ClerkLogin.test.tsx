import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  writePendingInviteToken,
  writePendingOAuthAuthorize,
} from './session'

let clerkLoaded = true
let clerkSignedIn = false
let fetchStatus: 'idle' | 'fetching' = 'idle'
let signUpStatus: string = 'missing_requirements'

const createMock = vi.fn(async () => ({ error: null as { code: string; message: string } | null }))
const updateMock = vi.fn(async () => {
  signUpStatus = 'complete'
  return { error: null as { code: string; message: string } | null }
})
const sendEmailCodeMock = vi.fn(async () => ({ error: null as { code: string; message: string } | null }))
const verifyEmailCodeMock = vi.fn(async () => {
  signUpStatus = 'complete'
  return { error: null as { code: string; message: string } | null }
})
const finalizeMock = vi.fn(async (params?: { navigate?: (args: { decorateUrl: (u: string) => string }) => void }) => {
  params?.navigate?.({ decorateUrl: (u: string) => u })
  return { error: null as { code: string; message: string } | null }
})
const resetMock = vi.fn(async () => ({ error: null }))

type MockError = { code: string; message: string } | null
let signInStatus: string = 'needs_first_factor'
const signInSendCodeMock = vi.fn<
  (params?: { emailAddress?: string }) => Promise<{ error: MockError }>
>(async () => ({ error: null }))
const signInVerifyCodeMock = vi.fn<(params: { code: string }) => Promise<{ error: MockError }>>(
  async () => {
    signInStatus = 'complete'
    return { error: null }
  },
)
const signInFinalizeMock = vi.fn(
  async (params?: { navigate?: (args: { decorateUrl: (u: string) => string }) => void }) => {
    params?.navigate?.({ decorateUrl: (u: string) => u })
    return { error: null as MockError }
  },
)
const signInResetMock = vi.fn(async () => ({ error: null }))

const navigatePanel = vi.fn()

vi.mock('../routes', () => ({
  navigatePanel: (...args: unknown[]) => navigatePanel(...args),
}))

vi.mock('@clerk/react', () => ({
  useSignIn: () => ({
    fetchStatus,
    errors: { fields: {}, raw: null, global: null },
    signIn: {
      get status() {
        return signInStatus
      },
      emailCode: { sendCode: signInSendCodeMock, verifyCode: signInVerifyCodeMock },
      finalize: signInFinalizeMock,
      reset: signInResetMock,
    },
  }),
  useAuth: () => ({ isLoaded: clerkLoaded, isSignedIn: clerkSignedIn }),
  useSignUp: () => ({
    fetchStatus,
    errors: {
      fields: {
        firstName: null,
        lastName: null,
        emailAddress: null,
        phoneNumber: null,
        password: null,
        username: null,
        code: null,
        captcha: null,
        legalAccepted: null,
      },
      raw: null,
      global: null,
    },
    signUp: {
      get status() {
        return signUpStatus
      },
      create: createMock,
      update: updateMock,
      verifications: {
        sendEmailCode: sendEmailCodeMock,
        verifyEmailCode: verifyEmailCodeMock,
      },
      finalize: finalizeMock,
      reset: resetMock,
    },
  }),
}))

vi.mock('../ui/Brand', () => ({
  BrandHorizontal: () => <div data-testid="brand" />,
}))

/** Resposta de `POST /api/invitations/preview` (DEC-283); `null` = sem convite à vista. */
let previewEmail: string | null = null
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
  new Response(JSON.stringify({ email: previewEmail }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }),
)

describe('ClerkLogin / ClerkSignUp — convite', () => {
  beforeEach(() => {
    previewEmail = null
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    sessionStorage.clear()
    window.history.replaceState(null, '', '/entrar')
    signInStatus = 'needs_first_factor'
    signInSendCodeMock.mockClear()
    signInVerifyCodeMock.mockClear()
    signInFinalizeMock.mockClear()
    signInResetMock.mockClear()
    signInSendCodeMock.mockResolvedValue({ error: null })
    signInVerifyCodeMock.mockImplementation(async () => {
      signInStatus = 'complete'
      return { error: null }
    })
    clerkLoaded = true
    clerkSignedIn = false
    fetchStatus = 'idle'
    signUpStatus = 'missing_requirements'
    createMock.mockClear()
    updateMock.mockClear()
    sendEmailCodeMock.mockClear()
    verifyEmailCodeMock.mockClear()
    finalizeMock.mockClear()
    resetMock.mockClear()
    navigatePanel.mockClear()
    createMock.mockResolvedValue({ error: null })
    updateMock.mockImplementation(async () => {
      signUpStatus = 'complete'
      return { error: null }
    })
    sendEmailCodeMock.mockResolvedValue({ error: null })
    verifyEmailCodeMock.mockImplementation(async () => {
      signUpStatus = 'complete'
      return { error: null }
    })
    finalizeMock.mockImplementation(async (params?) => {
      params?.navigate?.({ decorateUrl: (u: string) => u })
      return { error: null }
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  /** Passo de e-mail → passo do código, com o e-mail dado. */
  async function goToCode(email = 'ana@exemplo.com.br') {
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: email } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => expect(screen.getByTestId('signin-code-form')).toBeTruthy())
  }

  it('Entrar: formulário próprio, sem senha, e nota «Sem convite?» (não anuncia cadastro)', async () => {
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeTruthy()
    expect(screen.getByText(/sem senha/)).toBeTruthy()
    expect(screen.getByText('Sem convite?')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Criar conta' })).toBeNull()
    expect(document.querySelector('input[type="password"]')).toBeNull()
  })

  it('Entrar: e-mail incompleto não chama o Clerk e explica o que falta', async () => {
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'ana@clinica' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByTestId('signin-error').textContent).toMatch(/Falta um pedaço do e-mail/)
    expect(signInSendCodeMock).not.toHaveBeenCalled()
  })

  it('Entrar: e-mail → código mostra o e-mail inteiro, «Trocar» e a contagem do reenvio', async () => {
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await goToCode('  ana@exemplo.com.br ')
    expect(signInSendCodeMock).toHaveBeenCalledWith({ emailAddress: 'ana@exemplo.com.br' })
    expect(screen.getByRole('heading', { name: 'Digite o código' })).toBeTruthy()
    expect(screen.getByText('Passo 2 de 2')).toBeTruthy()
    expect(screen.getByText('ana@exemplo.com.br')).toBeTruthy()
    const resend = screen.getByTestId('signin-resend') as HTMLButtonElement
    expect(resend.textContent).toBe('Reenviar em 0:30')
    expect(resend.disabled).toBe(true)
    // DEC-282: o 6.º dígito confere sozinho; não há botão «Entrar» neste passo.
    expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Trocar e-mail' }))
    expect(screen.getByTestId('signin-email-form')).toBeTruthy()
    expect(signInResetMock).toHaveBeenCalled()
  })

  it('Entrar: 6.º dígito confere sozinho; só navega a /clinicas depois de isSignedIn', async () => {
    const { ClerkLogin } = await import('./ClerkLogin')
    const { rerender } = render(<ClerkLogin />)
    await goToCode()
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123 456' },
    })
    await waitFor(() => {
      expect(signInVerifyCodeMock).toHaveBeenCalledWith({ code: '123456' })
      expect(signInFinalizeMock).toHaveBeenCalled()
      expect(screen.getByTestId('signin-done')).toBeTruthy()
    })
    // DEC-282: a confirmação fica no mesmo cartão, com as casas preenchidas.
    expect(screen.getByRole('heading', { name: 'Código confirmado' })).toBeTruthy()
    expect(document.querySelector('.panel-otp-field[data-tone="ok"]')).toBeTruthy()
    expect((screen.getByLabelText('Código de 6 dígitos') as HTMLInputElement).value).toBe('123456')
    expect(screen.queryByTestId('signin-resend')).toBeNull()
    expect(screen.queryByText('Sem convite?')).toBeNull()
    expect(signInVerifyCodeMock).toHaveBeenCalledTimes(1)
    // finalize.navigate corre antes da sessão — ainda não pode navegar.
    expect(navigatePanel).not.toHaveBeenCalled()

    clerkSignedIn = true
    rerender(<ClerkLogin />)
    await waitFor(() => {
      expect(navigatePanel).toHaveBeenCalledWith({ kind: 'clinicas' }, true)
    })
  })

  it('Entrar com convite: «Criar conta» → /cadastro e volta ao aceite', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    writePendingOAuthAuthorize('/authorize?client_id=lab1')
    const { ClerkLogin } = await import('./ClerkLogin')
    const { rerender } = render(<ClerkLogin />)
    expect(screen.getByRole('link', { name: 'Criar conta' }).getAttribute('href')).toBe(
      '/cadastro',
    )
    await goToCode()
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    })
    await waitFor(() => expect(signInFinalizeMock).toHaveBeenCalled())
    clerkSignedIn = true
    rerender(<ClerkLogin />)
    // Convite tem prioridade sobre o return_to do OAuth MCP.
    await waitFor(() => {
      expect(navigatePanel).toHaveBeenCalledWith({ kind: 'invite-accept' }, true)
    })
  })

  it('OAuth MCP: return_to=/authorize volta ao consentimento (não /clinicas)', async () => {
    window.history.replaceState(
      null,
      '',
      '/entrar?return_to=%2Fauthorize%3Fclient_id%3Dlab1%26scope%3Dlab%3Aconverse',
    )
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, pathname: original.pathname, search: original.search, assign },
    })
    try {
      const { ClerkLogin } = await import('./ClerkLogin')
      const { rerender } = render(<ClerkLogin />)
      await goToCode()
      fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
        target: { value: '123456' },
      })
      await waitFor(() => expect(signInFinalizeMock).toHaveBeenCalled())
      clerkSignedIn = true
      rerender(<ClerkLogin />)
      await waitFor(() => {
        expect(assign).toHaveBeenCalledWith('/authorize?client_id=lab1&scope=lab:converse')
      })
      expect(navigatePanel).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('Entrar: código incorreto limpa as casas e mostra a frase; expirado troca o botão', async () => {
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await goToCode()
    signInVerifyCodeMock.mockResolvedValueOnce({
      error: { code: 'form_code_incorrect', message: 'Incorrect code' },
    })
    const input = screen.getByLabelText('Código de 6 dígitos') as HTMLInputElement
    fireEvent.change(input, { target: { value: '000000' } })
    await waitFor(() => {
      expect(screen.getByTestId('signin-error').textContent).toMatch(/Código incorreto/)
    })
    expect(input.value).toBe('')
    expect(signInFinalizeMock).not.toHaveBeenCalled()

    signInVerifyCodeMock.mockResolvedValueOnce({
      error: { code: 'verification_expired', message: 'Expired' },
    })
    fireEvent.change(input, { target: { value: '999999' } })
    await waitFor(() => {
      expect(screen.getByTestId('signin-error').textContent).toMatch(/Este código expirou/)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar novo código' }))
    await waitFor(() => {
      expect(signInSendCodeMock).toHaveBeenCalledTimes(2)
      expect(screen.getByText(/Enviamos um novo código/)).toBeTruthy()
    })
    // Com o código novo, o primário some e volta o reenvio com a contagem.
    expect(screen.queryByRole('button', { name: 'Enviar novo código' })).toBeNull()
    expect(screen.getByTestId('signin-resend').textContent).toBe('Reenviar em 0:30')
  })

  it('Entrar: muitas tentativas trava as casas; o reenvio destrava com código novo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { ClerkLogin } = await import('./ClerkLogin')
      render(<ClerkLogin />)
      await goToCode()
      signInVerifyCodeMock.mockResolvedValueOnce({
        error: { code: 'too_many_requests', message: 'Too many requests' },
      })
      const input = screen.getByLabelText('Código de 6 dígitos') as HTMLInputElement
      fireEvent.change(input, { target: { value: '111111' } })
      await waitFor(() => {
        expect(screen.getByTestId('signin-error').textContent).toMatch(/Muitas tentativas/)
      })
      expect(input.disabled).toBe(true)
      // Travado mostra-se como desativado, não como erro de digitação.
      expect(document.querySelector('.panel-otp-field[data-invalid]')).toBeNull()
      expect(document.querySelector('.panel-otp-field[data-disabled]')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Enviar novo código' })).toBeNull()
      // A contagem desce um segundo por render: avança segundo a segundo.
      for (let i = 0; i < 31; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000)
        })
      }
      const resend = screen.getByTestId('signin-resend') as HTMLButtonElement
      await waitFor(() => expect(resend.textContent).toBe('Reenviar código'))
      fireEvent.click(resend)
      await waitFor(() => expect(screen.getByText(/Enviamos um novo código/)).toBeTruthy())
      expect(input.disabled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Entrar: sem sessão completa (ex. segundo fator) não finaliza em silêncio', async () => {
    signInVerifyCodeMock.mockImplementation(async () => {
      signInStatus = 'needs_second_factor'
      return { error: null }
    })
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await goToCode()
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    })
    await waitFor(() => {
      expect(screen.getByTestId('signin-error').textContent).toMatch(/Não foi possível concluir/)
    })
    expect(signInFinalizeMock).not.toHaveBeenCalled()
  })

  it('formatSignInError: e-mail desconhecido não revela se há conta (TEL-08)', async () => {
    const { formatSignInError } = await import('./ClerkLogin')
    const msg = formatSignInError({ code: 'form_identifier_not_found' })
    expect(msg).not.toMatch(/usuário|conta/i)
    expect(msg).toMatch(/Confira se é o do convite/)
    expect(formatSignInError({ code: 'too_many_requests' })).toMatch(/Muitas tentativas/)
    expect(formatSignInError({ code: 'algo_novo', message: 'raw_code' })).toMatch(
      /Não foi possível entrar agora/,
    )
  })

  it('Entrar: espera o Clerk carregar antes do formulário', async () => {
    clerkLoaded = false
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    expect(screen.queryByTestId('signin-email-form')).toBeNull()
    expect(screen.getByText('Preparando a entrada…')).toBeTruthy()
  })

  it('SignUp mostra formulário Criar conta com nome e e-mail (Legal Layer transparente)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    expect(screen.getByTestId('signup-email-form')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Criar conta' })).toBeTruthy()
    expect(screen.getByLabelText('Nome')).toBeTruthy()
    expect(screen.getByLabelText('E-mail')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Entrar' }).getAttribute('href')).toBe('/entrar')
    expect(screen.queryByTestId('clerk-sign-up')).toBeNull()
  })

  it('aparência Clerk (Dados pessoais) e formulários próprios em Entrar e Criar conta', async () => {
    const {
      clerkAppearance,
      clerkAuthAppearance,
      clerkProviderAppearance,
      clerkUserProfileAppearance,
    } = await import('./clerkAppearance')
    expect(clerkAppearance).toBe(clerkAuthAppearance)
    expect(clerkAuthAppearance.options.elevation).toBe('flush')
    expect(clerkAuthAppearance.options.logoPlacement).toBe('none')
    expect(clerkAuthAppearance.variables.colorBackground).toBe('transparent')
    // Provider sem card de perfil — evita merge opaco+flush no SignIn.
    expect('card' in clerkProviderAppearance.elements).toBe(false)
    expect('rootBox' in clerkProviderAppearance.elements).toBe(false)
    // Conta / Dados pessoais: sem flush nem fundo transparente (não colide com Clínica).
    expect('elevation' in clerkUserProfileAppearance.options).toBe(false)
    expect(clerkUserProfileAppearance.variables.colorBackground).toBe(
      'var(--color-surface-card)',
    )
    expect(clerkUserProfileAppearance.elements.card).toBe('panel-clerk-profile-card')
    expect(clerkUserProfileAppearance.elements.modalBackdrop).toBe(
      'panel-clerk-profile-backdrop',
    )

    writePendingInviteToken('tok_teste_nao_logar')
    const { ClerkLogin } = await import('./ClerkLogin')
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkLogin />)
    render(<ClerkSignUp />)
    expect(screen.getByRole('link', { name: 'Criar conta' }).getAttribute('href')).toBe(
      '/cadastro',
    )
    expect(screen.getByTestId('signup-email-form')).toBeTruthy()
  })

  it('SignUp: nome + e-mail → código → finalize NÃO navega antes da sessão; após isSignedIn vai ao aceite', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    const { ClerkSignUp } = await import('./ClerkSignUp')
    const { rerender } = render(<ClerkSignUp />)

    fireEvent.change(screen.getByLabelText('Nome'), {
      target: { value: 'Maria Silva' },
    })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'nova@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith({
        emailAddress: 'nova@clinica.com.br',
        firstName: 'Maria',
        lastName: 'Silva',
      })
      expect(sendEmailCodeMock).toHaveBeenCalled()
      expect(screen.getByTestId('signup-code-form')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    })

    await waitFor(() => {
      expect(verifyEmailCodeMock).toHaveBeenCalledWith({ code: '123456' })
      expect(finalizeMock).toHaveBeenCalled()
    })
    // finalize.navigate corre antes da sessão — não pode ir a /invite/accept ainda
    // (PanelRouter bounce unsigned → /cadastro).
    expect(navigatePanel).not.toHaveBeenCalled()

    clerkSignedIn = true
    rerender(<ClerkSignUp />)

    await waitFor(() => {
      expect(navigatePanel).toHaveBeenCalledWith({ kind: 'invite-accept' }, true)
    })
  })

  it('SignUp: sem convite, também espera isSignedIn antes de /clinicas', async () => {
    const { ClerkSignUp } = await import('./ClerkSignUp')
    const { rerender } = render(<ClerkSignUp />)

    fireEvent.change(screen.getByLabelText('Nome'), {
      target: { value: 'Ana' },
    })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'nova@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith({
        emailAddress: 'nova@clinica.com.br',
        firstName: 'Ana',
      })
      expect(screen.getByTestId('signup-code-form')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    })

    await waitFor(() => expect(finalizeMock).toHaveBeenCalled())
    expect(navigatePanel).not.toHaveBeenCalled()

    clerkSignedIn = true
    rerender(<ClerkSignUp />)

    await waitFor(() => {
      expect(navigatePanel).toHaveBeenCalledWith({ kind: 'clinicas' }, true)
    })
  })

  it('SignUp: missing_requirements de nome chama update antes do finalize', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    verifyEmailCodeMock.mockImplementation(async () => {
      signUpStatus = 'missing_requirements'
      return { error: null }
    })
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)

    fireEvent.change(screen.getByLabelText('Nome'), {
      target: { value: 'Paulo Santos' },
    })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'paulo@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => expect(screen.getByTestId('signup-code-form')).toBeTruthy())

    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '654321' },
    })

    await waitFor(() => {
      expect(updateMock).toHaveBeenCalledWith({ firstName: 'Paulo', lastName: 'Santos' })
      expect(finalizeMock).toHaveBeenCalled()
    })
  })

  it('SignUp Restricted: erro claro em vez de página vazia Criar sua conta', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    createMock.mockResolvedValueOnce({
      error: { code: 'sign_up_mode_restricted', message: 'Sign ups are disabled' },
    })
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)

    fireEvent.change(screen.getByLabelText('Nome'), {
      target: { value: 'Maria Silva' },
    })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'nova@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))

    await waitFor(() => {
      expect(screen.getByTestId('signup-error').textContent).toMatch(/Cadastro indisponível/)
    })
    expect(screen.getByTestId('signup-email-form')).toBeTruthy()
    expect(screen.getByLabelText('Nome')).toBeTruthy()
    expect(screen.getByLabelText('E-mail')).toBeTruthy()
  })

  it('formatClerkError mapeia Restricted e e-mail existente', async () => {
    const { formatClerkError } = await import('./ClerkSignUp')
    expect(formatClerkError({ code: 'sign_up_mode_restricted' }, true)).toMatch(
      /Cadastro indisponível/,
    )
    expect(formatClerkError({ code: 'form_identifier_exists' })).toMatch(/já tem conta/)
  })

  /** Forma real do Clerk Core 3: código de embrulho em cima, o verdadeiro em `errors[]`. */
  function clerkApiError(code: string, message: string): MockError {
    return {
      code: 'api_response_error',
      message,
      errors: [{ code, message, longMessage: message }],
    } as unknown as MockError
  }

  it('erro do Clerk embrulhado: frase em português, nunca a do Clerk', async () => {
    const { formatClerkError } = await import('./ClerkSignUp')
    const { formatSignInError } = await import('./ClerkLogin')
    const taken = clerkApiError(
      'form_identifier_exists',
      'That email address is taken. Please try another.',
    )
    expect(formatClerkError(taken, true)).toMatch(/já tem conta/)
    expect(
      formatClerkError(clerkApiError('form_code_incorrect', 'Incorrect code'), true),
    ).toMatch(/Código inválido/)
    expect(formatClerkError(clerkApiError('algo_novo', 'Something new happened'))).toBe(
      'Não foi possível continuar o cadastro. Tente de novo.',
    )
    expect(
      formatSignInError(clerkApiError('form_code_incorrect', 'Incorrect code')),
    ).toMatch(/Código incorreto/)
    expect(formatSignInError(clerkApiError('verification_expired', 'Expired'))).toMatch(
      /expirou/,
    )
    expect(
      formatSignInError(clerkApiError('form_identifier_not_found', "Couldn't find your account.")),
    ).toMatch(/Confira se é o do convite/)
  })

  it('clerkErrorCodes junta o código de cima e os de errors[], sem o de embrulho', async () => {
    const { clerkErrorCodes, hasClerkCode } = await import('./clerkErrors')
    expect(clerkErrorCodes(clerkApiError('Form_Identifier_Exists', 'x'))).toEqual([
      'form_identifier_exists',
    ])
    expect(clerkErrorCodes({ code: 'sign_up_mode_restricted' })).toEqual([
      'sign_up_mode_restricted',
    ])
    expect(clerkErrorCodes(null)).toEqual([])
    expect(clerkErrorCodes('texto')).toEqual([])
    expect(hasClerkCode(clerkApiError('form_code_incorrect', 'x'), 'incorrect')).toBe(true)
    expect(hasClerkCode(clerkApiError('form_code_incorrect', 'x'), 'api_response')).toBe(false)
  })

  it('convite, e-mail sem conta: Entrar segue ao cadastro com o e-mail preenchido (DEC-280)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    signInSendCodeMock.mockResolvedValueOnce({
      error: clerkApiError('form_identifier_not_found', "Couldn't find your account."),
    })
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'nova@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => {
      expect(navigatePanel).toHaveBeenCalledWith({ kind: 'cadastro' }, true)
    })
    expect(signInResetMock).toHaveBeenCalled()
    expect(screen.queryByTestId('signin-error')).toBeNull()
    cleanup()

    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe(
      'nova@clinica.com.br',
    )
    expect(screen.getByText(/Primeira vez por aqui/)).toBeTruthy()
  })

  it('sem convite, e-mail sem conta: fica no Entrar e não revela se há conta (TEL-08)', async () => {
    signInSendCodeMock.mockResolvedValueOnce({
      error: clerkApiError('form_identifier_not_found', "Couldn't find your account."),
    })
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'nova@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => {
      expect(screen.getByTestId('signin-error').textContent).toMatch(/Confira se é o do convite/)
    })
    expect(navigatePanel).not.toHaveBeenCalled()
  })

  it('convite, e-mail com conta no Criar conta: vai ao Entrar com o e-mail preenchido (DEC-280)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    createMock.mockResolvedValueOnce({
      error: clerkApiError(
        'form_identifier_exists',
        'That email address is taken. Please try another.',
      ),
    })
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana Souza' } })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'ana@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => {
      expect(navigatePanel).toHaveBeenCalledWith({ kind: 'entrar' }, true)
    })
    expect(screen.queryByText(/That email address is taken/)).toBeNull()
    expect(sendEmailCodeMock).not.toHaveBeenCalled()
    cleanup()

    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe(
      'ana@clinica.com.br',
    )
  })

  it('sem convite, e-mail com conta no Criar conta: frase em português, sem sair da tela', async () => {
    createMock.mockResolvedValueOnce({
      error: clerkApiError(
        'form_identifier_exists',
        'That email address is taken. Please try another.',
      ),
    })
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana Souza' } })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'ana@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => {
      expect(screen.getByTestId('signup-error').textContent).toMatch(/já tem conta/)
    })
    expect(navigatePanel).not.toHaveBeenCalled()
  })

  it('splitPersonName parte nome completo em first/last do Clerk', async () => {
    const { splitPersonName } = await import('./ClerkSignUp')
    expect(splitPersonName('  Maria da Silva  ')).toEqual({
      firstName: 'Maria',
      lastName: 'da Silva',
    })
    expect(splitPersonName('Ana')).toEqual({ firstName: 'Ana', lastName: '' })
  })

  it('SignUp: espera Clerk loaded antes do formulário', async () => {
    clerkLoaded = false
    writePendingInviteToken('tok_teste_nao_logar')
    const { ClerkSignUp } = await import('./ClerkSignUp')
    const { rerender } = render(<ClerkSignUp />)
    expect(screen.queryByTestId('signup-email-form')).toBeNull()
    expect(screen.getByText('Preparando cadastro…')).toBeTruthy()

    clerkLoaded = true
    rerender(<ClerkSignUp />)
    expect(screen.getByTestId('signup-email-form')).toBeTruthy()
  })

  it('SignUp: o mesmo desenho do Entrar — passos, «Digite o código», contagem e 6.º dígito sem botão', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    expect(screen.getByText('Passo 1 de 2')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Maria Silva' } })
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'nova@clinica.com.br' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => expect(screen.getByTestId('signup-code-form')).toBeTruthy())
    expect(screen.getByText('Passo 2 de 2')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Digite o código' })).toBeTruthy()
    expect(screen.getByText('nova@clinica.com.br')).toBeTruthy()
    const resend = screen.getByTestId('signup-resend') as HTMLButtonElement
    expect(resend.textContent).toBe('Reenviar em 0:30')
    expect(resend.disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Criar conta' })).toBeNull()
    expect(screen.getByText(/Conferimos sozinhos no sexto dígito/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '12345' },
    })
    expect(verifyEmailCodeMock).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    })
    await waitFor(() => expect(screen.getByTestId('signup-done')).toBeTruthy())
    expect(verifyEmailCodeMock).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { name: 'Conta criada' })).toBeTruthy()
  })

  it('SignUp: «Trocar» volta ao primeiro passo e nome vazio não chama o Clerk', async () => {
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'a@clinica.com.br' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByTestId('signup-error').textContent).toBe('Informe o seu nome.')
    expect(createMock).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => expect(screen.getByTestId('signup-code-form')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Trocar e-mail' }))
    expect(screen.getByTestId('signup-email-form')).toBeTruthy()
    expect(resetMock).toHaveBeenCalled()
  })

  it('convite: o Entrar diz para onde foi o convite, sem o token na URL (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'pa•••2@lucimark.com'
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    expect(screen.getByTestId('invite-email-hint').textContent).toBe(
      'O convite foi enviado para pa•••2@lucimark.com.',
    )
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/invitations/preview')
    expect(url).not.toMatch(/tok_/)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ token: 'tok_teste_nao_logar' })
  })

  it('convite: outro e-mail avisa antes do código; o segundo toque segue (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'pa•••2@lucimark.com'
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())

    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'paulo@lucimark.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByTestId('invite-email-warn').textContent).toMatch(
      /não é o e-mail do convite, enviado para pa•••2@lucimark.com/,
    )
    expect(signInSendCodeMock).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Enviar código mesmo assim' }))
    await waitFor(() => expect(screen.getByTestId('signin-code-form')).toBeTruthy())
    expect(signInSendCodeMock).toHaveBeenCalledWith({ emailAddress: 'paulo@lucimark.com' })
  })

  it('convite: o e-mail certo segue direto; corrigir o e-mail apaga o aviso (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'pa•••2@lucimark.com'
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'outro@gmail.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByTestId('invite-email-warn')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'Paulo+Convite-1212@Lucimark.com' },
    })
    expect(screen.queryByTestId('invite-email-warn')).toBeNull()
    await goToCode('Paulo+Convite-1212@Lucimark.com')
    expect(signInSendCodeMock).toHaveBeenCalledTimes(1)
  })

  it('convite: o Criar conta também avisa do e-mail do convite (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'pa•••2@lucimark.com'
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Paulo' } })
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'paulo@lucimark.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByTestId('invite-email-warn')).toBeTruthy()
    expect(createMock).not.toHaveBeenCalled()
  })

  it('«mesmo assim» no Entrar vale no Criar conta: o mesmo e-mail não é avisado de novo (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'an•••e@exemplo.example'
    signInSendCodeMock.mockResolvedValueOnce({
      error: clerkApiError('form_identifier_not_found', "Couldn't find your account."),
    })
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'ana@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código mesmo assim' }))
    await waitFor(() => expect(navigatePanel).toHaveBeenCalledWith({ kind: 'cadastro' }, true))
    cleanup()

    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe('ana@example.com')
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana Souza' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() =>
      expect(createMock).toHaveBeenCalledWith({
        emailAddress: 'ana@example.com',
        firstName: 'Ana',
        lastName: 'Souza',
      }),
    )
    expect(screen.queryByTestId('invite-email-warn')).toBeNull()
  })

  it('a confirmação vale só para aquele e-mail: trocar por outro volta a avisar (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'an•••e@exemplo.example'
    sessionStorage.setItem('tredane.authEmailHint', 'ana@example.com')
    sessionStorage.setItem('tredane.authEmailOtherOk', '1')
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    expect(sessionStorage.getItem('tredane.authEmailOtherOk')).toBeNull()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'bia@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByTestId('invite-email-warn')).toBeTruthy()
    expect(createMock).not.toHaveBeenCalled()
  })

  it('«mesmo assim» no Criar conta vale no Entrar quando o e-mail já tem conta (DEC-283)', async () => {
    writePendingInviteToken('tok_teste_nao_logar')
    previewEmail = 'an•••e@exemplo.example'
    createMock.mockResolvedValueOnce({
      error: clerkApiError('form_identifier_exists', 'That email address is taken.'),
    })
    const { ClerkSignUp } = await import('./ClerkSignUp')
    render(<ClerkSignUp />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'ana@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código mesmo assim' }))
    await waitFor(() => expect(navigatePanel).toHaveBeenCalledWith({ kind: 'entrar' }, true))
    cleanup()

    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    await waitFor(() => expect(screen.getByTestId('invite-email-hint')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    await waitFor(() => expect(screen.getByTestId('signin-code-form')).toBeTruthy())
    expect(signInSendCodeMock).toHaveBeenCalledWith({ emailAddress: 'ana@example.com' })
  })

  it('sem «mesmo assim» (e-mail do convite), a outra tela não leva confirmação', async () => {
    const { writeAuthEmailHint, takeAuthEmailHintWithConfirmation } = await import('./session')
    writeAuthEmailHint('ana.convite@exemplo.example', { otherEmailConfirmed: true })
    writeAuthEmailHint('ana.convite@exemplo.example')
    expect(takeAuthEmailHintWithConfirmation()).toEqual({
      email: 'ana.convite@exemplo.example',
      otherEmailConfirmed: false,
    })
    expect(takeAuthEmailHintWithConfirmation()).toEqual({ email: null, otherEmailConfirmed: false })
  })

  it('sem convite pendente, não pede a leitura do convite', async () => {
    const { ClerkLogin } = await import('./ClerkLogin')
    render(<ClerkLogin />)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByTestId('invite-email-hint')).toBeNull()
  })

  it('emailFitsInviteMask compara as pontas, sem maiúsculas', async () => {
    const { emailFitsInviteMask } = await import('./invitePreview')
    const mask = 'pa•••2@lucimark.com'
    expect(emailFitsInviteMask('paulo+convite-1212@lucimark.com', mask)).toBe(true)
    expect(emailFitsInviteMask(' PAULO+CONVITE-1212@LUCIMARK.COM ', mask)).toBe(true)
    expect(emailFitsInviteMask('paulo@lucimark.com', mask)).toBe(false)
    expect(emailFitsInviteMask('paulo+convite-1212@gmail.com', mask)).toBe(false)
    expect(emailFitsInviteMask('a@x.com', 'a•••@x.com')).toBe(true)
    expect(emailFitsInviteMask('qualquer@x.com', 'sem-mascara')).toBe(true)
  })
})
