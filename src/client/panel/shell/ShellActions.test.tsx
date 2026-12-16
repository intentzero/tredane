import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// O AccountControl verdadeiro precisa do Clerk: o falso mostra o que recebe (DEC-338 (5)).
vi.mock('../auth/ClerkBridge', () => ({
  AccountControl: ({
    placement,
    avisosOff,
    onOpenAvisos,
  }: {
    placement?: string
    avisosOff?: boolean
    onOpenAvisos?: () => void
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

// DEC-248(1): o ponto lê o estado reconciliado (servidor + permissão + subscrição).
const getDevicePushState = vi.fn()
vi.mock('../pushHealth', () => ({
  getDevicePushState: (...a: unknown[]) => getDevicePushState(...a),
}))
vi.mock('../pwa', () => ({
  PUSH_SUBSCRIPTION_CHANGED_EVENT: 'tredane:push-subscription-changed',
}))
vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: {} }) }))

import { ShellActions } from './ShellActions'

const conta = () => screen.getByRole('button', { name: 'Conta' })

describe('ShellActions (DEC-338 (5): sem sino, Avisos no menu da conta)', () => {
  beforeEach(() => {
    getDevicePushState.mockReset().mockResolvedValue('off')
  })

  afterEach(() => {
    cleanup()
    navigatePanel.mockReset()
  })

  it('não há sino; a conta tem a placement pedida e o item Avisos abre a tela', async () => {
    const user = userEvent.setup()
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" accountPlacement="top" />)
    expect(conta().getAttribute('data-placement')).toBe('top')
    expect(screen.queryByRole('button', { name: /Avisos/ })).toBeNull()
    await user.click(conta())
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'area', area: 'avisos', tenantId: 'clinic-a' })
  })

  it('push desligado neste aparelho: ponto no avatar', async () => {
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(conta().getAttribute('data-avisos-off')).toBe('true'))
  })

  it('push ligado: sem ponto', async () => {
    getDevicePushState.mockResolvedValue('active')
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(conta().getAttribute('data-avisos-off')).toBe('false')
  })

  it('o ponto some quando a subscrição muda para ligada', async () => {
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(conta().getAttribute('data-avisos-off')).toBe('true'))
    getDevicePushState.mockResolvedValue('active')
    window.dispatchEvent(new Event('tredane:push-subscription-changed'))
    await waitFor(() => expect(conta().getAttribute('data-avisos-off')).toBe('false'))
  })

  it('subscrição local sem push real no servidor conta como desligado', async () => {
    getDevicePushState.mockResolvedValue('server_unavailable')
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(conta().getAttribute('data-avisos-off')).toBe('true'))
  })

  it('falha ao verificar: sem ponto (indeterminado)', async () => {
    getDevicePushState.mockResolvedValue('error')
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(conta().getAttribute('data-avisos-off')).toBe('false')
  })

  it('mudança de subscrição força nova verificação', async () => {
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    window.dispatchEvent(new Event('tredane:push-subscription-changed'))
    await waitFor(() =>
      expect(getDevicePushState).toHaveBeenLastCalledWith({}, 'clinic-a', { force: true }),
    )
  })
})
