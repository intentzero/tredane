import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AccountMenu, accountInitials } from './AccountMenu'

describe('accountInitials', () => {
  it('usa primeira e última inicial do nome', () => {
    expect(accountInitials('Paulo dos Santos', 'x@y.z')).toBe('PS')
    expect(accountInitials('ana', null)).toBe('A')
  })
  it('cai para o e-mail e depois vazio', () => {
    expect(accountInitials('  ', 'bruno@ex.com')).toBe('B')
    expect(accountInitials(null, null)).toBe('')
  })
})

describe('AccountMenu', () => {
  it('abre com nome/e-mail, Esc fecha e devolve foco, Sair chama onSignOut', async () => {
    const user = userEvent.setup()
    const onSignOut = vi.fn()
    render(<AccountMenu name="Paulo dos Santos" email="paulo@ex.com" onSignOut={onSignOut} />)
    const trigger = screen.getByRole('button', { name: /Conta: Paulo dos Santos/ })
    expect(trigger.textContent).toBe('PS')
    expect(screen.queryByRole('button', { name: 'Sair' })).toBeNull()

    await user.click(trigger)
    expect(await screen.findByRole('menu')).toBeTruthy()
    expect(screen.getByText('paulo@ex.com')).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Dados pessoais' })).toBeNull()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(onSignOut).not.toHaveBeenCalled()

    await user.click(trigger)
    await user.click(await screen.findByRole('menuitem', { name: 'Sair' }))
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })

  it('Dados pessoais chama onOpenProfile quando há Clerk', async () => {
    const user = userEvent.setup()
    const onOpenProfile = vi.fn()
    render(
      <AccountMenu
        name="Paulo"
        email="paulo@ex.com"
        onSignOut={vi.fn()}
        onOpenProfile={onOpenProfile}
      />,
    )
    await user.click(screen.getByRole('button', { name: /Conta: Paulo/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Dados pessoais' }))
    expect(onOpenProfile).toHaveBeenCalledTimes(1)
  })

  it('sem dados mostra ícone e rótulo genérico', () => {
    render(<AccountMenu onSignOut={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Conta: sua conta/ }).querySelector('svg')).toBeTruthy()
  })

  it('Aparência: três opções, Sistema marcada por padrão, escolher Escuro aplica e salva (DEC-098)', async () => {
    window.localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    const user = userEvent.setup()
    render(<AccountMenu onSignOut={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /Conta:/ }))
    const sistema = await screen.findByRole('menuitemradio', { name: 'Sistema' })
    expect(sistema.getAttribute('aria-checked')).toBe('true')
    expect((await screen.findByRole('menuitemradio', { name: 'Claro' }))).toBeTruthy()
    await user.click((await screen.findByRole('menuitemradio', { name: 'Escuro' })))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(window.localStorage.getItem('tredane-theme')).toBe('dark')
  })

  it('DEC-338 (5): «Avisos» no menu; com o push desligado, ponto âmbar no avatar e no item, rótulo sem o estado', async () => {
    const user = userEvent.setup()
    const onOpenAvisos = vi.fn()
    const { rerender, container } = render(
      <AccountMenu name="Ana" onSignOut={() => undefined} onOpenAvisos={onOpenAvisos} />,
    )
    expect(container.querySelector('.panel-avatar-dot')).toBeNull()
    rerender(<AccountMenu name="Ana" onSignOut={() => undefined} onOpenAvisos={onOpenAvisos} avisosOff />)
    expect(container.querySelector('.panel-avatar-dot')).not.toBeNull()
    const trigger = screen.getByRole('button', { name: /Avisos desligados neste aparelho/ })
    await user.click(trigger)
    const item = await screen.findByRole('menuitem', { name: 'Avisos' })
    expect(item.querySelector('.panel-account-item-dot')).not.toBeNull()
    await user.click(item)
    expect(onOpenAvisos).toHaveBeenCalledTimes(1)
  })

  it('sem onOpenAvisos não há item nem ponto', async () => {
    const user = userEvent.setup()
    const { container } = render(<AccountMenu name="Ana" onSignOut={() => undefined} avisosOff />)
    expect(container.querySelector('.panel-avatar-dot')).toBeNull()
    await user.click(screen.getByRole('button', { name: /Conta: Ana/ }))
    await screen.findByRole('menu')
    expect(screen.queryByRole('menuitem', { name: /Avisos/ })).toBeNull()
  })
})
