// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AccountMenu } from './AccountMenu'

afterEach(cleanup)

describe('conta com nome e papel (DEC-375 (6))', () => {
  it('com o papel, mostra nome e papel ao lado do avatar e diz os dois ao leitor de tela', () => {
    render(<AccountMenu name="Bruno Reis" onSignOut={() => {}} roleLabel="Responsável" />)
    const btn = screen.getByRole('button', { name: /Conta: Bruno Reis, Responsável\./ })
    expect(btn.textContent).toContain('Bruno Reis')
    expect(btn.textContent).toContain('Responsável')
  })

  it('sem o papel (cabeçalho, celular) é só o avatar', () => {
    render(<AccountMenu name="Bruno Reis" onSignOut={() => {}} />)
    const btn = screen.getByRole('button', { name: /Conta: Bruno Reis\./ })
    expect(btn.textContent).toBe('BR')
  })
})
