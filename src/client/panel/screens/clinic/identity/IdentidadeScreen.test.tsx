// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicBrandView, PanelApi } from '../../../api'
import { PanelApiError } from '../../../api'
import '../../../../ui/panel.css'
import { IdentidadeScreen } from './IdentidadeScreen'

vi.mock('./suggestAccent', () => ({ suggestAccentFromImage: vi.fn(async () => 'petroleo') }))

afterEach(cleanup)

function fakeApi(initial: ClinicBrandView, over: Partial<PanelApi> = {}) {
  const api = {
    getClinicBrand: vi.fn(async () => initial),
    setClinicAccent: vi.fn(async () => undefined),
    uploadClinicLogo: vi.fn(async () => '/marca/novoidentificador01.png'),
    removeClinicLogo: vi.fn(async () => undefined),
    ...over,
  }
  return api as unknown as PanelApi & typeof api
}

function renderScreen(api: PanelApi, isOwner = true) {
  return render(
    <IdentidadeScreen tenantId="clinic-a" api={api} generation={1} clinicName="Clínica Lírio" isOwner={isOwner} />,
  )
}

describe('Configurações › Identidade da clínica (DEC-340)', () => {
  it('quatro acentos; escolher e salvar grava só o acento; a pré-visualização segue a escolha', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ accent: 'violeta', logoUrl: null })
    const { container } = renderScreen(api)
    const radios = await screen.findAllByRole('radio')
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Violeta', 'Índigo', 'Petróleo', 'Ameixa'])
    // DEC-377 (3): sem mudança, não há «Salvar»; a barra fixa aparece ao trocar a cor.
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    await user.click(screen.getByText('Ameixa'))
    expect(screen.getByRole('region', { name: 'Alterações por salvar' }).textContent).toMatch(/1 alteração/)
    expect(container.querySelector('.identity-preview')?.getAttribute('data-accent')).toBe('ameixa')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(api.setClinicAccent).toHaveBeenCalledWith('clinic-a', 'ameixa'))
    expect(await screen.findByText('Cor de destaque salva.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    // O painel continua violeta: só a pré-visualização e as amostras levam data-accent.
    const accented = [...container.querySelectorAll('[data-accent]')]
    expect(accented.every((el) => el.matches('.identity-preview, .identity-accent'))).toBe(true)
  })

  it('enviar logotipo mostra-o e sugere o acento mais perto, sem o escolher', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ accent: 'violeta', logoUrl: null })
    const { container } = renderScreen(api)
    await screen.findByRole('button', { name: /Enviar logotipo/ })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.getAttribute('accept')).toBe('image/png,image/jpeg,image/webp')
    await user.upload(input, new File([new Uint8Array([1])], 'logo.png', { type: 'image/png' }))
    await waitFor(() => expect(api.uploadClinicLogo).toHaveBeenCalled())
    expect(await screen.findByText('Logotipo salvo.')).toBeTruthy()
    expect(container.querySelector('.identity-logo--lg img')?.getAttribute('src')).toBe('/marca/novoidentificador01.png')
    expect(screen.getByText('Mais perto do logotipo').closest('label')?.textContent).toContain('Petróleo')
    // Sugere, não escolhe: o acento guardado continua o mesmo e nada foi gravado.
    expect(api.setClinicAccent).not.toHaveBeenCalled()
    expect((screen.getByRole('radio', { name: 'Violeta' }) as HTMLInputElement).checked).toBe(true)
  })

  it('SVG recusado pelo servidor mostra a frase certa', async () => {
    const user = userEvent.setup()
    const api = fakeApi(
      { accent: 'violeta', logoUrl: null },
      { uploadClinicLogo: vi.fn(async () => Promise.reject(new PanelApiError(415, 'logo_format' as never))) },
    )
    const { container } = renderScreen(api)
    await screen.findByRole('button', { name: /Enviar logotipo/ })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['<svg/>'], 'logo.png', { type: 'image/png' }))
    expect(await screen.findByText(/SVG e outros formatos não são aceitos/)).toBeTruthy()
  })

  it('remover volta às iniciais', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ accent: 'indigo', logoUrl: '/marca/antigoidentificador.png' })
    const { container } = renderScreen(api)
    await user.click(await screen.findByRole('button', { name: /Remover/ }))
    await waitFor(() => expect(api.removeClinicLogo).toHaveBeenCalledWith('clinic-a'))
    expect(container.querySelector('.identity-logo--lg img')).toBeNull()
    expect(container.querySelector('.identity-logo--lg')?.textContent).toBeTruthy()
  })

  it('a equipe vê, mas não envia nem troca (DEC-042)', async () => {
    const api = fakeApi({ accent: 'petroleo', logoUrl: '/marca/antigoidentificador.png' })
    renderScreen(api, false)
    await screen.findAllByRole('radio')
    expect(screen.queryByRole('button', { name: /logotipo/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    expect(screen.getAllByRole('radio').every((r) => (r as HTMLInputElement).disabled)).toBe(true)
    expect(screen.getByText('Só a responsável pela clínica altera a identidade.')).toBeTruthy()
  })

  it('sem violações de acessibilidade', async () => {
    const api = fakeApi({ accent: 'violeta', logoUrl: '/marca/antigoidentificador.png' })
    const { container } = renderScreen(api)
    await screen.findAllByRole('radio')
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations.map((v) => v.id)).toEqual([])
  })
})
