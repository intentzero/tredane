// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { ShellSlotProvider } from '../../shell/ShellSlot'
import { AiProfileCard } from './AiAssistCard'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function setup(wide: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: wide && q.includes('1280px'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  const slot = document.createElement('div')
  document.body.appendChild(slot)
  const setProfile = vi.fn(async () => ({ ok: true }))
  const api = {
    setClinicAiAssist: vi.fn(),
    setClinicAiProfile: setProfile,
    getPix: vi.fn(async () => ({ signalSettings: { enabled: false, cancellationPolicy: '' } })),
  } as unknown as PanelApi
  render(
    <ShellSlotProvider value={slot}>
      <AiProfileCard
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
        initialGoogleBusinessUrl="https://maps.app.goo.gl/x"
        initialReschedulePolicy="Avise com 24 h."
      />
    </ShellSlotProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
  return { slot, setProfile }
}

// DEC-377 (Paulo, 18/12/2026) revê a DEC-183 só no lugar do «Salvar»: a barra fixa, nunca o cabeçalho.
describe('Assistente › Sobre a clínica: «Salvar» na barra fixa (DEC-377)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  for (const wide of [true, false]) {
    const width = wide ? 'desktop' : 'celular'

    it(`${width}: sem alterações não há barra nem nada no cabeçalho`, () => {
      const { slot } = setup(wide)
      expect(slot.textContent).toBe('')
      expect(screen.queryByRole('region', { name: 'Alterações por salvar' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Salvar localização e regras' })).toBeNull()
    })

    it(`${width}: editar mostra a barra; «Descartar» repõe o salvo e a barra some`, () => {
      const { slot } = setup(wide)
      fireEvent.change(screen.getByLabelText(/Regras gerais/), { target: { value: 'Avise com 48 h.' } })
      const bar = screen.getByRole('region', { name: 'Alterações por salvar' })
      expect(within(bar).getByText('1 alteração')).toBeTruthy()
      expect(slot.textContent).toBe('')
      fireEvent.click(within(bar).getByRole('button', { name: 'Descartar' }))
      expect((screen.getByLabelText(/Regras gerais/) as HTMLTextAreaElement).value).toBe('Avise com 24 h.')
      expect(screen.queryByRole('region', { name: 'Alterações por salvar' })).toBeNull()
    })
  }

  it('«Salvar» grava e a barra some', async () => {
    const { setProfile } = setup(true)
    fireEvent.change(screen.getByLabelText(/Regras gerais/), { target: { value: 'Avise com 48 h.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar localização e regras' }))
    await waitFor(() => expect(setProfile).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Alterações por salvar' })).toBeNull(),
    )
  })
})
