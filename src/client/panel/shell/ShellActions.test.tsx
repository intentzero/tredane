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

  const conta = () => screen.getByRole('button', { name: 'Conta' })
  const dot = () => conta().getAttribute('data-avisos-off')

  it('DEC-338 (5): não há sino; a conta tem a placement pedida e o menu abre os Avisos', async () => {
    const user = userEvent.setup()
    render(<ShellActions className="panel-nav-actions" tenantId="clinic-a" accountPlacement="top" />)
    expect(conta().getAttribute('data-placement')).toBe('top')
    await waitFor(() => expect(dot()).toBe('true'))
    expect(screen.queryByRole('button', { name: /Avisos/ })).toBeNull()
    expect(document.querySelector('svg.lucide-bell, svg.lucide-bell-off')).toBeNull()
    await user.click(conta())
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'area', area: 'avisos', tenantId: 'clinic-a' })
  })

  it('com o push a chegar o avatar não leva ponto', async () => {
    getDevicePushState.mockResolvedValue('active')
    render(<ShellActions className="panel-shell-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(dot()).toBe('false')
  })

  it('o ponto acompanha a subscrição quando ela muda (verificação forçada)', async () => {
    render(<ShellActions className="panel-shell-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(dot()).toBe('true'))
    getDevicePushState.mockResolvedValue('active')
    window.dispatchEvent(new Event('tredane:push-subscription-changed'))
    await waitFor(() => expect(dot()).toBe('false'))
    expect(getDevicePushState).toHaveBeenCalledWith({}, 'clinic-a', { force: true })
  })

  it('subscrição local sem push real no servidor conta como desligado (DEC-248(1))', async () => {
    getDevicePushState.mockResolvedValue('server_unavailable')
    render(<ShellActions className="panel-shell-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(dot()).toBe('true'))
  })

  it('falha ao verificar não acende o ponto', async () => {
    getDevicePushState.mockResolvedValue('error')
    render(<ShellActions className="panel-shell-actions" tenantId="clinic-a" />)
    await waitFor(() => expect(getDevicePushState).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(dot()).toBe('false')
  })
})
