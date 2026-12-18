import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Switch } from './Switch'

/*
 * O `Switch` do React Aria não desenha nada: sem pista e botão, o interruptor fica só com o texto
 * e ninguém vê que se pode ligar (ficha da profissional, «Também atende no …», 17/12/2026).
 * Desde a DEC-377 (1) a pista nasce só em `ui/Switch.tsx`, e a cerca `component-fence.test.ts`
 * recusa outro interruptor; aqui confere-se que o partilhado a desenha, nos dois lugares.
 */
describe('interruptor partilhado', () => {
  it('desenha a pista antes do texto, por defeito', () => {
    const { container } = render(
      <Switch>
        <span>Mostrar inativos</span>
      </Switch>,
    )
    const track = container.querySelector('.panel-switch > .panel-switch-track')!
    expect(track.querySelector('.panel-switch-thumb')).not.toBeNull()
    expect(track.nextElementSibling?.textContent).toBe('Mostrar inativos')
  })

  it('põe a pista no fim da linha e liga com o toque', () => {
    const { container } = render(
      <Switch className="panel-switch-row" trackAt="end" aria-label="Limitar excessos">
        <span>Limitar excessos</span>
      </Switch>,
    )
    const root = container.querySelector('.panel-switch.panel-switch-row')!
    expect(root.lastElementChild?.className).toBe('panel-switch-track')
    const sw = screen.getByRole('switch', { name: 'Limitar excessos' }) as HTMLInputElement
    expect(sw.checked).toBe(false)
    fireEvent.click(sw)
    expect(sw.checked).toBe(true)
  })
})
