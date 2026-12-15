// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { ChargedPrompt } from './ChargedPrompt'

afterEach(cleanup)

function setup() {
  const setAppointmentCharged = vi.fn(async (_t: string, id: string, cents: number | null) => ({
    appointmentId: id,
    chargedCents: cents,
  }))
  const onSaved = vi.fn()
  const onClose = vi.fn()
  render(
    <ChargedPrompt
      api={{ setAppointmentCharged } as unknown as PanelApi}
      tenantId="t"
      generation={1}
      target={{ appointmentId: 'a1', contactLabel: 'Bia Souza' }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  )
  return { setAppointmentCharged, onSaved, onClose }
}

describe('campo rápido do valor depois de «Chegou» (DEC-327 (5)(c))', () => {
  it('pergunta pelo nome, grava em centavos e fecha', async () => {
    const { setAppointmentCharged, onSaved, onClose } = setup()
    expect(screen.getByText('Quanto Bia Souza pagou?')).toBeTruthy()
    const guardar = screen.getByRole('button', { name: 'Guardar' })
    expect(guardar.hasAttribute('disabled') || guardar.getAttribute('data-disabled') === 'true').toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: /Valor cobrado/ }), { target: { value: '180,50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(setAppointmentCharged).toHaveBeenCalledWith('t', 'a1', 18050, expect.anything())
    expect(onSaved).toHaveBeenCalledWith('a1', 18050)
  })

  it('«Agora não» fecha sem gravar', () => {
    const { setAppointmentCharged, onClose } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Agora não' }))
    expect(onClose).toHaveBeenCalled()
    expect(setAppointmentCharged).not.toHaveBeenCalled()
  })
})
