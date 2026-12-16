import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../auth/ClerkBridge', () => ({
  AccountControl: ({
    placement,
    onOpenAvisos,
    avisosOff,
  }: {
    placement?: string
    onOpenAvisos?: () => void
    avisosOff?: boolean
  }) => (
    <button
      type="button"
      data-placement={placement ?? 'bottom end'}
      data-avisos-off={avisosOff ? 'true' : 'false'}
      onClick={onOpenAvisos}
    >
      Conta
    </button>
  ),
}))

const navigatePanel = vi.fn()
vi.mock('../routes', async () => {
  const actual = await vi.importActual<typeof import('../routes')>('../routes')
  return {
    ...actual,
    navigatePanel: (...args: unknown[]) => navigatePanel(...args),
  }
})

// DEC-248(1): o sino lê o estado reconciliado (servidor + permissão + subscrição).
const getDevicePushState = vi.fn()
vi.mock('../pushHealth', () => ({
  getDevicePushState: (...a: unknown[]) => getDevicePushState(...a),
}))
vi.mock('../pwa', () => ({
  PUSH_SUBSCRIPTION_CHANGED_EVENT: 'tredane:push-subscription-changed',
}))
vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: {} }) }))

import { ShellActions } from './ShellActions'

describe('ShellActions', () => {
  beforeEach(() => {
    getDevicePushState.mockReset().mockResolvedValue('off')
  })

  afterEach(() => {
    cleanup()
    navigatePanel.mockReset()
  })

  it('abre avisos e expõe a conta com a placement pedida', async () => {
    const user = userEvent.setup()
    render(
      <ShellActions
        className="panel-nav-actions"
        tenantId="clinic-a"
        accountPlacement="top"
      />,
    )
    expect(screen.getByRole('button', { name: 'Conta' }).getAttribute('data-placement')).toBe(
      'top',
    )
    // Enquanto carrega: label indeterminado; depois OFF (sem subscrição).
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Avisos desligados — abrir Avisos' })).toBeTruthy(),
    )
    await user.click(screen.getByRole('button', { name: 'Avisos desligados — abrir Avisos' }))
    expect(navigatePanel).toHaveBeenCalledWith({
      kind: 'area',
      area: 'avisos',
      tenantId: 'clinic-a',
    })
  })

  it('mostra BellOff vermelho quando não há subscrição push', async () => {
    getDevicePushState.mockResolvedValue('off')
    const { container } = render(
      <ShellActions className="panel-nav-actions" tenantId="clinic-a" />,
    )
    const btn = await screen.findByRole('button', {
      name: 'Avisos desligados — abrir Avisos',
    })
    expect(btn.className).toContain('panel-icon-btn--avisos-off')
    expect(container.querySelector('svg.lucide-bell-off')).toBeTruthy()
  })

  it('mostra Bell verde quando há subscrição push', async () => {
    getDevicePushState.mockResolvedValue('active')
    const { container } = render(
      <ShellActions className="panel-nav-actions" tenantId="clinic-a" />,
    )
    const btn = await screen.findByRole('button', {
      name: 'Avisos ligados — abrir Avisos',
    })
    expect(btn.className).toContain('panel-icon-btn--avisos-on')
    expect(container.querySelector('svg.lucide-bell-off')).toBeNull()
    expect(container.querySelector('svg.lucide-bell')).toBeTruthy()
  })

  it('atualiza o sino quando a subscrição muda', async () => {
    getDevicePushState.mockResolvedValue('off')
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await screen.findByRole('button', { name: 'Avisos desligados — abrir Avisos' })

    getDevicePushState.mockResolvedValue('active')
    window.dispatchEvent(new Event('tredane:push-subscription-changed'))

    expect(
      await screen.findByRole('button', { name: 'Avisos ligados — abrir Avisos' }),
    ).toBeTruthy()
  })

  it('subscrição local sem push real no servidor fica desligado, não verde', async () => {
    getDevicePushState.mockResolvedValue('server_unavailable')
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    expect(
      await screen.findByRole('button', { name: 'Avisos desligados — abrir Avisos' }),
    ).toBeTruthy()
  })

  it('falha ao verificar fica indeterminado', async () => {
    getDevicePushState.mockResolvedValue('error')
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Avisos no celular' })).toBeTruthy()
  })

  it('mudança de subscrição força nova verificação', async () => {
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await screen.findByRole('button', { name: 'Avisos desligados — abrir Avisos' })
    window.dispatchEvent(new Event('tredane:push-subscription-changed'))
    await waitFor(() =>
      expect(getDevicePushState).toHaveBeenLastCalledWith({}, 'clinic-a', { force: true }),
    )
  })

  it('DEC-338 (5): no cabeçalho os Avisos vão para o menu da conta, com o ponto se o push não chega', async () => {
    const user = userEvent.setup()
    render(<ShellActions className="panel-shell-actions" tenantId="clinic-a" avisosInMenu />)
    const conta = screen.getByRole('button', { name: 'Conta' })
    await waitFor(() => expect(conta.getAttribute('data-avisos-off')).toBe('true'))
    expect(screen.queryByRole('button', { name: /Avisos/ })).toBeNull()
    await user.click(conta)
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'area', area: 'avisos', tenantId: 'clinic-a' })
  })

  it('DEC-338 (5): com o push a chegar o avatar não leva ponto', async () => {
    getDevicePushState.mockResolvedValue('active')
    render(<ShellActions className="panel-shell-actions" tenantId="clinic-a" avisosInMenu />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByRole('button', { name: 'Conta' }).getAttribute('data-avisos-off')).toBe('false')
  })
})
