import { act, render } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { KeptAreas, type ShellAreaRoute } from './KeptAreas'
import { ShellSlot, ShellSlotProvider } from './ShellSlot'

/**
 * DEC-359: ao trocar de área, o que a área anterior pôs no cabeçalho do shell sai no mesmo
 * commit em que ela se esconde. Antes saía num render adiado da área escondida e a barra da
 * Agenda ficava um ou dois quadros por cima do cabeçalho de Clientes.
 */
const route = (area: 'agenda' | 'clientes' | 'conversas'): ShellAreaRoute =>
  ({ kind: 'area', area, tenantId: 't1', section: area === 'agenda' ? 'dia' : 'lista' }) as ShellAreaRoute

function Shell({ area }: { area: 'agenda' | 'clientes' | 'conversas' }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <header>
        <div ref={setSlot} className="panel-shell-slot" data-testid="slot" />
      </header>
      <ShellSlotProvider value={slot}>
        <KeptAreas
          route={route(area)}
          scope="t1:1:owner"
          allowed={() => true}
          render={(r) =>
            r.area === 'clientes' ? (
              <p>Lista de clientes</p>
            ) : (
              <ShellSlot>
                <span data-testid={`bar-${r.area}`}>Barra {r.area}</span>
              </ShellSlot>
            )
          }
        />
      </ShellSlotProvider>
    </>
  )
}

describe('cabeçalho do shell com áreas guardadas (DEC-359)', () => {
  it('a barra da Agenda sai do cabeçalho no mesmo commit em que Clientes aparece', () => {
    const { rerender, getByTestId } = render(<Shell area="agenda" />)
    expect(getByTestId('slot').textContent).toBe('Barra agenda')
    // Um só commit, sem deixar correr o trabalho adiado das áreas escondidas.
    rerender(<Shell area="clientes" />)
    expect(getByTestId('slot').textContent).toBe('')
  })

  it('ao voltar, a barra volta sem remontar, e só a da área à vista está no cabeçalho', async () => {
    const { rerender, getByTestId } = render(<Shell area="agenda" />)
    const bar = getByTestId('bar-agenda')
    rerender(<Shell area="conversas" />)
    expect(getByTestId('slot').textContent).toBe('Barra conversas')
    await act(async () => {
      rerender(<Shell area="agenda" />)
    })
    expect(getByTestId('slot').textContent).toBe('Barra agenda')
    expect(getByTestId('bar-agenda')).toBe(bar)
  })
})
