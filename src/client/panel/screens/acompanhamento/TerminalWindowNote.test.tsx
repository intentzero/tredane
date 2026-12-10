import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...args: unknown[]) => navigatePanel(...args) }))

const { TerminalWindowNote } = await import('./TerminalWindowNote')

describe('TerminalWindowNote — «Ver em Clientes» (DEC-251)', () => {
  afterEach(() => {
    cleanup()
    navigatePanel.mockReset()
  })

  it('a coluna Concluído abre Clientes já em «Concluídos»', async () => {
    render(<TerminalWindowNote tenantId="t1" stage="concluido" archivedCount={3} />)
    await userEvent.click(screen.getByRole('button', { name: 'Ver em Clientes' }))
    expect(navigatePanel).toHaveBeenCalledWith({
      kind: 'area',
      area: 'clientes',
      tenantId: 't1',
      section: 'lista',
      filter: 'concluded',
    })
  })

  it('a coluna Perdido continua a abrir a lista inteira', async () => {
    render(<TerminalWindowNote tenantId="t1" stage="perdido" archivedCount={2} />)
    await userEvent.click(screen.getByRole('button', { name: 'Ver em Clientes' }))
    expect(navigatePanel).toHaveBeenCalledWith({ kind: 'area', area: 'clientes', tenantId: 't1', section: 'lista' })
  })
})
