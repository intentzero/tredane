// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { ChargedSection } from './ChargedSection'

afterEach(cleanup)

function setup(chargedCents: number | null) {
  const setAppointmentCharged = vi.fn(async (_t: string, id: string, cents: number | null) => ({
    appointmentId: id,
    chargedCents: cents,
  }))
  const onChanged = vi.fn()
  render(
    <ChargedSection
      api={{ setAppointmentCharged } as unknown as PanelApi}
      tenantId="t"
      appointmentId="a1"
      generation={1}
      chargedCents={chargedCents}
      onChanged={onChanged}
    />,
  )
  return { setAppointmentCharged, onChanged }
}

describe('Valor cobrado (DEC-326 (6)(vi))', () => {
  it('sem valor: explica que é opcional e registra em centavos', async () => {
    const { setAppointmentCharged, onChanged } = setup(null)
    expect(screen.getByText('Opcional. Sem valor, o Início usa o preço do cadastro.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Registrar valor' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Quanto a cliente pagou' }), { target: { value: '18050' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(18050))
    expect(setAppointmentCharged).toHaveBeenCalledWith('t', 'a1', 18050, expect.anything())
  })

  it('com valor: mostra em reais e «Limpar» apaga', async () => {
    const { setAppointmentCharged } = setup(18050)
    expect(screen.getByText('R$ 180,50')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }))
    await waitFor(() => expect(setAppointmentCharged).toHaveBeenCalledWith('t', 'a1', null, expect.anything()))
  })
})
